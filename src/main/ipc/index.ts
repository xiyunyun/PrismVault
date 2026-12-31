import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { spawn } from 'child_process'
import { BrowserWindow, clipboard, dialog, ipcMain, nativeImage, screen, shell } from 'electron'
import sharp from 'sharp'
import {
  ensureThumbSubdirs,
  getCadThumbCacheDir,
  getClipboardDir,
  getDb,
  getDbPath,
  getDefaultThumbCacheDir,
  getModelThumbCacheDir,
  getThumbCacheDir,
  setThumbCacheDir,
  THUMB_SUBDIRS
} from '../db'
import {
  batchAppendNote,
  batchClearNotes,
  clearRecentlyViewed,
  convertSourceRootToGroups,
  createSourceRoot,
  DEFAULT_SETTINGS,
  deleteAssetsByIds,
  deleteSourceRoot,
  findDuplicateAssetGroups,
  findOverlappingSourceRoot,
  getAllSettings,
  getAssetById,
  getAssetByPath,
  getAssetsBriefByIds,
  getAssetFilePathsByRootId,
  getAssetsMissingThumbs,
  getAssetThumbRefsByRootId,
  getGroupPreviewThumbs,
  getLibraryStats,
  getMissing3DModelThumbs,
  getMissingPdfThumbs,
  getMissingAssetIds,
  getSourceRootById,
  listGroupTree,
  listSourceRoots,
  markAssetsViewed,
  mergeAssetExtraMeta,
  mergeDuplicateMetadata,
  queryAssets,
  removeMissingAssets,
  restoreAllHiddenAssets,
  setAssetsFavorite,
  setAssetsStatus,
  unassignAssetsFromGroups,
  updateAssetDominantColors,
  updateAssetNote,
  updateAssetThumbAndDims,
  updateSettings,
  updateSourceRoot
} from '../db/repositories'
import { indexScanner } from '../indexer/scanner'
import { computeFullFileSha256, FULL_HASH_THRESHOLD_BYTES } from '../indexer/fingerprint'
import { thumbnailQueue } from '../indexer/thumbnailer'
import { extractDominantColors } from '../indexer/colorExtractor'
import { watcherManager } from '../indexer/watcher'
import { probeVideo, resolveFfmpeg } from '../indexer/ffmpeg'
import { parseCadForPreview } from '../indexer/cad'
import { renderPsdToPngBuffer } from '../indexer/psd'
import { decodeTextBuffer, isCadExt, isHdriExt, isHeicExt, isPdfLikeExt, isPsdExt, isRawImageExt, isTgaExt, stripThumbVersion } from '@shared/mediaTypes'
import { buildAiSearchSnippet, extractAiGenerationMeta, readRawAiWorkflowText } from '../indexer/aiMeta'
import { extractExifMeta } from '../indexer/rawExif'
import { listArchiveEntries, readOfficeDocument } from '../indexer/zipArchive'
import { decodeHdrToRgba, decodeTgaToRgba } from '../indexer/textureDecoder'
import { exportGroupAssets, sanitizeExportSegment } from '../indexer/groupExporter'
import { exportVideoAudio, exportVideoClip, saveVideoFrameAsImage } from '../indexer/videoTools'
import {
  commitClipboardImport,
  getClipboardStats,
  inspectClipboard,
  inspectImportPaths,
  migrateClipboardDir
} from '../indexer/clipboardImport'
import { inspectEagleLibrary, migrateFromEagle } from '../indexer/eagleMigrator'
import {
  convertImageAssets,
  cropImageAsset,
  indexSavedCollageIfInsideRoot,
  resizeImageAssets,
  rotateImageAsset
} from '../indexer/imageConverter'
import { batchRenameAssets } from '../indexer/batchRenamer'
import {
  assignAssetsToGroupsWithDiskSync,
  convertVirtualGroupToPhysical,
  createGroupWithDiskSync,
  deleteGroupWithDiskSync,
  reorderGroupWithDiskSync,
  resolveCustomPhysicalBaseDir,
  updateGroupWithDiskSync
} from '../indexer/structuredGroupSync'
import {
  getQuickSearchShortcutStatus,
  hideQuickSearchWindow,
  openAssetInMainWindow,
  openPinRefWindow,
  resolveEffectiveBackdropStyle,
  showAndFocusMainWindow,
  syncAutoLaunch,
  syncQuickSearchShortcut,
  syncTrayPresence,
  syncWindowAppearance
} from '../index'
import { invalidateMediaProtocolCache, resolveSafeThumbPath } from '../protocol'
import { cloudUpdater, getAppInfo } from '../updater'
import { getBrowserExtensionDir, webClipperBridge } from '../bridge/webClipperServer'
import { trashItemsBatch } from '../utils/batchTrash'
import type {
  AppSettings,
  AssetExtraMeta,
  AssetQueryFilter,
  AssetStatus,
  BatchRenameItem,
  CacheStats,
  GroupExportOptions,
  ImageConvertOptions,
  ImageCropOptions,
  ImageResizeOptions,
  ImageRotateSaveOptions,
  CollageSaveRequest,
  VideoAudioExportOptions,
  VideoAudioFormat,
  VideoClipExportOptions,
  MoveThumbCacheResult,
  TextContentResult
} from '@shared/types'

const MAX_TEXT_READ_BYTES = 512 * 1024 // 512KB
const THUMB_FILE_PATTERN = /^(?:preview_)?\d+(?:_\d+)?\.webp$/i
const ALLOWED_SETTING_KEYS = new Set(Object.keys(DEFAULT_SETTINGS))

async function migrateThumbCacheFiles(oldDir: string, newDir: string): Promise<MoveThumbCacheResult> {
  const resolvedOld = path.resolve(oldDir)
  const resolvedNew = path.resolve(newDir)
  const oldLower = resolvedOld.toLowerCase()
  const newLower = resolvedNew.toLowerCase()
  const oldPrefix = oldLower.endsWith(path.sep) ? oldLower : oldLower + path.sep
  const newPrefix = newLower.endsWith(path.sep) ? newLower : newLower + path.sep
  if (oldLower !== newLower && (newLower.startsWith(oldPrefix) || oldLower.startsWith(newPrefix))) {
    throw new Error('不能将缩略图缓存目录移动到当前目录的子目录或父目录中，请选择其他独立目录')
  }
  ensureThumbSubdirs(resolvedNew)

  let movedCount = 0
  let failedCount = 0

  if (oldLower !== newLower && fs.existsSync(resolvedOld)) {
    const tasks: Array<{ src: string; dst: string }> = []
    const subPaths = ['', ...THUMB_SUBDIRS]
    for (const sub of subPaths) {
      const srcDir = sub ? path.join(resolvedOld, sub) : resolvedOld
      const dstDir = sub ? path.join(resolvedNew, sub) : resolvedNew
      if (!fs.existsSync(srcDir)) continue
      fs.mkdirSync(dstDir, { recursive: true })
      const entries = await fsp.readdir(srcDir).catch(() => [] as string[])
      for (const name of entries) {
        if (!THUMB_FILE_PATTERN.test(name)) continue
        tasks.push({ src: path.join(srcDir, name), dst: path.join(dstDir, name) })
      }
    }

    const MIGRATE_CONCURRENCY = 16
    let cursor = 0
    const worker = async () => {
      while (cursor < tasks.length) {
        const idx = cursor++
        const { src, dst } = tasks[idx]
        try {
          // Cross-drive safe move: copy first, then unlink old file
          await fsp.copyFile(src, dst)
          await fsp.unlink(src).catch(() => undefined)
          movedCount++
        } catch {
          failedCount++
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(MIGRATE_CONCURRENCY, Math.max(1, tasks.length)) }, () => worker())
    )
  }

  return {
    oldDir: resolvedOld,
    newDir: resolvedNew,
    movedCount,
    failedCount
  }
}

