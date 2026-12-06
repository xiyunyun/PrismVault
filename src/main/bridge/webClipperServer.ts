import fs from 'fs'
import fsp from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { app, net } from 'electron'
import { getDb } from '../db'
import {
  assignAssetsToGroups,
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
import type { Asset, GroupNode, WebClipperStatus } from '@shared/types'

export const DEFAULT_WEB_CLIPPER_PORT = 39876
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024 // 500 MB
const DOWNLOAD_TIMEOUT_MS = 90_000
const HLS_TIMEOUT_MS = 180_000

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

interface ImportMetaPayload {
  fileName?: string
  mimeType?: string
  sourceUrl?: string
  pageTitle?: string
  groupId?: number | null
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
  note?: string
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
  if (!origin) return true // Service Worker / local CLI / health check without Origin header
  return (
    origin.startsWith('chrome-extension://') ||
    origin.startsWith('edge-extension://') ||
    origin.startsWith('moz-extension://') ||
    origin.startsWith('http://127.0.0.1:') ||
    origin.startsWith('http://localhost:')
  )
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

function makeUniquePath(dir: string, desiredName: string): string {
  const parsed = path.parse(desiredName)
  let candidate = path.join(dir, desiredName)
  let counter = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${parsed.name} (${counter})${parsed.ext}`)
    counter++
  }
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

function buildSourceNote(pageTitle?: string, sourceUrl?: string, customNote?: string): string {
  const lines: string[] = []
  if (customNote && customNote.trim()) {
    lines.push(customNote.trim())
  }
  if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
    const safeTitle = (pageTitle || sourceUrl).replace(/[\[\]\r\n]/g, ' ').trim().slice(0, 120) || sourceUrl
    lines.push(`> 来源网页：[${safeTitle}](${sourceUrl})`)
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
  reencode: boolean
): Promise<boolean> {
  return new Promise((resolve) => {
    const headerLines: string[] = []
    if (headers.referer) headerLines.push(`Referer: ${headers.referer}`)
    headerLines.push(`User-Agent: ${headers.userAgent || DEFAULT_USER_AGENT}`)
    if (headers.cookie) headerLines.push(`Cookie: ${headers.cookie}`)

    const args: string[] = [
      '-y',
      '-loglevel',
      'error',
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
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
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
  outMp4Path: string
): Promise<boolean> {
  return new Promise((resolve) => {
    const args: string[] = ['-y', '-loglevel', 'error', '-i', videoTmpPath]
    if (audioTmpPath) {
      args.push('-i', audioTmpPath, '-map', '0:v:0', '-map', '1:a:0')
    }
    args.push('-c', 'copy', '-movflags', '+faststart', outMp4Path)

    const child = spawn(ffmpegPath, args, { windowsHide: true, stdio: 'ignore' })
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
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
  private onAssetsImportedCb: ((info: { count: number; label: string }) => void) | null = null
  private onFocusRequestedCb: (() => void) | null = null

  setCallbacks(cbs: {
    onAssetsImported?: (info: { count: number; label: string }) => void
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
    this.port = this.normalizePort(port)
    this.lastError = null

    await new Promise<void>((resolve) => {
      const srv = http.createServer((req, res) => {
        this.handleRequest(req, res).catch((err) => {
          if (!res.headersSent) {
            sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : '内部错误' })
          }
        })
      })

      srv.on('error', (err: NodeJS.ErrnoException) => {
        this.running = false
        if (err.code === 'EADDRINUSE') {
          this.lastError = `端口 ${this.port} 已被其他程序占用，请在设置中更换端口号`
        } else {
          this.lastError = err.message || '启动本地采集服务失败'
        }
        this.server = null
        resolve()
      })

      srv.listen(this.port, '127.0.0.1', () => {
        this.server = srv
        this.running = true
        this.lastError = null
        resolve()
      })
    })
  }

  async stop(): Promise<void> {
    const srv = this.server
    this.server = null
    this.running = false
    if (!srv) return
    await new Promise<void>((resolve) => {
      srv.close(() => resolve())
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

    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${this.port}`)
    const pathname = urlObj.pathname

    if (req.method === 'GET' && pathname === '/api/ping') {
      this.lastPingAt = Date.now()
      const settings = getAllSettings()
      sendJson(res, 200, {
        ok: true,
        app: 'PrismVault',
        version: app.getVersion(),
        port: this.port,
        defaultGroupId: settings.webClipperDefaultGroupId ?? null,
        features: ['upload', 'url', 'batch', 'hls', 'groups', 'screenshot']
      })
      return
    }

    if (req.method === 'GET' && pathname === '/api/groups') {
      this.lastPingAt = Date.now()
      const tree = listGroupTree()
      const flatGroups = flattenGroupsForClipper(tree)
      const validIds = new Set(flatGroups.map((g) => g.id))
      this.recentGroupIds = this.recentGroupIds.filter((id) => validIds.has(id))
      const settings = getAllSettings()
      const defaultGroupId =
        settings.webClipperDefaultGroupId != null && validIds.has(settings.webClipperDefaultGroupId)
          ? settings.webClipperDefaultGroupId
          : null

      sendJson(res, 200, {
        ok: true,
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
      const { outcome, silent } = await this.handleUploadImport(req)
      if (outcome.ok && !silent) {
        this.notifyImported(1, outcome.fileName || outcome.asset?.fileName || '网页素材')
      }
      sendJson(res, outcome.ok ? 200 : 400, outcome)
      return
    }

    if (req.method === 'POST' && pathname === '/api/import/url') {
      this.lastPingAt = Date.now()
      const payload = await readJsonBody<UrlImportPayload>(req, 2 * 1024 * 1024)
      const outcome = await this.importFromRemoteUrl(payload)
      if (outcome.ok && !payload.silent) {
        this.notifyImported(1, outcome.fileName || outcome.asset?.fileName || '网页素材')
      }
      sendJson(res, outcome.ok ? 200 : 400, outcome)
      return
    }

    if (req.method === 'POST' && pathname === '/api/import/dash') {
      this.lastPingAt = Date.now()
      const payload = await readJsonBody<DashImportPayload>(req, 2 * 1024 * 1024)
      const outcome = await this.importFromDashStreams(payload)
      if (outcome.ok && !payload.silent) {
        this.notifyImported(1, outcome.fileName || outcome.asset?.fileName || '网页视频')
      }
      sendJson(res, outcome.ok ? 200 : 400, outcome)
      return
    }

    if (req.method === 'POST' && pathname === '/api/import/notify-batch') {
      this.lastPingAt = Date.now()
      const payload = await readJsonBody<{ count?: number; label?: string }>(req, 64 * 1024)
      const count = Math.max(0, Math.round(Number(payload.count) || 0))
      if (count > 0) {
        this.notifyImported(count, payload.label || `${count} 个网页素材`)
      }
      sendJson(res, 200, { ok: true })
      return
    }

    if (req.method === 'POST' && pathname === '/api/import/batch') {
      this.lastPingAt = Date.now()
      const payload = await readJsonBody<{
        items: UrlImportPayload[]
        groupId?: number | null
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
        while (cursor < items.length) {
          const idx = cursor++
          const item = items[idx]
          const resItem = await this.importFromRemoteUrl({
            ...item,
            groupId: item.groupId !== undefined ? item.groupId : payload.groupId,
            pageTitle: item.pageTitle || payload.pageTitle,
            sourceUrl: item.sourceUrl || payload.sourceUrl
          })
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
        this.notifyImported(imported + duplicates, `${imported + duplicates} 个网页素材`)
      }

      sendJson(res, 200, {
        ok: imported > 0 || duplicates > 0,
        imported,
        duplicates,
        failed,
        assets
      })
      return
    }

    sendJson(res, 404, { ok: false, error: 'Not found' })
  }

  private notifyImported(count: number, label: string): void {
    this.lastImportAt = Date.now()
    this.sessionImportedCount += count
    this.onAssetsImportedCb?.({ count, label })
  }

  private resolveTargetGroupId(requested?: number | null): number | null {
    const candidate =
      requested !== undefined ? requested : (getAllSettings().webClipperDefaultGroupId ?? null)
    if (candidate == null) return null
    const g = getGroupById(candidate)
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
      note?: string
    }
  ): Promise<ClipImportOutcome> {
    try {
      const stat = await fsp.stat(tmpPath).catch(() => null)
      if (!stat || stat.size === 0) {
        throw new Error('采集到的文件为空')
      }

      const head = await readHeadBytes(tmpPath, 64)
      const detectedExt =
        detectExtFromMagicBytes(head) ||
        extFromMimeType(opts.mimeType) ||
        extFromUrl(opts.urlHint) ||
        (opts.rawFileName ? path.extname(opts.rawFileName).toLowerCase() : '') ||
        '.png'

      const safeExt = /^\.[a-z0-9]{2,5}$/i.test(detectedExt) ? detectedExt.toLowerCase() : '.png'

      const targetGroupId = this.resolveTargetGroupId(opts.groupId)
      const { destDir, rootId } = resolveImportDestination(targetGroupId)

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

      // Construct clean filename
      const rawParsed = opts.rawFileName ? path.parse(opts.rawFileName) : null
      const baseCandidate = sanitizeFileName(
        rawParsed?.name || opts.pageTitle?.slice(0, 48) || '',
        formatTimestampBase('WebClip')
      )
      const desiredName = `${baseCandidate}${safeExt}`
      const finalPath = makeUniquePath(destDir, desiredName)

      try {
        await fsp.rename(tmpPath, finalPath)
      } catch {
        // Cross-device move (e.g. C:\Temp → E:\MyFolder)
        await fsp.copyFile(tmpPath, finalPath)
        await fsp.unlink(tmpPath).catch(() => undefined)
      }

      await indexScanner.indexSingleFile(rootId, finalPath, fp)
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
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined)
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  private async handleUploadImport(req: http.IncomingMessage): Promise<{ outcome: ClipImportOutcome; silent: boolean }> {
    const contentType = (req.headers['content-type'] || '').toLowerCase()
    const tmpPath = path.join(os.tmpdir(), `pv_clip_up_${Date.now()}_${Math.random().toString(36).slice(2)}.tmp`)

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
      await fsp.writeFile(tmpPath, buf)
      const outcome = await this.commitTempFileToLibrary(tmpPath, {
        rawFileName: body.fileName,
        mimeType,
        sourceUrl: body.sourceUrl,
        pageTitle: body.pageTitle,
        groupId: body.groupId,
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

    let received = 0
    const writeStream = fs.createWriteStream(tmpPath)
    try {
      await new Promise<void>((resolve, reject) => {
        req.on('data', (chunk: Buffer) => {
          received += chunk.length
          if (received > MAX_UPLOAD_BYTES) {
            req.destroy(new Error('文件体积超过 500MB 限制'))
          }
        })
        req.on('error', reject)
        writeStream.on('error', reject)
        writeStream.on('finish', resolve)
        req.pipe(writeStream)
      })
    } catch (err) {
      writeStream.destroy()
      await fsp.unlink(tmpPath).catch(() => undefined)
      return { outcome: { ok: false, error: err instanceof Error ? err.message : '接收上传流失败' }, silent }
    }

    const outcome = await this.commitTempFileToLibrary(tmpPath, {
      rawFileName: meta.fileName,
      mimeType: meta.mimeType || contentType,
      sourceUrl: meta.sourceUrl,
      pageTitle: meta.pageTitle,
      groupId: meta.groupId,
      note: meta.note
    })
    return { outcome, silent }
  }

  private async downloadUrlToTemp(
    targetUrl: string,
    headers: { referer?: string; userAgent?: string; cookie?: string },
    tmpPath: string
  ): Promise<{ ok: boolean; mimeType?: string; error?: string }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)

    try {
      const reqHeaders: Record<string, string> = {
        'User-Agent': headers.userAgent || DEFAULT_USER_AGENT,
        Accept: '*/*'
      }
      if (headers.referer && /^https?:\/\//i.test(headers.referer)) {
        reqHeaders.Referer = headers.referer
      }
      if (headers.cookie) {
        reqHeaders.Cookie = headers.cookie
      }

      const resp = await net.fetch(targetUrl, {
        method: 'GET',
        headers: reqHeaders,
        redirect: 'follow',
        signal: controller.signal
      })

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
      let bytes = 0
      nodeStream.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > MAX_UPLOAD_BYTES) {
          controller.abort()
        }
      })

      await pipeline(nodeStream, fs.createWriteStream(tmpPath))
      return { ok: true, mimeType }
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined)
      return { ok: false, error: err instanceof Error ? err.message : '网络下载失败' }
    } finally {
      clearTimeout(timer)
    }
  }

  private async importFromRemoteUrl(payload: UrlImportPayload): Promise<ClipImportOutcome> {
    const rawUrl = (payload.url || '').trim()
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      return { ok: false, error: '无效的媒体链接' }
    }

    const isHls = Boolean(payload.isHls) || /\.m3u8(\?|$)/i.test(rawUrl)
    if (isHls) {
      const ff = await resolveFfmpeg()
      const ffmpegBin = ff.ffmpegPath
      if (!ff.available || !ffmpegBin) {
        return { ok: false, error: '抓取流媒体视频（m3u8）需要 FFmpeg，请在设置 → 媒体与缓存中配置 FFmpeg 路径' }
      }
      const tmpMp4 = path.join(os.tmpdir(), `pv_hls_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`)
      let ok = await runFfmpegHlsRemux(
        ffmpegBin,
        rawUrl,
        tmpMp4,
        { referer: payload.referer || payload.sourceUrl, userAgent: payload.userAgent, cookie: payload.cookie },
        false
      )
      if (!ok) {
        await fsp.unlink(tmpMp4).catch(() => undefined)
        ok = await runFfmpegHlsRemux(
          ffmpegBin,
          rawUrl,
          tmpMp4,
          { referer: payload.referer || payload.sourceUrl, userAgent: payload.userAgent, cookie: payload.cookie },
          true
        )
      }
      if (!ok || !fs.existsSync(tmpMp4)) {
        await fsp.unlink(tmpMp4).catch(() => undefined)
        return { ok: false, error: '流媒体视频合并失败（可能已加密或链接已过期）' }
      }
      return this.commitTempFileToLibrary(tmpMp4, {
        rawFileName: payload.fileName || `${formatTimestampBase('WebVideo')}.mp4`,
        mimeType: 'video/mp4',
        urlHint: rawUrl,
        sourceUrl: payload.sourceUrl || payload.referer,
        pageTitle: payload.pageTitle,
        groupId: payload.groupId,
        note: payload.note
      })
    }

    const tmpPath = path.join(os.tmpdir(), `pv_url_${Date.now()}_${Math.random().toString(36).slice(2)}.tmp`)
    const headers = {
      referer: payload.referer || payload.sourceUrl,
      userAgent: payload.userAgent,
      cookie: payload.cookie
    }

    // Try ordered candidate chain (e.g. Pixiv img-original .png -> .jpg -> master1200 -> rawUrl)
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
      dl = await this.downloadUrlToTemp(candidateUrl, headers, tmpPath)
      if (dl.ok) {
        usedUrl = candidateUrl
        break
      }
    }

    if (!dl.ok) {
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
      groupId: payload.groupId,
      note: payload.note
    })
  }

  private async importFromDashStreams(payload: DashImportPayload): Promise<ClipImportOutcome> {
    const videoUrl = (payload.videoUrl || '').trim()
    const audioUrl = (payload.audioUrl || '').trim()
    if (!videoUrl || !/^https?:\/\//i.test(videoUrl)) {
      return { ok: false, error: '无效的 DASH 视频流地址' }
    }

    const ff = await resolveFfmpeg()
    const ffmpegBin = ff.ffmpegPath
    if (!ff.available || !ffmpegBin) {
      return { ok: false, error: '合并 B站/DASH 音画分离视频需要 FFmpeg，请在设置 → 媒体与缓存中配置 FFmpeg 路径' }
    }

    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2)}`
    const tmpVideo = path.join(os.tmpdir(), `pv_dash_v_${stamp}.m4s`)
    const tmpAudio = audioUrl && /^https?:\/\//i.test(audioUrl) ? path.join(os.tmpdir(), `pv_dash_a_${stamp}.m4s`) : null
    const tmpOut = path.join(os.tmpdir(), `pv_dash_out_${stamp}.mp4`)

    const headers = {
      referer: payload.referer || payload.sourceUrl || 'https://www.bilibili.com/',
      userAgent: payload.userAgent,
      cookie: payload.cookie
    }

    try {
      const [vRes, aRes] = await Promise.all([
        this.downloadUrlToTemp(videoUrl, headers, tmpVideo),
        tmpAudio ? this.downloadUrlToTemp(audioUrl, headers, tmpAudio) : Promise.resolve({ ok: true })
      ])

      if (!vRes.ok) {
        return { ok: false, error: vRes.error || '下载视频流失败' }
      }
      const effectiveAudio = tmpAudio && aRes.ok ? tmpAudio : null
      const muxOk = await runFfmpegLocalDashMux(ffmpegBin, tmpVideo, effectiveAudio, tmpOut)
      if (!muxOk || !fs.existsSync(tmpOut)) {
        return { ok: false, error: 'FFmpeg 音画合并失败' }
      }

      const rawTitle = (payload.fileName || payload.pageTitle || '').trim()
      const baseName = sanitizeFileName(rawTitle.replace(/\.mp4$/i, ''), formatTimestampBase('BiliVideo'))
      return await this.commitTempFileToLibrary(tmpOut, {
        rawFileName: `${baseName}.mp4`,
        mimeType: 'video/mp4',
        urlHint: videoUrl,
        sourceUrl: payload.sourceUrl || payload.referer,
        pageTitle: payload.pageTitle,
        groupId: payload.groupId,
        note: payload.note
      })
    } finally {
      await fsp.unlink(tmpVideo).catch(() => undefined)
      if (tmpAudio) await fsp.unlink(tmpAudio).catch(() => undefined)
    }
  }
}

export const webClipperBridge = new WebClipperBridge()
