import fs from 'fs/promises'
import sharp from 'sharp'
import {
  decodeTextBuffer,
  isAiVectorExt,
  isArchiveExt,
  isCadExt,
  isFontExt,
  isHdriExt,
  isHeicExt,
  isOfficeExt,
  isPsdExt,
  isRawImageExt,
  isReadableTextExt,
  isTgaExt,
  type MediaType
} from '@shared/mediaTypes'
import type { AssetExtraMeta } from '@shared/types'
import { probeVideo } from './ffmpeg'
import { extractPsdMetadata } from './psd'
import { extractCadHeaderVersion } from './cad'
import { buildAiSearchSnippet, extractAiGenerationMeta } from './aiMeta'
import { extractFontMetadata } from './fontMeta'
import { extractExifMeta } from './rawExif'
import { getTextureDims } from './textureDecoder'
import { extractOfficeSearchSnippet, listArchiveEntries } from './zipArchive'

export interface ExtractedMetadata {
  width: number | null
  height: number | null
  duration: number | null
  extraMeta: AssetExtraMeta | null
  textSnippet: string | null
}

const MAX_SNIPPET_BYTES = 4096
const MAX_FULL_TEXT_STATS_BYTES = 1024 * 1024 // 1MB

export async function extractAssetMetadata(
  filePath: string,
  ext: string,
  mediaType: MediaType
): Promise<ExtractedMetadata> {
  const lowerExt = ext.toLowerCase()
  const fmt = ext.replace('.', '').toUpperCase()

  if (mediaType === 'image') {
    if (isPsdExt(lowerExt)) {
      const psd = await extractPsdMetadata(filePath)
      return {
        width: psd.width,
        height: psd.height,
        duration: null,
        extraMeta: {
          format: fmt,
          layerCount: psd.layerCount,
          layerNames: psd.layerNames.length > 0 ? psd.layerNames : undefined,
          colorMode: psd.colorMode,
          bitsPerChannel: psd.bitsPerChannel
        },
        textSnippet: null
      }
    }

    if (isAiVectorExt(lowerExt)) {
      return { width: null, height: null, duration: null, extraMeta: { format: fmt }, textSnippet: null }
    }

    if (isArchiveExt(lowerExt)) {
      const list = await listArchiveEntries(filePath)
      return {
        width: null,
        height: null,
        duration: null,
        extraMeta: list.ok
          ? { format: fmt, archiveFileCount: list.totalFiles, archiveImageCount: list.imageCount }
          : { format: fmt },
        textSnippet: null
      }
    }

    if (isTgaExt(lowerExt) || isHdriExt(lowerExt)) {
      const dims = await getTextureDims(filePath, lowerExt)
      return {
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        duration: null,
        extraMeta: { format: fmt },
        textSnippet: null
      }
    }

    if (isRawImageExt(lowerExt) || isHeicExt(lowerExt)) {
      const exifRes = await extractExifMeta(filePath, lowerExt)
      let width = exifRes.width ?? null
      let height = exifRes.height ?? null
      let orient = exifRes.orientation
      if (!width || !height) {
        try {
          const meta = await sharp(filePath, { failOn: 'none', pages: 1 }).metadata()
          width = meta.width ?? width
          height = meta.height ?? height
          orient = orient ?? meta.orientation
        } catch {
          // ignore if sharp cannot open this RAW/HEIC
        }
      }
      if (orient && orient >= 5 && orient <= 8 && width && height) {
        ;[width, height] = [height, width]
      }
      const extraMeta: AssetExtraMeta = { format: fmt, metaInspectedV2: true }
      if (exifRes.exif) extraMeta.exif = exifRes.exif
      return { width, height, duration: null, extraMeta, textSnippet: null }
    }

    let width: number | null = null
    let height: number | null = null
    let extraMeta: AssetExtraMeta | null = null
    try {
      const meta = await sharp(filePath, { failOn: 'none' }).metadata()
      width = meta.width ?? null
      height = meta.height ?? null
      // Respect EXIF orientation 5..8 where width & height are swapped
      if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 && width && height) {
        ;[width, height] = [height, width]
      }
      if (meta.format) extraMeta = { format: meta.format }
    } catch {
      // ignore
    }

    let textSnippet: string | null = null
    if (lowerExt === '.png' || lowerExt === '.webp' || lowerExt === '.jpg' || lowerExt === '.jpeg' || lowerExt === '.jfif') {
      const aiMeta = await extractAiGenerationMeta(filePath, lowerExt).catch(() => null)
      if (aiMeta) {
        extraMeta = { ...(extraMeta ?? { format: fmt }), aiMeta }
        textSnippet = buildAiSearchSnippet(aiMeta)
      }
    }

    if (
      lowerExt === '.jpg' ||
      lowerExt === '.jpeg' ||
      lowerExt === '.jfif' ||
      lowerExt === '.webp' ||
      lowerExt === '.tif' ||
      lowerExt === '.tiff'
    ) {
      const exifRes = await extractExifMeta(filePath, lowerExt).catch(() => ({ exif: null }))
      if (exifRes.exif) {
        extraMeta = { ...(extraMeta ?? { format: fmt }), exif: exifRes.exif }
      }
    }

    if (
      lowerExt === '.png' ||
      lowerExt === '.webp' ||
      lowerExt === '.jpg' ||
      lowerExt === '.jpeg' ||
      lowerExt === '.jfif' ||
      lowerExt === '.tif' ||
      lowerExt === '.tiff'
    ) {
      extraMeta = { ...(extraMeta ?? { format: fmt }), metaInspectedV2: true }
    }

    return { width, height, duration: null, extraMeta, textSnippet }
  }

  if (mediaType === 'video') {
    const info = await probeVideo(filePath)
    if (!info) {
      return { width: null, height: null, duration: null, extraMeta: null, textSnippet: null }
    }
    return {
      width: info.width,
      height: info.height,
      duration: info.duration,
      extraMeta: {
        fps: info.fps,
        videoCodec: info.videoCodec,
        audioCodec: info.audioCodec,
        sampleRate: info.sampleRate,
        channels: info.channels,
        bitrate: info.bitrate
      },
      textSnippet: null
    }
  }

  if (mediaType === 'audio') {
    try {
      const { parseFile: parseAudioFile } = await import('music-metadata')
      const meta = await parseAudioFile(filePath, { duration: true, skipCovers: true })
      const duration = meta.format.duration ?? null
      return {
        width: null,
        height: null,
        duration: duration != null && Number.isFinite(duration) ? duration : null,
        extraMeta: {
          bitrate: meta.format.bitrate ? Math.round(meta.format.bitrate) : undefined,
          sampleRate: meta.format.sampleRate,
          channels: meta.format.numberOfChannels,
          audioCodec: meta.format.codec,
          artist: meta.common.artist,
          album: meta.common.album,
          title: meta.common.title
        },
        textSnippet: null
      }
    } catch {
      return { width: null, height: null, duration: null, extraMeta: null, textSnippet: null }
    }
  }

  if (mediaType === 'text') {
    if (isFontExt(lowerExt)) {
      const fontMeta = await extractFontMetadata(filePath, lowerExt)
      return {
        width: null,
        height: null,
        duration: null,
        extraMeta: {
          format: fmt,
          fontFamilyName: fontMeta.fontFamilyName,
          fontSubfamilyName: fontMeta.fontSubfamilyName
        },
        textSnippet: null
      }
    }
    if (isOfficeExt(lowerExt)) {
      const office = await extractOfficeSearchSnippet(filePath, lowerExt)
      const extraMeta: AssetExtraMeta = { format: fmt }
      if (office.slideCount != null) extraMeta.officeSlideCount = office.slideCount
      if (office.sheetCount != null) extraMeta.officeSheetCount = office.sheetCount
      return {
        width: null,
        height: null,
        duration: null,
        extraMeta,
        textSnippet: office.snippet
      }
    }
    if (isArchiveExt(lowerExt)) {
      const list = await listArchiveEntries(filePath)
      return {
        width: null,
        height: null,
        duration: null,
        extraMeta: list.ok
          ? { format: fmt, archiveFileCount: list.totalFiles, archiveImageCount: list.imageCount }
          : { format: fmt },
        textSnippet: null
      }
    }
    if (isReadableTextExt(lowerExt)) {
      let handle: fs.FileHandle | null = null
      try {
        const st = await fs.stat(filePath)
        if (st.size <= MAX_FULL_TEXT_STATS_BYTES) {
          const fullBuf = await fs.readFile(filePath)
          const fullText = decodeTextBuffer(fullBuf, false).replace(/\0/g, '')
          const lines = fullText.split(/\r?\n/)
          const snippet = lines.slice(0, 12).join('\n').slice(0, 600)
          return {
            width: null,
            height: null,
            duration: null,
            extraMeta: {
              lineCount: fullText.length === 0 ? 0 : lines.length,
              charCount: fullText.length
            },
            textSnippet: snippet
          }
        }

        handle = await fs.open(filePath, 'r')
        const buf = Buffer.alloc(MAX_SNIPPET_BYTES)
        const { bytesRead } = await handle.read(buf, 0, MAX_SNIPPET_BYTES, 0)
        const raw = decodeTextBuffer(buf.subarray(0, bytesRead), st.size > bytesRead).replace(/\0/g, '')
        const lines = raw.split(/\r?\n/)
        const snippet = lines.slice(0, 12).join('\n').slice(0, 600)
        return {
          width: null,
          height: null,
          duration: null,
          // Omit misleading partial 4KB lineCount/charCount when file exceeds 1MB
          extraMeta: null,
          textSnippet: snippet
        }
      } catch {
        return { width: null, height: null, duration: null, extraMeta: null, textSnippet: null }
      } finally {
        if (handle) await handle.close().catch(() => undefined)
      }
    }
  }

  if (mediaType === 'model') {
    if (isCadExt(lowerExt)) {
      const cadVersion = await extractCadHeaderVersion(filePath)
      return {
        width: null,
        height: null,
        duration: null,
        extraMeta: {
          format: fmt,
          cadVersion
        },
        textSnippet: null
      }
    }
    return {
      width: null,
      height: null,
      duration: null,
      extraMeta: {
        format: fmt
      },
      textSnippet: null
    }
  }

  return { width: null, height: null, duration: null, extraMeta: null, textSnippet: null }
}
