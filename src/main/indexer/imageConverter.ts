import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import sharp from 'sharp'
import { trashItemsBatch } from '../utils/batchTrash'
import { getDb } from '../db'
import {
  assignAssetsToGroups,
  getAssetById,
  listSourceRoots,
  setAssetsFavorite,
  updateAssetNote
} from '../db/repositories'
import { isPsdExt } from '@shared/mediaTypes'
import type {
  ImageConvertOptions,
  ImageConvertResult,
  ImageResizeOptions,
  ImageResizeResult
} from '@shared/types'
import { invalidateMediaProtocolCache } from '../protocol'
import { renderPsdToPngBuffer } from './psd'
import { indexScanner } from './scanner'
import { thumbnailQueue } from './thumbnailer'
import { watcherManager } from './watcher'

const CONCURRENCY = 3

function makeUniqueOutPath(
  dir: string,
  baseName: string,
  targetExt: string,
  reservedPaths: Set<string>
): string {
  let candidate = path.join(dir, `${baseName}${targetExt}`)
  let counter = 2
  while (fs.existsSync(candidate) || reservedPaths.has(candidate.toLowerCase())) {
    candidate = path.join(dir, `${baseName} (${counter})${targetExt}`)
    counter++
  }
  reservedPaths.add(candidate.toLowerCase())
  return candidate
}

function findMatchingRootId(filePath: string, roots: Array<{ id: number; path: string }>): number | null {
  const normFile = path.resolve(filePath).toLowerCase()
  let bestId: number | null = null
  let bestLen = -1
  for (const r of roots) {
    const normRoot = path.resolve(r.path).toLowerCase()
    const prefix = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep
    if (normFile.startsWith(prefix) && normRoot.length > bestLen) {
      bestLen = normRoot.length
      bestId = r.id
    }
  }
  return bestId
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

export interface InternalImageConvertResult extends ImageConvertResult {
  trashedAssetIds: number[]
}

export async function convertImageAssets(opts: ImageConvertOptions): Promise<InternalImageConvertResult> {
  const uniqueIds = Array.from(new Set(opts.assetIds))
  const quality = Math.max(10, Math.min(100, Math.round(opts.quality || 90)))
  const background = opts.background?.trim() || '#ffffff'
  const targetExt = opts.targetFormat === 'jpg' ? '.jpg' : `.${opts.targetFormat}`

  if (opts.outputMode === 'custom_dir') {
    if (!opts.outputDir || !fs.existsSync(opts.outputDir)) {
      throw new Error('请选择有效的输出文件夹')
    }
  }

  const roots = listSourceRoots()
  const assetsById = new Map<number, NonNullable<ReturnType<typeof getAssetById>>>()
  const affectedRootIds = new Set<number>()
  for (const id of uniqueIds) {
    const a = getAssetById(id)
    if (a) {
      assetsById.set(id, a)
      affectedRootIds.add(a.rootId)
    }
  }
  if (opts.outputMode === 'custom_dir' && opts.outputDir) {
    const outRootId = findMatchingRootId(opts.outputDir, roots)
    if (outRootId != null) affectedRootIds.add(outRootId)
  }
  const reservedPaths = new Set<string>()
  let converted = 0
  let skipped = 0
  const failed: Array<{ fileName: string; error: string }> = []
  const createdAssetIds: number[] = []
  const originalsToTrash: Array<{ id: number; filePath: string }> = []
  const trashedAssetIds: number[] = []

  await watcherManager.withSuppressedRoots(affectedRootIds, async () => {
    let cursor = 0

    const worker = async () => {
      while (cursor < uniqueIds.length) {
        const idx = cursor++
        const assetId = uniqueIds[idx]
        const asset = assetsById.get(assetId) ?? getAssetById(assetId)
        if (!asset) {
          skipped++
          continue
        }
        if (asset.mediaType !== 'image') {
          failed.push({ fileName: asset.fileName, error: '仅支持图片类型文件转换' })
          continue
        }
        if (!fs.existsSync(asset.filePath)) {
          failed.push({ fileName: asset.fileName, error: '原文件不存在或已离线' })
          continue
        }

        try {
          const outDir = opts.outputMode === 'custom_dir' ? path.resolve(opts.outputDir!) : path.dirname(asset.filePath)
          await fsp.mkdir(outDir, { recursive: true })

          const parsed = path.parse(asset.fileName)
          const outPath = makeUniqueOutPath(outDir, parsed.name, targetExt, reservedPaths)

          let pipeline: sharp.Sharp
          if (isPsdExt(asset.ext)) {
            const pngBuf = await renderPsdToPngBuffer(asset.filePath, 4096)
            if (!pngBuf) {
              throw new Error('无法将此 PSD/PSB 文件渲染为图像')
            }
            pipeline = sharp(pngBuf)
          } else if (asset.ext.toLowerCase() === '.svg') {
            pipeline = sharp(asset.filePath, { failOn: 'none', density: 200 })
          } else {
            pipeline = sharp(asset.filePath, { failOn: 'none', pages: 1 })
          }

          pipeline = pipeline.rotate()

          switch (opts.targetFormat) {
            case 'jpg':
              pipeline = pipeline.flatten({ background }).jpeg({ quality, mozjpeg: true })
              break
            case 'png':
              pipeline = pipeline.png({ compressionLevel: 6 })
              break
            case 'webp':
              pipeline = pipeline.webp({ quality })
              break
            case 'avif':
              pipeline = pipeline.avif({ quality })
              break
            case 'tiff':
              pipeline = pipeline.tiff({ compression: 'lzw' })
              break
          }

          await pipeline.toFile(outPath)

          const outStat = await fsp.stat(outPath).catch(() => null)
          if (!outStat || outStat.size === 0) {
            throw new Error('输出文件为空')
          }

          converted++

          const targetRootId = opts.outputMode === 'same_dir' ? asset.rootId : findMatchingRootId(outPath, roots)
          if (targetRootId != null) {
            await indexScanner.indexSingleFile(targetRootId, outPath, undefined, { allowRelink: false })
            const createdId = findAssetIdByPath(outPath)
            if (createdId != null) {
              createdAssetIds.push(createdId)
              if (opts.copyMetadata) {
                if (asset.groupIds.length > 0) {
                  assignAssetsToGroups([createdId], asset.groupIds)
                }
                if (asset.note && asset.note.trim().length > 0) {
                  updateAssetNote(createdId, asset.note)
                }
                if (asset.isFavorite) {
                  setAssetsFavorite([createdId], true)
                }
              }
            }
          }

          if (opts.trashOriginal) {
            originalsToTrash.push({ id: asset.id, filePath: asset.filePath })
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          failed.push({ fileName: asset.fileName, error: msg || '转换失败' })
        }
      }
    }

    const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, uniqueIds.length)) }, () => worker())
    await Promise.all(workers)

    if (originalsToTrash.length > 0) {
      const batchRes = await trashItemsBatch(originalsToTrash.map((x) => x.filePath))
      const norm = (p: string) => {
        const r = path.resolve(p)
        return process.platform === 'win32' ? r.toLowerCase() : r
      }
      for (const item of originalsToTrash) {
        if (!batchRes.failed.has(norm(item.filePath))) {
          trashedAssetIds.push(item.id)
        }
      }
    }
  })

  return {
    converted,
    skipped,
    failed,
    createdAssetIds,
    trashedOriginals: trashedAssetIds.length,
    trashedAssetIds
  }
}

