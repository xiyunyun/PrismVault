import fs from 'fs'
import path from 'path'
import sharp from 'sharp'
import { getCadThumbCacheDir, getThumbCacheDir, isShuttingDown } from '../db'
import {
  getAssetsMissingColors,
  mergeAssetExtraMeta,
  updateAssetDominantColors,
  updateAssetThumbAndDims
} from '../db/repositories'
import { extractDominantColors } from './colorExtractor'
import { extractVideoFrame } from './ffmpeg'
import { renderPsdToWebp } from './psd'
import { renderCadToWebp } from './cad'
import { extractEmbeddedPreviewJpeg } from './rawExif'
import { renderTextureToWebp } from './textureDecoder'
import { extractArchiveCoverBuffer, extractOfficeCoverBuffer } from './zipArchive'
import {
  isAiVectorExt,
  isArchiveExt,
  isCadExt,
  isHdriExt,
  isHeicExt,
  isOfficeExt,
  isPsdExt,
  isRawImageExt,
  isTgaExt,
  needsTranscodedImagePreview,
  stripThumbVersion,
  type MediaType
} from '@shared/mediaTypes'
import type { ThumbProgress } from '@shared/types'

export interface ThumbJob {
  assetId: number
  filePath: string
  ext: string
  mediaType: MediaType
  duration?: number | null
}

type ThumbReadyListener = (payload: {
  assetId: number
  thumbPath: string
  width?: number | null
  height?: number | null
  dominantColors?: string[]
}) => void

type ThumbProgressListener = (progress: ThumbProgress) => void

const MAX_CONCURRENCY = 4

class ThumbnailQueue {
  private queue: ThumbJob[] = []
  private head = 0
  private queuedIds = new Set<number>()
  private activeCount = 0
  private generation = 0
  private drainWaiters: Array<() => void> = []
  private batchTotal = 0
  private batchCompleted = 0
  private lastEmitAt = 0
  private colorBackfillRunning = false
  private listeners = new Set<ThumbReadyListener>()
  private progressListeners = new Set<ThumbProgressListener>()

