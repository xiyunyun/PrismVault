import React, { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Box,
  EyeOff,
  File,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Heart,
  Layers,
  Music,
  Pause,
  Play,
  Presentation,
  StickyNote,
  Sun
} from 'lucide-react'
import type { Asset, GridFitMode, ViewMode } from '@shared/types'
import {
  formatDuration,
  formatFileSize,
  isAiVectorExt,
  isArchiveExt,
  isCadExt,
  isFontExt,
  isHdriExt,
  isHeicExt,
  isOfficeExt,
  isPdfExt,
  isPdfLikeExt,
  isPsdExt,
  isRawImageExt,
  isTgaExt,
  needsTranscodedImagePreview
} from '@shared/mediaTypes'
import { getFileMediaUrl, getThumbMediaUrl } from '../utils/mediaUrl'
import { loadAssetFont } from '../utils/fontLoader'

const FontCardSpecimen: React.FC<{ assetId: number; extBadge: string }> = React.memo(
  ({ assetId, extBadge }) => {
    const [family, setFamily] = useState<string | null>(null)

    useEffect(() => {
      let cancelled = false
      loadAssetFont(assetId).then((f) => {
        if (!cancelled && f) setFamily(f)
      })
      return () => {
        cancelled = true
      }
    }, [assetId])

    const cssFont = family ? `"${family}", var(--app-font-family)` : undefined

    return (
      <div
        className="w-full h-full relative flex flex-col items-center justify-center p-3 gap-1.5 overflow-hidden select-none"
        style={{
          background:
            'linear-gradient(145deg, rgba(251, 191, 36, 0.12) 0%, rgba(148, 163, 184, 0.08) 100%)'
        }}
      >
        <div
          className="text-4xl leading-none font-normal"
          style={{ fontFamily: cssFont, color: 'var(--text-primary)' }}
        >
          Aa
        </div>
        <div
          className="text-sm leading-snug text-center truncate max-w-full"
          style={{ fontFamily: cssFont, color: 'var(--text-secondary)' }}
        >
          棱镜匣 123
        </div>
        <span
          className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider"
          style={{
            backgroundColor: 'rgba(245, 158, 11, 0.18)',
            color: '#fbbf24',
            border: '1px solid rgba(251, 191, 36, 0.35)'
          }}
        >
          {extBadge}
        </span>
      </div>
    )
  }
)

FontCardSpecimen.displayName = 'FontCardSpecimen'

interface AssetCardProps {
  asset: Asset
  viewMode: ViewMode
  gridFitMode: GridFitMode
  mediaHeight: number
  footerHeight?: number
  selected: boolean
  isPlayingAudio: boolean
  videoHoverPreview: boolean
  onSelect: (e: React.MouseEvent, asset: Asset) => void
  onDoubleClick: (asset: Asset) => void
  onContextMenu: (e: React.MouseEvent, asset: Asset) => void
  onDragStart: (e: React.DragEvent, asset: Asset) => void
  onToggleAudioPlay: (e: React.MouseEvent, asset: Asset) => void
  onToggleFavorite: (e: React.MouseEvent, asset: Asset) => void
}

