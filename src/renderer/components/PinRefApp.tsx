import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Contrast,
  ExternalLink,
  FlipHorizontal2,
  Pause,
  Pin,
  PinOff,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { getFileMediaUrl } from '../utils/mediaUrl'
import { detectImageTransparency } from '../utils/imageAlpha'
import { formatDuration } from '@shared/mediaTypes'
import type { Asset } from '@shared/types'

type AlphaBackdropMode = 'checkerboard' | 'dark' | 'light'

const PLAYBACK_RATES = [0.25, 0.5, 1, 1.5, 2] as const

interface TfState {
  scale: number
  x: number
  y: number
}

export const PinRefApp: React.FC = () => {
  const assetIdParam =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('assetId') : null
  const assetId = assetIdParam ? Number(assetIdParam) : NaN

  const [asset, setAsset] = useState<Asset | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [opacity, setOpacity] = useState(1)
  const [alwaysOnTop, setAlwaysOnTop] = useState(true)
  const [flipH, setFlipH] = useState(false)
  const [grayscale, setGrayscale] = useState(false)
  const [hasAlpha, setHasAlpha] = useState(false)
  const [alphaBackdrop, setAlphaBackdrop] = useState<AlphaBackdropMode>('checkerboard')
  const [zoomScale, setZoomScale] = useState(1)
  const [hovering, setHovering] = useState(false)
  const [draggingWindow, setDraggingWindow] = useState(false)

  // Video reference player state
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [loop, setLoop] = useState(true)
  const [playbackRate, setPlaybackRate] = useState<number>(1)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [videoError, setVideoError] = useState(false)
  const [abLoop, setAbLoop] = useState<{ a: number | null; b: number | null; active: boolean }>({
    a: null,
    b: null,
    active: false
  })

  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const tfRef = useRef<TfState>({ scale: 1, x: 0, y: 0 })
  const flipHRef = useRef(flipH)
  flipHRef.current = flipH
  const rafRef = useRef<number | null>(null)
  const dragMoveRafRef = useRef<number | null>(null)
  const dragRef = useRef<{
    active: boolean
    mode: 'window' | 'pan'
    pointerId: number
    startX: number
    startY: number
    ox: number
    oy: number
  }>({ active: false, mode: 'window', pointerId: -1, startX: 0, startY: 0, ox: 0, oy: 0 })

  const isVideo = asset?.mediaType === 'video'
  const fileUrl = asset
    ? isVideo
      ? getFileMediaUrl(asset.id)
      : getFileMediaUrl(asset.id, asset.modifiedAt)
    : ''

  useEffect(() => {
    if (!Number.isFinite(assetId) || assetId <= 0) {
      setError('无效的素材 ID')
      return
    }
    let cancelled = false
    window.api.assets
      .getById(assetId)
      .then((res) => {
        if (cancelled) return
        if (!res) setError('未找到该素材')
        else {
          setAsset(res)
          if (res.mediaType === 'video' && res.duration && res.duration > 0) {
            setDuration(res.duration)
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError('读取素材失败')
      })
    return () => {
      cancelled = true
    }
  }, [assetId])

  useEffect(() => {
    if (!isVideo || !fileUrl) return
    const vid = videoRef.current
    if (!vid) return
    if (vid.getAttribute('src') !== fileUrl) {
      vid.src = fileUrl
      vid.load()
      vid.play().catch(() => undefined)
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
  }, [asset?.id, isVideo, fileUrl])

  useEffect(() => {
    const vid = videoRef.current
    if (vid) vid.playbackRate = playbackRate
  }, [playbackRate])

  const applyTransform = useCallback((animate: boolean) => {
    const img = imgRef.current
    if (!img) return
    const { scale, x, y } = tfRef.current
    img.style.transition = animate ? 'transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none'
    img.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale}) scaleX(${flipHRef.current ? -1 : 1})`
    setZoomScale(scale)
  }, [])

  const scheduleApply = useCallback(
    (animate: boolean) => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        applyTransform(animate)
      })
    },
    [applyTransform]
  )

  useEffect(() => {
    if (!isVideo) applyTransform(false)
  }, [flipH, isVideo, applyTransform])

  const resetFit = useCallback(() => {
    tfRef.current = { scale: 1, x: 0, y: 0 }
    applyTransform(true)
  }, [applyTransform])

  const zoomBy = useCallback(
    (factor: number, anchorClientX?: number, anchorClientY?: number, animate = false) => {
      const cur = tfRef.current
      const nextScale = Math.max(0.25, Math.min(6, cur.scale * factor))
      if (Math.abs(nextScale - cur.scale) < 0.001) return
      let nextX = cur.x
      let nextY = cur.y
      if (nextScale <= 1.001) {
        nextX = 0
        nextY = 0
      } else if (anchorClientX != null && anchorClientY != null && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect()
        const cx = anchorClientX - (rect.left + rect.width / 2)
        const cy = anchorClientY - (rect.top + rect.height / 2)
        const ratio = nextScale / cur.scale
        nextX = cx - (cx - cur.x) * ratio
        nextY = cy - (cy - cur.y) * ratio
      } else {
        const ratio = nextScale / cur.scale
        nextX = cur.x * ratio
        nextY = cur.y * ratio
      }
      tfRef.current = { scale: nextScale, x: nextX, y: nextY }
      scheduleApply(animate)
    },
    [scheduleApply]
  )

  const togglePlay = useCallback(() => {
    const vid = videoRef.current
    if (!vid) return
    if (vid.paused) {
      vid.play().catch(() => undefined)
    } else {
      vid.pause()
    }
  }, [])

  useEffect(() => {
    const el = stageRef.current
    if (!el || isVideo) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.deltaY === 0) return
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY, false)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomBy, isVideo])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      if (e.key === 'Escape') {
        window.api.system.windowClose()
      } else if (k === 'h' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        setFlipH((v) => !v)
      } else if (k === 'g' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        setGrayscale((v) => !v)
      } else if (isVideo) {
        const vid = videoRef.current
        if (e.key === ' ') {
          e.preventDefault()
          togglePlay()
        } else if (k === 'm' && !e.ctrlKey && !e.metaKey) {
          e.preventDefault()
          setMuted((v) => !v)
        } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && vid) {
          e.preventDefault()
          const step = vid.paused ? 1 / 24 : 2
          const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : duration
          const next = Math.max(0, Math.min(dur || Infinity, vid.currentTime + (e.key === 'ArrowRight' ? step : -step)))
          vid.currentTime = next
          setCurrentTime(next)
        } else if (e.key === '[' && vid) {
          e.preventDefault()
          const t = vid.currentTime || 0
          setAbLoop((cur) => ({
            a: t,
            b: cur.b != null && cur.b > t + 0.05 ? cur.b : null,
            active: cur.b != null && cur.b > t + 0.05 ? cur.active : false
          }))
        } else if (e.key === ']' && vid) {
          e.preventDefault()
          const t = vid.currentTime || 0
          setAbLoop((cur) => {
            const a = cur.a != null && cur.a < t - 0.05 ? cur.a : 0
            if (t <= a + 0.05) return cur
            return { a, b: t, active: true }
          })
        } else if (e.key === '\\') {
          e.preventDefault()
          setAbLoop({ a: null, b: null, active: false })
        }
      } else if (e.key === '0') {
        e.preventDefault()
        resetFit()
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        zoomBy(1.2, undefined, undefined, true)
      } else if (e.key === '-') {
        e.preventDefault()
        zoomBy(1 / 1.2, undefined, undefined, true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [resetFit, zoomBy, isVideo, togglePlay, duration])

  const handleOpacityChange = (next: number) => {
    setOpacity(next)
    window.api.pinRef.setOpacity(next).catch(() => undefined)
  }

  const handleTogglePin = async () => {
    const next = await window.api.pinRef.setAlwaysOnTop(!alwaysOnTop)
    setAlwaysOnTop(next)
  }

  useEffect(() => {
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      if (dragMoveRafRef.current != null) cancelAnimationFrame(dragMoveRafRef.current)
      if (dragRef.current.active && dragRef.current.mode === 'window') {
        window.api.pinRef.endDrag()
      }
    }
  }, [])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (isVideo || tfRef.current.scale <= 1.01 || e.altKey) {
      dragRef.current = {
        active: true,
        mode: 'window',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        ox: 0,
        oy: 0
      }
      setDraggingWindow(true)
      window.api.pinRef.beginDrag()
      return
    }
    dragRef.current = {
      active: true,
      mode: 'pan',
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      ox: tfRef.current.x,
      oy: tfRef.current.y
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d.active) return
    if (d.mode === 'window') {
      if (dragMoveRafRef.current != null) return
      dragMoveRafRef.current = requestAnimationFrame(() => {
        dragMoveRafRef.current = null
        if (dragRef.current.active && dragRef.current.mode === 'window') {
          window.api.pinRef.updateDrag()
        }
      })
      return
    }
    tfRef.current.x = d.ox + (e.clientX - d.startX)
    tfRef.current.y = d.oy + (e.clientY - d.startY)
    scheduleApply(false)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d.active) return
    const wasWindow = d.mode === 'window'
    d.active = false
    if (dragMoveRafRef.current != null) {
      cancelAnimationFrame(dragMoveRafRef.current)
      dragMoveRafRef.current = null
    }
    if (wasWindow) {
      setDraggingWindow(false)
      window.api.pinRef.endDrag()
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isVideo) {
      togglePlay()
      return
    }
    const cur = tfRef.current
    if (Math.abs(cur.scale - 1) < 0.03) {
      zoomBy(2, e.clientX, e.clientY, true)
    } else {
      resetFit()
    }
  }

  const cyclePlaybackRate = () => {
    const idx = PLAYBACK_RATES.indexOf(playbackRate as (typeof PLAYBACK_RATES)[number])
    const next = PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length]
    setPlaybackRate(next)
  }

  const safeDur = duration > 0 ? duration : 1
  const abStartPct = abLoop.a != null ? Math.max(0, Math.min(100, (abLoop.a / safeDur) * 100)) : 0
  const abEndPct = abLoop.b != null ? Math.max(abStartPct, Math.min(100, (abLoop.b / safeDur) * 100)) : 0

  return (
    <div
      className="w-screen h-screen overflow-hidden relative select-none"
      style={{
        backgroundColor: '#111318',
        border: '1px solid rgba(255,255,255,0.14)',
        color: '#f1f5f9'
      }}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      {/* Floating Auto-Hiding Top Toolbar */}
      <header
        className={`app-drag-region absolute top-0 left-0 right-0 z-20 px-2 py-1.5 flex items-center justify-between gap-2 transition-opacity duration-200 ${
          hovering ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        style={{
          background: 'linear-gradient(to bottom, rgba(15, 18, 26, 0.92), rgba(15, 18, 26, 0.65) 75%, transparent)'
        }}
      >
        <div
          className="text-xs font-medium truncate min-w-0 flex-1 pl-1 cursor-grab"
          title={asset?.fileName || '参考浮窗'}
        >
          {asset?.fileName || '参考浮窗'}
        </div>

        <div className="app-no-drag flex items-center gap-1 shrink-0">
          <div className="flex items-center gap-1 px-1.5 h-6 rounded bg-black/45 border border-white/10" title={`透明度 ${Math.round(opacity * 100)}%`}>
            <input
              type="range"
              min={0.25}
              max={1}
              step={0.05}
              value={opacity}
              onChange={(e) => handleOpacityChange(Number(e.target.value))}
              className="w-12 h-1 accent-sky-400 cursor-pointer"
            />
            <span className="text-[10px] font-mono tabular-nums w-7 text-right">
              {Math.round(opacity * 100)}%
            </span>
          </div>

          <button
            type="button"
            onClick={() => setFlipH((v) => !v)}
            className="w-6 h-6 rounded flex items-center justify-center border cursor-pointer transition-colors"
            style={{
              backgroundColor: flipH ? 'rgba(56, 189, 248, 0.25)' : 'rgba(0,0,0,0.45)',
              borderColor: flipH ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255,255,255,0.12)',
              color: flipH ? '#7dd3fc' : '#e2e8f0'
            }}
            title="水平翻转 (H)"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setGrayscale((v) => !v)}
            className="w-6 h-6 rounded flex items-center justify-center border cursor-pointer transition-colors"
            style={{
              backgroundColor: grayscale ? 'rgba(56, 189, 248, 0.25)' : 'rgba(0,0,0,0.45)',
              borderColor: grayscale ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255,255,255,0.12)',
              color: grayscale ? '#7dd3fc' : '#e2e8f0'
            }}
            title="黑白灰度视图 (G)"
          >
            <Contrast className="w-3.5 h-3.5" />
          </button>

          {!isVideo && hasAlpha && (
            <button
              type="button"
              onClick={() =>
                setAlphaBackdrop((m) => (m === 'checkerboard' ? 'dark' : m === 'dark' ? 'light' : 'checkerboard'))
              }
              className="w-6 h-6 rounded flex items-center justify-center border border-white/15 bg-black/45 cursor-pointer"
              title="切换透明背景底色"
            >
              <span
                className={`w-3.5 h-3.5 rounded-[2px] ${
                  alphaBackdrop === 'checkerboard'
                    ? 'alpha-checkerboard'
                    : alphaBackdrop === 'dark'
                      ? 'alpha-backdrop-dark'
                      : 'alpha-backdrop-light'
                }`}
                style={{ backgroundSize: '6px 6px' }}
              />
            </button>
          )}

          {!isVideo && Math.abs(zoomScale - 1) > 0.03 && (
            <button
              type="button"
              onClick={resetFit}
              className="w-6 h-6 rounded flex items-center justify-center border border-white/12 bg-black/45 hover:bg-white/15 cursor-pointer"
              title="还原窗口适应 (0)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleTogglePin()}
            className="w-6 h-6 rounded flex items-center justify-center border cursor-pointer transition-colors"
            style={{
              backgroundColor: alwaysOnTop ? 'rgba(56, 189, 248, 0.25)' : 'rgba(0,0,0,0.45)',
              borderColor: alwaysOnTop ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255,255,255,0.12)',
              color: alwaysOnTop ? '#7dd3fc' : '#94a3b8'
            }}
            title={alwaysOnTop ? '取消始终置顶' : '设为始终置顶'}
          >
            {alwaysOnTop ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
          </button>

          {asset && (
            <button
              type="button"
              onClick={() => window.api.quickSearch.openAssetInMain(asset.id)}
              className="w-6 h-6 rounded flex items-center justify-center border border-white/12 bg-black/45 hover:bg-white/15 cursor-pointer"
              title="在主窗口中定位打开"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => window.api.system.windowClose()}
            className="w-6 h-6 rounded flex items-center justify-center border border-white/12 bg-black/45 hover:bg-red-500/70 cursor-pointer"
            title="关闭参考浮窗 (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Media Viewport */}
      <div
        ref={stageRef}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full h-full flex items-center justify-center overflow-hidden"
        style={{
          cursor: draggingWindow ? 'grabbing' : 'grab',
          touchAction: 'none'
        }}
      >
        {error ? (
          <div className="text-xs text-rose-300 px-4 text-center">{error}</div>
        ) : !asset ? (
          <div className="text-xs text-slate-400">正在加载参考素材...</div>
        ) : isVideo ? (
          videoError ? (
            <div className="text-center space-y-2.5 px-4">
              <div className="text-xs text-amber-300">暂不支持在此浮窗内直接播放该视频格式</div>
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => window.api.system.openExternal(asset.filePath)}
                className="px-3 h-7 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs cursor-pointer"
              >
                用默认播放器打开
              </button>
            </div>
          ) : (
            <video
              ref={videoRef}
              key={asset.id}
              src={fileUrl}
              crossOrigin="anonymous"
              autoPlay
              loop={loop}
              muted={muted}
              playsInline
              onLoadedMetadata={(e) => {
                const vid = e.currentTarget
                vid.playbackRate = playbackRate
                if (Number.isFinite(vid.duration) && vid.duration > 0) {
                  setDuration(vid.duration)
                }
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => {
                const vid = e.currentTarget
                if (abLoop.active && abLoop.a != null && abLoop.b != null && abLoop.b > abLoop.a + 0.05) {
                  if (vid.currentTime >= abLoop.b) {
                    vid.currentTime = abLoop.a
                  }
                }
                setCurrentTime(vid.currentTime)
              }}
              onError={() => setVideoError(true)}
              className="w-full h-full object-contain pointer-events-none select-none"
              style={{
                transform: flipH ? 'scaleX(-1)' : 'none',
                filter: grayscale ? 'grayscale(100%)' : 'none'
              }}
            />
          )
        ) : (
          <img
            ref={imgRef}
            src={fileUrl}
            alt={asset.fileName}
            crossOrigin="anonymous"
            draggable={false}
            onLoad={(e) => {
              const detected = detectImageTransparency(e.currentTarget, asset.ext)
              setHasAlpha(detected)
              applyTransform(false)
            }}
            className={`max-w-full max-h-full w-auto h-auto pointer-events-none select-none ${
              hasAlpha
                ? alphaBackdrop === 'checkerboard'
                  ? 'alpha-checkerboard'
                  : alphaBackdrop === 'dark'
                    ? 'alpha-backdrop-dark'
                    : 'alpha-backdrop-light'
                : ''
            }`}
            style={{
              filter: grayscale ? 'grayscale(100%)' : 'none',
              willChange: 'transform',
              transformOrigin: 'center center'
            }}
          />
        )}
      </div>

      {/* Video Floating Bottom Control Bar */}
      {isVideo && !videoError && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className={`app-no-drag absolute bottom-0 left-0 right-0 z-20 px-2.5 pt-4 pb-2 space-y-1.5 transition-opacity duration-200 ${
            hovering ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
          style={{
            background: 'linear-gradient(to top, rgba(12, 15, 22, 0.94), rgba(12, 15, 22, 0.65) 70%, transparent)'
          }}
        >
          {/* Progress Slider with A-B Range Overlay */}
          <div className="relative h-3 flex items-center">
            {abLoop.a != null && abLoop.b != null && abEndPct > abStartPct && (
              <div
                className="pointer-events-none absolute h-1 rounded-full bg-sky-400/55"
                style={{ left: `${abStartPct}%`, width: `${abEndPct - abStartPct}%` }}
              />
            )}
            <input
              type="range"
              min={0}
              max={safeDur}
              step={0.05}
              value={Math.min(currentTime, safeDur)}
              onChange={(e) => {
                const t = Number(e.target.value)
                setCurrentTime(t)
                if (videoRef.current) videoRef.current.currentTime = t
              }}
              className="w-full h-1 accent-sky-400 cursor-pointer relative z-10"
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                className="w-6 h-6 rounded flex items-center justify-center bg-black/45 border border-white/12 hover:bg-white/15 cursor-pointer shrink-0"
                title={playing ? '暂停 (Space)' : '播放 (Space)'}
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
              </button>
              <span className="font-mono tabular-nums text-slate-200 whitespace-nowrap">
                {formatDuration(currentTime)} / {formatDuration(duration)}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const vid = videoRef.current
                  if (!vid) return
                  const t = vid.currentTime || 0
                  setAbLoop((cur) => ({
                    a: t,
                    b: cur.b != null && cur.b > t + 0.05 ? cur.b : null,
                    active: cur.b != null && cur.b > t + 0.05 ? cur.active : false
                  }))
                }}
                className="px-1.5 h-6 rounded border font-mono text-[10px] cursor-pointer"
                style={{
                  backgroundColor: abLoop.a != null ? 'rgba(56, 189, 248, 0.25)' : 'rgba(0,0,0,0.45)',
                  borderColor: abLoop.a != null ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255,255,255,0.12)',
                  color: abLoop.a != null ? '#7dd3fc' : '#cbd5e1'
                }}
                title="设为 A 点 (快捷键 [)"
              >
                A
              </button>
              <button
                type="button"
                onClick={() => {
                  const vid = videoRef.current
                  if (!vid) return
                  const t = vid.currentTime || 0
                  setAbLoop((cur) => {
                    const a = cur.a != null && cur.a < t - 0.05 ? cur.a : 0
                    if (t <= a + 0.05) return cur
                    return { a, b: t, active: true }
                  })
                }}
                className="px-1.5 h-6 rounded border font-mono text-[10px] cursor-pointer"
                style={{
                  backgroundColor: abLoop.b != null ? 'rgba(56, 189, 248, 0.25)' : 'rgba(0,0,0,0.45)',
                  borderColor: abLoop.b != null ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255,255,255,0.12)',
                  color: abLoop.b != null ? '#7dd3fc' : '#cbd5e1'
                }}
                title="设为 B 点并开启区间循环 (快捷键 ])"
              >
                B
              </button>
              {(abLoop.a != null || abLoop.b != null) && (
                <button
                  type="button"
                  onClick={() => setAbLoop({ a: null, b: null, active: false })}
                  className="w-5 h-6 rounded border border-white/12 bg-black/45 hover:bg-white/15 flex items-center justify-center cursor-pointer"
                  title="清除 A–B 循环 (快捷键 \)"
                >
                  <X className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                onClick={cyclePlaybackRate}
                className="px-1.5 h-6 rounded border border-white/12 bg-black/45 hover:bg-white/15 font-mono text-[10px] cursor-pointer"
                title="点击切换播放倍速"
              >
                {playbackRate}x
              </button>

              <button
                type="button"
                onClick={() => setLoop((v) => !v)}
                className="w-6 h-6 rounded border flex items-center justify-center cursor-pointer"
                style={{
                  backgroundColor: loop ? 'rgba(56, 189, 248, 0.25)' : 'rgba(0,0,0,0.45)',
                  borderColor: loop ? 'rgba(56, 189, 248, 0.65)' : 'rgba(255,255,255,0.12)',
                  color: loop ? '#7dd3fc' : '#94a3b8'
                }}
                title={loop ? '关闭循环播放' : '开启循环播放'}
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setMuted((v) => !v)}
                className="w-6 h-6 rounded border flex items-center justify-center cursor-pointer"
                style={{
                  backgroundColor: muted ? 'rgba(244, 63, 94, 0.22)' : 'rgba(0,0,0,0.45)',
                  borderColor: muted ? 'rgba(244, 63, 94, 0.55)' : 'rgba(255,255,255,0.12)',
                  color: muted ? '#fda4af' : '#e2e8f0'
                }}
                title={muted ? '取消静音 (M)' : '静音 (M)'}
              >
                {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle hover hint for images */}
      {asset && !isVideo && (
        <div
          className={`pointer-events-none absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/65 text-[10px] text-slate-200 transition-opacity duration-200 ${
            hovering ? 'opacity-85' : 'opacity-0'
          }`}
        >
          拖拽移动 · 滚轮缩放 · H 翻转 · G 灰度
        </div>
      )}

      {/* Tiny Zoom Badge when zoomed */}
      {asset && !isVideo && Math.abs(zoomScale - 1) > 0.03 && (
        <div
          className={`pointer-events-none absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono tabular-nums transition-opacity ${
            hovering ? 'opacity-100' : 'opacity-50'
          }`}
        >
          {Math.round(zoomScale * 100)}%
        </div>
      )}
    </div>
  )
}
