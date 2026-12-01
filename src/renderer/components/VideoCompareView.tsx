import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  GripVertical,
  Heart,
  Link2,
  Link2Off,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Rows2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { getFileMediaUrl } from '../utils/mediaUrl'
import { formatFileSize } from '@shared/mediaTypes'

interface CellViewport {
  scale: number
  panX: number
  panY: number
}

const DEFAULT_CELL_VIEW: CellViewport = { scale: 1, panX: 0, panY: 0 }
const SPEED_OPTIONS = [0.25, 0.5, 1, 1.5, 2] as const

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00.0'
  const mins = Math.floor(sec / 60)
  const rem = sec % 60
  const whole = Math.floor(rem)
  const tenths = Math.floor((rem - whole) * 10)
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenths}`
}

export const VideoCompareView: React.FC = () => {
  const { assets, compareAssetIds, reorderCompareAssets, closeCompare, toggleFavorite } = useLibraryStore(
    useShallow((s) => ({
      assets: s.assets,
      compareAssetIds: s.compareAssetIds,
      reorderCompareAssets: s.reorderCompareAssets,
      closeCompare: s.closeCompare,
      toggleFavorite: s.toggleFavorite
    }))
  )

  const items = useMemo(() => {
    const byId = new Map(assets.map((a) => [a.id, a]))
    return compareAssetIds
      .map((id) => byId.get(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a && a.mediaType === 'video'))
  }, [assets, compareAssetIds])

  const [mode, setMode] = useState<'side-by-side' | 'curtain'>('side-by-side')
  const [orientation, setOrientation] = useState<'horizontal' | 'vertical'>('horizontal')
  const [syncPlayback, setSyncPlayback] = useState(true)
  const [alignMode, setAlignMode] = useState<'time' | 'percent'>('time')
  const [isPlaying, setIsPlaying] = useState(false)
  const [playbackRate, setPlaybackRate] = useState<number>(1)
  const [loop, setLoop] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [durations, setDurations] = useState<Record<number, number>>({})
  const [unmutedId, setUnmutedId] = useState<number | null>(() => items[0]?.id ?? null)

  // Viewport zoom / pan & curtain
  const [syncView, setSyncView] = useState(true)
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [perItemView, setPerItemView] = useState<Record<number, CellViewport>>({})
  const [activeItemId, setActiveItemId] = useState<number | null>(null)
  const [curtainPct, setCurtainPct] = useState(50)
  const [draggingAssetId, setDraggingAssetId] = useState<number | null>(null)
  const [dragOverAssetId, setDragOverAssetId] = useState<number | null>(null)

  const videoRefs = useRef<Record<number, HTMLVideoElement | null>>({})
  const draggingPanRef = useRef<{
    itemId: number | null
    startX: number
    startY: number
    origX: number
    origY: number
  } | null>(null)
  const draggingCurtainRef = useRef(false)
  const orientationRef = useRef(orientation)
  orientationRef.current = orientation
  const stageRootRef = useRef<HTMLDivElement>(null)
  const curtainStageRef = useRef<HTMLDivElement>(null)

  const syncModeActive = mode === 'curtain' || syncView
  const syncControlActive = mode === 'curtain' || syncPlayback

  const maxDuration = useMemo(() => {
    let max = 0
    for (const it of items) {
      const d = durations[it.id] ?? it.duration ?? 0
      if (d > max) max = d
    }
    return max
  }, [items, durations])

  const masterId = useMemo(() => {
    if (items.length === 0) return null
    let bestId = items[0].id
    let bestDur = durations[bestId] ?? items[0].duration ?? 0
    for (const it of items) {
      const d = durations[it.id] ?? it.duration ?? 0
      if (d > bestDur) {
        bestDur = d
        bestId = it.id
      }
    }
    return bestId
  }, [items, durations])

  const hasVaryingDurations = useMemo(() => {
    if (items.length < 2) return false
    const durs = items.map((it) => durations[it.id] ?? it.duration ?? 0).filter((d) => d > 0)
    if (durs.length < 2) return false
    return Math.max(...durs) - Math.min(...durs) > 0.3
  }, [items, durations])

  const resetAllViews = useCallback(() => {
    setScale(1)
    setPan({ x: 0, y: 0 })
    setPerItemView({})
  }, [])

  // Release hardware decoders cleanly on unmount
  useEffect(() => {
    return () => {
      for (const vid of Object.values(videoRefs.current)) {
        if (!vid) continue
        try {
          vid.pause()
          vid.removeAttribute('src')
          vid.load()
        } catch {
          // ignore
        }
      }
    }
  }, [])

  useEffect(() => {
    if (items.length !== 2 && mode === 'curtain') {
      setMode('side-by-side')
    }
    if (items.length > 0 && (activeItemId == null || !items.some((i) => i.id === activeItemId))) {
      setActiveItemId(items[0].id)
    }
    if (items.length > 0 && unmutedId != null && !items.some((i) => i.id === unmutedId)) {
      setUnmutedId(items[0].id)
    }
  }, [items, mode, activeItemId, unmutedId])

  // Apply playbackRate & mute state to every <video>
  useEffect(() => {
    for (const it of items) {
      const vid = videoRefs.current[it.id]
      if (!vid) continue
      vid.playbackRate = playbackRate
      vid.muted = unmutedId !== it.id
      vid.loop = syncControlActive ? false : loop
    }
  }, [items, playbackRate, unmutedId, loop, syncControlActive])

  const seekAllToMasterTime = useCallback(
    (targetSec: number) => {
      const clamped = Math.max(0, maxDuration > 0 ? Math.min(targetSec, maxDuration) : targetSec)
      setCurrentTime(clamped)
      const ratio = maxDuration > 0 ? clamped / maxDuration : 0

      for (const it of items) {
        const vid = videoRefs.current[it.id]
        if (!vid) continue
        const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : durations[it.id] ?? it.duration ?? 0
        if (alignMode === 'percent' && dur > 0) {
          vid.currentTime = Math.min(dur, ratio * dur)
        } else if (dur > 0) {
          vid.currentTime = Math.min(dur, clamped)
        } else {
          vid.currentTime = clamped
        }
      }
    },
    [items, maxDuration, durations, alignMode]
  )

  const toggleSyncPlayPause = useCallback(() => {
    if (!syncControlActive) return
    if (isPlaying) {
      for (const it of items) {
        videoRefs.current[it.id]?.pause()
      }
      setIsPlaying(false)
    } else {
      // If at end, restart from 0
      if (maxDuration > 0 && currentTime >= maxDuration - 0.08) {
        seekAllToMasterTime(0)
      }
      const startTime = maxDuration > 0 && currentTime >= maxDuration - 0.08 ? 0 : currentTime
      const ratio = maxDuration > 0 ? startTime / maxDuration : 0
      for (const it of items) {
        const vid = videoRefs.current[it.id]
        if (!vid) continue
        const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0
        const target = alignMode === 'percent' && dur > 0 ? ratio * dur : startTime
        if (dur === 0 || target < dur - 0.04) {
          vid.play().catch(() => undefined)
        }
      }
      setIsPlaying(true)
    }
  }, [syncControlActive, isPlaying, items, maxDuration, currentTime, seekAllToMasterTime, alignMode])

  const stepFrame = useCallback(
    (dir: -1 | 1) => {
      if (!syncControlActive) return
      for (const it of items) {
        videoRefs.current[it.id]?.pause()
      }
      setIsPlaying(false)
      const fps = items[0]?.extraMeta?.fps && items[0].extraMeta.fps > 0 ? items[0].extraMeta.fps : 30
      const step = 1 / fps
      seekAllToMasterTime(currentTime + dir * step)
    },
    [syncControlActive, items, currentTime, seekAllToMasterTime]
  )

  // Periodic drift correction & progress tracking when syncControlActive is ON
  useEffect(() => {
    if (!syncControlActive || items.length === 0) return

    const timer = window.setInterval(() => {
      const mVid = masterId != null ? videoRefs.current[masterId] : null
      if (!mVid) return
      const mTime = mVid.currentTime || 0
      setCurrentTime(mTime)

      if (isPlaying) {
        const mDur = Number.isFinite(mVid.duration) && mVid.duration > 0 ? mVid.duration : maxDuration
        if (mDur > 0 && (mVid.ended || mTime >= mDur - 0.05)) {
          if (loop) {
            seekAllToMasterTime(0)
            for (const it of items) {
              videoRefs.current[it.id]?.play().catch(() => undefined)
            }
          } else {
            for (const it of items) {
              videoRefs.current[it.id]?.pause()
            }
            setIsPlaying(false)
          }
          return
        }

        const ratio = mDur > 0 ? mTime / mDur : 0
        for (const it of items) {
          const vid = videoRefs.current[it.id]
          if (!vid || it.id === masterId) continue
          const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : durations[it.id] ?? 0
          const expected = alignMode === 'percent' && dur > 0 ? ratio * dur : mTime

          if (dur > 0 && expected >= dur - 0.04) {
            if (!vid.paused) vid.pause()
            if (Math.abs(vid.currentTime - dur) > 0.15) vid.currentTime = dur
          } else {
            if (vid.paused) vid.play().catch(() => undefined)
            if (Math.abs(vid.currentTime - expected) > 0.12) {
              vid.currentTime = expected
            }
          }
        }
      }
    }, 400)

    // Higher-frequency smooth scrubber UI updates while playing
    const uiTimer = isPlaying
      ? window.setInterval(() => {
          const mVid = masterId != null ? videoRefs.current[masterId] : null
          if (mVid) setCurrentTime(mVid.currentTime || 0)
        }, 100)
      : null

    return () => {
      window.clearInterval(timer)
      if (uiTimer != null) window.clearInterval(uiTimer)
    }
  }, [syncControlActive, items, masterId, isPlaying, loop, maxDuration, durations, alignMode, seekAllToMasterTime])

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape') {
        e.preventDefault()
        closeCompare()
      } else if (e.key === '0') {
        e.preventDefault()
        resetAllViews()
      } else if (e.code === 'Space' && syncControlActive) {
        e.preventDefault()
        toggleSyncPlayPause()
      } else if (e.key === 'ArrowLeft' && syncControlActive) {
        e.preventDefault()
        stepFrame(-1)
      } else if (e.key === 'ArrowRight' && syncControlActive) {
        e.preventDefault()
        stepFrame(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeCompare, resetAllViews, syncControlActive, toggleSyncPlayPause, stepFrame])

  // Mouse pan & curtain drag
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (draggingCurtainRef.current && curtainStageRef.current) {
        const rect = curtainStageRef.current.getBoundingClientRect()
        const pct =
          orientationRef.current === 'vertical'
            ? Math.max(2, Math.min(98, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100))
            : Math.max(2, Math.min(98, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100))
        setCurtainPct(pct)
        return
      }
      if (draggingPanRef.current) {
        const { itemId, startX, startY, origX, origY } = draggingPanRef.current
        const nx = origX + (e.clientX - startX)
        const ny = origY + (e.clientY - startY)
        if (itemId == null) {
          setPan({ x: nx, y: ny })
        } else {
          setPerItemView((prev) => {
            const cur = prev[itemId] ?? DEFAULT_CELL_VIEW
            return { ...prev, [itemId]: { ...cur, panX: nx, panY: ny } }
          })
        }
      }
    }
    const onUp = () => {
      draggingPanRef.current = null
      draggingCurtainRef.current = false
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  // Non-passive wheel zoom
  useEffect(() => {
    const rootEl = stageRootRef.current
    if (!rootEl) return
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
      if (syncModeActive) {
        setScale((prev) => Math.max(0.25, Math.min(8, Number((prev * factor).toFixed(3)))))
        return
      }
      const cellEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-compare-cell-id]')
      const targetId = cellEl ? Number(cellEl.dataset.compareCellId) : activeItemId ?? items[0]?.id
      if (!targetId || !Number.isFinite(targetId)) return
      setActiveItemId(targetId)
      setPerItemView((prev) => {
        const cur = prev[targetId] ?? DEFAULT_CELL_VIEW
        const nextScale = Math.max(0.25, Math.min(8, Number((cur.scale * factor).toFixed(3))))
        return { ...prev, [targetId]: { ...cur, scale: nextScale } }
      })
    }
    rootEl.addEventListener('wheel', onWheel, { passive: false })
    return () => rootEl.removeEventListener('wheel', onWheel)
  }, [syncModeActive, activeItemId, items])

  if (items.length < 2) return null

  const getCellView = (itemId: number): CellViewport => {
    if (syncModeActive) {
      return { scale, panX: pan.x, panY: pan.y }
    }
    return perItemView[itemId] ?? DEFAULT_CELL_VIEW
  }

  const handleToggleSyncView = () => {
    if (syncView) {
      const seeded: Record<number, CellViewport> = {}
      for (const it of items) {
        seeded[it.id] = { scale, panX: pan.x, panY: pan.y }
      }
      setPerItemView(seeded)
      setSyncView(false)
    } else {
      const refId = activeItemId ?? items[0]?.id
      if (refId && perItemView[refId]) {
        setScale(perItemView[refId].scale)
        setPan({ x: perItemView[refId].panX, y: perItemView[refId].panY })
      }
      setSyncView(true)
    }
  }

  const stepToolbarZoom = (factor: number) => {
    if (syncModeActive) {
      setScale((s) => Math.max(0.25, Math.min(8, Number((s * factor).toFixed(3)))))
      return
    }
    const targetId = activeItemId ?? items[0]?.id
    if (!targetId) return
    setPerItemView((prev) => {
      const cur = prev[targetId] ?? DEFAULT_CELL_VIEW
      const nextScale = Math.max(0.25, Math.min(8, Number((cur.scale * factor).toFixed(3))))
      return { ...prev, [targetId]: { ...cur, scale: nextScale } }
    })
  }

  const handleStartPan = (e: React.MouseEvent, itemId: number | null) => {
    if (e.button !== 0) return
    if (itemId != null) setActiveItemId(itemId)
    const view = itemId == null ? { scale, panX: pan.x, panY: pan.y } : getCellView(itemId)
    if (view.scale <= 1.01 && Math.abs(view.panX) < 1 && Math.abs(view.panY) < 1) return
    e.preventDefault()
    draggingPanRef.current = {
      itemId: syncModeActive ? null : itemId,
      startX: e.clientX,
      startY: e.clientY,
      origX: view.panX,
      origY: view.panY
    }
  }

  const handleReorderDrop = (sourceId: number, targetId: number) => {
    if (sourceId === targetId) return
    const currentOrder = items.map((i) => i.id)
    const fromIdx = currentOrder.indexOf(sourceId)
    const toIdx = currentOrder.indexOf(targetId)
    if (fromIdx === -1 || toIdx === -1) return
    const next = currentOrder.slice()
    next.splice(fromIdx, 1)
    next.splice(toIdx, 0, sourceId)
    reorderCompareAssets(next)
  }

  const displayedScale = syncModeActive
    ? scale
    : (perItemView[activeItemId ?? items[0].id]?.scale ?? 1)

  const gridLayoutClass =
    orientation === 'vertical'
      ? items.length === 2
        ? 'grid-cols-1 grid-rows-2'
        : items.length === 3
          ? 'grid-cols-1 grid-rows-3'
          : 'grid-cols-1 grid-rows-4'
      : items.length === 2
        ? 'grid-cols-2 grid-rows-1'
        : items.length === 3
          ? 'grid-cols-3 grid-rows-1'
          : 'grid-cols-2 grid-rows-2'

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
      {/* Header Bar */}
      <div
        className="h-12 shrink-0 px-4 border-b flex items-center justify-between gap-3"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={closeCompare}
            className="h-8 px-3 rounded-md border flex items-center gap-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>返回列表</span>
          </button>
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            多路视频对比（{items.length} 路）
          </span>
        </div>

        <div className="flex items-center gap-2">
          {items.length === 2 && (
            <div
              className="flex items-center p-0.5 rounded-md border text-xs"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
            >
              <button
                type="button"
                onClick={() => setMode('side-by-side')}
                className="px-2.5 h-7 rounded flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: mode === 'side-by-side' ? 'var(--accent-solid)' : 'transparent',
                  color: mode === 'side-by-side' ? '#fff' : 'var(--text-secondary)'
                }}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>并排对比</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('curtain')}
                className="px-2.5 h-7 rounded flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: mode === 'curtain' ? 'var(--accent-solid)' : 'transparent',
                  color: mode === 'curtain' ? '#fff' : 'var(--text-secondary)'
                }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>卷帘对比</span>
              </button>
            </div>
          )}

          {/* Orientation Switcher: Horizontal vs Vertical */}
          <div
            className="flex items-center p-0.5 rounded-md border text-xs"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            <button
              type="button"
              onClick={() => setOrientation('horizontal')}
              className="px-2 h-7 rounded flex items-center gap-1 cursor-pointer"
              style={{
                backgroundColor: orientation === 'horizontal' ? 'var(--accent-solid)' : 'transparent',
                color: orientation === 'horizontal' ? '#fff' : 'var(--text-secondary)'
              }}
              title={mode === 'curtain' ? '左右卷帘对比' : '横向并排对比（适合竖屏视频）'}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>横向</span>
            </button>
            <button
              type="button"
              onClick={() => setOrientation('vertical')}
              className="px-2 h-7 rounded flex items-center gap-1 cursor-pointer"
              style={{
                backgroundColor: orientation === 'vertical' ? 'var(--accent-solid)' : 'transparent',
                color: orientation === 'vertical' ? '#fff' : 'var(--text-secondary)'
              }}
              title={mode === 'curtain' ? '上下卷帘对比' : '竖向堆叠对比（适合横屏视频）'}
            >
              <Rows2 className="w-3.5 h-3.5" />
              <span>竖向</span>
            </button>
          </div>

          {mode === 'curtain' && items.length === 2 && (
            <button
              type="button"
              onClick={() => reorderCompareAssets([items[1].id, items[0].id])}
              className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)'
              }}
              title="互换 A / B 顺序"
            >
              {orientation === 'vertical' ? (
                <ArrowUpDown className="w-3.5 h-3.5" />
              ) : (
                <ArrowLeftRight className="w-3.5 h-3.5" />
              )}
              <span>互换顺序</span>
            </button>
          )}

          {mode === 'side-by-side' && (
            <button
              type="button"
              onClick={() => {
                if (syncPlayback) {
                  for (const it of items) videoRefs.current[it.id]?.pause()
                  setIsPlaying(false)
                }
                setSyncPlayback((v) => !v)
              }}
              className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: syncPlayback ? 'var(--bg-active)' : 'var(--bg-surface)',
                borderColor: syncPlayback ? 'var(--accent)' : 'var(--border-subtle)',
                color: syncPlayback ? 'var(--accent)' : 'var(--text-secondary)'
              }}
              title={syncPlayback ? '已开启同步播放（点击切换为各路独立播放控制）' : '已切换为独立播放（每路显示各自进度条）'}
            >
              {syncPlayback ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
              <span>{syncPlayback ? '同步播放' : '独立播放'}</span>
            </button>
          )}

          {mode === 'side-by-side' && (
            <button
              type="button"
              onClick={handleToggleSyncView}
              className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: syncView ? 'var(--bg-active)' : 'var(--bg-surface)',
                borderColor: syncView ? 'var(--accent)' : 'var(--border-subtle)',
                color: syncView ? 'var(--accent)' : 'var(--text-secondary)'
              }}
              title={syncView ? '已开启同步缩放平移' : '已开启各路独立缩放平移'}
            >
              <span>{syncView ? '同步视口' : '独立视口'}</span>
            </button>
          )}

          <div
            className="flex items-center gap-1 h-8 px-1.5 rounded-md border text-xs"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            <button
              type="button"
              onClick={() => stepToolbarZoom(1 / 1.25)}
              className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
              title="缩小"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="w-11 text-center font-mono tabular-nums">{Math.round(displayedScale * 100)}%</span>
            <button
              type="button"
              onClick={() => stepToolbarZoom(1.25)}
              className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
              title="放大"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetAllViews}
              className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
              title="重置视图 (0)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Stage */}
      <div ref={stageRootRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {mode === 'curtain' && items.length === 2 ? (
          <div
            ref={curtainStageRef}
            onMouseDown={(e) => handleStartPan(e, null)}
            className="flex-1 min-h-0 relative overflow-hidden flex items-center justify-center bg-black/30"
            style={{ cursor: scale > 1.01 ? 'grab' : 'default' }}
          >
            {/* Right / Base Video (B) */}
            <video
              ref={(el) => {
                videoRefs.current[items[1].id] = el
              }}
              src={getFileMediaUrl(items[1].id)}
              playsInline
              preload="auto"
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration
                if (Number.isFinite(dur) && dur > 0) {
                  setDurations((prev) => ({ ...prev, [items[1].id]: dur }))
                }
              }}
              className="max-w-[92%] max-h-[90%] object-contain pointer-events-none"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`
              }}
            />

            {/* Left / Top Clipped Video (A) */}
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none"
              style={{
                clipPath:
                  orientation === 'vertical'
                    ? `inset(0 0 ${100 - curtainPct}% 0)`
                    : `inset(0 ${100 - curtainPct}% 0 0)`
              }}
            >
              <video
                ref={(el) => {
                  videoRefs.current[items[0].id] = el
                }}
                src={getFileMediaUrl(items[0].id)}
                playsInline
                preload="auto"
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration
                  if (Number.isFinite(dur) && dur > 0) {
                    setDurations((prev) => ({ ...prev, [items[0].id]: dur }))
                  }
                }}
                className="max-w-[92%] max-h-[90%] object-contain"
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`
                }}
              />
            </div>

            {/* Draggable Curtain Handle */}
            {orientation === 'vertical' ? (
              <div
                onMouseDown={(e) => {
                  e.stopPropagation()
                  draggingCurtainRef.current = true
                }}
                className="absolute left-0 right-0 h-8 -mt-4 cursor-ns-resize flex items-center justify-center z-20"
                style={{ top: `${curtainPct}%` }}
              >
                <div className="h-[2px] w-full bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.65)]" />
                <div className="absolute w-8 h-8 rounded-full bg-black/75 border-2 border-white text-white flex items-center justify-center text-xs shadow-xl">
                  ↕
                </div>
              </div>
            ) : (
              <div
                onMouseDown={(e) => {
                  e.stopPropagation()
                  draggingCurtainRef.current = true
                }}
                className="absolute top-0 bottom-0 w-8 -ml-4 cursor-ew-resize flex items-center justify-center z-20"
                style={{ left: `${curtainPct}%` }}
              >
                <div className="w-[2px] h-full bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.65)]" />
                <div className="absolute w-8 h-8 rounded-full bg-black/75 border-2 border-white text-white flex items-center justify-center text-xs shadow-xl">
                  ↔
                </div>
              </div>
            )}

            {/* Floating Labels with Solo Audio Switch */}
            <div
              className={`absolute ${orientation === 'vertical' ? 'top-4 left-4' : 'bottom-4 left-4'} flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/75 text-white text-xs backdrop-blur-sm max-w-[42%]`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setUnmutedId((prev) => (prev === items[0].id ? null : items[0].id))
                }}
                className="p-0.5 rounded hover:bg-white/20 cursor-pointer shrink-0"
                title={unmutedId === items[0].id ? '点击静音 A 路' : '点击单独播放 A 路声音'}
              >
                {unmutedId === items[0].id ? (
                  <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-white/60" />
                )}
              </button>
              <span className="truncate">
                A · {items[0].fileName}
                {items[0].width && items[0].height ? ` (${items[0].width}×${items[0].height})` : ''}
              </span>
            </div>

            <div
              className={`absolute ${orientation === 'vertical' ? 'bottom-4 left-4' : 'bottom-4 right-4'} flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/75 text-white text-xs backdrop-blur-sm max-w-[42%]`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setUnmutedId((prev) => (prev === items[1].id ? null : items[1].id))
                }}
                className="p-0.5 rounded hover:bg-white/20 cursor-pointer shrink-0"
                title={unmutedId === items[1].id ? '点击静音 B 路' : '点击单独播放 B 路声音'}
              >
                {unmutedId === items[1].id ? (
                  <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-white/60" />
                )}
              </button>
              <span className="truncate">
                B · {items[1].fileName}
                {items[1].width && items[1].height ? ` (${items[1].width}×${items[1].height})` : ''}
              </span>
            </div>
          </div>
        ) : (
          <div className={`flex-1 min-h-0 grid ${gridLayoutClass} gap-2 p-2.5 overflow-hidden`}>
            {items.map((item, idx) => {
              const cellView = getCellView(item.id)
              const isFocusedCell = !syncView && activeItemId === item.id
              const isUnmuted = unmutedId === item.id
              const isDragTarget = dragOverAssetId === item.id && draggingAssetId != null && draggingAssetId !== item.id
              const isDraggingThis = draggingAssetId === item.id
              return (
                <div
                  key={item.id}
                  data-compare-cell-id={item.id}
                  onMouseDown={(e) => handleStartPan(e, item.id)}
                  onDragOver={(e) => {
                    if (draggingAssetId == null || draggingAssetId === item.id) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    if (dragOverAssetId !== item.id) setDragOverAssetId(item.id)
                  }}
                  onDragLeave={() => {
                    if (dragOverAssetId === item.id) setDragOverAssetId(null)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const srcId = draggingAssetId ?? Number(e.dataTransfer.getData('text/plain'))
                    setDraggingAssetId(null)
                    setDragOverAssetId(null)
                    if (srcId && Number.isFinite(srcId)) {
                      handleReorderDrop(srcId, item.id)
                    }
                  }}
                  className="relative rounded-xl border overflow-hidden flex flex-col bg-black/25 transition-all"
                  style={{
                    borderColor: isDragTarget
                      ? 'var(--accent)'
                      : isFocusedCell
                        ? 'var(--accent)'
                        : 'var(--border-subtle)',
                    boxShadow: isDragTarget ? '0 0 0 2px var(--accent)' : undefined,
                    opacity: isDraggingThis ? 0.55 : 1,
                    cursor: cellView.scale > 1.01 ? 'grab' : 'default'
                  }}
                >
                  <div className="flex-1 min-h-0 relative overflow-hidden flex items-center justify-center p-2">
                    <video
                      ref={(el) => {
                        videoRefs.current[item.id] = el
                      }}
                      src={getFileMediaUrl(item.id)}
                      playsInline
                      preload="auto"
                      controls={!syncPlayback}
                      onLoadedMetadata={(e) => {
                        const dur = e.currentTarget.duration
                        if (Number.isFinite(dur) && dur > 0) {
                          setDurations((prev) => ({ ...prev, [item.id]: dur }))
                        }
                      }}
                      className={`max-w-full max-h-full object-contain ${syncPlayback ? 'pointer-events-none' : ''}`}
                      style={{
                        transform: `translate3d(${cellView.panX}px, ${cellView.panY}px, 0) scale(${cellView.scale})`
                      }}
                    />
                  </div>

                  {/* Per-Video Metadata, Drag Handle & Audio Footer */}
                  <div
                    draggable
                    onMouseDown={(e) => e.stopPropagation()}
                    onDragStart={(e) => {
                      setDraggingAssetId(item.id)
                      e.dataTransfer.setData('text/plain', String(item.id))
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragEnd={() => {
                      setDraggingAssetId(null)
                      setDragOverAssetId(null)
                    }}
                    className="h-9 px-2.5 border-t flex items-center justify-between gap-2 text-xs shrink-0 cursor-grab active:cursor-grabbing"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    title="按住拖拽此栏可自由调整对比顺序"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <GripVertical className="w-3.5 h-3.5 shrink-0 opacity-60" style={{ color: 'var(--text-muted)' }} />
                      <span
                        className="px-1.5 py-0.2 rounded text-[0.65rem] font-mono font-semibold shrink-0"
                        style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                      >
                        {idx + 1}
                      </span>
                      <span
                        className="truncate font-medium"
                        style={{ color: 'var(--text-primary)' }}
                        title={item.fileName}
                      >
                        {item.fileName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {!syncView && Math.abs(cellView.scale - 1) > 0.01 && (
                        <span className="font-mono tabular-nums" style={{ color: 'var(--accent)' }}>
                          {Math.round(cellView.scale * 100)}%
                        </span>
                      )}
                      <span className="font-mono tabular-nums text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
                        {item.width && item.height ? `${item.width}×${item.height}` : ''}
                        {item.extraMeta?.fps ? ` · ${item.extraMeta.fps}fps` : ''}
                        {` · ${formatFileSize(item.fileSize)}`}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setUnmutedId((prev) => (prev === item.id ? null : item.id))
                        }}
                        className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                        style={{ color: isUnmuted ? 'var(--accent)' : 'var(--text-muted)' }}
                        title={isUnmuted ? '点击静音此路' : '点击单独出声（Solo）'}
                      >
                        {isUnmuted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleFavorite([item.id])
                        }}
                        className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                        style={{ color: item.isFavorite ? '#f43f5e' : 'var(--text-muted)' }}
                        title={item.isFavorite ? '取消收藏' : '收藏'}
                      >
                        <Heart className={`w-3.5 h-3.5 ${item.isFavorite ? 'fill-rose-500' : ''}`} />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Master Sync Transport Bar */}
      {syncControlActive && (
        <div
          className="h-12 shrink-0 px-4 border-t flex items-center gap-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => stepFrame(-1)}
              className="h-8 w-8 rounded-md border flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              title="上一帧 (←)"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={toggleSyncPlayPause}
              className="h-8 px-3 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
              title={isPlaying ? '暂停 (Space)' : '同步播放 (Space)'}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isPlaying ? '暂停' : '播放'}</span>
            </button>
            <button
              type="button"
              onClick={() => stepFrame(1)}
              className="h-8 w-8 rounded-md border flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              title="下一帧 (→)"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Scrubber */}
          <div className="flex-1 flex items-center gap-2.5 min-w-0">
            <span className="text-xs font-mono tabular-nums shrink-0" style={{ color: 'var(--text-secondary)' }}>
              {formatClock(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0.1, maxDuration)}
              step={0.01}
              value={Math.min(currentTime, Math.max(0.1, maxDuration))}
              onChange={(e) => seekAllToMasterTime(Number(e.target.value))}
              className="flex-1 accent-[var(--accent-solid)] cursor-pointer"
            />
            <span className="text-xs font-mono tabular-nums shrink-0" style={{ color: 'var(--text-muted)' }}>
              {formatClock(maxDuration)}
            </span>
          </div>

          {/* Alignment mode when durations differ */}
          {hasVaryingDurations && (
            <button
              type="button"
              onClick={() => setAlignMode((m) => (m === 'time' ? 'percent' : 'time'))}
              className="h-8 px-2.5 rounded-md border text-xs shrink-0 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)'
              }}
              title="多路视频时长不同时的对齐方式"
            >
              {alignMode === 'time' ? '绝对时间对齐' : '按比例对齐'}
            </button>
          )}

          {/* Playback rate */}
          <div
            className="flex items-center p-0.5 rounded-md border text-xs shrink-0"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            {SPEED_OPTIONS.map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setPlaybackRate(spd)}
                className="px-2 h-6 rounded font-mono text-[0.7rem] cursor-pointer"
                style={{
                  backgroundColor: playbackRate === spd ? 'var(--accent-solid)' : 'transparent',
                  color: playbackRate === spd ? '#fff' : 'var(--text-secondary)'
                }}
              >
                {spd}x
              </button>
            ))}
          </div>

          {/* Loop toggle */}
          <button
            type="button"
            onClick={() => setLoop((v) => !v)}
            className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1 cursor-pointer shrink-0"
            style={{
              backgroundColor: loop ? 'var(--bg-active)' : 'var(--bg-surface)',
              borderColor: loop ? 'var(--accent)' : 'var(--border-subtle)',
              color: loop ? 'var(--accent)' : 'var(--text-secondary)'
            }}
            title={loop ? '循环播放已开启' : '循环播放已关闭'}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>循环</span>
          </button>
        </div>
      )}
    </div>
  )
}
