import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { getClipboardDir, getDb } from '../db'
import { assignAssetsToGroups, getAssetById, listSourceRoots } from '../db/repositories'
import type {
  VideoAudioExportOptions,
  VideoAudioExportResult,
  VideoAudioFormat,
  VideoClipExportOptions,
  VideoClipExportResult,
  VideoFrameCaptureResult
} from '@shared/types'
import { probeVideo, resolveFfmpeg } from './ffmpeg'
import { indexScanner } from './scanner'
import { watcherManager } from './watcher'

const execFileAsync = promisify(execFile)

function formatTimeTag(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const totalSec = Math.floor(safe)
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${String(m).padStart(2, '0')}-${String(s).padStart(2, '0')}`
}

function makeUniqueOutPath(dir: string, baseName: string, targetExt: string): string {
  let candidate = path.join(dir, `${baseName}${targetExt}`)
  let counter = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${baseName} (${counter})${targetExt}`)
    counter++
  }
  return candidate
}

function findMatchingRootId(filePath: string): number | null {
  const roots = listSourceRoots()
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

export async function saveVideoFrameAsImage(
  assetId: number,
  pngDataUrl: string,
  timeSec: number
): Promise<VideoFrameCaptureResult> {
  const match = /^data:image\/png;base64,(.+)$/i.exec(pngDataUrl || '')
  if (!match) {
    return { ok: false, error: '视频截帧数据无效' }
  }
  const asset = getAssetById(assetId)
  if (!asset || asset.mediaType !== 'video') {
    return { ok: false, error: '未找到对应的视频素材' }
  }

  const buf = Buffer.from(match[1], 'base64')
  if (buf.length < 32) {
    return { ok: false, error: '截取到的画面为空' }
  }

  const parsed = path.parse(asset.fileName)
  const timeTag = formatTimeTag(timeSec)
  const baseName = `${parsed.name}_frame_${timeTag}`

  let outDir = path.dirname(asset.filePath)
  let fallbackToClipboard = false
  try {
    if (!fs.existsSync(outDir)) fallbackToClipboard = true
    else await fsp.access(outDir, fs.constants.W_OK)
  } catch {
    fallbackToClipboard = true
  }
  if (fallbackToClipboard) {
    outDir = getClipboardDir()
    await fsp.mkdir(outDir, { recursive: true })
  }

  const outPath = makeUniqueOutPath(outDir, baseName, '.png')
  const targetRootId = findMatchingRootId(outPath)
  const suppressedRoots = new Set<number>()
  if (targetRootId != null) suppressedRoots.add(targetRootId)

  try {
    let createdAssetId: number | undefined
    await watcherManager.withSuppressedRoots(suppressedRoots, async () => {
      await fsp.writeFile(outPath, buf)
      if (targetRootId != null) {
        await indexScanner.indexSingleFile(targetRootId, outPath, undefined, { allowRelink: false })
        const foundId = findAssetIdByPath(outPath)
        if (foundId != null) {
          createdAssetId = foundId
          if (asset.groupIds.length > 0) {
            assignAssetsToGroups([foundId], asset.groupIds)
          }
        }
      }
    })
    return { ok: true, filePath: outPath, createdAssetId }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function exportVideoClip(opts: VideoClipExportOptions): Promise<VideoClipExportResult> {
  const ffmpegStatus = await resolveFfmpeg()
  if (!ffmpegStatus.ffmpegPath) {
    return {
      ok: false,
      error: '未检测到 FFmpeg，请在「设置 → 媒体与缓存」中配置 FFmpeg 路径'
    }
  }

  const asset = getAssetById(opts.assetId)
  if (!asset || asset.mediaType !== 'video') {
    return { ok: false, error: '未找到对应的视频素材' }
  }
  if (!fs.existsSync(asset.filePath)) {
    return { ok: false, error: '原视频文件不存在或已离线' }
  }

  const startSec = Math.max(0, Number.isFinite(opts.startSec) ? opts.startSec : 0)
  const endSec = Math.max(0, Number.isFinite(opts.endSec) ? opts.endSec : 0)
  const duration = endSec - startSec
  if (duration < 0.1) {
    return { ok: false, error: '裁剪时长至少需要 0.1 秒，请检查起点和终点时间' }
  }

  const parsed = path.parse(asset.fileName)
  const startTag = formatTimeTag(startSec)
  const endTag = formatTimeTag(endSec)
  const ext = opts.format === 'gif' ? '.gif' : '.mp4'

  let outPath: string
  if (opts.outputMode === 'custom_path') {
    if (!opts.customPath || !opts.customPath.trim()) {
      return { ok: false, error: '请选择输出文件路径' }
    }
    outPath = path.resolve(opts.customPath.trim())
    await fsp.mkdir(path.dirname(outPath), { recursive: true })
  } else {
    const outDir = path.dirname(asset.filePath)
    outPath = makeUniqueOutPath(outDir, `${parsed.name}_clip_${startTag}-${endTag}`, ext)
  }

  const startStr = startSec.toFixed(3)
  const durStr = duration.toFixed(3)

  let args: string[]
  if (opts.format === 'gif') {
    const fps = Math.max(5, Math.min(30, Math.round(opts.gifFps || 15)))
    const maxW = opts.gifMaxWidth ? Math.max(240, Math.min(1280, Math.round(opts.gifMaxWidth))) : 0
    const scalePart = maxW > 0 ? `,scale='min(${maxW},iw)':-1:flags=lanczos` : ''
    const vf = `fps=${fps}${scalePart},split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`
    args = ['-y', '-ss', startStr, '-t', durStr, '-i', asset.filePath, '-vf', vf, '-loop', '0', outPath]
  } else if (opts.mp4Mode === 'fast_copy') {
    args = [
      '-y',
      '-ss',
      startStr,
      '-i',
      asset.filePath,
      '-t',
      durStr,
      '-c',
      'copy',
      ...(opts.keepAudio === false ? ['-an'] : []),
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      outPath
    ]
  } else {
    args = [
      '-y',
      '-ss',
      startStr,
      '-i',
      asset.filePath,
      '-t',
      durStr,
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      ...(opts.keepAudio === false ? ['-an'] : ['-c:a', 'aac', '-b:a', '192k']),
      '-movflags',
      '+faststart',
      outPath
    ]
  }

  const targetRootId = findMatchingRootId(outPath)
  const suppressedRoots = new Set<number>()
  if (targetRootId != null) suppressedRoots.add(targetRootId)

  try {
    let createdAssetId: number | undefined
    let fileSize = 0
    await watcherManager.withSuppressedRoots(suppressedRoots, async () => {
      await execFileAsync(ffmpegStatus.ffmpegPath!, args, {
        timeout: 300_000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      })
      const st = await fsp.stat(outPath).catch(() => null)
      if (!st || st.size === 0) {
        throw new Error('输出文件为空，请检查视频编码或重试')
      }
      fileSize = st.size

      if (targetRootId != null) {
        await indexScanner.indexSingleFile(targetRootId, outPath, undefined, { allowRelink: false })
        const foundId = findAssetIdByPath(outPath)
        if (foundId != null) {
          createdAssetId = foundId
          if (opts.outputMode === 'same_dir' && asset.groupIds.length > 0) {
            assignAssetsToGroups([foundId], asset.groupIds)
          }
        }
      }
    })
    return { ok: true, filePath: outPath, createdAssetId, fileSize }
  } catch (err) {
    await fsp.unlink(outPath).catch(() => undefined)
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: msg.slice(0, 260) || '导出视频片段失败' }
  }
}

const VALID_AUDIO_FORMATS = new Set<VideoAudioFormat>(['mp3', 'm4a', 'wav', 'flac'])
const VALID_AUDIO_BITRATES = new Set<number>([128, 192, 256, 320])

export async function exportVideoAudio(opts: VideoAudioExportOptions): Promise<VideoAudioExportResult> {
  const ffmpegStatus = await resolveFfmpeg()
  if (!ffmpegStatus.ffmpegPath) {
    return {
      ok: false,
      error: '未检测到 FFmpeg，请在「设置 → 媒体与缓存」中配置 FFmpeg 路径'
    }
  }

  const asset = getAssetById(opts.assetId)
  if (!asset || asset.mediaType !== 'video') {
    return { ok: false, error: '未找到对应的视频素材' }
  }
  if (!fs.existsSync(asset.filePath)) {
    return { ok: false, error: '原视频文件不存在或已离线' }
  }

  const format: VideoAudioFormat = VALID_AUDIO_FORMATS.has(opts.format) ? opts.format : 'mp3'
  const bitrateKbps = VALID_AUDIO_BITRATES.has(Number(opts.bitrateKbps)) ? Number(opts.bitrateKbps) : 192

  // Double-check audio stream existence via ffprobe when available
  const probe = await probeVideo(asset.filePath)
  if (probe && !probe.audioCodec) {
    return { ok: false, error: '该视频不包含音频轨道，无法提取音频' }
  }

  const sourceAudioCodec = (probe?.audioCodec || asset.extraMeta?.audioCodec || '').toLowerCase()
  const parsed = path.parse(asset.fileName)

  let outPath: string
  if (opts.outputMode === 'custom_path') {
    if (!opts.customPath || !opts.customPath.trim()) {
      return { ok: false, error: '请选择输出文件路径' }
    }
    outPath = path.resolve(opts.customPath.trim())
    await fsp.mkdir(path.dirname(outPath), { recursive: true })
  } else {
    const outDir = path.dirname(asset.filePath)
    outPath = makeUniqueOutPath(outDir, `${parsed.name}_audio`, `.${format}`)
  }

  let args: string[]
  if (format === 'wav') {
    args = ['-y', '-i', asset.filePath, '-vn', '-map', '0:a:0', '-c:a', 'pcm_s16le', outPath]
  } else if (format === 'flac') {
    args = ['-y', '-i', asset.filePath, '-vn', '-map', '0:a:0', '-c:a', 'flac', outPath]
  } else if (format === 'm4a') {
    const canCopyAac = opts.aacMode === 'copy' && sourceAudioCodec === 'aac'
    args = canCopyAac
      ? ['-y', '-i', asset.filePath, '-vn', '-map', '0:a:0', '-c:a', 'copy', '-movflags', '+faststart', outPath]
      : [
          '-y',
          '-i',
          asset.filePath,
          '-vn',
          '-map',
          '0:a:0',
          '-c:a',
          'aac',
          '-b:a',
          `${bitrateKbps}k`,
          '-movflags',
          '+faststart',
          outPath
        ]
  } else {
    args = ['-y', '-i', asset.filePath, '-vn', '-map', '0:a:0', '-c:a', 'libmp3lame', '-b:a', `${bitrateKbps}k`, outPath]
  }

  const targetRootId = findMatchingRootId(outPath)
  const suppressedRoots = new Set<number>()
  if (targetRootId != null) suppressedRoots.add(targetRootId)

  try {
    let createdAssetId: number | undefined
    let fileSize = 0
    await watcherManager.withSuppressedRoots(suppressedRoots, async () => {
      await execFileAsync(ffmpegStatus.ffmpegPath!, args, {
        timeout: 300_000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      })
      const st = await fsp.stat(outPath).catch(() => null)
      if (!st || st.size === 0) {
        throw new Error('输出音频文件为空，请检查原视频音轨或重试')
      }
      fileSize = st.size

      if (targetRootId != null) {
        await indexScanner.indexSingleFile(targetRootId, outPath, undefined, { allowRelink: false })
        const foundId = findAssetIdByPath(outPath)
        if (foundId != null) {
          createdAssetId = foundId
          if (opts.outputMode === 'same_dir' && asset.groupIds.length > 0) {
            assignAssetsToGroups([foundId], asset.groupIds)
          }
        }
      }
    })
    return { ok: true, filePath: outPath, createdAssetId, fileSize }
  } catch (err) {
    await fsp.unlink(outPath).catch(() => undefined)
    const stderr = (err as { stderr?: string } | null)?.stderr || ''
    if (/matches no streams|does not contain any stream/i.test(stderr)) {
      return { ok: false, error: '该视频不包含音频轨道，无法提取音频' }
    }
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: msg.slice(0, 260) || '提取音频失败' }
  }
}
