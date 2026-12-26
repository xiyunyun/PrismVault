import crypto from 'crypto'
import fs from 'fs'
import fsp from 'fs/promises'
import http from 'http'
import path from 'path'
import { spawn } from 'child_process'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { app, net } from 'electron'
import { getDb } from '../db'
import {
  assignAssetsToGroups,
  createGroup,
  getAllSettings,
  getAssetById,
  getGroupById,
  listGroupTree,
  updateAssetNote
} from '../db/repositories'
import { resolveImportDestination } from '../indexer/clipboardImport'
import { resolveFfmpeg } from '../indexer/ffmpeg'
import { computeFingerprint } from '../indexer/fingerprint'
import { indexScanner } from '../indexer/scanner'
import { shouldGroupSyncToDisk } from '../indexer/structuredGroupSync'
import { watcherManager } from '../indexer/watcher'
import { AUDIO_EXTS, IMAGE_EXTS, MODEL_EXTS, VIDEO_EXTS } from '@shared/mediaTypes'
import type { Asset, GroupNode, WebClipperStatus } from '@shared/types'

export const DEFAULT_WEB_CLIPPER_PORT = 39876
const PORT_FALLBACK_RANGE = [39876, 39877, 39878, 39879, 39880]
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024 // 500 MB
const DOWNLOAD_TIMEOUT_MS = 90_000
const HLS_TIMEOUT_MS = 180_000
const MAX_FFMPEG_CONCURRENCY = 2

const SAFE_CLIP_EXTS = new Set<string>([
  ...IMAGE_EXTS,
  ...VIDEO_EXTS,
  ...AUDIO_EXTS,
  ...MODEL_EXTS,
  '.pdf',
  '.txt',
  '.md',
  '.json',
  '.csv',
  '.srt',
  '.vtt',
  '.lrc'
])

const BLOCKED_EXEC_EXTS = new Set<string>([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.msi',
  '.dll',
  '.vbs',
  '.scr',
  '.com',
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.htm',
  '.hta',
  '.jar'
])

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

interface ImportMetaPayload {
  fileName?: string
  mimeType?: string
  sourceUrl?: string
  pageTitle?: string
  groupId?: number | null
  autoDomainGroup?: boolean
  note?: string
  silent?: boolean
}

interface UrlImportPayload {
  url: string
  fallbackUrl?: string
  fallbackUrls?: string[]
  referer?: string
  userAgent?: string
  cookie?: string
  fileName?: string
  sourceUrl?: string
  pageTitle?: string
  groupId?: number | null
  autoDomainGroup?: boolean
  isHls?: boolean
  note?: string
  silent?: boolean
}

interface DashImportPayload {
  videoUrl: string
  audioUrl?: string
  referer?: string
  userAgent?: string
  cookie?: string
  fileName?: string
  sourceUrl?: string
  pageTitle?: string
  groupId?: number | null
  autoDomainGroup?: boolean
  note?: string
  silent?: boolean
}

interface ArticleImageItem {
  url: string
  alt?: string
}

interface ArticleImportPayload {
  title?: string
  url?: string
  markdown?: string
  images?: ArticleImageItem[]
  groupId?: number | null
  autoDomainGroup?: boolean
  referer?: string
  userAgent?: string
  cookie?: string
  silent?: boolean
}

interface ClipImportOutcome {
  ok: boolean
  duplicate?: boolean
  asset?: Asset
  fileName?: string
  error?: string
}

interface FlatClipperGroup {
  id: number
  name: string
  fullPath: string
  color: string
  depth: number
  assetCount: number
  isPhysicalSync: boolean
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true // Service Worker without Origin header
  return (
    origin.startsWith('chrome-extension://') ||
    origin.startsWith('edge-extension://') ||
    origin.startsWith('moz-extension://')
  )
}

function isAllowedClientHeader(req: http.IncomingMessage): boolean {
  const header = req.headers['x-prismvault-client']
  return typeof header === 'string' && header.trim().startsWith('browser-extension')
}

function isBlockedRemoteUrl(rawUrl: string): boolean {
  let u: URL
  try {
    u = new URL(rawUrl)
  } catch {
    return true
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return true
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.startsWith('127.') ||
    host.startsWith('169.254.') ||
    host.startsWith('::ffff:127.') ||
    host.startsWith('::ffff:169.254.') ||
    host === '::ffff:0.0.0.0'
  ) {
    return true
  }
  return false
}

function sanitizeHeaderValue(val: string): string {
  return val.replace(/[\r\n]+/g, ' ').trim()
}

function createByteLimitTransform(maxBytes: number): Transform {
  let total = 0
  return new Transform({
    transform(chunk, _encoding, callback) {
      total += chunk.length
      if (total > maxBytes) {
        callback(new Error(`文件体积超过 ${Math.round(maxBytes / (1024 * 1024))}MB 限制`))
        return
      }
      callback(null, chunk)
    }
  })
}

function makeSameDriveTempPath(destDir: string, prefix: string, suffix = '.part'): string {
  return path.join(destDir, `.pv_tmp_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}${suffix}`)
}

function setCorsHeaders(req: http.IncomingMessage, res: http.ServerResponse): void {
  const origin = req.headers.origin
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PrismVault-Meta, X-PrismVault-Client')
  res.setHeader('Access-Control-Max-Age', '600')
}

function sendJson(res: http.ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  })
  res.end(body)
}

async function readJsonBody<T>(req: http.IncomingMessage, maxBytes = 64 * 1024 * 1024): Promise<T> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new Error('请求体超出大小限制')
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {} as T
  return JSON.parse(text) as T
}

function sanitizeFileName(raw: string, fallbackBase: string): string {
  const cleaned = (raw || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
  return cleaned || fallbackBase
}

function makeUniquePath(dir: string, desiredName: string, reservedPaths?: Set<string>): string {
  const parsed = path.parse(desiredName)
  let candidate = path.join(dir, desiredName)
  let counter = 2
  while (fs.existsSync(candidate) || reservedPaths?.has(candidate.toLowerCase())) {
    candidate = path.join(dir, `${parsed.name} (${counter})${parsed.ext}`)
    counter++
  }
  reservedPaths?.add(candidate.toLowerCase())
  return candidate
}

function detectExtFromMagicBytes(head: Buffer): string | null {
  if (head.length < 4) return null
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return '.png'
  // JPEG: FF D8 FF
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return '.jpg'
  // GIF: GIF87a / GIF89a
  if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x38) return '.gif'
  // WebP: RIFF....WEBP
  if (
    head.length >= 12 &&
    head.toString('ascii', 0, 4) === 'RIFF' &&
    head.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return '.webp'
  }
  // BMP: BM
  if (head[0] === 0x42 && head[1] === 0x4d) return '.bmp'
  // WebM / Matroska: 1A 45 DF A3
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return '.webm'
  // ISO BMFF (AVIF / MP4 / MOV / M4V)
  if (head.length >= 12 && head.toString('ascii', 4, 8) === 'ftyp') {
    const brand = head.toString('ascii', 8, 12).toLowerCase()
    if (brand === 'avif' || brand === 'avis') return '.avif'
    if (brand === 'qt  ') return '.mov'
    return '.mp4'
  }
  // SVG text header
  const prefixText = head.toString('utf8', 0, Math.min(head.length, 64)).trimStart().toLowerCase()
  if (prefixText.startsWith('<svg') || (prefixText.startsWith('<?xml') && prefixText.includes('<svg'))) {
    return '.svg'
  }
  return null
}