export const AssetCard: React.FC<AssetCardProps> = React.memo(
  ({
    asset,
    viewMode,
    gridFitMode,
    mediaHeight,
    footerHeight = 56,
    selected,
    isPlayingAudio,
    videoHoverPreview,
    onSelect,
    onDoubleClick,
    onContextMenu,
    onDragStart,
    onToggleAudioPlay,
    onToggleFavorite
  }) => {
    const thumbUrl = getThumbMediaUrl(asset.thumbPath)
    const fileUrl = getFileMediaUrl(asset.id)
    const hasNote = Boolean(asset.note && asset.note.trim().length > 0)
    const extBadge = asset.ext ? asset.ext.replace('.', '').toUpperCase() : 'FILE'
    const isMissing = asset.status === 'missing'
    const isHidden = asset.status === 'hidden'

    const [hoverPlayingVideo, setHoverPlayingVideo] = useState(false)
    const [imgError, setImgError] = useState(false)
    const hoverVideoRef = useRef<HTMLVideoElement | null>(null)
    const videoProgressBarRef = useRef<HTMLDivElement | null>(null)
    const scrubLineRef = useRef<HTMLDivElement | null>(null)
    const scrubTimeRef = useRef<HTMLSpanElement | null>(null)
    const scrubOverlayRef = useRef<HTMLDivElement | null>(null)
    const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const idlePlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const enterClientXRef = useRef<number | null>(null)
    const scrubActiveRef = useRef(false)
    const isSeekingRef = useRef(false)
    const pendingSeekRef = useRef<number | null>(null)

    useEffect(() => {
      setImgError(false)
    }, [asset.id, thumbUrl])

    useEffect(() => {
      return () => {
        if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
        if (idlePlayTimerRef.current) clearTimeout(idlePlayTimerRef.current)
        const v = hoverVideoRef.current
        if (v) {
          try {
            v.pause()
            v.removeAttribute('src')
            v.load()
          } catch {
            // ignore
          }
          hoverVideoRef.current = null
        }
      }
    }, [])

    const handleVideoMouseEnter = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!videoHoverPreview || asset.mediaType !== 'video' || isMissing) return
      enterClientXRef.current = e.clientX
      scrubActiveRef.current = false
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = setTimeout(() => {
        setHoverPlayingVideo(true)
      }, 280)
    }

    const requestVideoSeek = (target: number) => {
      const v = hoverVideoRef.current
      if (!v) return
      if (isSeekingRef.current) {
        pendingSeekRef.current = target
        return
      }
      isSeekingRef.current = true
      pendingSeekRef.current = null
      try {
        v.currentTime = target
      } catch {
        isSeekingRef.current = false
      }
    }

    const handleVideoMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!videoHoverPreview || asset.mediaType !== 'video' || isMissing) return
      if (!hoverPlayingVideo) return
      const v = hoverVideoRef.current
      if (!v) return
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (asset.duration ?? 0)
      if (!dur || dur <= 0) return

      if (!scrubActiveRef.current) {
        if (enterClientXRef.current == null) {
          enterClientXRef.current = e.clientX
          return
        }
        if (Math.abs(e.clientX - enterClientXRef.current) <= 6) return
        scrubActiveRef.current = true
      }

      const rect = e.currentTarget.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
      const target = ratio * dur
      const pct = `${(ratio * 100).toFixed(2)}%`

      if (!v.paused) {
        try {
          v.pause()
        } catch {
          // ignore
        }
      }
      if (videoProgressBarRef.current) videoProgressBarRef.current.style.width = pct
      if (scrubLineRef.current) scrubLineRef.current.style.left = pct
      if (scrubTimeRef.current) scrubTimeRef.current.textContent = formatDuration(target)
      if (scrubOverlayRef.current) scrubOverlayRef.current.style.opacity = '1'

      requestVideoSeek(target)

      if (idlePlayTimerRef.current) clearTimeout(idlePlayTimerRef.current)
      idlePlayTimerRef.current = setTimeout(() => {
        idlePlayTimerRef.current = null
        scrubActiveRef.current = false
        if (scrubOverlayRef.current) scrubOverlayRef.current.style.opacity = '0'
        const vid = hoverVideoRef.current
        if (vid && vid.isConnected) {
          vid.play().catch(() => undefined)
        }
      }, 420)
    }

    const handleVideoMouseLeave = () => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current)
        hoverTimerRef.current = null
      }
      if (idlePlayTimerRef.current) {
        clearTimeout(idlePlayTimerRef.current)
        idlePlayTimerRef.current = null
      }
      enterClientXRef.current = null
      scrubActiveRef.current = false
      isSeekingRef.current = false
      pendingSeekRef.current = null
      const v = hoverVideoRef.current
      if (v) {
        try {
          v.pause()
          v.removeAttribute('src')
          v.load()
        } catch {
          // ignore
        }
        hoverVideoRef.current = null
      }
      if (hoverPlayingVideo) {
        setHoverPlayingVideo(false)
        if (videoProgressBarRef.current) {
          videoProgressBarRef.current.style.width = '0%'
        }
      }
    }

    const imgFitClass =
      viewMode === 'waterfall'
        ? 'object-cover'
        : gridFitMode === 'contain'
        ? 'object-contain p-1.5'
        : 'object-cover'

    const renderMediaPreview = () => {
      if (asset.mediaType === 'image') {
        if (isArchiveExt(asset.ext)) {
          const count = asset.extraMeta?.archiveImageCount ?? asset.extraMeta?.archiveFileCount
          return (
            <div
              className="w-full h-full relative flex flex-col items-center justify-center gap-2 overflow-hidden"
              style={{
                background: 'linear-gradient(145deg, rgba(168, 85, 247, 0.16) 0%, rgba(30, 27, 75, 0.45) 100%)'
              }}
            >
              {thumbUrl && !imgError ? (
                <img
                  src={thumbUrl}
                  alt={asset.fileName}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => setImgError(true)}
                  className={`w-full h-full ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
                />
              ) : (
                <>
                  <FileArchive className="w-10 h-10 text-purple-300 opacity-85" />
                  <span className="text-xs font-mono opacity-80" style={{ color: 'var(--text-secondary)' }}>
                    漫画归档
                  </span>
                </>
              )}
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={{
                  backgroundColor: '#2e1065',
                  color: '#d8b4fe',
                  border: '1px solid rgba(192,132,252,0.45)'
                }}
              >
                {extBadge}{count ? ` · ${count}` : ''}
              </span>
            </div>
          )
        }
        if (isHdriExt(asset.ext)) {
          return (
            <div
              className="w-full h-full relative flex flex-col items-center justify-center gap-2 overflow-hidden"
              style={{
                background: 'linear-gradient(145deg, rgba(251, 191, 36, 0.18) 0%, rgba(15, 23, 42, 0.65) 100%)'
              }}
            >
              {thumbUrl && !imgError ? (
                <img
                  src={thumbUrl}
                  alt={asset.fileName}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => setImgError(true)}
                  className={`w-full h-full ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
                />
              ) : (
                <>
                  <Sun className="w-10 h-10 text-amber-300 opacity-85" />
                  <span className="text-xs font-mono opacity-80" style={{ color: 'var(--text-secondary)' }}>
                    全景环境光贴图
                  </span>
                </>
              )}
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={{
                  backgroundColor: '#451a03',
                  color: '#fcd34d',
                  border: '1px solid rgba(252,211,77,0.45)'
                }}
              >
                {extBadge}
              </span>
            </div>
          )
        }
        if (isAiVectorExt(asset.ext)) {
          return (
            <div
              className="w-full h-full relative flex flex-col items-center justify-center gap-2"
              style={{
                background:
                  'linear-gradient(145deg, rgba(255, 154, 0, 0.16) 0%, rgba(51, 20, 0, 0.5) 100%)'
              }}
            >
              {thumbUrl && !imgError ? (
                <img
                  src={thumbUrl}
                  alt={asset.fileName}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => setImgError(true)}
                  className={`w-full h-full bg-white ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
                />
              ) : (
                <>
                  <Layers className="w-9 h-9 opacity-85" style={{ color: '#ff9a00' }} />
                  <span className="text-xs font-mono opacity-80" style={{ color: 'var(--text-secondary)' }}>
                    AI 矢量稿
                  </span>
                </>
              )}
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={{
                  backgroundColor: '#330000',
                  color: '#ff9a00',
                  border: '1px solid rgba(255,154,0,0.45)'
                }}
              >
                AI
              </span>
            </div>
          )
        }
        const isPsd = isPsdExt(asset.ext)
        const isRaw = isRawImageExt(asset.ext)
        const isHeic = isHeicExt(asset.ext)
        const isTga = isTgaExt(asset.ext)
        // Avoid triggering concurrent 2560px full-file PSD/TIFF/RAW/HEIC/TGA transcoding on grid cards before thumbnailQueue finishes
        if (!thumbUrl && needsTranscodedImagePreview(asset.ext)) {
          return (
            <div
              className="w-full h-full relative flex flex-col items-center justify-center gap-2 p-3"
              style={{
                background: isPsd
                  ? 'linear-gradient(145deg, rgba(49, 168, 255, 0.16) 0%, rgba(0, 30, 54, 0.55) 100%)'
                  : isRaw
                    ? 'linear-gradient(145deg, rgba(244, 63, 94, 0.14) 0%, rgba(30, 41, 59, 0.48) 100%)'
                    : 'linear-gradient(145deg, rgba(56, 189, 248, 0.14) 0%, rgba(30, 41, 59, 0.45) 100%)'
              }}
            >
              <Layers
                className="w-9 h-9 opacity-80"
                style={{ color: isPsd ? '#31a8ff' : isRaw ? '#fb7185' : 'var(--accent)' }}
              />
              <span className="text-xs font-mono opacity-80" style={{ color: 'var(--text-secondary)' }}>
                {isRaw ? `${extBadge} RAW 底片` : isHeic ? `${extBadge} 照片` : isTga ? `${extBadge} 贴图` : `${extBadge} 设计稿`}
              </span>
              {(isPsd || isRaw || isHeic || isTga) && (
                <span
                  className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                  style={
                    isPsd
                      ? { backgroundColor: '#001e36', color: '#31a8ff', border: '1px solid rgba(49,168,255,0.45)' }
                      : isRaw
                        ? { backgroundColor: '#3b0a1a', color: '#fb7185', border: '1px solid rgba(251,113,133,0.45)' }
                        : { backgroundColor: '#0c2340', color: '#7dd3fc', border: '1px solid rgba(125,211,252,0.4)' }
                  }
                >
                  {extBadge}
                </span>
              )}
            </div>
          )
        }
        const src = asset.ext === '.svg' || asset.ext === '.gif' ? fileUrl : thumbUrl || fileUrl
        return (
          <div className="w-full h-full relative">
            {imgError ? (
              <div
                className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-3"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
              >
                <File className="w-9 h-9 opacity-55" style={{ color: 'var(--text-muted)' }} />
                <span className="text-xs font-mono opacity-75" style={{ color: 'var(--text-muted)' }}>
                  {extBadge}
                </span>
              </div>
            ) : (
              <img
                src={src}
                alt={asset.fileName}
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setImgError(true)}
                className={`w-full h-full ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
              />
            )}
            {isPsd && (
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={{ backgroundColor: '#001e36', color: '#31a8ff', border: '1px solid rgba(49,168,255,0.45)' }}
              >
                {extBadge}
              </span>
            )}
            {!isPsd && isRaw && (
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={{ backgroundColor: '#3b0a1a', color: '#fb7185', border: '1px solid rgba(251,113,133,0.45)' }}
              >
                RAW
              </span>
            )}
            {!isPsd && !isRaw && asset.extraMeta?.aiMeta && (asset.extraMeta.aiMeta as { source?: string }).source !== 'comfyui' && (
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={{ backgroundColor: 'rgba(67, 20, 125, 0.88)', color: '#e9d5ff', border: '1px solid rgba(192,132,252,0.5)' }}
              >
                AI
              </span>
            )}
          </div>
        )
      }

      if (asset.mediaType === 'video') {
        return (
          <div
            onMouseEnter={handleVideoMouseEnter}
            onMouseMove={handleVideoMouseMove}
            onMouseLeave={handleVideoMouseLeave}
            className="w-full h-full relative flex items-center justify-center bg-[#101010]"
          >
            {hoverPlayingVideo ? (
              <>
                <video
                  ref={hoverVideoRef}
                  src={fileUrl}
                  autoPlay
                  muted
                  loop
                  playsInline
                  onSeeked={() => {
                    isSeekingRef.current = false
                    if (pendingSeekRef.current != null) {
                      const next = pendingSeekRef.current
                      pendingSeekRef.current = null
                      requestVideoSeek(next)
                    }
                  }}
                  onTimeUpdate={(e) => {
                    if (scrubActiveRef.current) return
                    const v = e.currentTarget
                    if (videoProgressBarRef.current && v.duration && Number.isFinite(v.duration) && v.duration > 0) {
                      videoProgressBarRef.current.style.width = `${Math.min(100, (v.currentTime / v.duration) * 100)}%`
                    }
                  }}
                  onError={() => setHoverPlayingVideo(false)}
                  className={`w-full h-full ${imgFitClass}`}
                />
                {/* Zero-rerender scrub hairline & time bubble */}
                <div
                  ref={scrubOverlayRef}
                  className="pointer-events-none absolute inset-0 transition-opacity duration-150"
                  style={{ opacity: 0 }}
                >
                  <div
                    ref={scrubLineRef}
                    className="absolute top-0 bottom-0 w-[1.5px] bg-white/90 shadow"
                    style={{ left: '0%' }}
                  />
                  <span
                    ref={scrubTimeRef}
                    className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/80 text-white text-[11px] font-mono tabular-nums"
                  >
                    00:00
                  </span>
                </div>
                <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-black/50 pointer-events-none">
                  <div
                    ref={videoProgressBarRef}
                    className="h-full"
                    style={{ width: '0%', backgroundColor: 'var(--accent)' }}
                  />
                </div>
              </>
            ) : (
              <>
                {thumbUrl && !imgError ? (
                  <img
                    src={thumbUrl}
                    alt={asset.fileName}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    onError={() => setImgError(true)}
                    className={`w-full h-full ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-neutral-400">
                    <Film className="w-9 h-9 opacity-70" />
                    <span className="text-xs font-mono uppercase opacity-80">{extBadge}</span>
                  </div>
                )}
                <div className="absolute inset-0 flex items-center justify-center bg-black/15 group-hover:bg-black/30 transition-colors">
                  <div className="w-10 h-10 rounded-full bg-black/60 backdrop-blur-xs border border-white/20 flex items-center justify-center text-white shadow-lg group-hover:scale-110 transition-transform">
                    <Play className="w-4 h-4 fill-white ml-0.5" />
                  </div>
                </div>
              </>
            )}
            {asset.duration != null && (
              <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-white text-xs font-mono tabular-nums pointer-events-none">
                {formatDuration(asset.duration)}
              </span>
            )}
          </div>
        )
      }

      if (asset.mediaType === 'audio') {
        return (
          <div
            className="w-full h-full relative flex flex-col items-center justify-center p-3 overflow-hidden"
            style={{
              background: thumbUrl
                ? '#121212'
                : 'linear-gradient(135deg, rgba(16, 185, 129, 0.16) 0%, rgba(0, 120, 212, 0.24) 100%)'
            }}
          >
            {thumbUrl && !imgError && (
              <img
                src={thumbUrl}
                alt={asset.fileName}
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setImgError(true)}
                className="absolute inset-0 w-full h-full object-cover opacity-55"
              />
            )}
            <div className="relative z-10 flex flex-col items-center gap-2 text-center max-w-full">
              <button
                type="button"
                onClick={(e) => onToggleAudioPlay(e, asset)}
                className="w-12 h-12 rounded-full flex items-center justify-center shadow-lg transition-transform hover:scale-110 cursor-pointer border border-white/20"
                style={{
                  backgroundColor: isPlayingAudio ? 'var(--accent-solid)' : 'rgba(20, 20, 20, 0.72)',
                  color: '#ffffff'
                }}
                title={isPlayingAudio ? '暂停试听' : '快捷试听'}
              >
                {isPlayingAudio ? (
                  <Pause className="w-5 h-5 fill-white" />
                ) : (
                  <Play className="w-5 h-5 fill-white ml-0.5" />
                )}
              </button>
              {asset.extraMeta?.artist && (
                <div className="text-xs font-medium truncate max-w-full px-2 py-0.5 rounded bg-black/50 text-white">
                  {asset.extraMeta.artist}
                </div>
              )}
            </div>
            <div className="absolute top-2 left-2 z-10 flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/60 text-emerald-300 text-xs font-mono">
              <Music className="w-3 h-3" />
              <span>{extBadge}</span>
            </div>
            {asset.duration != null && (
              <span className="absolute bottom-2 right-2 z-10 px-1.5 py-0.5 rounded bg-black/75 text-white text-xs font-mono tabular-nums">
                {formatDuration(asset.duration)}
              </span>
            )}
          </div>
        )
      }

      if (asset.mediaType === 'text') {
        if (isFontExt(asset.ext)) {
          return <FontCardSpecimen assetId={asset.id} extBadge={extBadge} />
        }
        if (isArchiveExt(asset.ext)) {
          const count = asset.extraMeta?.archiveFileCount
          return (
            <div
              className="w-full h-full relative flex flex-col items-center justify-center gap-2 overflow-hidden"
              style={{
                background: 'linear-gradient(145deg, rgba(168, 85, 247, 0.14) 0%, rgba(30, 41, 59, 0.35) 100%)'
              }}
            >
              {thumbUrl && !imgError ? (
                <img
                  src={thumbUrl}
                  alt={asset.fileName}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => setImgError(true)}
                  className={`w-full h-full ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
                />
              ) : (
                <>
                  <FileArchive className="w-10 h-10 text-purple-400 opacity-85" />
                  <span className="text-xs font-mono opacity-80" style={{ color: 'var(--text-secondary)' }}>
                    {count != null ? `${count} 个文件` : '压缩包'}
                  </span>
                </>
              )}
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={{
                  backgroundColor: '#2e1065',
                  color: '#d8b4fe',
                  border: '1px solid rgba(192,132,252,0.45)'
                }}
              >
                {extBadge}{count != null ? ` · ${count}` : ''}
              </span>
            </div>
          )
        }
        if (isOfficeExt(asset.ext)) {
          const lower = asset.ext.toLowerCase()
          const bg =
            lower === '.xlsx'
              ? 'linear-gradient(145deg, rgba(16, 185, 129, 0.14) 0%, rgba(6, 78, 59, 0.32) 100%)'
              : lower === '.pptx'
                ? 'linear-gradient(145deg, rgba(249, 115, 22, 0.15) 0%, rgba(124, 45, 18, 0.3) 100%)'
                : 'linear-gradient(145deg, rgba(59, 130, 246, 0.15) 0%, rgba(30, 58, 138, 0.32) 100%)'
          const badgeStyle =
            lower === '.xlsx'
              ? { backgroundColor: '#064e3b', color: '#6ee7b7', border: '1px solid rgba(110,231,183,0.45)' }
              : lower === '.pptx'
                ? { backgroundColor: '#431407', color: '#fdba74', border: '1px solid rgba(253,186,116,0.45)' }
                : { backgroundColor: '#172554', color: '#93c5fd', border: '1px solid rgba(147,197,253,0.45)' }
          const OfficeIcon = lower === '.xlsx' ? FileSpreadsheet : lower === '.pptx' ? Presentation : FileText
          return (
            <div className="w-full h-full relative flex flex-col items-center justify-center p-3 gap-2 overflow-hidden" style={{ background: bg }}>
              {thumbUrl && !imgError ? (
                <img
                  src={thumbUrl}
                  alt={asset.fileName}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => setImgError(true)}
                  className={`w-full h-full bg-white ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
                />
              ) : (
                <>
                  <OfficeIcon className="w-10 h-10 opacity-85" style={{ color: badgeStyle.color }} />
                  {asset.textSnippet && (
                    <div
                      className="text-[11px] leading-snug text-center line-clamp-2 opacity-80 px-1"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {asset.textSnippet}
                    </div>
                  )}
                </>
              )}
              <span
                className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                style={badgeStyle}
              >
                {extBadge}
              </span>
            </div>
          )
        }
        const pdf = isPdfExt(asset.ext) || isPdfLikeExt(asset.ext)
        if (pdf) {
          return (
            <div
              className="w-full h-full relative flex flex-col items-center justify-center gap-2 overflow-hidden"
              style={{
                background: 'linear-gradient(145deg, rgba(239, 68, 68, 0.14) 0%, rgba(245, 158, 11, 0.10) 100%)'
              }}
            >
              {thumbUrl && !imgError ? (
                <img
                  src={thumbUrl}
                  alt={asset.fileName}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onError={() => setImgError(true)}
                  className={`w-full h-full bg-white ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
                />
              ) : (
                <>
                  <FileText className="w-11 h-11 text-rose-400" />
                  <span className="px-2.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-xs font-semibold tracking-wide">
                    PDF 文档
                  </span>
                </>
              )}
              {thumbUrl && !imgError && (
                <span
                  className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
                  style={{
                    backgroundColor: '#3b0a0a',
                    color: '#fb7185',
                    border: '1px solid rgba(251,113,133,0.45)'
                  }}
                >
                  PDF
                </span>
              )}
            </div>
          )
        }

        const isCode = ['.js', '.ts', '.tsx', '.jsx', '.py', '.json', '.html', '.css', '.sql', '.go', '.rs', '.java', '.cpp', '.c'].includes(
          asset.ext
        )
        return (
          <div
            className="w-full h-full relative p-3 overflow-hidden flex flex-col"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <div className="flex items-center justify-between mb-1.5 shrink-0">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono font-medium"
                style={{
                  backgroundColor: 'var(--bg-active)',
                  color: 'var(--accent)'
                }}
              >
                {isCode ? <FileCode2 className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                {extBadge}
              </span>
            </div>
            <pre
              className="flex-1 text-xs leading-relaxed font-mono whitespace-pre-wrap break-all overflow-hidden m-0"
              style={{ color: 'var(--text-secondary)' }}
            >
              {asset.textSnippet?.trim() || '（空文本文件）'}
            </pre>
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 h-8"
              style={{
                background: 'linear-gradient(to top, var(--bg-elevated), transparent)'
              }}
            />
          </div>
        )
      }

      if (asset.mediaType === 'model') {
        const isCad = isCadExt(asset.ext)
        return (
          <div
            className="w-full h-full relative flex items-center justify-center overflow-hidden"
            style={{
              background: thumbUrl
                ? isCad
                  ? '#141923'
                  : '#1b202b'
                : isCad
                  ? 'linear-gradient(145deg, rgba(14, 165, 233, 0.16) 0%, rgba(15, 23, 42, 0.45) 100%)'
                  : 'linear-gradient(145deg, rgba(251, 146, 60, 0.16) 0%, rgba(30, 41, 59, 0.45) 100%)'
            }}
          >
            {thumbUrl && !imgError ? (
              <img
                src={thumbUrl}
                alt={asset.fileName}
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setImgError(true)}
                className={`w-full h-full ${imgFitClass} transition-transform duration-200 group-hover:scale-[1.02]`}
              />
            ) : (
              <div className="flex flex-col items-center gap-2">
                {isCad ? (
                  <Layers className="w-10 h-10 text-sky-400 opacity-85" />
                ) : (
                  <Box className="w-10 h-10 text-orange-400 opacity-85" />
                )}
                <span className="text-xs font-mono opacity-75" style={{ color: 'var(--text-secondary)' }}>
                  {isCad ? 'CAD 图纸' : '3D 模型'}
                </span>
              </div>
            )}
            <span
              className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded text-xs font-bold tracking-wider shadow"
              style={
                isCad
                  ? { backgroundColor: '#0c2340', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.45)' }
                  : { backgroundColor: '#2c1810', color: '#fb923c', border: '1px solid rgba(251, 146, 60, 0.45)' }
              }
            >
              {extBadge}
            </span>
          </div>
        )
      }

      return (
        <div
          className="w-full h-full flex flex-col items-center justify-center gap-2 p-3"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          <File className="w-10 h-10" style={{ color: 'var(--text-muted)' }} />
          <span
            className="px-2 py-0.5 rounded text-xs font-mono uppercase"
            style={{ backgroundColor: 'var(--bg-hover)', color: 'var(--text-secondary)' }}
          >
            {extBadge}
          </span>
        </div>
      )
    }

    return (
      <div
        draggable
        onDragStart={(e) => onDragStart(e, asset)}
        onClick={(e) => onSelect(e, asset)}
        onDoubleClick={() => onDoubleClick(asset)}
        onContextMenu={(e) => onContextMenu(e, asset)}
        className={`prism-asset-card group h-full w-full rounded-xl overflow-hidden flex flex-col border cursor-pointer ${
          selected ? 'prism-asset-card-selected' : ''
        }`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)'
        }}
      >
        {/* Media Viewport */}
        <div
          className="relative w-full overflow-hidden shrink-0"
          style={{ height: `${mediaHeight}px`, backgroundColor: 'var(--bg-elevated)' }}
        >
          {renderMediaPreview()}

          {/* Top-right badges & Quick Favorite Heart */}
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => onToggleFavorite(e, asset)}
              className={`w-6 h-6 rounded-md flex items-center justify-center shadow transition-opacity cursor-pointer ${
                asset.isFavorite
                  ? 'opacity-100 bg-rose-500/90 text-white'
                  : 'opacity-0 group-hover:opacity-100 bg-black/55 text-white/90 hover:bg-rose-500/85'
              }`}
              title={asset.isFavorite ? '取消收藏 (F)' : '收藏此素材 (F)'}
            >
              <Heart className={`w-3.5 h-3.5 ${asset.isFavorite ? 'fill-white' : ''}`} />
            </button>
            {hasNote && (
              <span
                className="w-6 h-6 rounded-md bg-amber-500/90 text-white flex items-center justify-center shadow"
                title={`备注：${asset.note.slice(0, 80)}`}
              >
                <StickyNote className="w-3.5 h-3.5" />
              </span>
            )}
            {isMissing && (
              <span
                className="px-2 h-6 rounded-md bg-amber-600/95 text-white text-xs font-medium flex items-center gap-1 shadow"
                title="文件已离线或路径已变更"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                离线/失效
              </span>
            )}
            {isHidden && (
              <span
                className="px-2 h-6 rounded-md bg-neutral-700/90 text-white text-xs font-medium flex items-center gap-1 shadow"
                title="已从素材库隐藏（原文件保留）"
              >
                <EyeOff className="w-3.5 h-3.5" />
                已隐藏
              </span>
            )}
          </div>

          {/* Hover resolution/ext pill for images */}
          {asset.mediaType === 'image' && (
            <span className="opacity-0 group-hover:opacity-100 transition-opacity absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 text-white text-xs font-mono">
              {extBadge}
              {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
            </span>
          )}
        </div>

        {/* Footer Info */}
        <div
          className="px-3 py-1.5 flex flex-col justify-center shrink-0"
          style={{ height: `${footerHeight}px` }}
        >
          <div
            className="text-sm font-medium truncate leading-snug"
            style={{ color: 'var(--text-primary)' }}
            title={asset.fileName}
          >
            {asset.fileName}
          </div>
          <div
            className="flex items-center justify-between gap-2 mt-0.5 text-xs"
            style={{ color: 'var(--text-muted)' }}
          >
            <span className="truncate font-mono">{extBadge}</span>
            <span className="shrink-0 tabular-nums">{formatFileSize(asset.fileSize)}</span>
          </div>
        </div>
      </div>
    )
  }
)

AssetCard.displayName = 'AssetCard'
