import fs from 'fs'
import fsp from 'fs/promises'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { clipboard } from 'electron'
import sharp from 'sharp'
import {
  getClipboardDir,
  getDb,
  getDefaultClipboardDir,
  getThumbCacheDir,
  setClipboardDir
} from '../db'
import {
  assignAssetsToGroups,
  createSourceRoot,
  getAssetById,
  getGroupById,
  listSourceRootPaths,
  shouldIncludeOtherFiles,
  updateSettings
} from '../db/repositories'
import { shouldGroupSyncToDisk } from './structuredGroupSync'
import { watcherManager } from './watcher'
import {
  classifyExtension,
  decodeTextBuffer,
  getMimeType,
  isPsdExt,
  isReadableTextExt,
  normalizeExt,
  stripThumbVersion
} from '@shared/mediaTypes'
import type {
  Asset,
  ClipboardImportResult,
  ClipboardInspectResult,
  ClipboardStats,
  ConflictResolution,
  ImportConflictItem,
  MoveThumbCacheResult
} from '@shared/types'
import { computeFingerprint } from './fingerprint'
import { extractAssetMetadata } from './metadata'
import { renderPsdToWebp } from './psd'
import { thumbnailQueue } from './thumbnailer'

const execFileAsync = promisify(execFile)
const CLIPBOARD_ROOT_ALIAS = '剪贴板导入'
const MAX_EXPANDED_FILES = 2000

const PS_GET_DROP_LIST_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Windows.Forms',
  '$list = [System.Windows.Forms.Clipboard]::GetFileDropList()',
  'if ($list -and $list.Count -gt 0) {',
  '  foreach ($item in $list) { Write-Output $item }',
  '}'
].join('; ')

const PS_GET_DROP_LIST_B64 = Buffer.from(PS_GET_DROP_LIST_SCRIPT, 'utf16le').toString('base64')

function formatTimestampName(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const ss = String(now.getSeconds()).padStart(2, '0')
  const ms = String(now.getMilliseconds()).padStart(3, '0')
  return `Clipboard_${y}-${m}-${d}_${hh}-${mm}-${ss}_${ms}.png`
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

function readSingleWindowsFileNameW(): string | null {
  if (process.platform !== 'win32') return null
  try {
    const raw = clipboard.readBuffer('FileNameW')
    if (!raw || raw.length < 4) return null
    const str = raw.toString('ucs2').replace(/\0+$/, '').trim()
    if (str && fs.existsSync(str)) {
      return str
    }
  } catch {
    // ignore
  }
  return null
}

function readUriListPaths(): string[] {
  try {
    const raw = clipboard.readBuffer('text/uri-list')
    if (!raw || raw.length === 0) return []
    const text = raw.toString('utf8')
    const paths: string[] = []
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || !trimmed.startsWith('file://')) continue
      try {
        const u = new URL(trimmed)
        let p = decodeURIComponent(u.pathname)
        if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(p)) {
          p = p.slice(1)
        }
        p = path.resolve(p)
        if (fs.existsSync(p)) paths.push(p)
      } catch {
        // ignore invalid URI
      }
    }
    return paths
  } catch {
    return []
  }
}

async function readAllCopiedPaths(): Promise<string[]> {
  if (process.platform === 'win32') {
    const formats = clipboard.availableFormats()
    const singleFileHint = readSingleWindowsFileNameW()
    const mightHaveFiles =
      Boolean(singleFileHint) ||
      formats.some((f) => /filename|uri-list|hdrop|shell/i.test(f))

    if (mightHaveFiles) {
      try {
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', PS_GET_DROP_LIST_B64],
          { timeout: 5000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
        )
        const lines = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0 && fs.existsSync(s))
        if (lines.length > 0) {
          return Array.from(new Set(lines.map((p) => path.resolve(p))))
        }
      } catch {
        // Fallback below
      }
    }

    const uriPaths = readUriListPaths()
    if (uriPaths.length > 0) return uriPaths
    if (singleFileHint) return [path.resolve(singleFileHint)]
    return []
  }

  return readUriListPaths()
}