function extFromMimeType(mime?: string | null): string | null {
  if (!mime) return null
  const clean = mime.split(';')[0].trim().toLowerCase()
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/avif': '.avif',
    'image/bmp': '.bmp',
    'image/svg+xml': '.svg',
    'image/tiff': '.tiff',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
    'video/x-matroska': '.mkv',
    'video/ogg': '.ogv',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
    'audio/ogg': '.ogg'
  }
  return map[clean] ?? null
}

function extFromUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null
  try {
    const u = new URL(rawUrl)
    // Handle X/Twitter ?format=jpg style query params
    const fmtParam = u.searchParams.get('format') || u.searchParams.get('fmt')
    if (fmtParam && /^(jpg|jpeg|png|webp|gif|avif|mp4|webm)$/i.test(fmtParam)) {
      return fmtParam.toLowerCase() === 'jpeg' ? '.jpg' : `.${fmtParam.toLowerCase()}`
    }
    const ext = path.extname(u.pathname).toLowerCase()
    if (/^\.(jpg|jpeg|png|webp|gif|avif|bmp|svg|tiff|tif|mp4|webm|mov|mkv|m4v)$/.test(ext)) {
      return ext === '.jpeg' ? '.jpg' : ext
    }
  } catch {
    // ignore
  }
  return null
}

async function readHeadBytes(filePath: string, length = 64): Promise<Buffer> {
  const fh = await fsp.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(length)
    const { bytesRead } = await fh.read(buf, 0, length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

function formatNowString(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatTimestampBase(prefix: string): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${prefix}_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

const FRIENDLY_DOMAIN_NAMES: Record<string, string> = {
  'pixiv.net': 'Pixiv',
  'artstation.com': 'ArtStation',
  'x.com': 'X',
  'twitter.com': 'X',
  'bilibili.com': 'Bilibili',
  'zhihu.com': '知乎',
  'xiaohongshu.com': '小红书',
  'weibo.com': '微博',
  'dribbble.com': 'Dribbble',
  'pinterest.com': 'Pinterest',
  'huaban.com': '花瓣',
  'behance.net': 'Behance',
  'github.com': 'GitHub',
  'youtube.com': 'YouTube',
  'zcool.com.cn': '站酷',
  'mp.weixin.qq.com': '微信公众号'
}

function extractSourceDomain(rawUrl?: string): string | null {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return null
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '')
    if (!host) return null
    for (const key of Object.keys(FRIENDLY_DOMAIN_NAMES)) {
      if (host === key || host.endsWith(`.${key}`)) return key
    }
    const parts = host.split('.')
    if (parts.length >= 3 && ['co', 'com', 'org', 'net', 'gov', 'edu'].includes(parts[parts.length - 2])) {
      return parts.slice(-3).join('.')
    }
    return parts.length >= 2 ? parts.slice(-2).join('.') : host
  } catch {
    return null
  }
}

function getFriendlyDomainLabel(domain: string): string {
  return FRIENDLY_DOMAIN_NAMES[domain] || domain
}

function buildSourceNote(pageTitle?: string, sourceUrl?: string, customNote?: string): string {
  const lines: string[] = []
  if (customNote && customNote.trim()) {
    lines.push(customNote.trim())
  }
  if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
    const safeTitle = (pageTitle || sourceUrl).replace(/[\[\]\r\n]/g, ' ').trim().slice(0, 120) || sourceUrl
    const domain = extractSourceDomain(sourceUrl)
    lines.push(`> 来源网页：[${safeTitle}](${sourceUrl})`)
    if (domain) {
      lines.push(`> 来源标签：#来源/${domain}`)
    }
    lines.push(`> 采集时间：${formatNowString()}`)
  }
  return lines.join('\n')
}

function findAssetIdByPath(filePath: string): number | null {
  const db = getDb()
  const row =
    (db.prepare('SELECT id FROM assets WHERE file_path = ? LIMIT 1').get(filePath) as { id: number } | undefined) ??
    (process.platform === 'win32'
      ? (db
          .prepare('SELECT id FROM assets WHERE LOWER(file_path) = LOWER(?) LIMIT 1')
          .get(filePath) as { id: number } | undefined)
      : undefined)
  return row ? Number(row.id) : null
}

function findDuplicateInDir(fingerprint: string, destDir: string): Asset | null {
  const db = getDb()
  const rows = db
    .prepare(`SELECT id, file_path FROM assets WHERE fingerprint = ? AND status IN ('active', 'hidden')`)
    .all(fingerprint) as Array<{ id: number; file_path: string }>
  const normDir = path.resolve(destDir).toLowerCase()
  for (const row of rows) {
    if (path.dirname(path.resolve(row.file_path)).toLowerCase() === normDir) {
      return getAssetById(Number(row.id))
    }
  }
  return null
}

function flattenGroupsForClipper(nodes: GroupNode[], depth = 0, prefix = ''): FlatClipperGroup[] {
  const out: FlatClipperGroup[] = []
  for (const n of nodes) {
    const fullPath = prefix ? `${prefix} / ${n.name}` : n.name
    out.push({
      id: n.id,
      name: n.name,
      fullPath,
      color: n.color,
      depth,
      assetCount: n.totalCount ?? n.assetCount,
      isPhysicalSync: shouldGroupSyncToDisk(n)
    })
    if (n.children.length > 0) {
      out.push(...flattenGroupsForClipper(n.children, depth + 1, fullPath))
    }
  }
  return out
}