  onReady(listener: ThumbReadyListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onProgress(listener: ThumbProgressListener): () => void {
    this.progressListeners.add(listener)
    return () => this.progressListeners.delete(listener)
  }

  private emitProgress(force = false): void {
    const queuedLen = this.queue.length - this.head
    const pending = queuedLen + this.activeCount
    const running = pending > 0
    const now = Date.now()
    if (!force && running && now - this.lastEmitAt < 120) return
    this.lastEmitAt = now

    const payload: ThumbProgress = running
      ? {
          running: true,
          completed: this.batchCompleted,
          total: Math.max(this.batchTotal, this.batchCompleted + pending),
          pending
        }
      : { running: false, completed: 0, total: 0, pending: 0 }

    if (!running) {
      this.batchTotal = 0
      this.batchCompleted = 0
    }

    for (const listener of this.progressListeners) {
      listener(payload)
    }
  }

  enqueue(job: ThumbJob): void {
    if (isShuttingDown()) return
    if (this.queuedIds.has(job.assetId)) return
    const isSupportedCad = job.mediaType === 'model' && isCadExt(job.ext)
    const isSupportedDocOrZip = job.mediaType === 'text' && (isOfficeExt(job.ext) || isArchiveExt(job.ext))
    if (
      job.mediaType !== 'image' &&
      job.mediaType !== 'video' &&
      job.mediaType !== 'audio' &&
      !isSupportedCad &&
      !isSupportedDocOrZip
    ) {
      return
    }
    this.queuedIds.add(job.assetId)
    this.queue.push(job)
    this.batchTotal++
    this.emitProgress()
    this.pump()
  }

  clear(): void {
    this.generation++
    this.queue = []
    this.head = 0
    this.queuedIds.clear()
    this.batchTotal = 0
    this.batchCompleted = 0
    this.emitProgress(true)
  }

  async clearAndDrain(): Promise<void> {
    this.clear()
    if (this.activeCount === 0) return
    await new Promise<void>((resolve) => {
      this.drainWaiters.push(resolve)
    })
  }

  /**
   * Low-priority background backfill of dominant color swatches for existing images/videos
   * that already have thumbnails from earlier versions.
   */
  async backfillMissingColors(): Promise<number> {
    if (this.colorBackfillRunning || isShuttingDown()) return 0
    this.colorBackfillRunning = true
    let processed = 0
    let afterId = 0
    try {
      const cacheDir = getThumbCacheDir()
      while (!isShuttingDown()) {
        const batch = getAssetsMissingColors(300, afterId)
        if (batch.length === 0) break
        afterId = batch[batch.length - 1].id

        for (const item of batch) {
          if (isShuttingDown()) break
          const cleanThumb = stripThumbVersion(item.thumbPath)
          const hasThumbOnDisk = Boolean(cleanThumb && fs.existsSync(path.join(cacheDir, cleanThumb)))
          if (
            !hasThumbOnDisk &&
            (item.mediaType === 'video' ||
              needsTranscodedImagePreview(item.ext) ||
              isAiVectorExt(item.ext) ||
              isHdriExt(item.ext) ||
              isArchiveExt(item.ext))
          ) {
            // Leave dominant_colors NULL until thumbnailQueue / renderer generates its WebP thumbnail
            continue
          }

          const candidatePath = hasThumbOnDisk
            ? path.join(cacheDir, cleanThumb)
            : item.mediaType === 'image' && fs.existsSync(item.filePath)
              ? item.filePath
              : null
          if (!candidatePath) {
            if (!isShuttingDown()) updateAssetDominantColors(item.id, [])
            continue
          }
          const colors = await extractDominantColors(candidatePath, 5)
          if (isShuttingDown()) break
          updateAssetDominantColors(item.id, colors)
          processed++
          // Yield every 8 items so UI & SQLite stay silky smooth
          if (processed % 8 === 0) {
            await new Promise((r) => setTimeout(r, 15))
          }
        }
      }
    } finally {
      this.colorBackfillRunning = false
    }
    return processed
  }

  private pump(): void {
    while (this.activeCount < MAX_CONCURRENCY && this.head < this.queue.length) {
      const job = this.queue[this.head++]
      if (this.head > 256 && this.head * 2 >= this.queue.length) {
        this.queue = this.queue.slice(this.head)
        this.head = 0
      } else if (this.head === this.queue.length) {
        this.queue = []
        this.head = 0
      }
      const jobGen = this.generation
      this.activeCount++
      this.processJob(job, jobGen)
        .catch(() => undefined)
        .finally(() => {
          this.activeCount--
          if (jobGen === this.generation) {
            this.batchCompleted++
            this.queuedIds.delete(job.assetId)
            this.emitProgress(this.head >= this.queue.length && this.activeCount === 0)
          }
          if (this.activeCount === 0 && this.drainWaiters.length > 0) {
            const waiters = this.drainWaiters.splice(0, this.drainWaiters.length)
            for (const w of waiters) w()
          }
          this.pump()
        })
    }
  }

  private async processJob(job: ThumbJob, jobGen: number): Promise<void> {
    if (jobGen !== this.generation || isShuttingDown()) return
    if (!fs.existsSync(job.filePath)) return
    const isCad = job.mediaType === 'model' && isCadExt(job.ext)
    const outFile = isCad
      ? path.join(getCadThumbCacheDir(), `${job.assetId}.webp`)
      : path.join(getThumbCacheDir(), `${job.assetId}.webp`)
    const thumbRelName = isCad ? `cad/${job.assetId}.webp` : `${job.assetId}.webp`

    let generated = false
    let width: number | null | undefined
    let height: number | null | undefined

    if (isCad) {
      const res = await renderCadToWebp(job.filePath, outFile)
      generated = res.ok && fs.existsSync(outFile)
      width = res.width
      height = res.height
      if (res.meta) {
        mergeAssetExtraMeta(job.assetId, res.meta)
      }
    } else if (isArchiveExt(job.ext)) {
      const coverBuf = await extractArchiveCoverBuffer(job.filePath)
      if (coverBuf && coverBuf.length >= 64) {
        try {
          const img = sharp(coverBuf, { failOn: 'none', pages: 1 })
          const meta = await img.metadata()
          width = meta.width ?? null
          height = meta.height ?? null
          await img
            .rotate()
            .resize({ width: 480, height: 720, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toFile(outFile)
          generated = fs.existsSync(outFile)
        } catch {
          generated = false
        }
      } else {
        mergeAssetExtraMeta(job.assetId, { noArchiveCover: true })
      }
    } else if (isOfficeExt(job.ext)) {
      const coverBuf = await extractOfficeCoverBuffer(job.filePath)
      if (coverBuf && coverBuf.length >= 64) {
        try {
          const img = sharp(coverBuf, { failOn: 'none', pages: 1 })
          const meta = await img.metadata()
          width = meta.width ?? null
          height = meta.height ?? null
          await img
            .rotate()
            .resize({ width: 480, height: 720, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toFile(outFile)
          generated = fs.existsSync(outFile)
        } catch {
          generated = false
        }
      } else {
        mergeAssetExtraMeta(job.assetId, { noArchiveCover: true })
      }
    } else if (job.mediaType === 'image') {
      const lowerExt = job.ext.toLowerCase()
      if (isAiVectorExt(lowerExt) || lowerExt === '.exr') {
        return
      }
      if (isPsdExt(lowerExt)) {
        const res = await renderPsdToWebp(job.filePath, outFile, 480, 720, 82)
        generated = res.ok && fs.existsSync(outFile)
        width = res.width
        height = res.height
      } else if (isTgaExt(lowerExt) || lowerExt === '.hdr') {
        const res = await renderTextureToWebp(job.filePath, lowerExt, outFile, 480, 720, 82)
        generated = res.ok && fs.existsSync(outFile)
        width = res.width
        height = res.height
      } else if (isRawImageExt(lowerExt) || isHeicExt(lowerExt)) {
        const jpgBuf = await extractEmbeddedPreviewJpeg(job.filePath, lowerExt)
        if (jpgBuf && jpgBuf.length >= 128) {
          try {
            const img = sharp(jpgBuf, { failOn: 'none', pages: 1 })
            const meta = await img.metadata()
            width = meta.width ?? null
            height = meta.height ?? null
            if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 && width && height) {
              ;[width, height] = [height, width]
            }
            await img
              .rotate()
              .resize({ width: 480, height: 720, fit: 'inside', withoutEnlargement: true })
              .webp({ quality: 82 })
              .toFile(outFile)
            generated = fs.existsSync(outFile)
          } catch {
            generated = false
          }
        }
      } else {
        try {
          const img = sharp(job.filePath, { failOn: 'none', pages: 1 })
          const meta = await img.metadata()
          width = meta.width ?? null
          height = meta.height ?? null
          if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 && width && height) {
            ;[width, height] = [height, width]
          }
          await img
            .rotate()
            .resize({ width: 480, height: 720, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 80 })
            .toFile(outFile)
          generated = fs.existsSync(outFile)
        } catch {
          generated = false
        }
      }
    } else if (job.mediaType === 'video') {
      generated = await extractVideoFrame(job.filePath, outFile, job.duration)
    } else if (job.mediaType === 'audio') {
      try {
        const { parseFile: parseAudioFile } = await import('music-metadata')
        const meta = await parseAudioFile(job.filePath, { duration: false, skipCovers: false })
        const pic = meta.common.picture?.[0]
        if (pic && pic.data && pic.data.length > 0) {
          await sharp(Buffer.from(pic.data))
            .resize({ width: 400, height: 400, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toFile(outFile)
          generated = fs.existsSync(outFile)
        } else {
          mergeAssetExtraMeta(job.assetId, { noEmbeddedCover: true })
        }
      } catch {
        generated = false
      }
    }

    if (generated) {
      if (jobGen !== this.generation || isShuttingDown()) return
      const versionedThumb = `${thumbRelName}?v=${Date.now()}`
      updateAssetThumbAndDims(job.assetId, versionedThumb, width, height)
      let dominantColors: string[] | undefined
      if (job.mediaType === 'image' || job.mediaType === 'video') {
        dominantColors = await extractDominantColors(outFile, 5)
        if (jobGen !== this.generation || isShuttingDown()) return
        updateAssetDominantColors(job.assetId, dominantColors)
      }
      for (const listener of this.listeners) {
        listener({ assetId: job.assetId, thumbPath: versionedThumb, width, height, dominantColors })
      }
    }
  }
}

export const thumbnailQueue = new ThumbnailQueue()
