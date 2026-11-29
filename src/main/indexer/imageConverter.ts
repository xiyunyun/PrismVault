import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { shell } from 'electron'
import sharp from 'sharp'
import { getDb } from '../db'
import {
  assignAssetsToGroups,
  getAssetById,
  listSourceRoots,
  setAssetsFavorite,
  updateAssetNote
} from '../db/repositories'
import { isPsdExt } from '@shared/mediaTypes'
import type { ImageConvertOptions, ImageConvertResult } from '@shared/types'
import { renderPsdToPngBuffer } from './psd'
import { indexScanner } from './scanner'

const CONCURRENCY = 3

function makeUniqueOutPath(dir: string, baseName: string, targetExt: string): string {
  let candidate = path.join(dir, `${baseName}${targetExt}`)
  let counter = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${baseName} (${counter})${targetExt}`)
    counter++
  }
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
  let converted = 0
  let skipped = 0
  const failed: Array<{ fileName: string; error: string }> = []
  const createdAssetIds: number[] = []
  const trashedAssetIds: number[] = []

  let cursor = 0

  const worker = async () => {
    while (cursor < uniqueIds.length) {
      const idx = cursor++
      const assetId = uniqueIds[idx]
      const asset = getAssetById(assetId)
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
        const outPath = makeUniqueOutPath(outDir, parsed.name, targetExt)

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
          await indexScanner.indexSingleFile(targetRootId, outPath)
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
          try {
            await shell.trashItem(asset.filePath)
            trashedAssetIds.push(asset.id)
          } catch {
            // Keep converted file even if trashing original fails
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        failed.push({ fileName: asset.fileName, error: msg || '转换失败' })
      }
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, uniqueIds.length)) }, () => worker())
  await Promise.all(workers)

  return {
    converted,
    skipped,
    failed,
    createdAssetIds,
    trashedOriginals: trashedAssetIds.length,
    trashedAssetIds
  }
}