function runFfmpegHlsRemux(
  ffmpegPath: string,
  m3u8Url: string,
  outPath: string,
  headers: { referer?: string; userAgent?: string; cookie?: string },
  reencode: boolean,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const headerLines: string[] = []
    if (headers.referer && /^https?:\/\//i.test(headers.referer)) {
      headerLines.push(`Referer: ${sanitizeHeaderValue(headers.referer)}`)
    }
    headerLines.push(`User-Agent: ${sanitizeHeaderValue(headers.userAgent || DEFAULT_USER_AGENT)}`)
    if (headers.cookie) {
      headerLines.push(`Cookie: ${sanitizeHeaderValue(headers.cookie)}`)
    }

    const args: string[] = [
      '-y',
      '-loglevel',
      'error',
      '-protocol_whitelist',
      'http,https,tcp,tls,crypto',
      '-headers',
      headerLines.join('\r\n') + '\r\n',
      '-i',
      m3u8Url
    ]
    if (reencode) {
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-c:a', 'aac', '-movflags', '+faststart', outPath)
    } else {
      args.push('-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', outPath)
    }

    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: 'ignore' })
    let settled = false
    const onAbort = () => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      finish(false)
    }
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(ok)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      finish(false)
    }, HLS_TIMEOUT_MS)

    child.on('error', () => finish(false))
    child.on('close', (code) => finish(code === 0))
  })
}

function runFfmpegLocalDashMux(
  ffmpegPath: string,
  videoTmpPath: string,
  audioTmpPath: string | null,
  outMp4Path: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const args: string[] = ['-y', '-loglevel', 'error', '-i', videoTmpPath]
    if (audioTmpPath) {
      args.push('-i', audioTmpPath, '-map', '0:v:0', '-map', '1:a:0')
    }
    args.push('-c', 'copy', '-movflags', '+faststart', outMp4Path)

    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: 'ignore' })
    let settled = false
    const onAbort = () => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      finish(false)
    }
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(ok)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      finish(false)
    }, HLS_TIMEOUT_MS)

    child.on('error', () => finish(false))
    child.on('close', (code) => finish(code === 0))
  })
}

export function getBrowserExtensionDir(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'browser-extension'),
    path.join(app.getAppPath(), 'browser-extension'),
    path.resolve(process.cwd(), 'browser-extension')
  ]
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'manifest.json'))) {
      return dir
    }
  }
  return candidates[1]
}

class WebClipperBridge {
  private server: http.Server | null = null
  private running = false
  private port = DEFAULT_WEB_CLIPPER_PORT
  private lastError: string | null = null
  private lastPingAt: number | null = null
  private lastImportAt: number | null = null
  private sessionImportedCount = 0
  private recentGroupIds: number[] = []
  private reservedPaths = new Set<string>()
  private activeFfmpegCount = 0
  private ffmpegWaiters: Array<() => void> = []
  private onAssetsImportedCb: ((info: { count: number; label: string; duplicate?: boolean }) => void) | null = null
  private onFocusRequestedCb: (() => void) | null = null