async function expandToRegularFiles(
  inputPaths: string[],
  includeOtherFiles: boolean
): Promise<{ files: Array<{ filePath: string; size: number; modifiedAt: number }>; ignoredOtherCount: number }> {
  const results: Array<{ filePath: string; size: number; modifiedAt: number }> = []
  const seen = new Set<string>()
  let ignoredOtherCount = 0

  const walk = async (target: string): Promise<void> => {
    if (results.length >= MAX_EXPANDED_FILES) return
    let stat: fs.Stats
    try {
      stat = await fsp.stat(target)
    } catch {
      return
    }
    if (stat.isFile()) {
      const resolved = path.resolve(target)
      const key = resolved.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        if (!includeOtherFiles && classifyExtension(path.extname(resolved)) === 'other') {
          ignoredOtherCount++
          return
        }
        results.push({ filePath: resolved, size: stat.size, modifiedAt: Math.floor(stat.mtimeMs) })
      }
    } else if (stat.isDirectory()) {
      let entries: fs.Dirent[]
      try {
        entries = await fsp.readdir(target, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (results.length >= MAX_EXPANDED_FILES) break
        await walk(path.join(target, e.name))
      }
    }
  }

  for (const p of inputPaths) {
    if (results.length >= MAX_EXPANDED_FILES) break
    await walk(p)
  }

  return { files: results, ignoredOtherCount }
}

function isPathWithinRoot(filePath: string, rootDir: string): boolean {
  const f = path.resolve(filePath).toLowerCase()
  const r = path.resolve(rootDir).toLowerCase()
  if (f === r) return true
  const prefix = r.endsWith(path.sep) ? r : r + path.sep
  return f.startsWith(prefix)
}

function findContainingIndexedRoot(
  filePath: string,
  clipDir: string,
  rootPaths?: Array<{ id: number; path: string }>
): { rootId: number; isClipDir: boolean } | null {
  const resolved = path.resolve(filePath)
  const resolvedClip = path.resolve(clipDir)
  if (isPathWithinRoot(resolved, resolvedClip)) {
    return { rootId: 0, isClipDir: true }
  }
  const roots = rootPaths ?? listSourceRootPaths()
  let bestMatch: { rootId: number; len: number } | null = null
  for (const r of roots) {
    const rp = path.resolve(r.path)
    if (rp.toLowerCase() === resolvedClip.toLowerCase()) continue
    if (isPathWithinRoot(resolved, rp)) {
      if (!bestMatch || rp.length > bestMatch.len) {
        bestMatch = { rootId: r.id, len: rp.length }
      }
    }
  }
  return bestMatch ? { rootId: bestMatch.rootId, isClipDir: false } : null
}

/**
 * Strictly checks conflicts ONLY inside the managed `clipDir` import folder.
 * Never matches same-named files across other indexed drives/folders so "Replace"
 * can never overwrite user originals outside `clipDir`.
 */
function findConflictingAsset(fileName: string, clipDir: string, includeOtherFiles: boolean): Asset | null {
  const db = getDb()
  const otherGuard = includeOtherFiles ? '' : ` AND media_type != 'other'`
  const exactInClip = path.join(clipDir, fileName)
  const inClipRow = db
    .prepare(
      `SELECT id FROM assets WHERE status IN ('active', 'hidden')${otherGuard} AND lower(file_path) = lower(?) LIMIT 1`
    )
    .get(exactInClip) as { id: number } | undefined
  if (inClipRow) {
    return getAssetById(Number(inClipRow.id))
  }
  return null
}