function broadcast(channel: string, payload?: unknown, opts?: { invalidateProtocol?: boolean }): void {
  if (opts?.invalidateProtocol) {
    invalidateMediaProtocolCache()
  }
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

function makeFriendlyAlias(dirPath: string): string {
  const normalized = path.resolve(dirPath)
  const base = path.basename(normalized)
  const root = path.parse(normalized).root.replace(/[\\/]+$/, '')
  if (!base) return root || normalized
  return root ? `${base} (${root})` : base
}

function assertNonOverlappingUserRoot(dirPath: string): void {
  const overlap = findOverlappingSourceRoot(dirPath, getClipboardDir())
  if (!overlap || overlap.kind === 'exact') return
  if (overlap.kind === 'inside_existing') {
    throw new Error(`该文件夹已包含在现有索引文件夹「${overlap.existing.alias}」内，无需重复添加`)
  }
  throw new Error(
    `该文件夹包含已添加的子文件夹「${overlap.existing.alias}」，请先移除该子文件夹再添加上级文件夹`
  )
}

async function cleanupThumbsForRefs(refs: Array<{ id: number; thumbPath: string | null }>): Promise<number> {
  if (refs.length === 0) return 0
  const cacheRoot = path.resolve(getThumbCacheDir())
  const cacheRootLowerPrefix = cacheRoot.toLowerCase() + path.sep
  const idSet = new Set<number>()
  const candidateRelPaths = new Set<string>()

  for (const ref of refs) {
    idSet.add(ref.id)
    const cleanRef = stripThumbVersion(ref.thumbPath)
    if (cleanRef) {
      candidateRelPaths.add(cleanRef.replace(/\\/g, '/').replace(/^\/+/, ''))
    }
    candidateRelPaths.add(`${ref.id}.webp`)
    candidateRelPaths.add(`models/${ref.id}.webp`)
    candidateRelPaths.add(`cad/${ref.id}.webp`)
  }

  const unlinkTargets: string[] = []
  for (const rel of candidateRelPaths) {
    const candidate = path.resolve(cacheRoot, rel)
    if (!candidate.toLowerCase().startsWith(cacheRootLowerPrefix)) continue
    unlinkTargets.push(candidate)
  }

  let removedCount = 0
  let cursor = 0
  const UNLINK_CONCURRENCY = 32
  const unlinkWorker = async () => {
    while (cursor < unlinkTargets.length) {
      const idx = cursor++
      try {
        await fsp.unlink(unlinkTargets[idx])
        removedCount++
      } catch {
        // ignore missing
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(UNLINK_CONCURRENCY, Math.max(1, unlinkTargets.length)) }, () => unlinkWorker())
  )

  // Remove any high-res transcoded PSD/TIFF preview caches (preview_<assetId>_<mtime>.webp)
  try {
    const rootFiles = await fsp.readdir(cacheRoot)
    const previewTargets: string[] = []
    for (const f of rootFiles) {
      const m = /^preview_(\d+)_\d+\.webp$/i.exec(f)
      if (m && idSet.has(Number(m[1]))) {
        previewTargets.push(path.join(cacheRoot, f))
      }
    }
    if (previewTargets.length > 0) {
      let pCursor = 0
      const pWorker = async () => {
        while (pCursor < previewTargets.length) {
          const idx = pCursor++
          try {
            await fsp.unlink(previewTargets[idx])
            removedCount++
          } catch {
            // ignore
          }
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(UNLINK_CONCURRENCY, previewTargets.length) }, () => pWorker())
      )
    }
  } catch {
    // ignore
  }

  return removedCount
}

async function cleanupThumbsForAssetIds(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0
  const db = getDb()
  const refs: Array<{ id: number; thumbPath: string | null }> = []
  for (let i = 0; i < ids.length; i += 900) {
    const slice = ids.slice(i, i + 900)
    const placeholders = slice.map(() => '?').join(',')
    const rows = db
      .prepare(`SELECT id, thumb_path FROM assets WHERE id IN (${placeholders})`)
      .all(...slice) as Array<{ id: number; thumb_path: string | null }>
    for (const r of rows) {
      refs.push({ id: Number(r.id), thumbPath: r.thumb_path })
    }
  }
  return cleanupThumbsForRefs(refs)
}