  private async withFfmpegSlot<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw new Error('任务已取消')
    while (this.activeFfmpegCount >= MAX_FFMPEG_CONCURRENCY) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const idx = this.ffmpegWaiters.indexOf(onReady)
          if (idx >= 0) this.ffmpegWaiters.splice(idx, 1)
          reject(new Error('任务已取消'))
        }
        const onReady = () => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        this.ffmpegWaiters.push(onReady)
      })
    }
    this.activeFfmpegCount++
    try {
      return await fn()
    } finally {
      this.activeFfmpegCount--
      const next = this.ffmpegWaiters.shift()
      if (next) next()
    }
  }

  setCallbacks(cbs: {
    onAssetsImported?: (info: { count: number; label: string; duplicate?: boolean }) => void
    onFocusRequested?: () => void
  }): void {
    this.onAssetsImportedCb = cbs.onAssetsImported ?? null
    this.onFocusRequestedCb = cbs.onFocusRequested ?? null
  }

  getStatus(): WebClipperStatus {
    return {
      running: this.running,
      port: this.port,
      error: this.lastError,
      lastPingAt: this.lastPingAt,
      lastImportAt: this.lastImportAt,
      sessionImportedCount: this.sessionImportedCount,
      extensionDir: getBrowserExtensionDir()
    }
  }

  private recordRecentGroup(groupId?: number | null): void {
    if (groupId == null || !Number.isFinite(groupId)) return
    this.recentGroupIds = [groupId, ...this.recentGroupIds.filter((id) => id !== groupId)].slice(0, 8)
  }

  async syncWithSettings(): Promise<WebClipperStatus> {
    const settings = getAllSettings()
    const enabled = settings.webClipperEnabled !== false
    const desiredPort = this.normalizePort(settings.webClipperPort)

    if (!enabled) {
      await this.stop()
      return this.getStatus()
    }

    if (this.running && this.port === desiredPort) {
      return this.getStatus()
    }

    await this.stop()
    await this.start(desiredPort)
    return this.getStatus()
  }

  private normalizePort(raw?: number): number {
    const n = Number(raw)
    if (Number.isInteger(n) && n >= 1024 && n <= 65535) return n
    return DEFAULT_WEB_CLIPPER_PORT
  }

  async start(port = DEFAULT_WEB_CLIPPER_PORT): Promise<void> {
    if (this.server) await this.stop()
    const requestedPort = this.normalizePort(port)
    this.lastError = null

    const candidates =
      requestedPort === DEFAULT_WEB_CLIPPER_PORT ? PORT_FALLBACK_RANGE : [requestedPort]

    for (const tryPort of candidates) {
      const bound = await new Promise<'ok' | 'inuse' | 'error'>((resolve) => {
        const srv = http.createServer((req, res) => {
          this.handleRequest(req, res).catch((err) => {
            if (!res.headersSent) {
              sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : '内部错误' })
            }
          })
        })

        srv.on('error', (err: NodeJS.ErrnoException) => {
          this.running = false
          this.server = null
          if (err.code === 'EADDRINUSE') {
            this.lastError = `端口 ${tryPort} 已被其他程序占用，请在设置中更换端口号`
            resolve('inuse')
          } else {
            this.lastError = err.message || '启动本地采集服务失败'
            resolve('error')
          }
        })

        srv.listen(tryPort, '127.0.0.1', () => {
          this.server = srv
          this.port = tryPort
          this.running = true
          this.lastError = null
          resolve('ok')
        })
      })

      if (bound === 'ok' || bound === 'error') {
        return
      }
    }

    this.lastError = `端口 ${candidates[0]}–${candidates[candidates.length - 1]} 均被占用，请在设置中手动指定其他端口`
  }

  async stop(): Promise<void> {
    const srv = this.server
    this.server = null
    this.running = false
    if (!srv) return
    await new Promise<void>((resolve) => {
      srv.close(() => resolve())
      srv.closeAllConnections?.()
    })
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    setCorsHeaders(req, res)

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    if (!isAllowedOrigin(req.headers.origin)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden origin' })
      return
    }

    if (req.method === 'POST' && !isAllowedClientHeader(req)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden client' })
      return
    }

    const reqAbort = new AbortController()
    const onResClose = () => {
      if (!res.writableEnded) {
        reqAbort.abort(new Error('client-disconnected'))
      }
    }
    res.on('close', onResClose)

    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${this.port}`)
    const pathname = urlObj.pathname

    try {
      if (req.method === 'GET' && pathname === '/api/ping') {
        this.lastPingAt = Date.now()
        const settings = getAllSettings()
        sendJson(res, 200, {
          ok: true,
          app: 'PrismVault',
          version: app.getVersion(),
          port: this.port,
          defaultGroupId: settings.webClipperDefaultGroupId ?? null,
          features: ['upload', 'url', 'batch', 'hls', 'groups', 'screenshot', 'article', 'domain-group']
        })
        return
      }

      if (req.method === 'GET' && pathname === '/api/groups') {
        this.lastPingAt = Date.now()
        const tree = listGroupTree()
        const flatGroups = flattenGroupsForClipper(tree)
        const groupsVersion = crypto
          .createHash('sha1')
          .update(flatGroups.map((g) => `${g.id}:${g.fullPath}:${g.color}:${g.isPhysicalSync ? 1 : 0}`).join('|'))
          .digest('hex')
          .slice(0, 16)
        const validIds = new Set(flatGroups.map((g) => g.id))
        this.recentGroupIds = this.recentGroupIds.filter((id) => validIds.has(id))
        const settings = getAllSettings()
        const defaultGroupId =
          settings.webClipperDefaultGroupId != null && validIds.has(settings.webClipperDefaultGroupId)
            ? settings.webClipperDefaultGroupId
            : null

        sendJson(res, 200, {
          ok: true,
          groupsVersion,
          groups: tree,
          flatGroups,
          recentGroupIds: this.recentGroupIds,
          defaultGroupId
        })
        return
      }

      if (req.method === 'POST' && pathname === '/api/focus') {
        this.lastPingAt = Date.now()
        this.onFocusRequestedCb?.()
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && pathname === '/api/import/upload') {
        this.lastPingAt = Date.now()
        const { outcome, silent } = await this.handleUploadImport(req, reqAbort.signal)
        if (outcome.ok && !silent) {
          this.notifyImported(1, outcome.fileName || outcome.asset?.fileName || '网页素材', Boolean(outcome.duplicate))
        }
        if (!res.writableEnded) {
          sendJson(res, outcome.ok ? 200 : 400, outcome)
        }
        return
      }

      if (req.method === 'POST' && pathname === '/api/import/url') {
        this.lastPingAt = Date.now()
        const payload = await readJsonBody<UrlImportPayload>(req, 2 * 1024 * 1024)
        const outcome = await this.importFromRemoteUrl(payload, reqAbort.signal)
        if (outcome.ok && !payload.silent) {
          this.notifyImported(1, outcome.fileName || outcome.asset?.fileName || '网页素材', Boolean(outcome.duplicate))
        }
        if (!res.writableEnded) {
          sendJson(res, outcome.ok ? 200 : 400, outcome)
        }
        return
      }

      if (req.method === 'POST' && pathname === '/api/import/dash') {
        this.lastPingAt = Date.now()
        const payload = await readJsonBody<DashImportPayload>(req, 2 * 1024 * 1024)
        const outcome = await this.importFromDashStreams(payload, reqAbort.signal)
        if (outcome.ok && !payload.silent) {
          this.notifyImported(1, outcome.fileName || outcome.asset?.fileName || '网页视频', Boolean(outcome.duplicate))
        }
        if (!res.writableEnded) {
          sendJson(res, outcome.ok ? 200 : 400, outcome)
        }
        return
      }

      if (req.method === 'POST' && pathname === '/api/import/article') {
        this.lastPingAt = Date.now()
        const payload = await readJsonBody<ArticleImportPayload>(req, 16 * 1024 * 1024)
        const outcome = await this.importArticleAsMarkdown(payload, reqAbort.signal)
        if (outcome.ok && !payload.silent) {
          this.notifyImported(1, outcome.fileName || '网页文章', false)
        }
        if (!res.writableEnded) {
          sendJson(res, outcome.ok ? 200 : 400, outcome)
        }
        return
      }

      if (req.method === 'POST' && pathname === '/api/import/notify-batch') {
        this.lastPingAt = Date.now()
        const payload = await readJsonBody<{ count?: number; label?: string; duplicate?: boolean }>(req, 64 * 1024)
        const count = Math.max(0, Math.round(Number(payload.count) || 0))
        if (count > 0) {
          this.notifyImported(count, payload.label || `${count} 个网页素材`, Boolean(payload.duplicate))
        }
        sendJson(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && pathname === '/api/import/batch') {
        this.lastPingAt = Date.now()
        const payload = await readJsonBody<{
          items: UrlImportPayload[]
          groupId?: number | null
          autoDomainGroup?: boolean
          pageTitle?: string
          sourceUrl?: string
        }>(req, 8 * 1024 * 1024)

        const items = Array.isArray(payload.items) ? payload.items.slice(0, 120) : []
        if (items.length === 0) {
          sendJson(res, 400, { ok: false, error: '没有待采集的媒体项' })
          return
        }

        let imported = 0
        let duplicates = 0
        const failed: Array<{ url: string; error: string }> = []
        const assets: Asset[] = []

        let cursor = 0
        const worker = async () => {
          while (cursor < items.length && !reqAbort.signal.aborted) {
            const idx = cursor++
            const item = items[idx]
            const resItem = await this.importFromRemoteUrl(
              {
                ...item,
                groupId: item.groupId !== undefined ? item.groupId : payload.groupId,
                autoDomainGroup:
                  item.autoDomainGroup !== undefined ? item.autoDomainGroup : payload.autoDomainGroup,
                pageTitle: item.pageTitle || payload.pageTitle,
                sourceUrl: item.sourceUrl || payload.sourceUrl
              },
              reqAbort.signal
            )
            if (resItem.ok) {
              if (resItem.duplicate) duplicates++
              else imported++
              if (resItem.asset) assets.push(resItem.asset)
            } else {
              failed.push({ url: item.url, error: resItem.error || '下载失败' })
            }
          }
        }

        const concurrency = Math.min(3, items.length)
        await Promise.all(Array.from({ length: concurrency }, () => worker()))

        if (imported > 0 || duplicates > 0) {
          this.notifyImported(imported + duplicates, `${imported + duplicates} 个网页素材`, imported === 0 && duplicates > 0)
        }

        if (!res.writableEnded) {
          sendJson(res, 200, {
            ok: imported > 0 || duplicates > 0,
            imported,
            duplicates,
            failed,
            assets
          })
        }
        return
      }

      sendJson(res, 404, { ok: false, error: 'Not found' })
    } finally {
      res.off('close', onResClose)
    }
  }

  private notifyImported(count: number, label: string, duplicate = false): void {
    this.lastImportAt = Date.now()
    this.sessionImportedCount += count
    this.onAssetsImportedCb?.({ count, label, duplicate })
  }

  private resolveOrCreateDomainGroup(sourceUrl?: string): number | null {
    const domain = extractSourceDomain(sourceUrl)
    if (!domain) return null
    const label = getFriendlyDomainLabel(domain)
    const tree = listGroupTree()

    const findByName = (nodes: GroupNode[], targetLower: string): GroupNode | null => {
      for (const n of nodes) {
        if (n.name.trim().toLowerCase() === targetLower) return n
        if (n.children.length > 0) {
          const hit = findByName(n.children, targetLower)
          if (hit) return hit
        }
      }
      return null
    }

    const direct = findByName(tree, label.toLowerCase()) || findByName(tree, domain.toLowerCase())
    if (direct) return direct.id

    let parent = findByName(tree, '网页采集')
    if (!parent) {
      const createdParent = createGroup({ name: '网页采集', color: '#06b6d4', groupKind: 'virtual' })
      parent = { ...createdParent, totalCount: 0, children: [] }
    }
    const createdChild = createGroup({
      name: label,
      parentId: parent.id,
      color: '#3b82f6',
      groupKind: 'virtual'
    })
    return createdChild.id
  }

  private resolveTargetGroupId(
    requested?: number | null,
    sourceUrl?: string,
    autoDomainGroup?: boolean
  ): number | null {
    if (requested != null) {
      const g = getGroupById(requested)
      return g ? g.id : null
    }
    if (autoDomainGroup && sourceUrl) {
      const autoId = this.resolveOrCreateDomainGroup(sourceUrl)
      if (autoId != null) return autoId
    }
    const fallback = getAllSettings().webClipperDefaultGroupId ?? null
    if (fallback == null) return null
    const g = getGroupById(fallback)
    return g ? g.id : null
  }

  private async commitTempFileToLibrary(
    tmpPath: string,
    opts: {
      rawFileName?: string
      mimeType?: string | null
      urlHint?: string | null
      sourceUrl?: string
      pageTitle?: string
      groupId?: number | null
      autoDomainGroup?: boolean
      destDir?: string
      rootId?: number
      note?: string
    }
  ): Promise<ClipImportOutcome> {
    let reservedPathKey: string | null = null
    try {
      const stat = await fsp.stat(tmpPath).catch(() => null)
      if (!stat || stat.size === 0) {
        throw new Error('采集到的文件为空')
      }

      const rawNameExt = opts.rawFileName ? path.extname(opts.rawFileName).toLowerCase() : ''
      if (rawNameExt && BLOCKED_EXEC_EXTS.has(rawNameExt)) {
        const magicExtCheck = detectExtFromMagicBytes(await readHeadBytes(tmpPath, 64))
        if (!magicExtCheck) {
          throw new Error(`安全策略：禁止保存可执行或脚本文件（${rawNameExt}）`)
        }
      }

      const head = await readHeadBytes(tmpPath, 64)
      const detectedExt =
        detectExtFromMagicBytes(head) ||
        extFromMimeType(opts.mimeType) ||
        extFromUrl(opts.urlHint) ||
        rawNameExt ||
        '.png'

      const normalizedExt = detectedExt.toLowerCase()
      let safeExt: string
      if (SAFE_CLIP_EXTS.has(normalizedExt)) {
        safeExt = normalizedExt
      } else if (BLOCKED_EXEC_EXTS.has(normalizedExt)) {
        throw new Error(`安全策略：禁止保存可执行或脚本文件（${normalizedExt}）`)
      } else {
        safeExt = '.png'
      }

      const targetGroupId = this.resolveTargetGroupId(opts.groupId, opts.sourceUrl, opts.autoDomainGroup)
      const resolvedDest =
        opts.destDir && opts.rootId != null
          ? { destDir: opts.destDir, rootId: opts.rootId }
          : resolveImportDestination(targetGroupId)
      const { destDir, rootId } = resolvedDest

      // Deduplicate by content fingerprint inside the target directory
      const fp = await computeFingerprint(tmpPath, stat.size)
      const existingDup = fp ? findDuplicateInDir(fp, destDir) : null
      if (existingDup) {
        await fsp.unlink(tmpPath).catch(() => undefined)
        if (targetGroupId != null) {
          assignAssetsToGroups([existingDup.id], [targetGroupId])
          this.recordRecentGroup(targetGroupId)
        }
        const settings = getAllSettings()
        if (settings.webClipperAutoNote !== false && opts.sourceUrl) {
          if (!existingDup.note || !existingDup.note.includes(opts.sourceUrl)) {
            const extraNote = buildSourceNote(opts.pageTitle, opts.sourceUrl, opts.note)
            if (extraNote) {
              const mergedNote = existingDup.note ? `${existingDup.note}\n\n${extraNote}` : extraNote
              updateAssetNote(existingDup.id, mergedNote)
            }
          }
        }
        return {
          ok: true,
          duplicate: true,
          asset: getAssetById(existingDup.id) ?? existingDup,
          fileName: existingDup.fileName
        }
      }

      // Construct clean filename & reserve slot synchronously across concurrent imports
      const rawParsed = opts.rawFileName ? path.parse(opts.rawFileName) : null
      const baseCandidate = sanitizeFileName(
        rawParsed?.name || opts.pageTitle?.slice(0, 48) || '',
        formatTimestampBase('WebClip')
      )
      const desiredName = `${baseCandidate}${safeExt}`
      const finalPath = makeUniquePath(destDir, desiredName, this.reservedPaths)
      reservedPathKey = finalPath.toLowerCase()

      return await watcherManager.withSuppressedRoots([rootId], async () => {
        try {
          await fsp.rename(tmpPath, finalPath)
        } catch {
          // Cross-device fallback if caller somehow passed a temp file on another drive
          await fsp.copyFile(tmpPath, finalPath)
          await fsp.unlink(tmpPath).catch(() => undefined)
        }

        await indexScanner.indexSingleFile(rootId, finalPath, fp, { allowRelink: false })
        const assetId = findAssetIdByPath(finalPath)
        if (assetId != null) {
          if (targetGroupId != null) {
            assignAssetsToGroups([assetId], [targetGroupId])
            this.recordRecentGroup(targetGroupId)
          }
          const settings = getAllSettings()
          if (settings.webClipperAutoNote !== false || (opts.note && opts.note.trim())) {
            const noteText = buildSourceNote(
              opts.pageTitle,
              settings.webClipperAutoNote !== false ? opts.sourceUrl : undefined,
              opts.note
            )
            if (noteText) {
              updateAssetNote(assetId, noteText)
            }
          }
        }

        const finalAsset = assetId != null ? getAssetById(assetId) ?? undefined : undefined
        return {
          ok: true,
          duplicate: false,
          asset: finalAsset,
          fileName: path.basename(finalPath)
        }
      })
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined)
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    } finally {
      if (reservedPathKey) {
        this.reservedPaths.delete(reservedPathKey)
      }
    }
  }

  private async handleUploadImport(
    req: http.IncomingMessage,
    signal?: AbortSignal
  ): Promise<{ outcome: ClipImportOutcome; silent: boolean }> {
    const contentType = (req.headers['content-type'] || '').toLowerCase()

    if (contentType.includes('application/json')) {
      const body = await readJsonBody<
        ImportMetaPayload & { dataBase64?: string; dataUrl?: string }
      >(req, 80 * 1024 * 1024)
      const silent = Boolean(body.silent)

      let rawBase64 = body.dataBase64 || ''
      let mimeType = body.mimeType || ''
      if (!rawBase64 && body.dataUrl) {
        const match = /^data:([^;,]+)?;base64,(.+)$/i.exec(body.dataUrl)
        if (match) {
          mimeType = mimeType || match[1] || ''
          rawBase64 = match[2]
        }
      }
      if (!rawBase64) {
        return { outcome: { ok: false, error: '缺少上传文件数据' }, silent }
      }
      const buf = Buffer.from(rawBase64, 'base64')
      if (buf.length === 0) {
        return { outcome: { ok: false, error: '上传文件为空' }, silent }
      }
      const targetGroupId = this.resolveTargetGroupId(body.groupId, body.sourceUrl, body.autoDomainGroup)
      const { destDir, rootId } = resolveImportDestination(targetGroupId)
      const tmpPath = makeSameDriveTempPath(destDir, 'up')
      try {
        await fsp.writeFile(tmpPath, buf)
      } catch (err) {
        await fsp.unlink(tmpPath).catch(() => undefined)
        return { outcome: { ok: false, error: err instanceof Error ? err.message : '写入临时文件失败' }, silent }
      }
      const outcome = await this.commitTempFileToLibrary(tmpPath, {
        rawFileName: body.fileName,
        mimeType,
        sourceUrl: body.sourceUrl,
        pageTitle: body.pageTitle,
        groupId: targetGroupId,
        autoDomainGroup: body.autoDomainGroup,
        destDir,
        rootId,
        note: body.note
      })
      return { outcome, silent }
    }

    // Raw binary stream with X-PrismVault-Meta base64-encoded UTF-8 JSON header
    let meta: ImportMetaPayload = {}
    const metaHeader = req.headers['x-prismvault-meta']
    if (typeof metaHeader === 'string' && metaHeader.trim()) {
      try {
        meta = JSON.parse(Buffer.from(metaHeader, 'base64').toString('utf8')) as ImportMetaPayload
      } catch {
        meta = {}
      }
    }
    const silent = Boolean(meta.silent)
    const targetGroupId = this.resolveTargetGroupId(meta.groupId, meta.sourceUrl, meta.autoDomainGroup)
    const { destDir, rootId } = resolveImportDestination(targetGroupId)
    const tmpPath = makeSameDriveTempPath(destDir, 'up')

    try {
      await pipeline(req, createByteLimitTransform(MAX_UPLOAD_BYTES), fs.createWriteStream(tmpPath), { signal })
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined)
      return { outcome: { ok: false, error: err instanceof Error ? err.message : '接收上传流失败' }, silent }
    }

    const outcome = await this.commitTempFileToLibrary(tmpPath, {
      rawFileName: meta.fileName,
      mimeType: meta.mimeType || contentType,
      sourceUrl: meta.sourceUrl,
      pageTitle: meta.pageTitle,
      groupId: targetGroupId,
      autoDomainGroup: meta.autoDomainGroup,
      destDir,
      rootId,
      note: meta.note
    })
    return { outcome, silent }
  }

  private async downloadUrlToTemp(
    targetUrl: string,
    headers: { referer?: string; userAgent?: string; cookie?: string },
    tmpPath: string,
    externalSignal?: AbortSignal
  ): Promise<{ ok: boolean; mimeType?: string; error?: string }> {
    if (isBlockedRemoteUrl(targetUrl)) {
      return { ok: false, error: '安全策略：禁止访问本地回环或元数据地址' }
    }
    if (externalSignal?.aborted) {
      return { ok: false, error: '任务已取消' }
    }

    const controller = new AbortController()
    const onExternalAbort = () => controller.abort(externalSignal?.reason || new Error('client-disconnected'))
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
    const timer = setTimeout(() => controller.abort(new Error('timeout')), DOWNLOAD_TIMEOUT_MS)

    try {
      const reqHeaders: Record<string, string> = {
        'User-Agent': sanitizeHeaderValue(headers.userAgent || DEFAULT_USER_AGENT),
        Accept: '*/*'
      }
      if (headers.referer && /^https?:\/\//i.test(headers.referer)) {
        reqHeaders.Referer = sanitizeHeaderValue(headers.referer)
      }
      if (headers.cookie) {
        reqHeaders.Cookie = sanitizeHeaderValue(headers.cookie)
      }

      const resp = await net.fetch(targetUrl, {
        method: 'GET',
        headers: reqHeaders,
        redirect: 'follow',
        signal: controller.signal
      })

      if (resp.url && isBlockedRemoteUrl(resp.url)) {
        return { ok: false, error: '安全策略：重定向目标为受禁地址' }
      }
      if (!resp.ok) {
        return { ok: false, error: `HTTP ${resp.status} ${resp.statusText}` }
      }
      if (!resp.body) {
        return { ok: false, error: '远端响应无内容' }
      }

      const mimeType = resp.headers.get('content-type') || undefined
      // Guard against accidentally saving an HTML error page as an image/video
      if (mimeType && mimeType.toLowerCase().includes('text/html')) {
        return { ok: false, error: '目标链接返回了网页（可能受登录或防盗链限制）' }
      }

      const nodeStream = Readable.fromWeb(resp.body as unknown as import('stream/web').ReadableStream)
      await pipeline(nodeStream, createByteLimitTransform(MAX_UPLOAD_BYTES), fs.createWriteStream(tmpPath), {
        signal: controller.signal
      })
      return { ok: true, mimeType }
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined)
      return { ok: false, error: err instanceof Error ? err.message : '网络下载失败' }
    } finally {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onExternalAbort)
    }
  }

  private async importFromRemoteUrl(payload: UrlImportPayload, signal?: AbortSignal): Promise<ClipImportOutcome> {
    const rawUrl = (payload.url || '').trim()
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      return { ok: false, error: '无效的媒体链接' }
    }
    if (isBlockedRemoteUrl(rawUrl)) {
      return { ok: false, error: '安全策略：禁止访问本地回环或元数据地址' }
    }

    const targetGroupId = this.resolveTargetGroupId(
      payload.groupId,
      payload.sourceUrl || payload.referer,
      payload.autoDomainGroup
    )
    const { destDir, rootId } = resolveImportDestination(targetGroupId)

    const isHls = Boolean(payload.isHls) || /\.m3u8(\?|$)/i.test(rawUrl)
    if (isHls) {
      const ff = await resolveFfmpeg()
      const ffmpegBin = ff.ffmpegPath
      if (!ff.available || !ffmpegBin) {
        return { ok: false, error: '抓取流媒体视频（m3u8）需要 FFmpeg，请在设置 → 媒体与缓存中配置 FFmpeg 路径' }
      }
      const tmpMp4 = makeSameDriveTempPath(destDir, 'hls', '.mp4')
      try {
        const ok = await this.withFfmpegSlot(async () => {
          let remuxOk = await runFfmpegHlsRemux(
            ffmpegBin,
            rawUrl,
            tmpMp4,
            { referer: payload.referer || payload.sourceUrl, userAgent: payload.userAgent, cookie: payload.cookie },
            false,
            signal
          )
          if (!remuxOk && !signal?.aborted) {
            await fsp.unlink(tmpMp4).catch(() => undefined)
            remuxOk = await runFfmpegHlsRemux(
              ffmpegBin,
              rawUrl,
              tmpMp4,
              { referer: payload.referer || payload.sourceUrl, userAgent: payload.userAgent, cookie: payload.cookie },
              true,
              signal
            )
          }
          return remuxOk
        }, signal)

        if (!ok || !fs.existsSync(tmpMp4)) {
          await fsp.unlink(tmpMp4).catch(() => undefined)
          return { ok: false, error: signal?.aborted ? '任务已取消' : '流媒体视频合并失败（可能已加密或链接已过期）' }
        }
        return await this.commitTempFileToLibrary(tmpMp4, {
          rawFileName: payload.fileName || `${formatTimestampBase('WebVideo')}.mp4`,
          mimeType: 'video/mp4',
          urlHint: rawUrl,
          sourceUrl: payload.sourceUrl || payload.referer,
          pageTitle: payload.pageTitle,
          groupId: targetGroupId,
          destDir,
          rootId,
          note: payload.note
        })
      } catch (err) {
        await fsp.unlink(tmpMp4).catch(() => undefined)
        return { ok: false, error: err instanceof Error ? err.message : '流媒体视频合并失败' }
      }
    }

    const tmpPath = makeSameDriveTempPath(destDir, 'url')
    const headers = {
      referer: payload.referer || payload.sourceUrl,
      userAgent: payload.userAgent,
      cookie: payload.cookie
    }

    // Try ordered candidate chain (e.g. Pixiv img-original .png -> .jpg -> .gif -> master1200 -> rawUrl)
    const candidates: string[] = [rawUrl]
    if (Array.isArray(payload.fallbackUrls)) {
      for (const u of payload.fallbackUrls) {
        if (u && /^https?:\/\//i.test(u) && !candidates.includes(u)) candidates.push(u)
      }
    }
    if (payload.fallbackUrl && /^https?:\/\//i.test(payload.fallbackUrl) && !candidates.includes(payload.fallbackUrl)) {
      candidates.push(payload.fallbackUrl)
    }

    let dl: { ok: boolean; mimeType?: string; error?: string } = { ok: false, error: '下载媒体失败' }
    let usedUrl = rawUrl
    for (const candidateUrl of candidates) {
      if (signal?.aborted) {
        await fsp.unlink(tmpPath).catch(() => undefined)
        return { ok: false, error: '任务已取消' }
      }
      dl = await this.downloadUrlToTemp(candidateUrl, headers, tmpPath, signal)
      if (dl.ok) {
        usedUrl = candidateUrl
        break
      }
    }

    if (!dl.ok) {
      await fsp.unlink(tmpPath).catch(() => undefined)
      return { ok: false, error: dl.error || '下载媒体失败' }
    }

    let urlFileName = payload.fileName
    if (!urlFileName) {
      try {
        const u = new URL(usedUrl)
        const base = decodeURIComponent(path.basename(u.pathname))
        if (base && base.length > 2 && base !== '/') {
          urlFileName = base
        }
      } catch {
        // ignore
      }
    }

    return this.commitTempFileToLibrary(tmpPath, {
      rawFileName: urlFileName,
      mimeType: dl.mimeType,
      urlHint: usedUrl,
      sourceUrl: payload.sourceUrl || payload.referer,
      pageTitle: payload.pageTitle,
      groupId: targetGroupId,
      destDir,
      rootId,
      note: payload.note
    })
  }

  private async importFromDashStreams(payload: DashImportPayload, signal?: AbortSignal): Promise<ClipImportOutcome> {
    const videoUrl = (payload.videoUrl || '').trim()
    const audioUrl = (payload.audioUrl || '').trim()
    if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) {
      return { ok: false, error: '无效的 DASH 视频流地址' }
    }
    if (isBlockedRemoteUrl(videoUrl) || (audioUrl && isBlockedRemoteUrl(audioUrl))) {
      return { ok: false, error: '安全策略：禁止访问本地回环或元数据地址' }
    }

    const ff = await resolveFfmpeg()
    const ffmpegBin = ff.ffmpegPath
    if (!ff.available || !ffmpegBin) {
      return { ok: false, error: '合并 B站/DASH 音画分离视频需要 FFmpeg，请在设置 → 媒体与缓存中配置 FFmpeg 路径' }
    }

    const targetGroupId = this.resolveTargetGroupId(
      payload.groupId,
      payload.sourceUrl || payload.referer,
      payload.autoDomainGroup
    )
    const { destDir, rootId } = resolveImportDestination(targetGroupId)
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2)}`
    const tmpVideo = path.join(destDir, `.pv_tmp_dash_v_${stamp}.m4s`)
    const tmpAudio = audioUrl && /^https?:\/\//i.test(audioUrl) ? path.join(destDir, `.pv_tmp_dash_a_${stamp}.m4s`) : null
    const tmpOut = path.join(destDir, `.pv_tmp_dash_out_${stamp}.mp4`)

    const headers = {
      referer: payload.referer || payload.sourceUrl || 'https://www.bilibili.com/',
      userAgent: payload.userAgent,
      cookie: payload.cookie
    }

    try {
      const [vRes, aRes] = await Promise.all([
        this.downloadUrlToTemp(videoUrl, headers, tmpVideo, signal),
        tmpAudio ? this.downloadUrlToTemp(audioUrl, headers, tmpAudio, signal) : Promise.resolve({ ok: true })
      ])

      if (!vRes.ok) {
        return { ok: false, error: vRes.error || '下载视频流失败' }
      }
      const effectiveAudio = tmpAudio && aRes.ok ? tmpAudio : null
      const muxOk = await this.withFfmpegSlot(
        () => runFfmpegLocalDashMux(ffmpegBin, tmpVideo, effectiveAudio, tmpOut, signal),
        signal
      )
      if (!muxOk || !fs.existsSync(tmpOut)) {
        return { ok: false, error: signal?.aborted ? '任务已取消' : 'FFmpeg 音画合并失败' }
      }

      const rawTitle = (payload.fileName || payload.pageTitle || '').trim()
      const baseName = sanitizeFileName(rawTitle.replace(/\.mp4$/i, ''), formatTimestampBase('BiliVideo'))
      return await this.commitTempFileToLibrary(tmpOut, {
        rawFileName: `${baseName}.mp4`,
        mimeType: 'video/mp4',
        urlHint: videoUrl,
        sourceUrl: payload.sourceUrl || payload.referer,
        pageTitle: payload.pageTitle,
        groupId: targetGroupId,
        destDir,
        rootId,
        note: payload.note
      })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'FFmpeg 音画合并失败' }
    } finally {
      await fsp.unlink(tmpVideo).catch(() => undefined)
      if (tmpAudio) await fsp.unlink(tmpAudio).catch(() => undefined)
      await fsp.unlink(tmpOut).catch(() => undefined)
    }
  }

  private async importArticleAsMarkdown(
    payload: ArticleImportPayload,
    signal?: AbortSignal
  ): Promise<ClipImportOutcome & { downloadedImages?: number; totalImages?: number }> {
    const sourceUrl = (payload.url || '').trim()
    const rawMd = (payload.markdown || '').trim()
    if (!rawMd) {
      return { ok: false, error: '未提取到文章正文内容' }
    }

    const targetGroupId = this.resolveTargetGroupId(payload.groupId, sourceUrl, payload.autoDomainGroup)
    const { destDir, rootId } = resolveImportDestination(targetGroupId)
    const cleanTitle = sanitizeFileName(payload.title || '网页文章', formatTimestampBase('Article')).slice(0, 72)
    const stamp = formatTimestampBase('art').replace(/^art_/, '')
    const articleDir = makeUniquePath(destDir, `${cleanTitle}_${stamp}`, this.reservedPaths)
    const reservedDirKey = articleDir.toLowerCase()
    const imagesDir = path.join(articleDir, 'images')
    const mdFileName = `${cleanTitle}.md`
    const mdFilePath = path.join(articleDir, mdFileName)

    try {
      const uniqueImgs: string[] = []
      if (Array.isArray(payload.images)) {
        for (const it of payload.images) {
          const u = (it?.url || '').trim()
          if (u && /^https?:\/\//i.test(u) && !uniqueImgs.includes(u) && uniqueImgs.length < 60) {
            uniqueImgs.push(u)
          }
        }
      }

      await fsp.mkdir(articleDir, { recursive: true })
      if (uniqueImgs.length > 0) {
        await fsp.mkdir(imagesDir, { recursive: true })
      }

      const headers = {
        referer: payload.referer || sourceUrl,
        userAgent: payload.userAgent,
        cookie: payload.cookie
      }
      const urlToLocalRel = new Map<string, string>()
      let downloadedImages = 0
      let cursor = 0

      const imgWorker = async () => {
        while (cursor < uniqueImgs.length && !signal?.aborted) {
          const idx = cursor++
          const imgUrl = uniqueImgs[idx]
          const tmpImg = makeSameDriveTempPath(imagesDir, `a${idx}`, '.part')
          const dl = await this.downloadUrlToTemp(imgUrl, headers, tmpImg, signal)
          if (!dl.ok) continue
          try {
            const head = await readHeadBytes(tmpImg, 64)
            const ext = detectExtFromMagicBytes(head) || extFromMimeType(dl.mimeType) || extFromUrl(imgUrl) || '.jpg'
            if (!IMAGE_EXTS.has(ext.toLowerCase())) {
              await fsp.unlink(tmpImg).catch(() => undefined)
              continue
            }
            const finalImgName = `img_${String(idx + 1).padStart(2, '0')}${ext.toLowerCase()}`
            const finalImgPath = path.join(imagesDir, finalImgName)
            await fsp.rename(tmpImg, finalImgPath)
            urlToLocalRel.set(imgUrl, `./images/${finalImgName}`)
            downloadedImages++
          } catch {
            await fsp.unlink(tmpImg).catch(() => undefined)
          }
        }
      }

      if (uniqueImgs.length > 0) {
        await Promise.all(Array.from({ length: Math.min(3, uniqueImgs.length) }, () => imgWorker()))
      } else {
        await fsp.rmdir(imagesDir).catch(() => undefined)
      }
      if (downloadedImages === 0 && fs.existsSync(imagesDir)) {
        await fsp.rmdir(imagesDir).catch(() => undefined)
      }

      let finalMd = rawMd
      for (const [remoteUrl, relPath] of urlToLocalRel.entries()) {
        finalMd = finalMd.split(remoteUrl).join(relPath)
      }

      const domain = extractSourceDomain(sourceUrl)
      const frontmatterLines = [
        '---',
        `title: "${(payload.title || cleanTitle).replace(/"/g, '\\"')}"`,
        sourceUrl ? `source: "${sourceUrl.replace(/"/g, '\\"')}"` : '',
        domain ? `domain: "${domain}"` : '',
        `clipped_at: "${formatNowString()}"`,
        domain ? `tags: ["来源/${domain}"]` : '',
        '---',
        '',
        `# ${payload.title || cleanTitle}`,
        '',
        finalMd,
        ''
      ].filter((line, idx) => line !== '' || idx >= 6)

      const content = frontmatterLines.join('\n')
      return await watcherManager.withSuppressedRoots([rootId], async () => {
        await fsp.writeFile(mdFilePath, content, 'utf8')
        await indexScanner.indexSingleFile(rootId, mdFilePath, undefined, { allowRelink: false })
        const assetId = findAssetIdByPath(mdFilePath)
        if (assetId != null) {
          if (targetGroupId != null) {
            assignAssetsToGroups([assetId], [targetGroupId])
            this.recordRecentGroup(targetGroupId)
          }
          const settings = getAllSettings()
          if (settings.webClipperAutoNote !== false) {
            const noteText = buildSourceNote(
              payload.title || cleanTitle,
              sourceUrl,
              downloadedImages > 0 ? `已同时本地保存 ${downloadedImages} 张文章配图` : undefined
            )
            if (noteText) updateAssetNote(assetId, noteText)
          }
        }
        return {
          ok: true,
          fileName: mdFileName,
          downloadedImages,
          totalImages: uniqueImgs.length,
          asset: assetId != null ? getAssetById(assetId) ?? undefined : undefined
        }
      })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    } finally {
      this.reservedPaths.delete(reservedDirKey)
    }
  }
}

export const webClipperBridge = new WebClipperBridge()