async function generateQuickPreviewForIncoming(
  filePath: string,
  ext: string
): Promise<{ thumbDataUrl: string | null; width: number | null; height: number | null; textSnippet: string | null }> {
  const mediaType = classifyExtension(ext)

  if (mediaType === 'image') {
    if (isPsdExt(ext)) {
      const tmpOut = path.join(os.tmpdir(), `pv_conflict_${Date.now()}_${Math.random().toString(36).slice(2)}.webp`)
      try {
        const res = await renderPsdToWebp(filePath, tmpOut, 260, 260, 78)
        if (res.ok && fs.existsSync(tmpOut)) {
          const buf = await fsp.readFile(tmpOut)
          return {
            thumbDataUrl: `data:image/webp;base64,${buf.toString('base64')}`,
            width: res.width,
            height: res.height,
            textSnippet: null
          }
        }
      } catch {
        // ignore
      } finally {
        await fsp.unlink(tmpOut).catch(() => undefined)
      }
      return { thumbDataUrl: null, width: null, height: null, textSnippet: null }
    }

    try {
      const img = sharp(filePath, { failOn: 'none', pages: 1 })
      const meta = await img.metadata()
      let width = meta.width ?? null
      let height = meta.height ?? null
      if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 && width && height) {
        ;[width, height] = [height, width]
      }
      const webpBuf = await img
        .rotate()
        .resize({ width: 260, height: 260, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer()
      return {
        thumbDataUrl: `data:image/webp;base64,${webpBuf.toString('base64')}`,
        width,
        height,
        textSnippet: null
      }
    } catch {
      return { thumbDataUrl: null, width: null, height: null, textSnippet: null }
    }
  }

  if (mediaType === 'audio') {
    try {
      const { parseFile: parseAudioFile } = await import('music-metadata')
      const meta = await parseAudioFile(filePath, { duration: false, skipCovers: false })
      const pic = meta.common.picture?.[0]
      if (pic?.data?.length) {
        const webpBuf = await sharp(Buffer.from(pic.data))
          .resize({ width: 220, height: 220, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 78 })
          .toBuffer()
        return {
          thumbDataUrl: `data:image/webp;base64,${webpBuf.toString('base64')}`,
          width: null,
          height: null,
          textSnippet: null
        }
      }
    } catch {
      // ignore
    }
  }

  if (mediaType === 'text' && isReadableTextExt(ext)) {
    let handle: fsp.FileHandle | null = null
    try {
      const st = await fsp.stat(filePath)
      handle = await fsp.open(filePath, 'r')
      const buf = Buffer.alloc(1024)
      const { bytesRead } = await handle.read(buf, 0, 1024, 0)
      const snippet = decodeTextBuffer(buf.subarray(0, bytesRead), st.size > bytesRead)
        .replace(/\0/g, '')
        .slice(0, 320)
      return { thumbDataUrl: null, width: null, height: null, textSnippet: snippet }
    } catch {
      // ignore
    } finally {
      if (handle) await handle.close().catch(() => undefined)
    }
  }

  return { thumbDataUrl: null, width: null, height: null, textSnippet: null }
}

function ensureClipboardSourceRoot(): number {
  const dir = path.resolve(getClipboardDir())
  fs.mkdirSync(dir, { recursive: true })
  const root = createSourceRoot(dir, CLIPBOARD_ROOT_ALIAS)
  return root.id
}

export function resolveImportDestination(targetGroupId?: number | null): {
  destDir: string
  rootId: number
  isCustomGroupDir: boolean
} {
  if (targetGroupId != null) {
    const group = getGroupById(targetGroupId)
    if (group && shouldGroupSyncToDisk(group) && group.sourceRootId != null && group.linkedDirPath) {
      const resolved = path.resolve(group.linkedDirPath)
      fs.mkdirSync(resolved, { recursive: true })
      return {
        destDir: resolved,
        rootId: group.sourceRootId,
        isCustomGroupDir: true
      }
    }
  }
  const clipDir = path.resolve(getClipboardDir())
  fs.mkdirSync(clipDir, { recursive: true })
  return {
    destDir: clipDir,
    rootId: ensureClipboardSourceRoot(),
    isCustomGroupDir: false
  }
}

async function indexImportedFile(
  rootId: number,
  destPath: string,
  targetGroupId?: number | null
): Promise<Asset | null> {
  const stat = await fsp.stat(destPath)
  const fileName = path.basename(destPath)
  const ext = normalizeExt(path.extname(fileName))
  const mediaType = classifyExtension(ext)
  const mimeType = getMimeType(ext)
  const fp = await computeFingerprint(destPath, stat.size)
  const meta = await extractAssetMetadata(destPath, ext, mediaType)
  const now = Date.now()

  const db = getDb()
  const res = db
    .prepare(
      `INSERT INTO assets (
        root_id, file_path, file_name, ext, media_type, mime_type,
        file_size, created_at, modified_at, fingerprint,
        width, height, duration, extra_meta, note, thumb_path, text_snippet, status, indexed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', NULL, ?, 'active', ?)`
    )
    .run(
      rootId,
      destPath,
      fileName,
      ext,
      mediaType,
      mimeType,
      stat.size,
      Math.floor(stat.birthtimeMs || stat.ctimeMs),
      Math.floor(stat.mtimeMs),
      fp,
      meta.width,
      meta.height,
      meta.duration,
      meta.extraMeta ? JSON.stringify(meta.extraMeta) : null,
      meta.textSnippet,
      now
    )

  const newId = Number(res.lastInsertRowid)
  if (targetGroupId != null) {
    assignAssetsToGroups([newId], [targetGroupId])
  }

  thumbnailQueue.enqueue({
    assetId: newId,
    filePath: destPath,
    ext,
    mediaType,
    duration: meta.duration
  })

  return getAssetById(newId)
}

async function replaceExistingAssetFile(
  existing: Asset,
  srcPath: string,
  targetGroupId?: number | null
): Promise<Asset | null> {
  const sameDiskFile = path.resolve(srcPath).toLowerCase() === path.resolve(existing.filePath).toLowerCase()

  if (!sameDiskFile) {
    fs.mkdirSync(path.dirname(existing.filePath), { recursive: true })
    await fsp.copyFile(srcPath, existing.filePath)
    const srcStat = await fsp.stat(srcPath)
    await fsp.utimes(existing.filePath, srcStat.atime, srcStat.mtime).catch(() => undefined)
  }

  // Delete stale cached thumb so a fresh one is generated immediately
  const cleanOldThumb = stripThumbVersion(existing.thumbPath)
  if (cleanOldThumb) {
    const oldThumb = path.join(getThumbCacheDir(), cleanOldThumb)
    await fsp.unlink(oldThumb).catch(() => undefined)
  }

  const stat = await fsp.stat(existing.filePath)
  const ext = normalizeExt(path.extname(existing.filePath))
  const mediaType = classifyExtension(ext)
  const mimeType = getMimeType(ext)
  const fp = await computeFingerprint(existing.filePath, stat.size)
  const meta = await extractAssetMetadata(existing.filePath, ext, mediaType)

  const db = getDb()
  db.prepare(
    `UPDATE assets
     SET file_size = ?, modified_at = ?, fingerprint = ?, media_type = ?, mime_type = ?,
         width = ?, height = ?, duration = ?, extra_meta = ?, text_snippet = ?,
         thumb_path = NULL, status = 'active', indexed_at = ?
     WHERE id = ?`
  ).run(
    stat.size,
    Math.floor(stat.mtimeMs),
    fp,
    mediaType,
    mimeType,
    meta.width,
    meta.height,
    meta.duration,
    meta.extraMeta ? JSON.stringify(meta.extraMeta) : null,
    meta.textSnippet,
    Date.now(),
    existing.id
  )

  if (targetGroupId != null) {
    assignAssetsToGroups([existing.id], [targetGroupId])
  }

  thumbnailQueue.enqueue({
    assetId: existing.id,
    filePath: existing.filePath,
    ext,
    mediaType,
    duration: meta.duration
  })

  return getAssetById(existing.id)
}

/**
 * Inspects an arbitrary list of local file/folder paths (used by both Drag-and-Drop and Clipboard files).
 * Detects filename conflicts against existing assets and builds quick preview thumbnails for side-by-side comparison.
 */
export async function inspectImportPaths(
  inputPaths: string[],
  targetGroupId?: number | null
): Promise<ClipboardInspectResult> {
  if (!inputPaths || inputPaths.length === 0) {
    return {
      hasContent: false,
      kind: 'empty',
      fileCount: 0,
      totalBytes: 0,
      conflicts: [],
      reason: '没有可导入的有效文件'
    }
  }

  const includeOther = shouldIncludeOtherFiles()
  const { files, ignoredOtherCount } = await expandToRegularFiles(inputPaths, includeOther)
  if (files.length === 0) {
    return {
      hasContent: false,
      kind: 'empty',
      fileCount: 0,
      totalBytes: 0,
      conflicts: [],
      reason:
        ignoredOtherCount > 0
          ? `已开启「排除非可识别文件」，已自动过滤 ${ignoredOtherCount} 个非可识别文件`
          : '所选内容中没有可导入的文件'
    }
  }

  const { destDir, isCustomGroupDir } = resolveImportDestination(targetGroupId)
  const rootPaths = isCustomGroupDir ? [] : listSourceRootPaths()
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
  const conflicts: ImportConflictItem[] = []
  const seenConflictNames = new Set<string>()

  for (const f of files) {
    // If importing into default clipboard dir, files already in any mounted root link zero-copy;
    // if importing into a selected physical custom/synced folder, only skip if already in that exact destDir.
    if (isCustomGroupDir) {
      if (path.dirname(path.resolve(f.filePath)).toLowerCase() === destDir.toLowerCase()) {
        continue
      }
    } else if (findContainingIndexedRoot(f.filePath, destDir, rootPaths)) {
      continue
    }

    const fileName = path.basename(f.filePath)
    const lowerName = fileName.toLowerCase()
    if (seenConflictNames.has(lowerName)) {
      // Subsequent duplicate filenames within the same incoming batch will auto-number via makeUniquePath
      continue
    }

    const existing = findConflictingAsset(fileName, destDir, includeOther)
    if (existing) {
      seenConflictNames.add(lowerName)
      const ext = normalizeExt(path.extname(fileName))
      const quick = await generateQuickPreviewForIncoming(f.filePath, ext)
      conflicts.push({
        incomingPath: f.filePath,
        fileName,
        incomingSize: f.size,
        incomingModifiedAt: f.modifiedAt,
        incomingWidth: quick.width,
        incomingHeight: quick.height,
        incomingMediaType: classifyExtension(ext),
        incomingExt: ext,
        incomingThumbDataUrl: quick.thumbDataUrl,
        incomingTextSnippet: quick.textSnippet,
        existingAsset: existing
      })
    }
  }

  return {
    hasContent: true,
    kind: 'files',
    fileCount: files.length,
    totalBytes,
    filePaths: files.map((f) => f.filePath),
    conflicts
  }
}

/**
 * Inspects the OS clipboard without writing any files yet.
 */
export async function inspectClipboard(targetGroupId?: number | null): Promise<ClipboardInspectResult> {
  const rawPaths = await readAllCopiedPaths()
  if (rawPaths.length > 0) {
    return inspectImportPaths(rawPaths, targetGroupId)
  }

  const nativeImg = clipboard.readImage()
  if (nativeImg && !nativeImg.isEmpty()) {
    const pngBuf = nativeImg.toPNG()
    if (pngBuf && pngBuf.length > 0) {
      return {
        hasContent: true,
        kind: 'image',
        fileCount: 1,
        totalBytes: pngBuf.length,
        conflicts: []
      }
    }
  }

  return {
    hasContent: false,
    kind: 'empty',
    fileCount: 0,
    totalBytes: 0,
    conflicts: [],
    reason: '剪贴板中没有可导入的图片或文件'
  }
}

/**
 * Commits file or bitmap import with per-file conflict resolution ('replace' | 'skip' | 'keep_both').
 */
export async function commitClipboardImport(opts: {
  targetGroupId?: number | null
  filePaths?: string[]
  resolutions?: Record<string, ConflictResolution>
}): Promise<ClipboardImportResult> {
  const { destDir, rootId, isCustomGroupDir } = resolveImportDestination(opts.targetGroupId)
  return watcherManager.withSuppressedRoots([rootId], async () => {
    const resultAssets: Asset[] = []
    let importedCount = 0
    let replacedCount = 0
    let skippedCount = 0

    const includeOther = shouldIncludeOtherFiles()
    const db = getDb()

    if (Array.isArray(opts.filePaths) && opts.filePaths.length > 0) {
      const rootPaths = isCustomGroupDir ? [] : listSourceRootPaths()
      const replacedNamesInBatch = new Set<string>()

      for (const srcPath of opts.filePaths) {
        try {
          const resolvedSrc = path.resolve(srcPath)
          if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isFile()) {
            skippedCount++
            continue
          }

          const ext = normalizeExt(path.extname(resolvedSrc))
          if (!includeOther && classifyExtension(ext) === 'other') {
            skippedCount++
            continue
          }

          const alreadyInDestDir = path.dirname(resolvedSrc).toLowerCase() === destDir.toLowerCase()
          const indexedRootHit = isCustomGroupDir
            ? alreadyInDestDir
              ? { rootId, isClipDir: false }
              : null
            : findContainingIndexedRoot(resolvedSrc, destDir, rootPaths)

          if (indexedRootHit) {
            const existingRow = db
              .prepare(`SELECT id, status FROM assets WHERE lower(file_path) = lower(?) LIMIT 1`)
              .get(resolvedSrc) as { id: number; status: string } | undefined
            if (existingRow) {
              const eid = Number(existingRow.id)
              if (existingRow.status === 'missing') {
                db.prepare(`UPDATE assets SET status = 'active' WHERE id = ?`).run(eid)
              }
              if (opts.targetGroupId != null) {
                assignAssetsToGroups([eid], [opts.targetGroupId])
              }
              const loaded = getAssetById(eid)
              if (loaded) {
                resultAssets.push(loaded)
                importedCount++
              }
            } else {
              const ownerRootId = indexedRootHit.isClipDir ? rootId : indexedRootHit.rootId
              const indexed = await indexImportedFile(ownerRootId, resolvedSrc, opts.targetGroupId)
              if (indexed) {
                resultAssets.push(indexed)
                importedCount++
              }
            }
            continue
          }

          const fileName = path.basename(resolvedSrc)
          const lowerName = fileName.toLowerCase()
          const existing = !replacedNamesInBatch.has(lowerName)
            ? findConflictingAsset(fileName, destDir, includeOther)
            : null
          const resolution =
            opts.resolutions?.[resolvedSrc.toLowerCase()] ?? opts.resolutions?.[srcPath.toLowerCase()]

          if (existing && resolution === 'skip') {
            skippedCount++
            continue
          }

          if (existing && resolution === 'replace') {
            replacedNamesInBatch.add(lowerName)
            const updated = await replaceExistingAssetFile(existing, resolvedSrc, opts.targetGroupId)
            if (updated) {
              resultAssets.push(updated)
              replacedCount++
            }
            continue
          }

          // Default, 'keep_both', or intra-batch duplicate filename: copy to unique non-colliding path in destDir
          const destPath = makeUniquePath(destDir, fileName)
          await fsp.copyFile(resolvedSrc, destPath)
          const srcStat = await fsp.stat(resolvedSrc)
          await fsp.utimes(destPath, srcStat.atime, srcStat.mtime).catch(() => undefined)
          const asset = await indexImportedFile(rootId, destPath, opts.targetGroupId)
          if (asset) {
            resultAssets.push(asset)
            importedCount++
          }
        } catch {
          skippedCount++
        }
      }

      if (resultAssets.length === 0 && skippedCount === 0) {
        return {
          ok: false,
          assets: [],
          importedCount: 0,
          replacedCount: 0,
          skippedCount,
          reason: '没有成功导入任何文件'
        }
      }

      return {
        ok: true,
        assets: resultAssets,
        importedCount,
        replacedCount,
        skippedCount
      }
    }

    // Direct bitmap image import
    const nativeImg = clipboard.readImage()
    if (!nativeImg || nativeImg.isEmpty()) {
      return {
        ok: false,
        assets: [],
        importedCount: 0,
        replacedCount: 0,
        skippedCount: 0,
        reason: '剪贴板中没有可导入的图片'
      }
    }

    const pngBuf = nativeImg.toPNG()
    if (!pngBuf || pngBuf.length === 0) {
      return {
        ok: false,
        assets: [],
        importedCount: 0,
        replacedCount: 0,
        skippedCount: 0,
        reason: '无法解码剪贴板图片数据'
      }
    }

    const destPath = makeUniquePath(destDir, formatTimestampName())
    await fsp.writeFile(destPath, pngBuf)
    const asset = await indexImportedFile(rootId, destPath, opts.targetGroupId)
    if (asset) {
      resultAssets.push(asset)
      importedCount = 1
    }

    return {
      ok: resultAssets.length > 0,
      assets: resultAssets,
      importedCount,
      replacedCount: 0,
      skippedCount: 0
    }
  }, 3000)
}

