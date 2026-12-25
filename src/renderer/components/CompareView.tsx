import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpDown,
  Columns2,
  GripVertical,
  Heart,
  LayoutGrid,
  Link2,
  Link2Off,
  RotateCcw,
  Rows2,
  SlidersHorizontal,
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

type CompareLayoutMode = 'horizontal' | 'vertical' | 'grid'
type GridColPreset = 'auto' | 2 | 3 | 4

function resolveAutoGridCols(count: number): number {
  if (count <= 2) return 2
  if (count <= 4) return 2
  if (count <= 9) return 3
  return 4
}

export const CompareView: React.FC = () => {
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
    return compareAssetIds.map((id) => byId.get(id)).filter((a): a is NonNullable<typeof a> => Boolean(a))
  }, [assets, compareAssetIds])

  const [mode, setMode] = useState<'side-by-side' | 'curtain'>('side-by-side')
  const [layout, setLayout] = useState<CompareLayoutMode>(() => (items.length >= 4 ? 'grid' : 'horizontal'))
  const [gridCols, setGridCols] = useState<GridColPreset>('auto')
  const [curtainOrientation, setCurtainOrientation] = useState<'horizontal' | 'vertical'>('horizontal')
  const [syncView, setSyncView] = useState(true)
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [perItemView, setPerItemView] = useState<Record<number, CellViewport>>({})
  const [activeItemId, setActiveItemId] = useState<number | null>(null)
  const [curtainPct, setCurtainPct] = useState(50)
  const [draggingAssetId, setDraggingAssetId] = useState<number | null>(null)
  const [dragOverAssetId, setDragOverAssetId] = useState<number | null>(null)

  const draggingPanRef = useRef<{
    itemId: number | null
    startX: number
    startY: number
    origX: number
    origY: number
  } | null>(null)
  const draggingCurtainRef = useRef(false)
  const curtainOrientationRef = useRef(curtainOrientation)
  curtainOrientationRef.current = curtainOrientation
  const stageRootRef = useRef<HTMLDivElement>(null)
  const gridContainerRef = useRef<HTMLDivElement>(null)
  const curtainStageRef = useRef<HTMLDivElement>(null)

  const syncModeActive = mode === 'curtain' || syncView

  const resetAllViews = useCallback(() => {
    setScale(1)
    setPan({ x: 0, y: 0 })
    setPerItemView({})
  }, [])

  useEffect(() => {
    if (items.length !== 2 && mode === 'curtain') {
      setMode('side-by-side')
    }
    if (items.length > 0 && (activeItemId == null || !items.some((i) => i.id === activeItemId))) {
      setActiveItemId(items[0].id)
    }
  }, [items, mode, activeItemId])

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
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeCompare, resetAllViews])

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (draggingCurtainRef.current && curtainStageRef.current) {
        const rect = curtainStageRef.current.getBoundingClientRect()
        const pct =
          curtainOrientationRef.current === 'vertical'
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

  // Non-passive wheel listener to zoom smoothly without browser passive-event console warnings
  useEffect(() => {
    const rootEl = stageRootRef.current
    if (!rootEl) return
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return
      const gridEl = gridContainerRef.current
      if (
        mode === 'side-by-side' &&
        gridEl &&
        !e.ctrlKey &&
        (gridEl.scrollHeight > gridEl.clientHeight + 2 || gridEl.scrollWidth > gridEl.clientWidth + 2) &&
        scale <= 1.01
      ) {
        // Allow native scrolling when many items overflow the viewport; Ctrl+Wheel still zooms
        return
      }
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
  }, [syncModeActive, activeItemId, items, mode, scale])

  useEffect(() => {
    if (compareAssetIds.length > 0 && items.length < 2) {
      closeCompare()
    }
  }, [compareAssetIds.length, items.length, closeCompare])

  if (items.length < 2) return null

  // protocol.ts transparently serves cached 2560px high-res WebP for PSD/PSB/TIFF via getFileMediaUrl
  const getImageUrl = (a: (typeof items)[number]) => getFileMediaUrl(a.id)

  const getCellView = (itemId: number): CellViewport => {
    if (syncModeActive) {
      return { scale, panX: pan.x, panY: pan.y }
    }
    return perItemView[itemId] ?? DEFAULT_CELL_VIEW
  }

  const handleToggleSyncView = () => {
    if (syncView) {
      // Seed each cell with the current synced transform so toggling off never snaps back to 100%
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

  const effectiveGridCols = gridCols === 'auto' ? resolveAutoGridCols(items.length) : Math.min(gridCols, items.length)
  const effectiveGridRows = Math.max(1, Math.ceil(items.length / Math.max(1, effectiveGridCols)))

  const stageGridStyle: React.CSSProperties =
    layout === 'grid'
      ? effectiveGridRows <= 4
        ? {
            gridTemplateColumns: `repeat(${effectiveGridCols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${effectiveGridRows}, minmax(0, 1fr))`
          }
        : {
            gridTemplateColumns: `repeat(${effectiveGridCols}, minmax(0, 1fr))`,
            gridAutoRows: 'minmax(240px, 1fr)'
          }
      : layout === 'vertical'
        ? items.length <= 3
          ? {
              gridTemplateColumns: 'minmax(0, 1fr)',
              gridTemplateRows: `repeat(${items.length}, minmax(0, 1fr))`
            }
          : {
              gridTemplateColumns: 'minmax(0, 1fr)',
              gridAutoRows: 'minmax(260px, 1fr)'
            }
        : items.length <= 4
          ? {
              gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))`,
              gridTemplateRows: 'minmax(0, 1fr)'
            }
          : {
              gridTemplateColumns: `repeat(${items.length}, minmax(320px, 1fr))`,
              gridTemplateRows: 'minmax(0, 1fr)'
            }

  const stageOverflowClass =
    layout === 'grid'
      ? effectiveGridRows <= 4
        ? 'overflow-hidden'
        : 'overflow-y-auto overflow-x-hidden'
      : layout === 'vertical'
        ? items.length <= 3
          ? 'overflow-hidden'
          : 'overflow-y-auto overflow-x-hidden'
        : items.length <= 4
          ? 'overflow-hidden'
          : 'overflow-x-auto overflow-y-hidden'

  const compactCellMeta = items.length >= 5

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden select-none">
      {/* Compare Header Bar */}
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
            多图对比（{items.length} 张）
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

          {/* Layout Switcher: Curtain (H/V) OR Multi-View (Horizontal / Vertical / Grid) */}
          {mode === 'curtain' && items.length === 2 ? (
            <div
              className="flex items-center p-0.5 rounded-md border text-xs"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
            >
              <button
                type="button"
                onClick={() => setCurtainOrientation('horizontal')}
                className="px-2 h-7 rounded flex items-center gap-1 cursor-pointer"
                style={{
                  backgroundColor: curtainOrientation === 'horizontal' ? 'var(--accent-solid)' : 'transparent',
                  color: curtainOrientation === 'horizontal' ? '#fff' : 'var(--text-secondary)'
                }}
                title="左右卷帘对比"
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>左右</span>
              </button>
              <button
                type="button"
                onClick={() => setCurtainOrientation('vertical')}
                className="px-2 h-7 rounded flex items-center gap-1 cursor-pointer"
                style={{
                  backgroundColor: curtainOrientation === 'vertical' ? 'var(--accent-solid)' : 'transparent',
                  color: curtainOrientation === 'vertical' ? '#fff' : 'var(--text-secondary)'
                }}
                title="上下卷帘对比"
              >
                <Rows2 className="w-3.5 h-3.5" />
                <span>上下</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <div
                className="flex items-center p-0.5 rounded-md border text-xs"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
              >
                <button
                  type="button"
                  onClick={() => setLayout('horizontal')}
                  className="px-2 h-7 rounded flex items-center gap-1 cursor-pointer"
                  style={{
                    backgroundColor: layout === 'horizontal' ? 'var(--accent-solid)' : 'transparent',
                    color: layout === 'horizontal' ? '#fff' : 'var(--text-secondary)'
                  }}
                  title="横向并排对比（适合竖图）"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span>横向</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('vertical')}
                  className="px-2 h-7 rounded flex items-center gap-1 cursor-pointer"
                  style={{
                    backgroundColor: layout === 'vertical' ? 'var(--accent-solid)' : 'transparent',
                    color: layout === 'vertical' ? '#fff' : 'var(--text-secondary)'
                  }}
                  title="竖向堆叠对比（适合横屏图）"
                >
                  <Rows2 className="w-3.5 h-3.5" />
                  <span>竖向</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayout('grid')}
                  className="px-2 h-7 rounded flex items-center gap-1 cursor-pointer"
                  style={{
                    backgroundColor: layout === 'grid' ? 'var(--accent-solid)' : 'transparent',
                    color: layout === 'grid' ? '#fff' : 'var(--text-secondary)'
                  }}
                  title="多图宫格排列（支持 2×2、3×2、3×3、4×3 等，适合 4–16 张同时对比）"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>宫格</span>
                </button>
              </div>

              {layout === 'grid' && (
                <div
                  className="flex items-center p-0.5 rounded-md border text-xs"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                  title="设置宫格每行列数"
                >
                  {(['auto', 2, 3, 4] as const).map((colOpt) => {
                    const active = gridCols === colOpt
                    return (
                      <button
                        key={String(colOpt)}
                        type="button"
                        onClick={() => setGridCols(colOpt)}
                        className="px-2 h-7 rounded cursor-pointer font-medium"
                        style={{
                          backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                          color: active ? 'var(--accent)' : 'var(--text-muted)'
                        }}
                      >
                        {colOpt === 'auto' ? `自动(${effectiveGridCols}×${effectiveGridRows})` : `${colOpt}列`}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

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
              {curtainOrientation === 'vertical' ? (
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
              onClick={handleToggleSyncView}
              className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: syncView ? 'var(--bg-active)' : 'var(--bg-surface)',
                borderColor: syncView ? 'var(--accent)' : 'var(--border-subtle)',
                color: syncView ? 'var(--accent)' : 'var(--text-secondary)'
              }}
              title={syncView ? '已开启同步缩放（点击切换为各自独立缩放平移）' : '已切换为独立缩放（可在各格单独缩放与拖拽）'}
            >
              {syncView ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
              <span>{syncView ? '同步缩放' : '独立缩放'}</span>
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
            className="flex-1 min-h-0 relative overflow-hidden flex items-center justify-center bg-black/25"
            style={{ cursor: scale > 1.01 ? 'grab' : 'default' }}
          >
            {/* Right / Base Image (B) */}
            <img
              src={getImageUrl(items[1])}
              alt={items[1].fileName}
              draggable={false}
              className="max-w-[92%] max-h-[90%] object-contain pointer-events-none"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`
              }}
            />

            {/* Left / Top Clipped Image (A) */}
            <div
              className="absolute inset-0 flex items-center justify-center pointer-events-none"
              style={{
                clipPath:
                  curtainOrientation === 'vertical'
                    ? `inset(0 0 ${100 - curtainPct}% 0)`
                    : `inset(0 ${100 - curtainPct}% 0 0)`
              }}
            >
              <img
                src={getImageUrl(items[0])}
                alt={items[0].fileName}
                draggable={false}
                className="max-w-[92%] max-h-[90%] object-contain"
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`
                }}
              />
            </div>

            {/* Draggable Curtain Handle */}
            {curtainOrientation === 'vertical' ? (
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

            {/* Floating Labels */}
            <div
              className={`absolute ${curtainOrientation === 'vertical' ? 'top-4 left-4' : 'bottom-4 left-4'} px-3 py-1.5 rounded-lg bg-black/70 text-white text-xs backdrop-blur-sm max-w-[40%] truncate`}
            >
              A · {items[0].fileName}
              {items[0].width && items[0].height ? ` (${items[0].width}×${items[0].height})` : ''}
            </div>
            <div
              className={`absolute ${curtainOrientation === 'vertical' ? 'bottom-4 left-4' : 'bottom-4 right-4'} px-3 py-1.5 rounded-lg bg-black/70 text-white text-xs backdrop-blur-sm max-w-[40%] truncate`}
            >
              B · {items[1].fileName}
              {items[1].width && items[1].height ? ` (${items[1].width}×${items[1].height})` : ''}
            </div>
          </div>
        ) : (
          <div
            ref={gridContainerRef}
            className={`flex-1 min-h-0 grid gap-2 p-2.5 ${stageOverflowClass}`}
            style={stageGridStyle}
          >
            {items.map((item, idx) => {
              const cellView = getCellView(item.id)
              const isFocusedCell = !syncView && activeItemId === item.id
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
                  className="relative rounded-xl border overflow-hidden flex flex-col bg-black/20 transition-all"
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
                    <img
                      src={getImageUrl(item)}
                      alt={item.fileName}
                      draggable={false}
                      className="max-w-full max-h-full object-contain pointer-events-none"
                      style={{
                        transform: `translate3d(${cellView.panX}px, ${cellView.panY}px, 0) scale(${cellView.scale})`
                      }}
                    />
                  </div>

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
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!syncView && Math.abs(cellView.scale - 1) > 0.01 && (
                        <span className="font-mono tabular-nums" style={{ color: 'var(--accent)' }}>
                          {Math.round(cellView.scale * 100)}%
                        </span>
                      )}
                      {!compactCellMeta && (
                        <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {item.width && item.height ? `${item.width}×${item.height} · ` : ''}
                          {formatFileSize(item.fileSize)}
                        </span>
                      )}
                      {compactCellMeta && item.width && item.height && (
                        <span className="font-mono tabular-nums text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                          {item.width}×{item.height}
                        </span>
                      )}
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
    </div>
  )
}
