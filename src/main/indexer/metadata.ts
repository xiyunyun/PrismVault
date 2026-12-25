import fs from 'fs/promises'
import sharp from 'sharp'
import { decodeTextBuffer, isCadExt, isPsdExt, isReadableTextExt, type MediaType } from '@shared/mediaTypes'
import type { AssetExtraMeta } from '@shared/types'
import { probeVideo } from './ffmpeg'
import { extractPsdMetadata } from './psd'
import { extractCadHeaderVersion } from './cad'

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
  if (mediaType === 'image') {
    if (isPsdExt(ext)) {
      const psd = await extractPsdMetadata(filePath)
      return {
        width: psd.width,
        height: psd.height,
        duration: null,
        extraMeta: {
          format: ext.replace('.', '').toUpperCase(),
          layerCount: psd.layerCount,
          layerNames: psd.layerNames.length > 0 ? psd.layerNames : undefined,
          colorMode: psd.colorMode,
          bitsPerChannel: psd.bitsPerChannel
        },
        textSnippet: null
      }
    }
    try {
      const meta = await sharp(filePath, { failOn: 'none' }).metadata()
      let width = meta.width ?? null
      let height = meta.height ?? null
      // Respect EXIF orientation 5..8 where width & height are swapped
      if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8 && width && height) {
        ;[width, height] = [height, width]
      }
      return {
        width,
        height,
        duration: null,
        extraMeta: meta.format ? { format: meta.format } : null,
        textSnippet: null
      }
    } catch {
      return { width: null, height: null, duration: null, extraMeta: null, textSnippet: null }
    }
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

  if (mediaType === 'text' && isReadableTextExt(ext)) {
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

  if (mediaType === 'model') {
    const fmt = ext.replace('.', '').toUpperCase()
    if (isCadExt(ext)) {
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