export function registerIpcHandlers(): void {
  // Wire backend events to renderer
  indexScanner.onProgress((progress) => broadcast('event:scan-progress', progress))
  indexScanner.onAssetsChanged(() => broadcast('event:assets-changed', undefined, { invalidateProtocol: true }))
  thumbnailQueue.onReady((payload) => broadcast('event:thumb-ready', payload))
  thumbnailQueue.onProgress((progress) => broadcast('event:thumb-progress', progress))
  cloudUpdater.onStateChange((state) => broadcast('event:update-state', state))

  // ===================== Sources =====================
  ipcMain.handle('sources:list', () => listSourceRoots())

  ipcMain.handle('sources:pickAndAdd', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: '选择要索引的资源目录',
      properties: ['openDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const dirPath = path.resolve(result.filePaths[0])
    assertNonOverlappingUserRoot(dirPath)
    const root = createSourceRoot(dirPath, makeFriendlyAlias(dirPath))
    // Kick off scan asynchronously so UI updates immediately
    indexScanner.scanSource(root.id).catch(() => undefined)
    broadcast('event:assets-changed')
    return root
  })

  ipcMain.handle('sources:addPath', (_e, dirPath: string, alias?: string) => {
    const resolved = path.resolve(dirPath)
    assertNonOverlappingUserRoot(resolved)
    const root = createSourceRoot(resolved, alias?.trim() || makeFriendlyAlias(resolved))
    indexScanner.scanSource(root.id).catch(() => undefined)
    broadcast('event:assets-changed')
    return root
  })

  ipcMain.handle('sources:remove', async (_e, id: number, opts?: { deleteClipboardFiles?: boolean }) => {
    watcherManager.stopWatcher(id)
    const root = getSourceRootById(id)
    const clipDir = path.resolve(getClipboardDir())
    const isManagedClipboardRoot = Boolean(root && path.resolve(root.path).toLowerCase() === clipDir.toLowerCase())
    const shouldTrashClipboardFiles = Boolean(opts?.deleteClipboardFiles === true && isManagedClipboardRoot)
    const candidateFiles = shouldTrashClipboardFiles ? getAssetFilePathsByRootId(id) : []

    const shouldDeleteThumbs = getAllSettings().deleteThumbsOnRemoveSource
    const thumbRefs = shouldDeleteThumbs ? getAssetThumbRefsByRootId(id) : []

    deleteSourceRoot(id)

    let trashedFiles = 0
    if (shouldTrashClipboardFiles && candidateFiles.length > 0) {
      const clipPrefix = clipDir.toLowerCase().endsWith(path.sep) ? clipDir.toLowerCase() : clipDir.toLowerCase() + path.sep
      const validPaths = candidateFiles
        .map((fp) => path.resolve(fp))
        .filter((resolved) => resolved.toLowerCase().startsWith(clipPrefix) && fs.existsSync(resolved))
      if (validPaths.length > 0) {
        let lastEmit = 0
        broadcast('event:trash-progress', {
          running: true,
          processed: 0,
          total: validPaths.length,
          phase: 'trashing'
        })
        try {
          const res = await trashItemsBatch(validPaths, (processed, total) => {
            const now = Date.now()
            if (now - lastEmit >= 70 || processed >= total) {
              lastEmit = now
              broadcast('event:trash-progress', { running: true, processed, total, phase: 'trashing' })
            }
          })
          trashedFiles = res.succeeded.size
        } finally {
          broadcast('event:trash-progress', { running: false, processed: 0, total: 0, phase: 'trashing' })
        }
      }
    }

    const removedThumbs = shouldDeleteThumbs && thumbRefs.length > 0 ? await cleanupThumbsForRefs(thumbRefs) : 0

    broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    return { removedThumbs, trashedFiles }
  })

  ipcMain.handle(
    'sources:update',
    (_e, id: number, patch: { alias?: string; watchEnabled?: boolean; ignorePatterns?: string[] }) => {
      const updated = updateSourceRoot(id, patch)
      watcherManager.syncSource(updated)
      return updated
    }
  )

  ipcMain.handle('sources:scan', (_e, id?: number) => {
    indexScanner.scanSource(id).catch(() => undefined)
  })

  ipcMain.handle('sources:convertToGroups', (_e, id: number) => {
    const res = convertSourceRootToGroups(id)
    if (res.ok) {
      broadcast('event:assets-changed')
    }
    return res
  })

  // ===================== Assets =====================
  ipcMain.handle('assets:query', (_e, filter: AssetQueryFilter) => queryAssets(filter))
  ipcMain.handle('assets:getStats', () => getLibraryStats())
  ipcMain.handle('assets:getById', (_e, id: number) => getAssetById(id))

  ipcMain.handle('assets:updateNote', (_e, id: number, note: string) => {
    updateAssetNote(id, note)
  })

  ipcMain.handle('assets:batchAppendNote', (_e, ids: number[], text: string) => {
    batchAppendNote(ids, text)
    broadcast('event:assets-changed')
  })

  ipcMain.handle('assets:clearNotes', (_e, ids: number[]) => {
    const cleared = batchClearNotes(ids)
    if (cleared > 0) {
      broadcast('event:assets-changed')
    }
    return cleared
  })

  ipcMain.handle('assets:setStatus', (_e, ids: number[], status: AssetStatus) => {
    setAssetsStatus(ids, status)
    broadcast('event:assets-changed')
  })

  ipcMain.handle('assets:restoreAllHidden', () => {
    const count = restoreAllHiddenAssets()
    if (count > 0) {
      broadcast('event:assets-changed')
    }
    return count
  })

  ipcMain.handle('assets:removeMissing', async (_e, ids?: number[]) => {
    const targetIds = getMissingAssetIds(ids)
    if (targetIds.length > 0) {
      await cleanupThumbsForAssetIds(targetIds)
    }
    const removed = removeMissingAssets(ids)
    broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    return removed
  })

  ipcMain.handle('assets:moveToTrash', async (_e, ids: number[]) => {
    const items = getAssetsBriefByIds(ids)
    if (items.length === 0) return { trashed: 0, failed: [] }

    // Suppress chokidar watcher storms on affected roots during bulk Recycle Bin moves
    const touchedRootIds = new Set(items.map((a) => a.rootId))
    const total = items.length
    let lastEmit = 0
    broadcast('event:trash-progress', { running: true, processed: 0, total, phase: 'trashing' })

    return watcherManager.withSuppressedRoots(touchedRootIds, async () => {
      try {
        const batchRes = await trashItemsBatch(
          items.map((a) => a.filePath),
          (processed, batchTotal) => {
            const now = Date.now()
            if (now - lastEmit >= 70 || processed >= batchTotal) {
              lastEmit = now
              broadcast('event:trash-progress', {
                running: true,
                processed: Math.min(total, processed),
                total,
                phase: 'trashing'
              })
            }
          }
        )

        const norm = (p: string) => {
          const r = path.resolve(p)
          return process.platform === 'win32' ? r.toLowerCase() : r
        }

        const trashedIds: number[] = []
        const trashedThumbRefs: Array<{ id: number; thumbPath: string | null }> = []
        const failed: string[] = []

        for (const asset of items) {
          const key = norm(asset.filePath)
          if (batchRes.failed.has(key)) {
            failed.push(asset.fileName)
          } else {
            trashedIds.push(asset.id)
            trashedThumbRefs.push({ id: asset.id, thumbPath: asset.thumbPath })
          }
        }

        if (trashedIds.length > 0) {
          broadcast('event:trash-progress', {
            running: true,
            processed: total,
            total,
            phase: 'cleaning'
          })
          await cleanupThumbsForRefs(trashedThumbRefs)
          deleteAssetsByIds(trashedIds)
          broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
        }
        return { trashed: trashedIds.length, failed }
      } finally {
        broadcast('event:trash-progress', { running: false, processed: 0, total: 0, phase: 'trashing' })
      }
    })
  })

  ipcMain.handle('assets:readTextContent', async (_e, id: number): Promise<TextContentResult> => {
    const asset = getAssetById(id)
    if (!asset || !fs.existsSync(asset.filePath)) {
      return { content: '文件不存在或已离线。', truncated: false, totalBytes: 0 }
    }
    const stat = await fsp.stat(asset.filePath)
    const totalBytes = stat.size
    const truncated = totalBytes > MAX_TEXT_READ_BYTES
    const readSize = Math.min(totalBytes, MAX_TEXT_READ_BYTES)
    const handle = await fsp.open(asset.filePath, 'r')
    try {
      const buf = Buffer.alloc(readSize)
      const { bytesRead } = await handle.read(buf, 0, readSize, 0)
      return {
        content: decodeTextBuffer(buf.subarray(0, bytesRead), truncated),
        truncated,
        totalBytes
      }
    } finally {
      await handle.close().catch(() => undefined)
    }
  })

  ipcMain.handle('assets:parseCad', async (_e, id: number) => {
    const asset = getAssetById(id)
    if (!asset || !fs.existsSync(asset.filePath)) {
      return {
        ok: false,
        format: 'dwg' as const,
        layers: [],
        batches: [],
        texts: [],
        bounds: null,
        entityCount: 0,
        segmentCount: 0,
        blockCount: 0,
        embeddedPreviewDataUrl: null,
        error: 'CAD 文件不存在或已离线。'
      }
    }
    const res = await parseCadForPreview(asset.filePath)
    if (res.ok) {
      mergeAssetExtraMeta(asset.id, {
        cadVersion: res.version,
        cadEntityCount: res.entityCount,
        cadLayerCount: res.layers.length,
        cadBlockCount: res.blockCount,
        cadLayers: res.layers.slice(0, 40).map((l) => l.name),
        cadHasEmbeddedPreview: Boolean(res.embeddedPreviewDataUrl)
      })
    }
    return res
  })

  ipcMain.handle(
    'assets:saveRenderedThumb',
    async (_e, id: number, pngDataUrl: string, extraMetaPatch?: Partial<AssetExtraMeta>) => {
      const asset = getAssetById(id)
      if (!asset) return null
      if (!pngDataUrl && extraMetaPatch && Object.keys(extraMetaPatch).length > 0) {
        mergeAssetExtraMeta(asset.id, extraMetaPatch)
        return null
      }
      const match = /^data:image\/(?:png|webp|jpeg);base64,(.+)$/i.exec(pngDataUrl || '')
      if (!match) return null

      const buf = Buffer.from(match[1], 'base64')
      if (buf.length < 32) return null

      const isCad = isCadExt(asset.ext)
      const isVideo = asset.mediaType === 'video'
      const isPdfLike = isPdfLikeExt(asset.ext)
      const isHdri = isHdriExt(asset.ext)
      const useMainThumbDir = isVideo || isPdfLike || isHdri
      const targetDir = useMainThumbDir ? getThumbCacheDir() : isCad ? getCadThumbCacheDir() : getModelThumbCacheDir()
      const outPath = path.join(targetDir, `${asset.id}.webp`)
      const relPath = useMainThumbDir ? `${asset.id}.webp` : `${isCad ? 'cad' : 'models'}/${asset.id}.webp`

      const img = sharp(buf)
      const meta = await img.metadata()
      await img
        .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 84 })
        .toFile(outPath)

      if (!fs.existsSync(outPath)) return null

      const width = meta.width ?? 480
      const height = meta.height ?? 360
      const versionedThumb = `${relPath}?v=${Date.now()}`
      updateAssetThumbAndDims(asset.id, versionedThumb, width, height)
      let dominantColors: string[] | undefined
      if (isVideo || isPdfLike || isHdri) {
        dominantColors = await extractDominantColors(outPath, 5)
        updateAssetDominantColors(asset.id, dominantColors)
      }
      if (extraMetaPatch && Object.keys(extraMetaPatch).length > 0) {
        mergeAssetExtraMeta(asset.id, extraMetaPatch)
      }
      broadcast('event:thumb-ready', { assetId: asset.id, thumbPath: versionedThumb, width, height, dominantColors })
      return versionedThumb
    }
  )

  ipcMain.handle('assets:getMissingModelThumbs', () => getMissing3DModelThumbs())
  ipcMain.handle('assets:getMissingPdfThumbs', () => getMissingPdfThumbs())
  ipcMain.handle('assets:readOfficeContent', async (_e, id: number) => {
    const asset = getAssetById(id)
    if (!asset || !fs.existsSync(asset.filePath)) {
      const kind = asset?.ext.toLowerCase() === '.xlsx' ? 'xlsx' : asset?.ext.toLowerCase() === '.pptx' ? 'pptx' : 'docx'
      return { ok: false, kind, error: '文件不存在或已离线。' }
    }
    return readOfficeDocument(asset.filePath, asset.ext)
  })
  ipcMain.handle('assets:listArchiveEntries', async (_e, id: number) => {
    const asset = getAssetById(id)
    if (!asset || !fs.existsSync(asset.filePath)) {
      return { ok: false, entries: [], totalFiles: 0, imageCount: 0, error: '文件不存在或已离线。' }
    }
    return listArchiveEntries(asset.filePath)
  })
  ipcMain.handle('assets:inspectImageMeta', async (_e, id: number) => {
    const asset = getAssetById(id)
    if (!asset || asset.mediaType !== 'image' || !fs.existsSync(asset.filePath)) {
      return null
    }
    if (asset.extraMeta?.metaInspectedV2) {
      if ((asset.extraMeta.aiMeta as { source?: string } | undefined)?.source === 'comfyui') {
        const cleanedMeta: import('@shared/types').AssetExtraMeta = { ...asset.extraMeta }
        delete cleanedMeta.aiMeta
        const clearSnippet = Boolean(asset.textSnippet && asset.textSnippet.startsWith('ComfyUI'))
        if (clearSnippet) {
          getDb()
            .prepare('UPDATE assets SET extra_meta = ?, text_snippet = NULL WHERE id = ?')
            .run(JSON.stringify(cleanedMeta), asset.id)
        } else {
          getDb()
            .prepare('UPDATE assets SET extra_meta = ? WHERE id = ?')
            .run(JSON.stringify(cleanedMeta), asset.id)
        }
        return { extraMeta: cleanedMeta, textSnippet: clearSnippet ? null : asset.textSnippet }
      }
      return { extraMeta: asset.extraMeta, textSnippet: asset.textSnippet }
    }
    const lower = asset.ext.toLowerCase()
    const canAi = lower === '.png' || lower === '.webp' || lower === '.jpg' || lower === '.jpeg' || lower === '.jfif'
    const canExif =
      lower === '.jpg' ||
      lower === '.jpeg' ||
      lower === '.jfif' ||
      lower === '.webp' ||
      lower === '.tif' ||
      lower === '.tiff' ||
      isRawImageExt(lower) ||
      isHeicExt(lower)

    const aiMeta = canAi ? await extractAiGenerationMeta(asset.filePath, lower).catch(() => null) : null
    const exifRes = canExif ? await extractExifMeta(asset.filePath, lower).catch(() => ({ exif: null })) : { exif: null }
    const patch: Partial<import('@shared/types').AssetExtraMeta> = { metaInspectedV2: true }
    if (aiMeta) patch.aiMeta = aiMeta
    if (exifRes.exif) patch.exif = exifRes.exif
    mergeAssetExtraMeta(asset.id, patch)

    const aiSnippet = buildAiSearchSnippet(aiMeta)
    if (aiSnippet) {
      getDb().prepare('UPDATE assets SET text_snippet = ? WHERE id = ?').run(aiSnippet, asset.id)
    }
    const merged: import('@shared/types').AssetExtraMeta = { ...(asset.extraMeta ?? {}), ...patch }
    return { extraMeta: merged, textSnippet: aiSnippet ?? asset.textSnippet }
  })
  ipcMain.handle('assets:readRawAiWorkflow', async (_e, id: number) => {
    const asset = getAssetById(id)
    if (!asset || !fs.existsSync(asset.filePath)) return null
    return readRawAiWorkflowText(asset.filePath, asset.ext)
  })

  ipcMain.handle('assets:pickConvertOutputDir', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const result = await dialog.showOpenDialog(win, {
      title: '选择转换后图片的保存目录',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return path.resolve(result.filePaths[0])
  })

  ipcMain.handle('assets:convertImages', async (_e, opts: ImageConvertOptions) => {
    const { trashedAssetIds, ...publicResult } = await convertImageAssets(opts)
    if (trashedAssetIds.length > 0) {
      await cleanupThumbsForAssetIds(trashedAssetIds)
      deleteAssetsByIds(trashedAssetIds)
    }
    if (publicResult.converted > 0 || trashedAssetIds.length > 0) {
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    }
    return publicResult
  })

  ipcMain.handle('assets:resizeImages', async (_e, opts: ImageResizeOptions) => {
    const { trashedAssetIds, ...publicResult } = await resizeImageAssets(opts)
    if (trashedAssetIds.length > 0) {
      await cleanupThumbsForAssetIds(trashedAssetIds)
      deleteAssetsByIds(trashedAssetIds)
    }
    if (publicResult.resized > 0 || trashedAssetIds.length > 0) {
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    }
    return publicResult
  })

  ipcMain.handle('assets:rotateImageSave', async (_e, opts: ImageRotateSaveOptions) => {
    const res = await rotateImageAsset(opts)
    if (res.ok) {
      if (opts.mode === 'overwrite') {
        await cleanupThumbsForAssetIds([opts.assetId])
      }
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    }
    return res
  })

  ipcMain.handle('assets:cropImage', async (_e, opts: ImageCropOptions) => {
    const res = await cropImageAsset(opts)
    if (res.ok) {
      if (opts.mode === 'overwrite') {
        await cleanupThumbsForAssetIds([opts.assetId])
      }
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    }
    return res
  })

  ipcMain.handle('assets:saveCollageImage', async (_e, req: CollageSaveRequest) => {
    const match = /^data:image\/(?:png|jpeg);base64,(.+)$/i.exec(req.dataUrl || '')
    if (!match) return { ok: false, error: '拼图数据无效' }
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const ext = req.format === 'jpg' ? 'jpg' : 'png'
    const dateStr = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)
    const result = await dialog.showSaveDialog(win, {
      title: '导出参考拼图',
      defaultPath: req.defaultName || `prismvault-collage-${dateStr}.${ext}`,
      filters: [{ name: ext === 'jpg' ? 'JPEG 图片' : 'PNG 图片', extensions: [ext] }]
    })
    if (result.canceled || !result.filePath) {
      return { ok: false, error: 'cancelled' }
    }
    try {
      const buf = Buffer.from(match[1], 'base64')
      await fsp.writeFile(result.filePath, buf)
      const indexed = await indexSavedCollageIfInsideRoot(result.filePath)
      if (indexed) broadcast('event:assets-changed')
      return { ok: true, filePath: result.filePath, indexed }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('assets:batchRename', async (_e, items: BatchRenameItem[]) => {
    const res = await batchRenameAssets(items)
    if (res.renamed > 0) {
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    }
    return res
  })

  ipcMain.handle('assets:markViewed', (_e, ids: number[]) => {
    markAssetsViewed(Array.isArray(ids) ? ids : [])
  })

  ipcMain.handle('assets:clearRecentlyViewed', () => {
    const cleared = clearRecentlyViewed()
    if (cleared > 0) {
      broadcast('event:assets-changed')
    }
    return cleared
  })

  ipcMain.handle(
    'assets:saveVideoFrameAsImage',
    async (_e, assetId: number, pngDataUrl: string, timeSec: number) => {
      const res = await saveVideoFrameAsImage(assetId, pngDataUrl, timeSec)
      if (res.ok && res.createdAssetId != null) {
        broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
      }
      return res
    }
  )

  ipcMain.handle('assets:exportVideoClip', async (_e, opts: VideoClipExportOptions) => {
    const res = await exportVideoClip(opts)
    if (res.ok && res.createdAssetId != null) {
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    }
    return res
  })

  ipcMain.handle(
    'assets:pickVideoExportPath',
    async (_e, opts: { defaultName: string; format: 'mp4' | 'gif' }) => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const ext = opts.format === 'gif' ? 'gif' : 'mp4'
      const result = await dialog.showSaveDialog(win, {
        title: ext === 'gif' ? '选择 GIF 动图保存位置' : '选择 MP4 片段保存位置',
        defaultPath: sanitizeExportSegment(opts.defaultName || `clip.${ext}`),
        filters: [{ name: ext === 'gif' ? 'GIF 动图' : 'MP4 视频', extensions: [ext] }]
      })
      if (result.canceled || !result.filePath) return null
      return path.resolve(result.filePath)
    }
  )

  ipcMain.handle('assets:inspectVideoAudio', async (_e, id: number) => {
    const asset = getAssetById(id)
    if (!asset || asset.mediaType !== 'video' || !fs.existsSync(asset.filePath)) {
      return null
    }
    const info = await probeVideo(asset.filePath)
    if (!info) return null

    const nextMeta: AssetExtraMeta = { ...(asset.extraMeta ?? {}) }
    if (info.fps != null) nextMeta.fps = info.fps
    if (info.videoCodec) nextMeta.videoCodec = info.videoCodec
    if (info.bitrate != null) nextMeta.bitrate = info.bitrate
    if (info.audioCodec) {
      nextMeta.audioCodec = info.audioCodec
      if (info.sampleRate != null) nextMeta.sampleRate = info.sampleRate
      else delete nextMeta.sampleRate
      if (info.channels != null) nextMeta.channels = info.channels
      else delete nextMeta.channels
    } else {
      delete nextMeta.audioCodec
      delete nextMeta.sampleRate
      delete nextMeta.channels
    }

    getDb()
      .prepare('UPDATE assets SET extra_meta = ? WHERE id = ?')
      .run(JSON.stringify(nextMeta), asset.id)

    return {
      hasAudio: Boolean(info.audioCodec),
      audioCodec: info.audioCodec,
      sampleRate: info.sampleRate,
      channels: info.channels,
      extraMeta: nextMeta
    }
  })

  ipcMain.handle('assets:exportVideoAudio', async (_e, opts: VideoAudioExportOptions) => {
    const res = await exportVideoAudio(opts)
    if (res.ok && res.createdAssetId != null) {
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    }
    return res
  })

  ipcMain.handle(
    'assets:pickVideoAudioExportPath',
    async (_e, opts: { defaultName: string; format: VideoAudioFormat; assetId?: number }) => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const filterMap: Record<VideoAudioFormat, { name: string; title: string }> = {
        mp3: { name: 'MP3 音频', title: '选择 MP3 音频保存位置' },
        m4a: { name: 'M4A 音频', title: '选择 M4A 音频保存位置' },
        wav: { name: 'WAV 无损音频', title: '选择 WAV 无损音频保存位置' },
        flac: { name: 'FLAC 无损音频', title: '选择 FLAC 无损音频保存位置' }
      }
      const format: VideoAudioFormat = opts.format in filterMap ? opts.format : 'mp3'
      const meta = filterMap[format]
      const safeName = sanitizeExportSegment(opts.defaultName || `audio.${format}`)
      let defaultPath = safeName
      if (opts.assetId != null) {
        const asset = getAssetById(opts.assetId)
        if (asset?.filePath) {
          const dir = path.dirname(asset.filePath)
          if (fs.existsSync(dir)) {
            defaultPath = path.join(dir, safeName)
          }
        }
      }
      const result = await dialog.showSaveDialog(win, {
        title: meta.title,
        defaultPath,
        filters: [{ name: meta.name, extensions: [format] }]
      })
      if (result.canceled || !result.filePath) return null
      return path.resolve(result.filePath)
    }
  )

  ipcMain.handle('assets:setFavorite', (_e, ids: number[], isFavorite: boolean) => {
    setAssetsFavorite(ids, isFavorite)
    broadcast('event:assets-changed')
  })

  ipcMain.handle('assets:findDuplicates', async () => {
    const candidates = findDuplicateAssetGroups()
    if (candidates.length === 0) return []

    type StattedItem = { asset: (typeof candidates)[number]['items'][number]; size: number; mtimeMs: number }
    const groupsToHash: Array<{ fp: string; items: StattedItem[] }> = []
    const verifiedGroups: typeof candidates = []

    for (const group of candidates) {
      const validItems: StattedItem[] = []
      for (const item of group.items) {
        try {
          const st = await fsp.stat(item.filePath)
          if (st.isFile() && st.size > 0) {
            validItems.push({ asset: item, size: st.size, mtimeMs: Math.floor(st.mtimeMs) })
          }
        } catch {
          // Skip offline / deleted files
        }
      }
      if (validItems.length < 2) continue

      const needsFullSha = validItems.some(
        (v) =>
          v.size > FULL_HASH_THRESHOLD_BYTES ||
          v.size !== v.asset.fileSize ||
          Math.abs(v.mtimeMs - v.asset.modifiedAt) > 1000
      )

      if (!needsFullSha) {
        // <= 128KB and unchanged since scan: computeFingerprint already hashed 100% of file bytes
        verifiedGroups.push({
          fingerprint: group.fingerprint,
          fileSize: validItems[0].size,
          count: validItems.length,
          items: validItems.map((v) => v.asset)
        })
      } else {
        groupsToHash.push({ fp: group.fingerprint, items: validItems })
      }
    }

    if (groupsToHash.length > 0) {
      // Flatten items needing full streaming SHA-256 and compute with bounded 4x concurrency
      const flatTasks: Array<{ item: StattedItem; sha256: string | null }> = []
      for (const g of groupsToHash) {
        for (const it of g.items) {
          flatTasks.push({ item: it, sha256: null })
        }
      }

      let cursor = 0
      const workers = Array.from({ length: Math.min(4, flatTasks.length) }, async () => {
        while (true) {
          const idx = cursor++
          if (idx >= flatTasks.length) break
          const entry = flatTasks[idx]
          entry.sha256 = await computeFullFileSha256(entry.item.asset.filePath)
        }
      })
      await Promise.all(workers)

      const shaByAssetId = new Map<number, string>()
      for (const t of flatTasks) {
        if (t.sha256) {
          shaByAssetId.set(t.item.asset.id, t.sha256)
        }
      }

      for (const g of groupsToHash) {
        const subBuckets = new Map<string, StattedItem[]>()
        for (const it of g.items) {
          const sha = shaByAssetId.get(it.asset.id)
          if (!sha) continue
          const exactKey = `${it.size}:sha256:${sha}`
          let bucket = subBuckets.get(exactKey)
          if (!bucket) {
            bucket = [it]
            subBuckets.set(exactKey, bucket)
          } else {
            bucket.push(it)
          }
        }
        for (const [exactKey, bucket] of subBuckets.entries()) {
          if (bucket.length > 1) {
            verifiedGroups.push({
              fingerprint: exactKey,
              fileSize: bucket[0].size,
              count: bucket.length,
              items: bucket.map((b) => b.asset)
            })
          }
        }
      }
    }

    verifiedGroups.sort((a, b) => (b.items.length - 1) * b.fileSize - (a.items.length - 1) * a.fileSize)
    return verifiedGroups
  })

  ipcMain.handle(
    'assets:mergeDuplicates',
    async (_e, keepId: number, removeIds: number[], moveToTrash: boolean) => {
      const validRemove = removeIds.filter((id) => id !== keepId)
      const keepAsset = getAssetById(keepId)
      if (!keepAsset) {
        return { removed: 0, failed: ['未找到要保留的主文件记录'] }
      }

      // Compute physical identity of the kept file so overlapping source roots / symlinks /
      // Windows case-variant paths can NEVER accidentally trash the kept file on disk!
      const keepNormPath = path.resolve(keepAsset.filePath).toLowerCase()
      let keepRealPath: string | null = null
      let keepDevIno: string | null = null
      if (fs.existsSync(keepAsset.filePath)) {
        try {
          keepRealPath = fs.realpathSync(keepAsset.filePath).toLowerCase()
        } catch {
          keepRealPath = null
        }
        try {
          const st = fs.statSync(keepAsset.filePath)
          if (st.ino) keepDevIno = `${st.dev}:${st.ino}`
        } catch {
          keepDevIno = null
        }
      }

      const isSamePhysicalFile = (candidatePath: string): boolean => {
        if (path.resolve(candidatePath).toLowerCase() === keepNormPath) return true
        if (keepRealPath) {
          try {
            if (fs.realpathSync(candidatePath).toLowerCase() === keepRealPath) return true
          } catch {
            // ignore
          }
        }
        if (keepDevIno) {
          try {
            const st = fs.statSync(candidatePath)
            if (st.ino && `${st.dev}:${st.ino}` === keepDevIno) return true
          } catch {
            // ignore
          }
        }
        return false
      }

      mergeDuplicateMetadata(keepId, validRemove)

      const removeAssets = getAssetsBriefByIds(validRemove)
      const failed: string[] = []
      const removedIds: number[] = []
      const removedThumbRefs: Array<{ id: number; thumbPath: string | null }> = []
      const toTrash: typeof removeAssets = []

      for (const asset of removeAssets) {
        if (moveToTrash && fs.existsSync(asset.filePath)) {
          // If this duplicate DB row points to the exact same physical file as keepAsset,
          // only remove the redundant DB record without trashing the physical file!
          if (isSamePhysicalFile(asset.filePath)) {
            removedIds.push(asset.id)
            removedThumbRefs.push({ id: asset.id, thumbPath: asset.thumbPath })
            continue
          }
          toTrash.push(asset)
        } else {
          removedIds.push(asset.id)
          removedThumbRefs.push({ id: asset.id, thumbPath: asset.thumbPath })
        }
      }

      if (toTrash.length > 0) {
        const touchedRootIds = new Set(toTrash.map((a) => a.rootId))
        const total = toTrash.length
        let lastEmit = 0
        broadcast('event:trash-progress', { running: true, processed: 0, total, phase: 'trashing' })
        await watcherManager.withSuppressedRoots(touchedRootIds, async () => {
          try {
            const batchRes = await trashItemsBatch(
              toTrash.map((a) => a.filePath),
              (processed, batchTotal) => {
                const now = Date.now()
                if (now - lastEmit >= 70 || processed >= batchTotal) {
                  lastEmit = now
                  broadcast('event:trash-progress', {
                    running: true,
                    processed: Math.min(total, processed),
                    total,
                    phase: 'trashing'
                  })
                }
              }
            )
            const norm = (p: string) => {
              const r = path.resolve(p)
              return process.platform === 'win32' ? r.toLowerCase() : r
            }
            for (const asset of toTrash) {
              if (batchRes.failed.has(norm(asset.filePath))) {
                failed.push(asset.fileName)
              } else {
                removedIds.push(asset.id)
                removedThumbRefs.push({ id: asset.id, thumbPath: asset.thumbPath })
              }
            }
          } finally {
            broadcast('event:trash-progress', { running: false, processed: 0, total: 0, phase: 'trashing' })
          }
        })
      }

      if (removedIds.length > 0) {
        await cleanupThumbsForRefs(removedThumbRefs)
        deleteAssetsByIds(removedIds)
      }
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
      return { removed: removedIds.length, failed }
    }
  )

  ipcMain.handle('assets:backfillColors', () => thumbnailQueue.backfillMissingColors())

  // ===================== Groups =====================
  ipcMain.handle('groups:listTree', () => listGroupTree())

  ipcMain.handle('groups:getPreviewThumbs', (_e, groupIds: number[], limitPerGroup?: number) =>
    getGroupPreviewThumbs(groupIds, limitPerGroup)
  )

  ipcMain.handle(
    'groups:create',
    async (
      _e,
      data: {
        name: string
        parentId?: number | null
        color?: string
        storageMode?: 'virtual' | 'physical'
        physicalBaseDir?: string
      }
    ) => {
      const created = await createGroupWithDiskSync(data)
      broadcast('event:assets-changed')
      return created
    }
  )

  ipcMain.handle(
    'groups:update',
    async (_e, id: number, patch: { name?: string; parentId?: number | null; color?: string; sortOrder?: number }) => {
      const updated = await updateGroupWithDiskSync(id, patch)
      broadcast('event:assets-changed')
      return updated
    }
  )

  ipcMain.handle(
    'groups:reorder',
    async (_e, id: number, targetParentId: number | null, orderedSiblingIds: number[]) => {
      await reorderGroupWithDiskSync(id, targetParentId, orderedSiblingIds)
      broadcast('event:assets-changed')
    }
  )

  ipcMain.handle('groups:delete', async (_e, id: number) => {
    await deleteGroupWithDiskSync(id, cleanupThumbsForAssetIds)
    broadcast('event:assets-changed')
  })

  ipcMain.handle(
    'groups:assignAssets',
    async (
      _e,
      assetIds: number[],
      groupIds: number[],
      opts?: { mode?: 'move' | 'copy'; sourceGroupId?: number | null }
    ) => {
      await assignAssetsToGroupsWithDiskSync(assetIds, groupIds, opts)
      broadcast('event:assets-changed')
    }
  )

  ipcMain.handle('groups:unassignAssets', (_e, assetIds: number[], groupIds: number[]) => {
    unassignAssetsFromGroups(assetIds, groupIds)
    broadcast('event:assets-changed')
  })

  ipcMain.handle('groups:pickPhysicalBaseDir', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const current = getAllSettings().customPhysicalGroupBaseDir
    const result = await dialog.showOpenDialog(win, {
      title: '选择自定义实体文件夹的本地存放目录',
      defaultPath: current && fs.existsSync(current) ? current : undefined,
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return resolveCustomPhysicalBaseDir(result.filePaths[0])
  })

  ipcMain.handle(
    'groups:convertToPhysical',
    async (_e, opts: { groupId: number; baseDir: string; fileAction: 'copy' | 'move' }) => {
      const res = await convertVirtualGroupToPhysical(opts)
      if (res.ok) {
        broadcast('event:assets-changed')
      }
      return res
    }
  )

  ipcMain.handle(
    'groups:pickExportTarget',
    async (_e, opts: { groupName: string; format: 'zip' | 'folder' }) => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const safeName = sanitizeExportSegment(opts.groupName || 'PrismVault分组')
      if (opts.format === 'folder') {
        const result = await dialog.showOpenDialog(win, {
          title: '选择分组导出的目标文件夹',
          properties: ['openDirectory', 'createDirectory']
        })
        if (result.canceled || result.filePaths.length === 0) return null
        return path.resolve(result.filePaths[0])
      }
      const dateStr = new Date().toISOString().slice(0, 10)
      const result = await dialog.showSaveDialog(win, {
        title: '选择 ZIP 压缩包保存位置',
        defaultPath: `${safeName}-${dateStr}.zip`,
        filters: [{ name: 'ZIP 压缩包', extensions: ['zip'] }]
      })
      if (result.canceled || !result.filePath) return null
      return path.resolve(result.filePath)
    }
  )

  ipcMain.handle('groups:exportAssets', async (_e, opts: GroupExportOptions) => {
    return exportGroupAssets(opts, (progress) => {
      broadcast('event:group-export-progress', progress)
    })
  })

  // ===================== Floating Reference Window (PinRef) =====================
  const pinRefDragState = new WeakMap<
    BrowserWindow,
    { cursorX: number; cursorY: number; winX: number; winY: number; width: number; height: number }
  >()

  ipcMain.handle('pinRef:open', (_e, assetId: number) => openPinRefWindow(assetId))

  ipcMain.handle('pinRef:setOpacity', (e, opacity: number) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return
    const clamped = Math.max(0.2, Math.min(1, Number.isFinite(opacity) ? opacity : 1))
    win.setOpacity(clamped)
  })

  ipcMain.handle('pinRef:setAlwaysOnTop', (e, flag: boolean) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return false
    const on = Boolean(flag)
    win.setAlwaysOnTop(on, 'floating')
    return on
  })

  ipcMain.on('pinRef:beginDrag', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return
    const cursor = screen.getCursorScreenPoint()
    const bounds = win.getBounds()
    pinRefDragState.set(win, {
      cursorX: cursor.x,
      cursorY: cursor.y,
      winX: bounds.x,
      winY: bounds.y,
      width: bounds.width,
      height: bounds.height
    })
  })

  ipcMain.on('pinRef:updateDrag', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return
    const state = pinRefDragState.get(win)
    if (!state) return
    const cursor = screen.getCursorScreenPoint()
    const nextX = Math.round(state.winX + (cursor.x - state.cursorX))
    const nextY = Math.round(state.winY + (cursor.y - state.cursorY))
    win.setBounds({ x: nextX, y: nextY, width: state.width, height: state.height }, false)
  })

  ipcMain.on('pinRef:endDrag', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    pinRefDragState.delete(win)
  })

  // ===================== Settings & Maintenance =====================
  ipcMain.handle('settings:getAll', () => {
    const current = getAllSettings()
    const effectiveBackdrop = resolveEffectiveBackdropStyle(current.backdropStyle)
    return effectiveBackdrop === current.backdropStyle
      ? current
      : { ...current, backdropStyle: effectiveBackdrop }
  })

  ipcMain.handle('settings:update', async (_e, patch: Partial<AppSettings>) => {
    const filteredPatch: Partial<AppSettings> = {}
    if (patch && typeof patch === 'object') {
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined && ALLOWED_SETTING_KEYS.has(k)) {
          ;(filteredPatch as Record<string, unknown>)[k] = v
        }
      }
    }
    const safePatch: Partial<AppSettings> =
      filteredPatch.backdropStyle !== undefined
        ? { ...filteredPatch, backdropStyle: resolveEffectiveBackdropStyle(filteredPatch.backdropStyle) }
        : filteredPatch
    const updated = updateSettings(safePatch)
    const effectiveBackdrop = resolveEffectiveBackdropStyle(updated.backdropStyle)
    const normalized =
      effectiveBackdrop === updated.backdropStyle
        ? updated
        : { ...updated, backdropStyle: effectiveBackdrop }

    if (safePatch.theme !== undefined || safePatch.backdropStyle !== undefined) {
      syncWindowAppearance(normalized.theme, normalized.backdropStyle)
    }
    if (safePatch.closeToTray !== undefined) {
      syncTrayPresence(normalized.closeToTray)
    }
    if (safePatch.autoLaunch !== undefined) {
      syncAutoLaunch(normalized.autoLaunch)
    }
    if (safePatch.quickSearchEnabled !== undefined || safePatch.quickSearchShortcut !== undefined) {
      syncQuickSearchShortcut(
        Boolean(normalized.quickSearchEnabled),
        normalized.quickSearchShortcut || 'Alt+Space'
      )
    }
    if (safePatch.ffmpegPath !== undefined) {
      await resolveFfmpeg(true)
    }
    if (safePatch.includeOtherFiles !== undefined) {
      broadcast('event:assets-changed')
    }
    if (safePatch.webClipperEnabled !== undefined || safePatch.webClipperPort !== undefined) {
      await webClipperBridge.syncWithSettings()
    }
    return normalized
  })

  ipcMain.handle('settings:getCacheStats', async (): Promise<CacheStats> => {
    const cacheDir = getThumbCacheDir()
    const dbPath = getDbPath()
    let thumbCount = 0
    let thumbBytes = 0
    const dirsToScan = [cacheDir, ...THUMB_SUBDIRS.map((sub) => path.join(cacheDir, sub))]
    for (const dir of dirsToScan) {
      try {
        const files = await fsp.readdir(dir)
        for (const f of files) {
          if (!THUMB_FILE_PATTERN.test(f)) continue
          try {
            const st = await fsp.stat(path.join(dir, f))
            if (st.isFile()) {
              thumbCount++
              thumbBytes += st.size
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }
    let dbBytes = 0
    try {
      dbBytes = (await fsp.stat(dbPath)).size
    } catch {
      // ignore
    }
    return { thumbCount, thumbBytes, dbBytes, cacheDir, dbPath }
  })

  ipcMain.handle('settings:clearThumbCache', async () => {
    await thumbnailQueue.clearAndDrain()
    const cacheDir = getThumbCacheDir()
    const dirsToClear = [cacheDir, ...THUMB_SUBDIRS.map((sub) => path.join(cacheDir, sub))]
    for (const dir of dirsToClear) {
      try {
        const files = await fsp.readdir(dir)
        await Promise.all(
          files
            .filter((f) => THUMB_FILE_PATTERN.test(f))
            .map((f) => fsp.unlink(path.join(dir, f)).catch(() => undefined))
        )
      } catch {
        // ignore
      }
    }
    getDb().prepare('UPDATE assets SET thumb_path = NULL').run()
    broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
  })

  ipcMain.handle('settings:pickAndMoveThumbCacheDir', async (): Promise<MoveThumbCacheResult | null> => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const res = await dialog.showOpenDialog(win, {
      title: '选择缩略图缓存存放目录（将自动迁移已有缩略图）',
      defaultPath: getThumbCacheDir(),
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null

    const chosen = path.resolve(res.filePaths[0])
    const oldDir = path.resolve(getThumbCacheDir())
    if (chosen.toLowerCase() === oldDir.toLowerCase()) return null

    await thumbnailQueue.clearAndDrain()
    const result = await migrateThumbCacheFiles(oldDir, chosen)
    setThumbCacheDir(chosen)
    updateSettings({ thumbCacheDir: chosen })
    broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    return result
  })

  ipcMain.handle('settings:resetThumbCacheDir', async (): Promise<MoveThumbCacheResult | null> => {
    const oldDir = path.resolve(getThumbCacheDir())
    const defaultDir = path.resolve(getDefaultThumbCacheDir())
    if (oldDir.toLowerCase() === defaultDir.toLowerCase()) {
      updateSettings({ thumbCacheDir: '' })
      return null
    }

    await thumbnailQueue.clearAndDrain()
    const result = await migrateThumbCacheFiles(oldDir, defaultDir)
    setThumbCacheDir('')
    updateSettings({ thumbCacheDir: '' })
    broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    return result
  })

  ipcMain.handle('settings:rebuildMissingThumbs', () => {
    const missing = getAssetsMissingThumbs()
    for (const m of missing) {
      thumbnailQueue.enqueue({
        assetId: m.id,
        filePath: m.filePath,
        ext: m.ext,
        mediaType: m.mediaType
      })
    }
    return missing.length
  })

  ipcMain.handle('settings:exportDbBackup', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const dateStr = new Date().toISOString().slice(0, 10)
    const res = await dialog.showSaveDialog(win, {
      title: '导出资源库数据库备份',
      defaultPath: `prismvault-backup-${dateStr}.db`,
      filters: [{ name: 'SQLite Database', extensions: ['db'] }]
    })
    if (res.canceled || !res.filePath) return null
    await fsp.unlink(res.filePath).catch(() => undefined)
    getDb().prepare('VACUUM INTO ?').run(res.filePath)
    return res.filePath
  })

  ipcMain.handle('settings:pickFfmpegPath', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const res = await dialog.showOpenDialog(win, {
      title: '选择 ffmpeg 可执行文件',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Executable', extensions: ['exe'] }]
          : [{ name: 'All Files', extensions: ['*'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0]
  })

  ipcMain.handle('settings:pickCustomBgImage', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const currentBg = getAllSettings().customBgPath
    const res = await dialog.showOpenDialog(win, {
      title: '选择自定义全局画布背景图片',
      defaultPath: currentBg && fs.existsSync(currentBg) ? path.dirname(currentBg) : undefined,
      properties: ['openFile'],
      filters: [
        {
          name: '图片文件',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'gif', 'svg']
        }
      ]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return path.resolve(res.filePaths[0])
  })

  // ===================== System =====================
  ipcMain.handle('system:revealInExplorer', (_e, filePath: string) => {
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath)
    } else {
      const dir = path.dirname(filePath)
      if (fs.existsSync(dir)) shell.openPath(dir)
    }
  })

  ipcMain.handle('system:openExternal', async (_e, filePath: string) => {
    if (fs.existsSync(filePath)) {
      await shell.openPath(filePath)
    }
  })

  ipcMain.handle('system:openExternalUrl', async (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      await shell.openExternal(url)
    }
  })

  ipcMain.handle('system:copyPath', (_e, filePath: string) => {
    clipboard.writeText(filePath)
  })

  ipcMain.handle(
    'system:copyFilesToClipboard',
    async (
      _e,
      filePaths: string[],
      mode: 'file' | 'image' | 'light_image' = 'file'
    ): Promise<{ ok: boolean; error?: string; width?: number; height?: number }> => {
      const existing = filePaths.filter((p) => p && fs.existsSync(p))
      if (existing.length === 0) {
        return { ok: false, error: '文件不存在或已离线' }
      }

      if (mode === 'light_image' && existing.length === 1) {
        const singlePath = existing[0]
        const ext = path.extname(singlePath).toLowerCase()
        try {
          let pipeline: sharp.Sharp | null = null
          if (isPsdExt(ext)) {
            const psdPng = await renderPsdToPngBuffer(singlePath, 1600)
            if (psdPng) pipeline = sharp(psdPng)
          } else if (isTgaExt(ext) || ext === '.hdr') {
            const buf = await fsp.readFile(singlePath)
            const decoded = isTgaExt(ext) ? decodeTgaToRgba(buf) : decodeHdrToRgba(buf)
            if (decoded) {
              pipeline = sharp(decoded.data, {
                raw: { width: decoded.width, height: decoded.height, channels: 4 }
              })
            }
          } else if (ext === '.svg') {
            pipeline = sharp(singlePath, { failOn: 'none', density: 180 })
          } else {
            pipeline = sharp(singlePath, { failOn: 'none', pages: 1 })
          }

          if (pipeline) {
            const meta = await pipeline.metadata().catch(() => null)
            const hasAlpha = Boolean(meta?.hasAlpha)
            const resized = pipeline
              .rotate()
              .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
            const outBuf = hasAlpha
              ? await resized.png({ compressionLevel: 7 }).toBuffer()
              : await resized.jpeg({ quality: 86, mozjpeg: true }).toBuffer()
            const img = nativeImage.createFromBuffer(outBuf)
            if (!img.isEmpty()) {
              const sz = img.getSize()
              clipboard.writeImage(img)
              return { ok: true, width: sz.width, height: sz.height }
            }
          }
        } catch {
          // fall through to thumbnail / nativeImage fallback
        }

        // Fallback for RAW/HEIC/exotic codecs: try generated thumbnail or nativeImage
        try {
          const asset = getAssetByPath(singlePath)
          const cleanThumb = stripThumbVersion(asset?.thumbPath)
          if (cleanThumb) {
            const thumbFull = resolveSafeThumbPath(cleanThumb)
            if (thumbFull && fs.existsSync(thumbFull)) {
              const pngBuf = await sharp(thumbFull)
                .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
                .png()
                .toBuffer()
              const img = nativeImage.createFromBuffer(pngBuf)
              if (!img.isEmpty()) {
                const sz = img.getSize()
                clipboard.writeImage(img)
                return { ok: true, width: sz.width, height: sz.height }
              }
            }
          }
        } catch {
          // ignore
        }

        const nativeImg = nativeImage.createFromPath(singlePath)
        if (!nativeImg.isEmpty()) {
          const sz = nativeImg.getSize()
          const finalImg =
            sz.width > 1600 || sz.height > 1600
              ? nativeImg.resize(
                  sz.width >= sz.height ? { width: 1600, quality: 'good' } : { height: 1600, quality: 'good' }
                )
              : nativeImg
          const outSz = finalImg.getSize()
          clipboard.writeImage(finalImg)
          return { ok: true, width: outSz.width, height: outSz.height }
        }
        return { ok: false, error: '无法生成适合聊天的轻量图像' }
      }

      if (mode === 'image' && existing.length === 1) {
        const singlePath = existing[0]
        const ext = path.extname(singlePath)
        if (isPsdExt(ext)) {
          const psdPng = await renderPsdToPngBuffer(singlePath, 2560)
          if (psdPng) {
            const img = nativeImage.createFromBuffer(psdPng)
            if (!img.isEmpty()) {
              clipboard.writeImage(img)
              return { ok: true }
            }
          }
          return { ok: false, error: '无法将此 PSD/PSB 文件渲染为剪贴板图像' }
        }

        try {
          const isSvg = ext.toLowerCase() === '.svg'
          const pngBuf = await sharp(
            singlePath,
            isSvg ? { failOn: 'none', pages: 1, density: 200 } : { failOn: 'none', pages: 1 }
          )
            .rotate()
            .png()
            .toBuffer()
          const img = nativeImage.createFromBuffer(pngBuf)
          if (!img.isEmpty()) {
            clipboard.writeImage(img)
            return { ok: true }
          }
        } catch {
          // fallback to nativeImage directly
          const img = nativeImage.createFromPath(singlePath)
          if (!img.isEmpty()) {
            clipboard.writeImage(img)
            return { ok: true }
          }
        }
        return { ok: false, error: '无法将此文件转为剪贴板图像' }
      }

      if (process.platform === 'win32') {
        // Stream UTF-8 JSON via stdin to completely bypass Win32's 32,767-char command-line limit
        const psScript = [
          '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms',
          '$json = [Console]::In.ReadToEnd()',
          '$paths = ConvertFrom-Json $json',
          'if ($paths -is [string]) { $paths = @($paths) }',
          '$list = New-Object System.Collections.Specialized.StringCollection',
          'foreach ($p in $paths) { if (Test-Path -LiteralPath $p) { [void]$list.Add($p) } }',
          'if ($list.Count -gt 0) { [System.Windows.Forms.Clipboard]::SetFileDropList($list) }'
        ].join('; ')

        return new Promise((resolve) => {
          let settled = false
          const finish = (res: { ok: boolean; error?: string }) => {
            if (settled) return
            settled = true
            resolve(res)
          }

          try {
            const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript], {
              windowsHide: true,
              stdio: ['pipe', 'ignore', 'ignore']
            })
            const timer = setTimeout(() => {
              try {
                child.kill()
              } catch {
                // ignore
              }
              clipboard.writeText(existing.join('\n'))
              finish({ ok: false, error: '复制文件到系统剪贴板超时' })
            }, 10000)

            child.on('error', () => {
              clearTimeout(timer)
              clipboard.writeText(existing.join('\n'))
              finish({ ok: false, error: '复制文件到系统剪贴板失败' })
            })
            child.on('close', (code) => {
              clearTimeout(timer)
              if (code === 0) {
                finish({ ok: true })
              } else {
                clipboard.writeText(existing.join('\n'))
                finish({ ok: false, error: '复制文件到系统剪贴板失败' })
              }
            })

            child.stdin.on('error', () => undefined)
            child.stdin.end(Buffer.from(JSON.stringify(existing), 'utf8'))
          } catch {
            clipboard.writeText(existing.join('\n'))
            finish({ ok: false, error: '复制文件到系统剪贴板失败' })
          }
        })
      }

      clipboard.writeText(existing.join('\n'))
      return { ok: true }
    }
  )

  ipcMain.on('system:startDragOut', (event, filePaths: string[], thumbPath?: string | null) => {
    const notifyDragEnded = () => {
      setTimeout(() => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('event:drag-out-ended')
        }
      }, 160)
    }

    const existing = (Array.isArray(filePaths) ? filePaths : []).filter((p) => p && fs.existsSync(p))
    if (existing.length === 0) {
      notifyDragEnded()
      return
    }

    let iconImg: Electron.NativeImage | null = null
    const cleanThumb = stripThumbVersion(thumbPath)
    if (cleanThumb) {
      const thumbFull = resolveSafeThumbPath(cleanThumb)
      if (thumbFull && fs.existsSync(thumbFull)) {
        try {
          const loaded = nativeImage.createFromBuffer(fs.readFileSync(thumbFull))
          if (!loaded.isEmpty()) {
            iconImg = loaded.resize({ width: 64, height: 64, quality: 'good' })
          }
        } catch {
          iconImg = null
        }
      }
    }
    if (!iconImg || iconImg.isEmpty()) {
      const candidates = [
        path.join(__dirname, '../../resources/icon.png'),
        path.join(process.resourcesPath || '', 'icon.png')
      ]
      const iconPath = candidates.find((p) => p && fs.existsSync(p))
      if (iconPath) {
        try {
          iconImg = nativeImage.createFromBuffer(fs.readFileSync(iconPath)).resize({ width: 48, height: 48 })
        } catch {
          iconImg = nativeImage.createEmpty()
        }
      } else {
        iconImg = nativeImage.createEmpty()
      }
    }

    try {
      event.sender.startDrag({
        file: existing[0],
        files: existing,
        icon: iconImg
      })
    } catch {
      // ignore drag errors
    } finally {
      if (process.platform === 'win32') {
        notifyDragEnded()
      }
    }
  })

  ipcMain.handle('quickSearch:hide', () => {
    hideQuickSearchWindow()
  })

  ipcMain.handle('quickSearch:openAssetInMain', (_e, assetId: number) => {
    openAssetInMainWindow(assetId)
  })

  ipcMain.handle('quickSearch:getShortcutStatus', () => getQuickSearchShortcutStatus())

  ipcMain.handle('system:checkFfmpeg', () => resolveFfmpeg(true))
  ipcMain.handle('system:getAppInfo', () => getAppInfo())

  ipcMain.handle('system:windowMinimize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win && !win.isDestroyed()) win.minimize()
  })

  ipcMain.handle('system:windowToggleMaximize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return false
    if (win.isMaximized()) {
      win.unmaximize()
      return false
    }
    win.maximize()
    return true
  })

  ipcMain.handle('system:windowClose', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win && !win.isDestroyed()) win.close()
  })

  ipcMain.handle('system:windowIsMaximized', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    return Boolean(win && !win.isDestroyed() && win.isMaximized())
  })

  // ===================== Cloud Updater (GitHub Releases) =====================
  ipcMain.handle('updater:getState', () => cloudUpdater.getState())
  ipcMain.handle('updater:check', (_e, opts?: { silent?: boolean }) => cloudUpdater.checkForUpdates(opts))
  ipcMain.handle('updater:download', (_e, kind?: 'installer' | 'portable') => cloudUpdater.downloadUpdate(kind))
  ipcMain.handle('updater:cancelDownload', () => cloudUpdater.cancelDownload())
  ipcMain.handle('updater:install', () => cloudUpdater.installDownloadedUpdate())
  ipcMain.handle('updater:openReleasesPage', () => cloudUpdater.openReleasesPage())

  // ===================== Clipboard & Drag-Drop Multi-File Import =====================
  ipcMain.handle('clipboard:inspect', (_e, targetGroupId?: number | null) => inspectClipboard(targetGroupId))

  ipcMain.handle('clipboard:inspectPaths', (_e, paths: string[], targetGroupId?: number | null) =>
    inspectImportPaths(paths, targetGroupId)
  )

  ipcMain.handle(
    'clipboard:commitImport',
    async (
      _e,
      opts: {
        targetGroupId?: number | null
        filePaths?: string[]
        resolutions?: Record<string, 'replace' | 'skip' | 'keep_both'>
      }
    ) => {
      const res = await commitClipboardImport(opts)
      if (res.ok) {
        broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
      }
      return res
    }
  )

  ipcMain.handle('clipboard:getStats', () => getClipboardStats())

  ipcMain.handle('clipboard:pickAndMoveDir', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const current = await getClipboardStats()
    const res = await dialog.showOpenDialog(win, {
      title: '选择剪贴板图片存放目录（将自动迁移已有图片）',
      defaultPath: current.dir,
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const chosen = path.resolve(res.filePaths[0])
    if (chosen.toLowerCase() === current.dir.toLowerCase()) return null

    const result = await migrateClipboardDir(chosen, false)
    broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    return result
  })

  ipcMain.handle('clipboard:resetDir', async () => {
    const current = await getClipboardStats()
    if (!current.isCustom) return null
    const result = await migrateClipboardDir('', true)
    broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
    return result
  })

  // ===================== Eagle Lossless Migration =====================
  ipcMain.handle('eagle:pickLibrary', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const res = await dialog.showOpenDialog(win, {
      title: '选择 Eagle 资源库目录（如 xxx.library）',
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return inspectEagleLibrary(res.filePaths[0])
  })

  ipcMain.handle('eagle:pickTargetDir', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const res = await dialog.showOpenDialog(win, {
      title: '选择迁移后文件的存放目录（如 E:\\素材库）',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return path.resolve(res.filePaths[0])
  })

  ipcMain.handle(
    'eagle:migrate',
    async (_e, opts: { eagleDir: string; targetDir: string; deleteOriginals: boolean }) => {
      const result = await migrateFromEagle(opts, (progress) => {
        broadcast('event:eagle-progress', progress)
      })
      broadcast('event:assets-changed', undefined, { invalidateProtocol: true })
      return result
    }
  )

  // ===================== Web Clipper Browser Extension Bridge =====================
  webClipperBridge.setCallbacks({
    onAssetsImported: (info) => {
      broadcast('event:assets-changed')
      broadcast('event:webclipper-imported', info)
    },
    onFocusRequested: () => {
      showAndFocusMainWindow()
    }
  })

  ipcMain.handle('webClipper:getStatus', () => webClipperBridge.getStatus())

  ipcMain.handle('webClipper:restart', () => webClipperBridge.syncWithSettings())

  ipcMain.handle('webClipper:openExtensionFolder', async () => {
    const extDir = getBrowserExtensionDir()
    if (fs.existsSync(extDir)) {
      await shell.openPath(extDir)
      return { ok: true, path: extDir }
    }
    return { ok: false, path: extDir }
  })
}
