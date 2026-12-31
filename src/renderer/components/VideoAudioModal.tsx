import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Music, RefreshCw, Settings, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { getFileMediaUrl } from '../utils/mediaUrl'
import { formatDuration, formatFileSize } from '@shared/mediaTypes'
import type { FfmpegStatus, VideoAudioFormat } from '@shared/types'

const MP3_BITRATE_OPTIONS: Array<128 | 192 | 320> = [128, 192, 320]
const AAC_BITRATE_OPTIONS: Array<128 | 192 | 256> = [128, 192, 256]

const FORMAT_CARDS: Array<{
  value: VideoAudioFormat
  title: string
  badge: string
  desc: string
}> = [
  {
    value: 'mp3',
    title: 'MP3 音频',
    badge: '通用推荐',
    desc: '体积小、兼容性最好，任意播放器与剪辑软件都支持'
  },
  {
    value: 'm4a',
    title: 'M4A / AAC',
    badge: '清晰省空间',
    desc: '原音轨为 AAC 时可极速无损直出，不重新压缩'
  },
  {
    value: 'wav',
    title: 'WAV 无损',
    badge: '剪辑首选',
    desc: 'PCM 16-bit 未压缩，适合直接拖入 AE / PR 精修'
  },
  {
    value: 'flac',
    title: 'FLAC 无损',
    badge: '高音质归档',
    desc: '无损压缩保存，保留完整音质同时比 WAV 更省空间'
  }
]

function formatChannelsLabel(channels?: number): string | null {
  if (!channels || channels <= 0) return null
  if (channels === 1) return '单声道'
  if (channels === 2) return '立体声'
  if (channels === 6) return '5.1 声道'
  if (channels === 8) return '7.1 声道'
  return `${channels} 声道`
}