export interface InternalImageResizeResult extends ImageResizeResult {
  trashedAssetIds: number[]
}

function getOrientedDims(meta: sharp.Metadata): { width: number; height: number } | null {
  const w = meta.width ?? 0
  const h = meta.height ?? 0
  if (w <= 0 || h <= 0) return null
  const orient = meta.orientation ?? 1
  if (orient >= 5 && orient <= 8) {
    return { width: h, height: w }
  }
  return { width: w, height: h }
}

function resolveResizeFormatExt(originalExt: string): { ext: string; format: 'jpg' | 'png' | 'webp' | 'avif' | 'tiff' } {
  const lower = originalExt.toLowerCase()
  if (lower === '.jpg' || lower === '.jpeg') return { ext: lower, format: 'jpg' }
  if (lower === '.webp') return { ext: '.webp', format: 'webp' }
  if (lower === '.avif') return { ext: '.avif', format: 'avif' }
  if (lower === '.tif' || lower === '.tiff') return { ext: lower, format: 'tiff' }
  // PNG, BMP, GIF, PSD, SVG etc. safely encode as lossless PNG
  return { ext: '.png', format: 'png' }
}

export async function resizeImageAssets(opts: ImageResizeOptions): Promise<InternalImageResizeResult> {
  const uniqueIds = Array.from(new Set(opts.assetIds))
  const quality = Math.max(10, Math.min(100, Math.round(opts.quality || 90)))

  if (opts.outputMode === 'custom_dir') {
    if (!opts.outputDir || !fs.existsSync(opts.outputDir)) {
      throw new Error('请选择有效的输出文件夹')
    }
  }

  const roots = listSourceRoots()
  const assetsById = new Map<number, NonNullable<ReturnType<typeof getAssetById>>>()
  const affectedRootIds = new Set<number>()
  for (const id of uniqueIds) {
    const a = getAssetById(id)
    if (a) {
      assetsById.set(id, a)
      affectedRootIds.add(a.rootId)
    }
  }
  if (opts.outputMode === 'custom_dir' && opts.outputDir) {
    const outRootId = findMatchingRootId(opts.outputDir, roots)
    if (outRootId != null) affectedRootIds.add(outRootId)
  }
  const reservedPaths = new Set<string>()
  let resized = 0
  let skipped = 0
  const failed: Array<{ fileName: string; error: string }> = []
  const createdAssetIds: number[] = []
  const updatedAssetIds: number[] = []
  const originalsToTrash: Array<{ id: number; filePath: string }> = []
  const trashedAssetIds: number[] = []

  await watcherManager.withSuppressedRoots(affectedRootIds, async () => {
    let cursor = 0

    const worker = async () => {
      while (cursor < uniqueIds.length) {
        const idx = cursor++
        const assetId = uniqueIds[idx]
        const asset = assetsById.get(assetId) ?? getAssetById(assetId)
        if (!asset) {
          skipped++
          continue
        }
        if (asset.mediaType !== 'image') {
          failed.push({ fileName: asset.fileName, error: '仅支持图片类型文件调整尺寸' })
          continue
        }
        if (!fs.existsSync(asset.filePath)) {
          failed.push({ fileName: asset.fileName, error: '原文件不存在或已离线' })
          continue
        }

        try {
          let sourceBufferOrPath: string | Buffer = asset.filePath
          let sharpOpts: sharp.SharpOptions | undefined = { failOn: 'none', pages: 1 }

          if (isPsdExt(asset.ext)) {
            const pngBuf = await renderPsdToPngBuffer(asset.filePath, 8192)
            if (!pngBuf) {
              throw new Error('无法将此 PSD/PSB 文件渲染为图像')
            }
            sourceBufferOrPath = pngBuf
            sharpOpts = undefined
          } else if (asset.ext.toLowerCase() === '.svg') {
            sharpOpts = { failOn: 'none', density: 200 }
          } else if (opts.outputMode === 'overwrite') {
            // Read into memory first when overwriting so Windows never holds a read lock on the file we replace
            sourceBufferOrPath = await fsp.readFile(asset.filePath)
          }

          const probe = sharp(sourceBufferOrPath, sharpOpts)
          const meta = await probe.metadata()
          const origDims = getOrientedDims(meta) ??
            (asset.width && asset.height ? { width: asset.width, height: asset.height } : null)
          if (!origDims) {
            throw new Error('无法读取原图分辨率尺寸')
          }

          let resizeCfg: sharp.ResizeOptions
          if (opts.mode === 'percent') {
            const pct = Math.max(1, Math.min(1000, Number(opts.percent) || 100))
            const targetW = Math.max(1, Math.round((origDims.width * pct) / 100))
            const targetH = Math.max(1, Math.round((origDims.height * pct) / 100))
            resizeCfg = {
              width: targetW,
              height: targetH,
              fit: 'fill',
              withoutEnlargement: opts.withoutEnlargement && pct <= 100,
              kernel: sharp.kernel.lanczos3
            }
          } else if (opts.mode === 'long_edge') {
            const edge = Math.max(1, Math.round(Number(opts.edgeLength) || Math.max(origDims.width, origDims.height)))
            resizeCfg =
              origDims.width >= origDims.height
                ? {
                    width: edge,
                    withoutEnlargement: opts.withoutEnlargement,
                    kernel: sharp.kernel.lanczos3
                  }
                : {
                    height: edge,
                    withoutEnlargement: opts.withoutEnlargement,
                    kernel: sharp.kernel.lanczos3
                  }
          } else if (opts.mode === 'short_edge') {
            const edge = Math.max(1, Math.round(Number(opts.edgeLength) || Math.min(origDims.width, origDims.height)))
            resizeCfg =
              origDims.width <= origDims.height
                ? {
                    width: edge,
                    withoutEnlargement: opts.withoutEnlargement,
                    kernel: sharp.kernel.lanczos3
                  }
                : {
                    height: edge,
                    withoutEnlargement: opts.withoutEnlargement,
                    kernel: sharp.kernel.lanczos3
                  }
          } else {
            // 'dimensions'
            const reqW = opts.width && opts.width > 0 ? Math.round(opts.width) : undefined
            const reqH = opts.height && opts.height > 0 ? Math.round(opts.height) : undefined
            if (!reqW && !reqH) {
              throw new Error('请填写有效的目标宽度或高度')
            }
            if (opts.keepAspectRatio) {
              resizeCfg = {
                width: reqW,
                height: reqH,
                fit: 'inside',
                withoutEnlargement: opts.withoutEnlargement,
                kernel: sharp.kernel.lanczos3
              }
            } else {
              resizeCfg = {
                width: reqW ?? origDims.width,
                height: reqH ?? origDims.height,
                fit: opts.fit === 'cover' ? 'cover' : 'fill',
                withoutEnlargement: opts.withoutEnlargement,
                kernel: sharp.kernel.lanczos3
              }
            }
          }

          const { ext: outExt, format: outFormat } = resolveResizeFormatExt(asset.ext)
          const canOverwriteSameFormat =
            opts.outputMode === 'overwrite' &&
            !isPsdExt(asset.ext) &&
            asset.ext.toLowerCase() !== '.svg' &&
            asset.ext.toLowerCase() !== '.gif' &&
            asset.ext.toLowerCase() !== '.bmp'

          let pipeline = sharp(sourceBufferOrPath, sharpOpts).rotate().resize(resizeCfg)

          switch (outFormat) {
            case 'jpg':
              pipeline = pipeline.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true })
              break
            case 'webp':
              pipeline = pipeline.webp({ quality })
              break
            case 'avif':
              pipeline = pipeline.avif({ quality })
              break
            case 'tiff':
              pipeline = pipeline.tiff({ compression: 'lzw' })
              break
            case 'png':
            default:
              pipeline = pipeline.png({ compressionLevel: 6 })
              break
          }

          const { data: outBuf, info: outInfo } = await pipeline.toBuffer({ resolveWithObject: true })
          if (!outBuf || outBuf.length === 0) {
            throw new Error('输出文件为空')
          }

          const outW = outInfo.width || origDims.width
          const outH = outInfo.height || origDims.height

          if (canOverwriteSameFormat) {
            const dir = path.dirname(asset.filePath)
            const tmpPath = path.join(dir, `.pv_resize_${asset.id}_${Date.now()}${outExt}`)
            try {
              await fsp.writeFile(tmpPath, outBuf)
              try {
                await fsp.rename(tmpPath, asset.filePath)
              } catch {
                // Fallback on Windows when rename across locked target fails
                await fsp.writeFile(asset.filePath, outBuf)
              }
            } finally {
              await fsp.unlink(tmpPath).catch(() => undefined)
            }
            resized++
            updatedAssetIds.push(asset.id)
            invalidateMediaProtocolCache()
            // Re-index dimensions/size/fingerprint; indexSingleFile clears thumb_path & enqueues fresh thumbnail
            await indexScanner.indexSingleFile(asset.rootId, asset.filePath, undefined, { allowRelink: false })
          } else {
            const outDir = opts.outputMode === 'custom_dir' ? path.resolve(opts.outputDir!) : path.dirname(asset.filePath)
            await fsp.mkdir(outDir, { recursive: true })
            const parsed = path.parse(asset.fileName)
            const baseNameWithSize = `${parsed.name}_${outW}x${outH}`
            const outPath = makeUniqueOutPath(outDir, baseNameWithSize, outExt, reservedPaths)
            await fsp.writeFile(outPath, outBuf)

            resized++

            const targetRootId = opts.outputMode === 'custom_dir' ? findMatchingRootId(outPath, roots) : asset.rootId
            if (targetRootId != null) {
              await indexScanner.indexSingleFile(targetRootId, outPath, undefined, { allowRelink: false })
              const createdId = findAssetIdByPath(outPath)
              if (createdId != null) {
                createdAssetIds.push(createdId)
                if (opts.copyMetadata) {
                  if (asset.groupIds.length > 0) {
                    assignAssetsToGroups([createdId], asset.groupIds)
                  }
                  if (asset.note && asset.note.trim().length > 0) {
                    updateAssetNote(createdId, asset.note)
                  }
                  if (asset.isFavorite) {
                    setAssetsFavorite([createdId], true)
                  }
                }
              }
            }

            if (opts.trashOriginal && opts.outputMode !== 'overwrite') {
              originalsToTrash.push({ id: asset.id, filePath: asset.filePath })
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          failed.push({ fileName: asset.fileName, error: msg || '调整尺寸失败' })
        }
      }
    }

    const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, uniqueIds.length)) }, () => worker())
    await Promise.all(workers)

    if (originalsToTrash.length > 0) {
      const batchRes = await trashItemsBatch(originalsToTrash.map((x) => x.filePath))
      const norm = (p: string) => {
        const r = path.resolve(p)
        return process.platform === 'win32' ? r.toLowerCase() : r
      }
      for (const item of originalsToTrash) {
        if (!batchRes.failed.has(norm(item.filePath))) {
          trashedAssetIds.push(item.id)
        }
      }
    }
  })

  return {
    resized,
    skipped,
    failed,
    createdAssetIds,
    updatedAssetIds,
    trashedOriginals: trashedAssetIds.length,
    trashedAssetIds
  }
}
