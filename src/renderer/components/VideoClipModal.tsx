import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Film, Play, RefreshCw, Scissors, Settings, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { getFileMediaUrl } from '../utils/mediaUrl'
import { formatFileSize } from '@shared/mediaTypes'
import type { FfmpegStatus } from '@shared/types'

function fmtPrecise(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${s < 10 ? '0' : ''}${s.toFixed(1)}`
}

const GIF_FPS_OPTIONS = [10, 15, 20, 24]
const GIF_WIDTH_OPTIONS = [
  { label: '480px', value: 480 },
  { label: '640px', value: 640 },
  { label: '720px', value: 720 },
  { label: '960px', value: 960 },
  { label: '原尺寸', value: 0 }
]

export const VideoClipModal: React.FC = () => {
  const modalState = useLibraryStore((s) => s.videoClipModal)
  const assetById = useLibraryStore((s) => s.assetById)
  const closeVideoClip = useLibraryStore((s) => s.closeVideoClip)
  const openSettings = useLibraryStore((s) => s.openSettings)
  const refreshAssets = useLibraryStore((s) => s.refreshAssets)
  const showToast = useLibraryStore((s) => s.showToast)

  const asset = modalState ? (assetById.get(modalState.assetId) ?? null) : null
  const fileUrl = asset ? getFileMediaUrl(asset.id) : ''
  const videoRef = useRef<HTMLVideoElement>(null)

  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null)
  const [duration, setDuration] = useState(0)
  const [startSec, setStartSec] = useState(0)
  const [endSec, setEndSec] = useState(0)
  const [format, setFormat] = useState<'mp4' | 'gif'>('mp4')
  const [mp4Mode, setMp4Mode] = useState<'accurate' | 'fast_copy'>('accurate')
  const [keepAudio, setKeepAudio] = useState(true)
  const [gifFps, setGifFps] = useState(15)
  const [gifMaxWidth, setGifMaxWidth] = useState(640)
  const [outputMode, setOutputMode] = useState<'same_dir' | 'custom_path'>('same_dir')
  const [previewLoop, setPreviewLoop] = useState(false)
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

  useEffect(() => {
    if (!asset || !modalState) return
    const knownDur = asset.duration && asset.duration > 0 ? asset.duration : 0
    setDuration(knownDur)
    const initA = modalState.initialStart != null ? Math.max(0, modalState.initialStart) : 0
    const initB =
      modalState.initialEnd != null && modalState.initialEnd > initA + 0.1
        ? modalState.initialEnd
        : knownDur > 0
          ? knownDur
          : Math.max(initA + 1, 5)
    setStartSec(initA)
    setEndSec(initB)
    setPreviewLoop(false)
  }, [asset?.id, modalState?.initialStart, modalState?.initialEnd])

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
        closeVideoClip()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalState, exporting, closeVideoClip])

  if (!modalState || !asset) return null

  const clipLen = Math.max(0, endSec - startSec)
  const maxDur = Math.max(duration, 0.5)

  const handleSetStartCurrent = () => {
    const vid = videoRef.current
    if (!vid) return
    const t = Math.max(0, Math.min(vid.currentTime, maxDur - 0.1))
    setStartSec(t)
    if (endSec <= t + 0.1) setEndSec(Math.min(maxDur, t + 1))
  }

  const handleSetEndCurrent = () => {
    const vid = videoRef.current
    if (!vid) return
    const t = Math.max(startSec + 0.1, Math.min(vid.currentTime, maxDur))
    setEndSec(t)
  }

  const handlePreviewSelection = () => {
    const vid = videoRef.current
    if (!vid) return
    setPreviewLoop(true)
    vid.currentTime = startSec
    vid.play().catch(() => undefined)
  }

  const handleExport = async () => {
    if (exporting || clipLen < 0.1) return
    if (ffmpegStatus && !ffmpegStatus.available) {
      showToast('未检测到 FFmpeg，请先在设置中配置路径', 'error')
      return
    }

    let customPath: string | undefined
    if (outputMode === 'custom_path') {
      const base = asset.fileName.replace(/\.[^.]+$/, '')
      const picked = await window.api.assets.pickVideoExportPath({
        defaultName: `${base}_clip.${format}`,
        format
      })
      if (!picked) return
      customPath = picked
    }

    setExporting(true)
    try {
      const res = await window.api.assets.exportVideoClip({
        assetId: asset.id,
        format,
        startSec,
        endSec,
        outputMode,
        customPath,
        mp4Mode,
        keepAudio,
        gifFps,
        gifMaxWidth
      })
      if (!res.ok) {
        showToast(res.error || '导出失败，请重试', 'error')
        return
      }
      if (res.createdAssetId != null) {
        await refreshAssets()
      }
      const sizeStr = res.fileSize ? `（${formatFileSize(res.fileSize)}）` : ''
      showToast(
        res.createdAssetId != null
          ? `已导出 ${format.toUpperCase()} 片段${sizeStr} 并自动入库`
          : `已导出 ${format.toUpperCase()} 片段${sizeStr}`,
        'success'
      )
      closeVideoClip()
    } catch {
      showToast('导出视频片段失败，请重试', 'error')
    } finally {
      setExporting(false)
    }
  }

  const startPct = maxDur > 0 ? Math.max(0, Math.min(100, (startSec / maxDur) * 100)) : 0
  const endPct = maxDur > 0 ? Math.max(startPct, Math.min(100, (endSec / maxDur) * 100)) : 100

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
      onClick={() => {
        if (!exporting) closeVideoClip()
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
            <Scissors className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <h3 className="text-base font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
              裁切视频片段 / 转 GIF
            </h3>
            <span className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
              · {asset.fileName}
            </span>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={closeVideoClip}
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
                <span>未检测到 FFmpeg，无法导出片段或 GIF，请先配置路径。</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  closeVideoClip()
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

          {/* Video Preview */}
          <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center max-h-[260px]">
            <video
              ref={videoRef}
              src={fileUrl}
              controls
              className="w-full max-h-[260px] object-contain"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration
                if (Number.isFinite(dur) && dur > 0) {
                  setDuration(dur)
                  setEndSec((cur) => {
                    if (modalState.initialEnd != null && modalState.initialEnd > 0) {
                      return Math.min(dur, modalState.initialEnd)
                    }
                    return cur <= 0 || cur > dur ? dur : cur
                  })
                  if (modalState.initialStart != null && modalState.initialStart > 0) {
                    e.currentTarget.currentTime = Math.min(dur, modalState.initialStart)
                  }
                }
              }}
              onTimeUpdate={(e) => {
                if (previewLoop && e.currentTarget.currentTime >= endSec) {
                  e.currentTarget.currentTime = startSec
                }
              }}
            />
          </div>

          {/* Range Controls */}
          <div
            className="rounded-xl border p-3.5 space-y-3"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span style={{ color: 'var(--text-secondary)' }}>
                  起点 <strong style={{ color: 'var(--accent)' }}>{fmtPrecise(startSec)}</strong>
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  终点 <strong style={{ color: 'var(--accent)' }}>{fmtPrecise(endSec)}</strong>
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  选区时长 {clipLen.toFixed(1)}s
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSetStartCurrent}
                  className="h-7 px-2 rounded border text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  当前设为起点
                </button>
                <button
                  type="button"
                  onClick={handleSetEndCurrent}
                  className="h-7 px-2 rounded border text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                >
                  当前设为终点
                </button>
                <button
                  type="button"
                  onClick={handlePreviewSelection}
                  className="h-7 px-2 rounded border text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{
                    borderColor: previewLoop ? 'var(--accent)' : 'var(--border-subtle)',
                    color: previewLoop ? 'var(--accent)' : 'var(--text-primary)'
                  }}
                >
                  <Play className="w-3 h-3" />
                  试播选区
                </button>
              </div>
            </div>

            {/* Visual Timeline Highlight */}
            <div className="relative h-2.5 rounded-full overflow-hidden bg-black/25">
              <div
                className="absolute top-0 bottom-0 rounded-full"
                style={{
                  left: `${startPct}%`,
                  width: `${Math.max(1, endPct - startPct)}%`,
                  backgroundColor: 'var(--accent-solid)'
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  起点时间滑块（{startSec.toFixed(1)}s）
                </span>
                <input
                  type="range"
                  min={0}
                  max={maxDur}
                  step={0.1}
                  value={startSec}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    setStartSec(Math.min(v, Math.max(0, endSec - 0.1)))
                    if (videoRef.current) videoRef.current.currentTime = v
                  }}
                  className="w-full accent-[var(--accent-solid)] cursor-pointer"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  终点时间滑块（{endSec.toFixed(1)}s）
                </span>
                <input
                  type="range"
                  min={0}
                  max={maxDur}
                  step={0.1}
                  value={endSec}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    setEndSec(Math.max(v, Math.min(maxDur, startSec + 0.1)))
                    if (videoRef.current) videoRef.current.currentTime = v
                  }}
                  className="w-full accent-[var(--accent-solid)] cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Output Format Switch */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setFormat('mp4')}
              className="p-3 rounded-xl border text-left cursor-pointer transition-colors"
              style={{
                backgroundColor: format === 'mp4' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                borderColor: format === 'mp4' ? 'var(--accent)' : 'var(--border-subtle)'
              }}
            >
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Film className="w-4 h-4" style={{ color: format === 'mp4' ? 'var(--accent)' : 'var(--text-muted)' }} />
                <span>MP4 视频片段</span>
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                高清保留动作细节，可选无损快切或精准重编码
              </div>
            </button>
            <button
              type="button"
              onClick={() => setFormat('gif')}
              className="p-3 rounded-xl border text-left cursor-pointer transition-colors"
              style={{
                backgroundColor: format === 'gif' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                borderColor: format === 'gif' ? 'var(--accent)' : 'var(--border-subtle)'
              }}
            >
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Scissors className="w-4 h-4" style={{ color: format === 'gif' ? 'var(--accent)' : 'var(--text-muted)' }} />
                <span>GIF 动图</span>
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                调色板优化输出，方便聊演示动作或放进文档
              </div>
            </button>
          </div>

          {format === 'mp4' ? (
            <div
              className="rounded-xl border p-3.5 space-y-2.5 text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-4 flex-wrap">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="mp4Mode"
                    checked={mp4Mode === 'accurate'}
                    onChange={() => setMp4Mode('accurate')}
                    className="accent-[var(--accent-solid)]"
                  />
                  <span>精准帧重编码（H.264，推荐）</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="mp4Mode"
                    checked={mp4Mode === 'fast_copy'}
                    onChange={() => setMp4Mode('fast_copy')}
                    className="accent-[var(--accent-solid)]"
                  />
                  <span>极速无损剪切（按关键帧）</span>
                </label>
              </div>
              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={keepAudio}
                  onChange={(e) => setKeepAudio(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[var(--accent-solid)]"
                />
                <span>保留原视频音频轨道</span>
              </label>
            </div>
          ) : (
            <div
              className="rounded-xl border p-3.5 space-y-3 text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span style={{ color: 'var(--text-secondary)' }}>帧率</span>
                <div className="flex items-center gap-1">
                  {GIF_FPS_OPTIONS.map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => setGifFps(fps)}
                      className="px-2.5 h-7 rounded border font-mono cursor-pointer"
                      style={{
                        backgroundColor: gifFps === fps ? 'var(--accent-solid)' : 'var(--bg-surface)',
                        borderColor: gifFps === fps ? 'var(--accent-solid)' : 'var(--border-subtle)',
                        color: gifFps === fps ? '#fff' : 'var(--text-primary)'
                      }}
                    >
                      {fps} fps
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span style={{ color: 'var(--text-secondary)' }}>最大宽度</span>
                <div className="flex items-center gap-1 flex-wrap">
                  {GIF_WIDTH_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setGifMaxWidth(opt.value)}
                      className="px-2.5 h-7 rounded border font-mono cursor-pointer"
                      style={{
                        backgroundColor: gifMaxWidth === opt.value ? 'var(--accent-solid)' : 'var(--bg-surface)',
                        borderColor: gifMaxWidth === opt.value ? 'var(--accent-solid)' : 'var(--border-subtle)',
                        color: gifMaxWidth === opt.value ? '#fff' : 'var(--text-primary)'
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Save Destination */}
          <div className="flex items-center gap-4 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="videoOut"
                checked={outputMode === 'same_dir'}
                onChange={() => setOutputMode('same_dir')}
                className="accent-[var(--accent-solid)]"
              />
              <span>保存在原视频同目录（自动入库并继承分组）</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="videoOut"
                checked={outputMode === 'custom_path'}
                onChange={() => setOutputMode('custom_path')}
                className="accent-[var(--accent-solid)]"
              />
              <span>另存为其他位置...</span>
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
            onClick={closeVideoClip}
            className="h-9 px-3.5 rounded-md border text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            取消
          </button>
          <button
            type="button"
            disabled={exporting || clipLen < 0.1 || (ffmpegStatus != null && !ffmpegStatus.available)}
            onClick={() => void handleExport()}
            className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            {exporting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
            <span>{exporting ? '正在导出...' : `导出 ${format.toUpperCase()} 片段`}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