export async function getClipboardStats(): Promise<ClipboardStats> {
  const dir = path.resolve(getClipboardDir())
  const defaultDir = path.resolve(getDefaultClipboardDir())
  let fileCount = 0
  let totalBytes = 0

  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true })
    for (const e of entries) {
      if (!e.isFile()) continue
      try {
        const st = await fsp.stat(path.join(dir, e.name))
        fileCount++
        totalBytes += st.size
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }

  return {
    dir,
    isCustom: dir.toLowerCase() !== defaultDir.toLowerCase(),
    fileCount,
    totalBytes
  }
}

export async function migrateClipboardDir(targetDir: string, isResetToDefault = false): Promise<MoveThumbCacheResult> {
  const oldDir = path.resolve(getClipboardDir())
  const newDir = path.resolve(isResetToDefault ? getDefaultClipboardDir() : targetDir)
  fs.mkdirSync(newDir, { recursive: true })

  const db = getDb()
  const existingOldRoot = db.prepare('SELECT id FROM source_roots WHERE lower(path) = lower(?)').get(oldDir) as
    | { id: number }
    | undefined
  const existingNewRoot = db.prepare('SELECT id FROM source_roots WHERE lower(path) = lower(?)').get(newDir) as
    | { id: number }
    | undefined

  const suppressIds: number[] = []
  if (existingOldRoot) suppressIds.push(Number(existingOldRoot.id))
  if (existingNewRoot) suppressIds.push(Number(existingNewRoot.id))

  return watcherManager.withSuppressedRoots(suppressIds, async () => {
    let movedCount = 0
    let failedCount = 0
    const movedMap = new Map<string, string>()

    if (oldDir.toLowerCase() !== newDir.toLowerCase() && fs.existsSync(oldDir)) {
      const entries = await fsp.readdir(oldDir, { withFileTypes: true }).catch(() => [] as fs.Dirent[])
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const src = path.join(oldDir, entry.name)
        const dst = makeUniquePath(newDir, entry.name)
        try {
          await fsp.copyFile(src, dst)
          const srcStat = await fsp.stat(src)
          const dstStat = await fsp.stat(dst)
          if (dstStat.size === srcStat.size) {
            await fsp.utimes(dst, srcStat.atime, srcStat.mtime).catch(() => undefined)
            await fsp.unlink(src).catch(() => undefined)
            movedMap.set(src.toLowerCase(), dst)
            movedCount++
          } else {
            await fsp.unlink(dst).catch(() => undefined)
            failedCount++
          }
        } catch {
          await fsp.unlink(dst).catch(() => undefined)
          failedCount++
        }
      }
    }

    db.exec('BEGIN')
    try {
      let targetRootId: number | null = existingNewRoot ? Number(existingNewRoot.id) : null
      if (existingOldRoot) {
        if (targetRootId && targetRootId !== Number(existingOldRoot.id)) {
          db.prepare('UPDATE assets SET root_id = ? WHERE root_id = ?').run(targetRootId, existingOldRoot.id)
          db.prepare('DELETE FROM source_roots WHERE id = ?').run(existingOldRoot.id)
        } else {
          db.prepare('UPDATE source_roots SET path = ? WHERE id = ?').run(newDir, existingOldRoot.id)
          targetRootId = Number(existingOldRoot.id)
        }
      }

      if (movedMap.size > 0) {
        const updateAssetPath = db.prepare('UPDATE assets SET file_path = ?, file_name = ? WHERE lower(file_path) = ?')
        for (const [oldLower, newAbs] of movedMap.entries()) {
          updateAssetPath.run(newAbs, path.basename(newAbs), oldLower)
        }
      }

      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }

    setClipboardDir(isResetToDefault ? '' : newDir)
    updateSettings({ clipboardDir: isResetToDefault ? '' : newDir })

    return { oldDir, newDir, movedCount, failedCount }
  }, 3000)
}