export const VideoAudioModal: React.FC = () => {
  const modalState = useLibraryStore((s) => s.videoAudioModal)
  const assetById = useLibraryStore((s) => s.assetById)
  const closeVideoAudio = useLibraryStore((s) => s.closeVideoAudio)
  const patchAssetMeta = useLibraryStore((s) => s.patchAssetMeta)
  const openSettings = useLibraryStore((s) => s.openSettings)
  const refreshAssets = useLibraryStore((s) => s.refreshAssets)
  const showToast = useLibraryStore((s) => s.showToast)

  const asset = modalState ? (assetById.get(modalState.assetId) ?? null) : null
  const fileUrl = asset ? getFileMediaUrl(asset.id) : ''
  const videoRef = useRef<HTMLVideoElement>(null)

  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null)
  const [hasAudioTrack, setHasAudioTrack] = useState<boolean>(true)
  const [format, setFormat] = useState<VideoAudioFormat>('mp3')
  const [mp3Bitrate, setMp3Bitrate] = useState<128 | 192 | 320>(192)
  const [aacBitrate, setAacBitrate] = useState<128 | 192 | 256>(192)
  const [aacMode, setAacMode] = useState<'copy' | 'encode'>('copy')
  const [outputMode, setOutputMode] = useState<'same_dir' | 'custom_path'>('same_dir')
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (!modalState) return
    let cancelled = false
    window.api.system
      .checkFfmpeg()
      .then((res) => {
        if (!cancelled) setFfmpegStatus(res)
      })
      .catch(() => {
        if (!cancelled) setFfmpegStatus({ available: false, ffmpegPath: null, ffprobePath: null })
      })
    return () => {
      cancelled = true
    }
  }, [modalState?.assetId])

  // Refresh audio stream metadata (codec / sampleRate / channels) when opening the modal
  useEffect(() => {
    if (!asset || !modalState) return
    setHasAudioTrack(true)
    const needsProbe =
      !asset.extraMeta?.audioCodec ||
      asset.extraMeta?.sampleRate == null ||
      asset.extraMeta?.channels == null
    if (!needsProbe) {
      setAacMode(asset.extraMeta?.audioCodec?.toLowerCase() === 'aac' ? 'copy' : 'encode')
      return
    }
    let cancelled = false
    window.api.assets
      .inspectVideoAudio(asset.id)
      .then((res) => {
        if (cancelled || !res) return
        patchAssetMeta(asset.id, res.extraMeta, asset.textSnippet)
        setHasAudioTrack(res.hasAudio)
        setAacMode(res.audioCodec?.toLowerCase() === 'aac' ? 'copy' : 'encode')
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [asset?.id, modalState?.assetId])

  useEffect(() => {
    if (!asset || !fileUrl) return
    const vid = videoRef.current
    if (!vid) return
    if (vid.getAttribute('src') !== fileUrl) {
      vid.src = fileUrl
      vid.load()
    }
    return () => {
      try {
        vid.pause()
        vid.removeAttribute('src')
        vid.load()
      } catch {
        // ignore
      }
    }
  }, [asset?.id, fileUrl])

  useEffect(() => {
    if (!modalState) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        closeVideoAudio()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalState, exporting, closeVideoAudio])

  if (!modalState || !asset) return null

  const sourceCodec = (asset.extraMeta?.audioCodec || '').toLowerCase()
  const canCopyAac = sourceCodec === 'aac'
  const baseName = asset.fileName.replace(/\.[^.]+$/, '')
  const previewFileName = `${baseName}_audio.${format}`
  const channelsLabel = formatChannelsLabel(asset.extraMeta?.channels)

  const handleExport = async () => {
    if (exporting || !hasAudioTrack) return
    if (ffmpegStatus && !ffmpegStatus.available) {
      showToast('未检测到 FFmpeg，请先在设置中配置路径', 'error')
      return
    }

    let customPath: string | undefined
    if (outputMode === 'custom_path') {
      const picked = await window.api.assets.pickVideoAudioExportPath({
        defaultName: previewFileName,
        format,
        assetId: asset.id
      })
      if (!picked) return
      customPath = picked
    }

    setExporting(true)
    try {
      const res = await window.api.assets.exportVideoAudio({
        assetId: asset.id,
        format,
        outputMode,
        customPath,
        bitrateKbps: format === 'mp3' ? mp3Bitrate : aacBitrate,
        aacMode: canCopyAac ? aacMode : 'encode'
      })
      if (!res.ok) {
        showToast(res.error || '提取音频失败，请重试', 'error')
        return
      }
      if (res.createdAssetId != null) {
        await refreshAssets()
      }
      const sizeStr = res.fileSize ? `（${formatFileSize(res.fileSize)}）` : ''
      showToast(
        res.createdAssetId != null
          ? `已提取 ${format.toUpperCase()} 音频${sizeStr} 并自动入库`
          : `已提取 ${format.toUpperCase()} 音频${sizeStr}`,
        'success'
      )
      closeVideoAudio()
    } catch {
      showToast('提取视频音频失败，请重试', 'error')
    } finally {
      setExporting(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
      onClick={() => {
        if (!exporting) closeVideoAudio()
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[680px] max-h-[90vh] rounded-2xl border shadow-2xl overflow-hidden flex flex-col"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)'
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Music className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <h3 className="text-base font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              提取视频音频
            </h3>
            <span className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
              · {asset.fileName}
            </span>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={closeVideoAudio}
            className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {ffmpegStatus && !ffmpegStatus.available && (
            <div
              className="rounded-xl border p-3.5 flex items-center justify-between gap-3 text-xs"
              style={{
                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                borderColor: 'rgba(245, 158, 11, 0.4)',
                color: 'var(--warning)'
              }}
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>未检测到 FFmpeg，无法提取视频音频，请先配置路径。</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  closeVideoAudio()
                  openSettings('media')
                }}
                className="h-7 px-2.5 rounded border text-xs flex items-center gap-1 cursor-pointer shrink-0"
                style={{ borderColor: 'var(--warning)', color: 'var(--warning)' }}
              >
                <Settings className="w-3.5 h-3.5" />
                去设置
              </button>
            </div>
          )}

          {!hasAudioTrack && (
            <div
              className="rounded-xl border p-3.5 flex items-center gap-2 text-xs"
              style={{
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                borderColor: 'rgba(239, 68, 68, 0.35)',
                color: 'var(--danger, #f87171)'
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>未检测到该视频的音频轨道，无法导出音频。</span>
            </div>
          )}

          {/* Video Preview */}
          <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center max-h-[240px]">
            <video ref={videoRef} src={fileUrl} controls className="w-full max-h-[240px] object-contain" />
          </div>

          {/* Audio Track Info Summary */}
          <div
            className="rounded-xl border p-3.5 flex items-center justify-between gap-3 flex-wrap text-xs"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-3 flex-wrap font-mono tabular-nums">
              <span style={{ color: 'var(--text-secondary)' }}>
                音轨编码 <strong style={{ color: 'var(--accent)' }}>{sourceCodec ? sourceCodec.toUpperCase() : '检测中'}</strong>
              </span>
              {asset.duration != null && (
                <span style={{ color: 'var(--text-secondary)' }}>
                  时长 <strong style={{ color: 'var(--text-primary)' }}>{formatDuration(asset.duration)}</strong>
                </span>
              )}
              {asset.extraMeta?.sampleRate != null && (
                <span style={{ color: 'var(--text-secondary)' }}>
                  采样率{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {(asset.extraMeta.sampleRate / 1000).toFixed(1)} kHz
                  </strong>
                </span>
              )}
              {channelsLabel && (
                <span style={{ color: 'var(--text-secondary)' }}>
                  声道 <strong style={{ color: 'var(--text-primary)' }}>{channelsLabel}</strong>
                </span>
              )}
            </div>
            <span className="text-[11px] font-mono truncate max-w-full" style={{ color: 'var(--text-muted)' }}>
              {outputMode === 'same_dir' ? `将输出：${previewFileName}` : `默认文件名：${previewFileName}`}
            </span>
          </div>

          {/* Output Format Cards */}
          <div className="grid grid-cols-2 gap-2.5">
            {FORMAT_CARDS.map((card) => {
              const active = format === card.value
              return (
                <button
                  key={card.value}
                  type="button"
                  onClick={() => setFormat(card.value)}
                  className="p-3 rounded-xl border text-left cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)'
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="flex items-center gap-2 text-sm font-semibold"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <Music className="w-4 h-4" style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }} />
                      <span>{card.title}</span>
                    </div>
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded font-medium"
                      style={{
                        backgroundColor: active ? 'var(--accent-solid)' : 'var(--bg-surface)',
                        color: active ? '#fff' : 'var(--text-muted)'
                      }}
                    >
                      {card.badge}
                    </span>
                  </div>
                  <div className="text-[11px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                    {card.desc}
                  </div>
                </button>
              )
            })}
          </div>

          {/* Format-Specific Quality Options */}
          {format === 'mp3' && (
            <div
              className="rounded-xl border p-3.5 flex items-center justify-between gap-2 flex-wrap text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <span style={{ color: 'var(--text-secondary)' }}>音质码率</span>
              <div className="flex items-center gap-1">
                {MP3_BITRATE_OPTIONS.map((br) => (
                  <button
                    key={br}
                    type="button"
                    onClick={() => setMp3Bitrate(br)}
                    className="px-2.5 h-7 rounded border font-mono cursor-pointer"
                    style={{
                      backgroundColor: mp3Bitrate === br ? 'var(--accent-solid)' : 'var(--bg-surface)',
                      borderColor: mp3Bitrate === br ? 'var(--accent-solid)' : 'var(--border-subtle)',
                      color: mp3Bitrate === br ? '#fff' : 'var(--text-primary)'
                    }}
                  >
                    {br} kbps
                  </button>
                ))}
              </div>
            </div>
          )}

          {format === 'm4a' && (
            <div
              className="rounded-xl border p-3.5 space-y-2.5 text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              {canCopyAac && (
                <div className="flex items-center gap-4 flex-wrap">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="aacMode"
                      checked={aacMode === 'copy'}
                      onChange={() => setAacMode('copy')}
                      className="accent-[var(--accent-solid)]"
                    />
                    <span>极速无损直出（推荐，原音轨即为 AAC）</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="aacMode"
                      checked={aacMode === 'encode'}
                      onChange={() => setAacMode('encode')}
                      className="accent-[var(--accent-solid)]"
                    />
                    <span>重新编码 AAC</span>
                  </label>
                </div>
              )}
              {(!canCopyAac || aacMode === 'encode') && (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span style={{ color: 'var(--text-secondary)' }}>AAC 码率</span>
                  <div className="flex items-center gap-1">
                    {AAC_BITRATE_OPTIONS.map((br) => (
                      <button
                        key={br}
                        type="button"
                        onClick={() => setAacBitrate(br)}
                        className="px-2.5 h-7 rounded border font-mono cursor-pointer"
                        style={{
                          backgroundColor: aacBitrate === br ? 'var(--accent-solid)' : 'var(--bg-surface)',
                          borderColor: aacBitrate === br ? 'var(--accent-solid)' : 'var(--border-subtle)',
                          color: aacBitrate === br ? '#fff' : 'var(--text-primary)'
                        }}
                      >
                        {br} kbps
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {(format === 'wav' || format === 'flac') && (
            <div
              className="rounded-xl border p-3.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)'
              }}
            >
              {format === 'wav'
                ? '将以 PCM 16-bit 无损未压缩格式导出，可直接导入 AE / PR 等软件继续剪辑。'
                : '将以 FLAC 无损压缩格式导出，完整保留音质且体积显著小于 WAV。'}
            </div>
          )}

          {/* Save Destination */}
          <div className="flex items-center gap-4 flex-wrap text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="videoAudioOut"
                checked={outputMode === 'same_dir'}
                onChange={() => setOutputMode('same_dir')}
                className="accent-[var(--accent-solid)]"
              />
              <span>导出到原目录（文件名加 _audio，自动入库并继承分组）</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="videoAudioOut"
                checked={outputMode === 'custom_path'}
                onChange={() => setOutputMode('custom_path')}
                className="accent-[var(--accent-solid)]"
              />
              <span>自选路径导出...</span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3 border-t flex items-center justify-end gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            disabled={exporting}
            onClick={closeVideoAudio}
            className="h-9 px-3.5 rounded-md border text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            取消
          </button>
          <button
            type="button"
            disabled={
              exporting || !hasAudioTrack || (ffmpegStatus != null && !ffmpegStatus.available)
            }
            onClick={() => void handleExport()}
            className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            {exporting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            <span>{exporting ? '正在提取...' : `导出 ${format.toUpperCase()} 音频`}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
