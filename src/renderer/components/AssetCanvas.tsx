import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import {
  Check,
  ChevronRight,
  Columns2,
  Copy,
  Edit3,
  Eraser,
  Eye,
  ExternalLink,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Heart,
  Image as ImageIcon,
  ImageDown,
  Music,
  Pin,
  Plus,
  RefreshCw,
  Scaling,
  Scissors,
  Search,
  SearchX,
  Tag,
  Trash2,
  X
} from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { AssetCard } from './AssetCard'
import { AppLogo } from './AppLogo'
import { SubfolderGridSection } from './SubfolderGridSection'
import { flattenGroupTree, getFileMediaUrl, GROUP_COLORS } from '../utils/mediaUrl'
import { getVideoAudioState, isArchiveExt, isHdriExt, isPdfExt } from '@shared/mediaTypes'
import type { Asset, GridAspectRatio, GroupNode } from '@shared/types'

const GAP = 16
const PADDING = 18
const CARD_FOOTER_HEIGHT = 56
const OVERSCAN_PX = 700

interface LayoutItem {
  asset: Asset
  x: number
  y: number
  width: number
  height: number
  mediaHeight: number
}

const MAIN_MENU_W = 228
const SUBMENU_W = 220
const SUBMENU_MAX_H = 340
const VIEWPORT_PAD = 10

interface ContextMenuState {
  x: number
  y: number
  asset: Asset
  groupMenuOpen: boolean
  hoveredGroupPath: number[]
  columnAnchorYs: number[]
}

interface QuickCreateGroupState {
  parentId: number | null
  parentPathLabel: string | null
  targetAssetIds: number[]
  name: string
  color: string
}

function getGridRatioValue(ratio: GridAspectRatio): number {
  if (ratio === '1:1') return 1
  if (ratio === '16:9') return 16 / 9
  return 4 / 3
}

function getWaterfallAspectRatio(asset: Asset): number {
  if (
    (asset.mediaType === 'image' || asset.mediaType === 'video' || asset.mediaType === 'model') &&
    asset.width &&
    asset.height &&
    asset.height > 0
  ) {
    const raw = asset.width / asset.height
    return Math.min(Math.max(raw, 0.48), 2.1)
  }
  if (asset.mediaType === 'model') return 4 / 3
  if (asset.mediaType === 'audio') return 1.2
  if (asset.mediaType === 'text') return isPdfExt(asset.ext) ? 0.85 : 0.95
  return 1.25
}

interface AssetCanvasProps {
  hidden?: boolean
}

export const AssetCanvas: React.FC<AssetCanvasProps> = React.memo(({ hidden = false }) => {
  const {
    initialized,
    loading,
    assets,
    sources,
    groups,
    viewMode,
    gridAspectRatio,
    gridFitMode,
    cardSize,
    fontSize,
    videoHoverPreview,
    groupDragDropPolicy,
    syncStructuredGroupsToDisk,
    smartView,
    groupId,
    groupIds,
    rootIds,
    mediaTypes,
    extensions,
    aspectFilter,
    sizeFilter,
    hasNoteOnly,
    colorHex,
    sortField,
    sortOrder,
    includeSubgroups,
    setIncludeSubgroups,
    setGroupId,
    search,
    selectedIds,
    lastClickedId,
    totalAssets,
    statsTotalActive,
    hasMoreAssets,
    loadingMore,
    loadMoreAssets,
    selectAsset,
    setSelectedIds,
    clearSelection,
    setPreviewAssetId,
    toggleFavorite,
    openCompare,
    openImageConvert,
    openImageResize,
    openBatchRename,
    openVideoClip,
    openVideoAudio,
    patchAssetMeta,
    assetById,
    refreshMetadata,
    internalDragAssetIds,
    setInternalDragAssetIds,
    promptGroupDragDrop,
    updateSettings,
    resetFilters,
    playingAudioId,
    setPlayingAudioId,
    refreshAll,
    showToast,
    confirm
  } = useLibraryStore(
    useShallow((s) => ({
      initialized: s.initialized,
      loading: s.loading,
      assets: s.assets,
      sources: s.sources,
      groups: s.groups,
      viewMode: s.settings.viewMode,
      gridAspectRatio: s.settings.gridAspectRatio,
      gridFitMode: s.settings.gridFitMode,
      cardSize: s.settings.cardSize,
      fontSize: s.settings.fontSize,
      videoHoverPreview: s.settings.videoHoverPreview,
      groupDragDropPolicy: s.settings.groupDragDropPolicy,
      syncStructuredGroupsToDisk: s.settings.syncStructuredGroupsToDisk,
      smartView: s.smartView,
      groupId: s.groupId,
      groupIds: s.groupIds,
      rootIds: s.rootIds,
      mediaTypes: s.mediaTypes,
      extensions: s.extensions,
      aspectFilter: s.aspectFilter,
      sizeFilter: s.sizeFilter,
      hasNoteOnly: s.hasNoteOnly,
      colorHex: s.colorHex,
      sortField: s.sortField,
      sortOrder: s.sortOrder,
      includeSubgroups: s.includeSubgroups,
      setIncludeSubgroups: s.setIncludeSubgroups,
      setGroupId: s.setGroupId,
      search: s.search,
      selectedIds: s.selectedIds,
      lastClickedId: s.lastClickedId,
      totalAssets: s.totalAssets,
      statsTotalActive: s.stats.totalActive,
      hasMoreAssets: s.hasMoreAssets,
      loadingMore: s.loadingMore,
      loadMoreAssets: s.loadMoreAssets,
      selectAsset: s.selectAsset,
      setSelectedIds: s.setSelectedIds,
      clearSelection: s.clearSelection,
      setPreviewAssetId: s.setPreviewAssetId,
      toggleFavorite: s.toggleFavorite,
      openCompare: s.openCompare,
      openImageConvert: s.openImageConvert,
      openImageResize: s.openImageResize,
      openBatchRename: s.openBatchRename,
      openVideoClip: s.openVideoClip,
      openVideoAudio: s.openVideoAudio,
      patchAssetMeta: s.patchAssetMeta,
      assetById: s.assetById,
      refreshMetadata: s.refreshMetadata,
      internalDragAssetIds: s.internalDragAssetIds,
      setInternalDragAssetIds: s.setInternalDragAssetIds,
      promptGroupDragDrop: s.promptGroupDragDrop,
      updateSettings: s.updateSettings,
      resetFilters: s.resetFilters,
      playingAudioId: s.playingAudioId,
      setPlayingAudioId: s.setPlayingAudioId,
      refreshAll: s.refreshAll,
      showToast: s.showToast,
      confirm: s.confirm
    }))
  )

  const containerRef = useRef<HTMLDivElement>(null)
  const subfolderSectionRef = useRef<HTMLDivElement>(null)
  const contextMenuRef = useRef<HTMLDivElement>(null)
  const mainMenuRef = useRef<HTMLDivElement>(null)
  const closeGroupMenuTimerRef = useRef<number | null>(null)
  const quickGroupInputRef = useRef<HTMLInputElement>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const savedScrollTopRef = useRef(0)
  const scrollRafRef = useRef<number | null>(null)
  const dragCleanupRef = useRef<(() => void) | null>(null)
  const marqueeCleanupRef = useRef<(() => void) | null>(null)
  const justFinishedMarqueeRef = useRef(false)
  const layoutItemsRef = useRef<LayoutItem[]>([])
  const topSectionHeightRef = useRef(0)
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  const [viewport, setViewport] = useState({ width: 900, height: 700 })
  const [topSectionHeight, setTopSectionHeight] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [groupMenuSearch, setGroupMenuSearch] = useState('')
  const [quickCreateGroup, setQuickCreateGroup] = useState<QuickCreateGroupState | null>(null)
  const [creatingGroup, setCreatingGroup] = useState(false)

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])

  const activeGroupBreadcrumb = useMemo(() => {
    if (groupIds.length !== 1 || groupId == null) return [] as GroupNode[]
    const findPath = (nodes: GroupNode[], targetId: number, chain: GroupNode[]): GroupNode[] | null => {
      for (const n of nodes) {
        const nextChain = [...chain, n]
        if (n.id === targetId) return nextChain
        if (n.children.length > 0) {
          const hit = findPath(n.children, targetId, nextChain)
          if (hit) return hit
        }
      }
      return null
    }
    return findPath(groups, groupId, []) ?? []
  }, [groups, groupId, groupIds])

  const activeGroup =
    activeGroupBreadcrumb.length > 0 ? activeGroupBreadcrumb[activeGroupBreadcrumb.length - 1] : null
  const hasSubfolderSection = Boolean(
    activeGroup && (activeGroup.children.length > 0 || activeGroupBreadcrumb.length > 1)
  )

  // Reset scroll to top on any filter / group / root / search / sort switch
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0
      savedScrollTopRef.current = 0
      setScrollTop(0)
    }
  }, [
    smartView,
    groupIds,
    rootIds,
    mediaTypes,
    extensions,
    aspectFilter,
    sizeFilter,
    hasNoteOnly,
    colorHex,
    search,
    sortField,
    sortOrder
  ])

  const handleToggleIncludeSubgroups = useCallback(() => {
    setIncludeSubgroups(!includeSubgroups)
  }, [includeSubgroups, setIncludeSubgroups])

  // Track subfolder grid section height so virtual scrolling offsets remain exact
  useEffect(() => {
    if (!hasSubfolderSection) {
      setTopSectionHeight(0)
      return
    }
    const el = subfolderSectionRef.current
    if (!el) return
    const measure = () => {
      const h = Math.ceil(el.offsetHeight)
      setTopSectionHeight((prev) => (prev === h ? prev : h))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hasSubfolderSection, activeGroup?.id, activeGroup?.children.length, cardSize, assets.length, includeSubgroups])

  const handleDropAssetsOnSubgroup = useCallback(
    async (assetIds: number[], targetGroup: GroupNode) => {
      if (assetIds.length === 0) return
      if (internalDragAssetIds.length > 0) setInternalDragAssetIds([])
      try {
        const isPhysicalTarget = Boolean(
          targetGroup.linkedDirPath &&
            (targetGroup.groupKind === 'custom_physical' ||
              (targetGroup.groupKind === 'structured' && syncStructuredGroupsToDisk))
        )
        let mode: 'move' | 'copy' = 'move'
        if (groupDragDropPolicy === 'move') {
          mode = 'move'
        } else if (groupDragDropPolicy === 'copy') {
          mode = 'copy'
        } else {
          const choice = await promptGroupDragDrop({
            assetIds,
            targetGroup,
            sourceGroupId: groupId,
            isPhysicalTarget
          })
          if (choice.action === 'cancel') return
          mode = choice.action
          if (choice.dontAskAgain) {
            await updateSettings({ groupDragDropPolicy: choice.action })
          }
        }
        await window.api.groups.assignAssets(assetIds, [targetGroup.id], {
          mode,
          sourceGroupId: groupId
        })
        showToast(
          mode === 'move'
            ? `已将 ${assetIds.length} 项移动至「${targetGroup.name}」`
            : `已将 ${assetIds.length} 项复制至「${targetGroup.name}」`,
          'success'
        )
        await refreshAll()
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message.replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
            : String(err)
        showToast(msg || '归入子分组失败', 'error')
      }
    },
    [
      groupDragDropPolicy,
      groupId,
      internalDragAssetIds.length,
      promptGroupDragDrop,
      refreshAll,
      setInternalDragAssetIds,
      showToast,
      syncStructuredGroupsToDisk,
      updateSettings
    ]
  )

  // Measure container width & height reactively — outer <main ref={containerRef}> is ALWAYS mounted
  // so ResizeObserver continuously responds when LeftSidebar / RightInspector open, close, or resize!
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w > 0 && h > 0) {
        setViewport((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
      }
    }
    update()
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width)
        const h = Math.floor(entry.contentRect.height)
        if (w > 0 && h > 0) {
          setViewport((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }))
        }
      }
    })
    ro.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [])

  // Restore exact scrollTop & re-measure when returning from inline preview
  useEffect(() => {
    if (!hidden && containerRef.current) {
      const el = containerRef.current
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setViewport({ width: el.clientWidth, height: el.clientHeight })
      }
      el.scrollTop = savedScrollTopRef.current
      setScrollTop(savedScrollTopRef.current)
    }
  }, [hidden])

  const cancelCloseGroupMenu = useCallback(() => {
    if (closeGroupMenuTimerRef.current != null) {
      window.clearTimeout(closeGroupMenuTimerRef.current)
      closeGroupMenuTimerRef.current = null
    }
  }, [])

  const scheduleCloseGroupMenu = useCallback(() => {
    cancelCloseGroupMenu()
    closeGroupMenuTimerRef.current = window.setTimeout(() => {
      closeGroupMenuTimerRef.current = null
      setContextMenu((prev) =>
        prev && prev.groupMenuOpen ? { ...prev, groupMenuOpen: false, hoveredGroupPath: [] } : prev
      )
    }, 120)
  }, [cancelCloseGroupMenu])

  useEffect(() => {
    if (!contextMenu) {
      cancelCloseGroupMenu()
      setGroupMenuSearch('')
      return
    }
    const onPointerDown = (e: MouseEvent) => {
      if (contextMenuRef.current?.contains(e.target as Node)) return
      setContextMenu(null)
    }
    const onScroll = (e: Event) => {
      // Allow scrolling freely inside any cascading submenu column without dismissing the menu
      if (contextMenuRef.current?.contains(e.target as Node)) return
      setContextMenu(null)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [Boolean(contextMenu), cancelCloseGroupMenu])

  useLayoutEffect(() => {
    if (!contextMenu || !mainMenuRef.current) return
    const rect = mainMenuRef.current.getBoundingClientRect()
    const maxTop = Math.max(VIEWPORT_PAD, window.innerHeight - rect.height - VIEWPORT_PAD)
    if (contextMenu.y > maxTop) {
      setContextMenu((prev) => (prev ? { ...prev, y: maxTop } : null))
    }
  }, [contextMenu?.x, contextMenu?.y, contextMenu?.asset.id])

  useEffect(() => {
    if (!quickCreateGroup) return
    const raf = requestAnimationFrame(() => quickGroupInputRef.current?.focus())
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuickCreateGroup(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [Boolean(quickCreateGroup)])

  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio()
      audioRef.current.addEventListener('ended', () => {
        useLibraryStore.getState().setPlayingAudioId(null)
      })
    }
    const audio = audioRef.current
    if (playingAudioId == null) {
      audio.pause()
      return
    }
    const targetSrc = getFileMediaUrl(playingAudioId)
    if (audio.src !== targetSrc) {
      audio.src = targetSrc
    }
    audio.play().catch(() => {
      useLibraryStore.getState().setPlayingAudioId(null)
    })
  }, [playingAudioId])

  useEffect(() => {
    return () => {
      cancelCloseGroupMenu()
      dragCleanupRef.current?.()
      if (scrollRafRef.current != null) {
        cancelAnimationFrame(scrollRafRef.current)
      }
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.src = ''
      }
    }
  }, [cancelCloseGroupMenu])

  const cardFooterHeight = Math.max(CARD_FOOTER_HEIGHT, Math.round(CARD_FOOTER_HEIGHT * ((fontSize || 15) / 15)))

  const { layoutItems, totalHeight, maxItemHeight, cols } = useMemo(() => {
    if (assets.length === 0) {
      return { layoutItems: [] as LayoutItem[], totalHeight: 0, maxItemHeight: 0, cols: 1 }
    }
    const innerWidth = Math.max(220, viewport.width - PADDING * 2)
    const targetColWidth = cardSize
    const cols = Math.max(1, Math.floor((innerWidth + GAP) / (targetColWidth + GAP)))
    const colWidth = (innerWidth - GAP * (cols - 1)) / cols
    const minCanvasH = hasSubfolderSection ? 160 : 200

    if (viewMode === 'waterfall') {
      const colHeights = new Array<number>(cols).fill(PADDING)
      const items: LayoutItem[] = new Array(assets.length)
      let maxHItem = 0

      for (let i = 0; i < assets.length; i++) {
        const asset = assets[i]
        let minCol = 0
        for (let c = 1; c < cols; c++) {
          if (colHeights[c] < colHeights[minCol]) minCol = c
        }
        const ratio = getWaterfallAspectRatio(asset)
        const mediaHeight = Math.round(colWidth / ratio)
        const totalCardHeight = mediaHeight + cardFooterHeight
        if (totalCardHeight > maxHItem) maxHItem = totalCardHeight
        const x = PADDING + minCol * (colWidth + GAP)
        const y = colHeights[minCol]

        items[i] = { asset, x, y, width: colWidth, height: totalCardHeight, mediaHeight }
        colHeights[minCol] = y + totalCardHeight + GAP
      }

      const maxH = Math.max(...colHeights, minCanvasH) + PADDING
      return { layoutItems: items, totalHeight: maxH, maxItemHeight: maxHItem, cols }
    } else {
      const ratio = getGridRatioValue(gridAspectRatio)
      const mediaHeight = Math.round(colWidth / ratio)
      const totalCardHeight = mediaHeight + cardFooterHeight
      const items: LayoutItem[] = new Array(assets.length)

      for (let i = 0; i < assets.length; i++) {
        const col = i % cols
        const row = Math.floor(i / cols)
        const x = PADDING + col * (colWidth + GAP)
        const y = PADDING + row * (totalCardHeight + GAP)
        items[i] = { asset: assets[i], x, y, width: colWidth, height: totalCardHeight, mediaHeight }
      }

      const rows = Math.ceil(assets.length / cols)
      const maxH = Math.max(PADDING * 2 + rows * (totalCardHeight + GAP), minCanvasH)
      return { layoutItems: items, totalHeight: maxH, maxItemHeight: totalCardHeight, cols }
    }
  }, [assets, viewport.width, cardSize, viewMode, gridAspectRatio, hasSubfolderSection, cardFooterHeight])

  // Arrow-key canvas navigation across grid and waterfall layouts
  useEffect(() => {
    if (hidden) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key !== 'ArrowLeft' &&
        e.key !== 'ArrowRight' &&
        e.key !== 'ArrowUp' &&
        e.key !== 'ArrowDown'
      ) {
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) return
      if (contextMenu || quickCreateGroup) return

      const state = useLibraryStore.getState()
      if (
        state.confirmDialog != null ||
        state.clipboardRemoveDialog != null ||
        state.structuredGroupNoticeDialog != null ||
        state.groupDragDropDialog != null ||
        state.importConflictDialog != null ||
        state.convertAssetIds.length > 0 ||
        state.resizeAssetIds.length > 0 ||
        state.updateModalOpen ||
        state.whatsNewOpen ||
        state.settingsOpen ||
        state.previewAssetId != null ||
        state.compareAssetIds.length > 0 ||
        state.duplicatesOpen
      ) {
        return
      }
      if (layoutItems.length === 0) return

      const anchorId = lastClickedId ?? (selectedIds.length > 0 ? selectedIds[selectedIds.length - 1] : null)
      const curIdx = anchorId != null ? layoutItems.findIndex((it) => it.asset.id === anchorId) : -1
      let nextIdx = -1

      if (curIdx === -1) {
        nextIdx = 0
      } else if (e.key === 'ArrowLeft') {
        nextIdx = Math.max(0, curIdx - 1)
      } else if (e.key === 'ArrowRight') {
        nextIdx = Math.min(layoutItems.length - 1, curIdx + 1)
      } else if (viewMode === 'grid') {
        const candidate = e.key === 'ArrowUp' ? curIdx - cols : curIdx + cols
        nextIdx = candidate >= 0 && candidate < layoutItems.length ? candidate : curIdx
      } else {
        const cur = layoutItems[curIdx]
        const colTolerance = cur.width * 0.5
        let bestIdx = -1
        let bestDist = Infinity
        for (let i = 0; i < layoutItems.length; i++) {
          if (i === curIdx) continue
          const it = layoutItems[i]
          if (Math.abs(it.x - cur.x) > colTolerance) continue
          if (e.key === 'ArrowUp' && it.y < cur.y - 1) {
            const d = cur.y - it.y
            if (d < bestDist) {
              bestDist = d
              bestIdx = i
            }
          } else if (e.key === 'ArrowDown' && it.y > cur.y + 1) {
            const d = it.y - cur.y
            if (d < bestDist) {
              bestDist = d
              bestIdx = i
            }
          }
        }
        nextIdx = bestIdx !== -1 ? bestIdx : curIdx
      }

      if (nextIdx < 0 || nextIdx >= layoutItems.length) return
      const target = layoutItems[nextIdx]
      e.preventDefault()
      selectAsset(target.asset.id, { shift: e.shiftKey })

      const el = containerRef.current
      if (el) {
        const itemTop = topSectionHeight + target.y
        const itemBottom = itemTop + target.height
        const viewTop = el.scrollTop
        const viewBottom = viewTop + el.clientHeight
        const pad = 24
        if (itemTop - pad < viewTop) {
          const nextTop = Math.max(0, itemTop - pad)
          el.scrollTop = nextTop
          savedScrollTopRef.current = nextTop
          setScrollTop(nextTop)
        } else if (itemBottom + pad > viewBottom) {
          const nextTop = Math.max(0, itemBottom + pad - el.clientHeight)
          el.scrollTop = nextTop
          savedScrollTopRef.current = nextTop
          setScrollTop(nextTop)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    hidden,
    contextMenu,
    quickCreateGroup,
    layoutItems,
    lastClickedId,
    selectedIds,
    viewMode,
    cols,
    selectAsset,
    topSectionHeight
  ])

  // layoutItems[i].y is monotonically non-decreasing in BOTH waterfall and grid modes -> O(log N + K) binary search!
  const visibleItems = useMemo(() => {
    const n = layoutItems.length
    if (n === 0) return []
    const effectiveScrollTop = Math.max(0, scrollTop - topSectionHeight)
    const minY = effectiveScrollTop - OVERSCAN_PX
    const maxY = effectiveScrollTop + viewport.height + OVERSCAN_PX
    const searchStartY = minY - maxItemHeight

    let lo = 0
    let hi = n
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (layoutItems[mid].y < searchStartY) lo = mid + 1
      else hi = mid
    }

    const result: LayoutItem[] = []
    for (let i = lo; i < n; i++) {
      const item = layoutItems[i]
      if (item.y > maxY) break
      if (item.y + item.height >= minY) {
        result.push(item)
      }
    }
    return result
  }, [layoutItems, maxItemHeight, scrollTop, topSectionHeight, viewport.height])

  layoutItemsRef.current = layoutItems
  topSectionHeightRef.current = topSectionHeight

  useEffect(() => {
    return () => {
      marqueeCleanupRef.current?.()
    }
  }, [])

  const handleCanvasMouseDown = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (e.button !== 0 || assets.length === 0) return
      const target = e.target as HTMLElement
      if (target !== e.currentTarget && target.dataset.canvasBg !== 'true') return

      const el = containerRef.current
      if (!el) return
      const startRect = el.getBoundingClientRect()
      // Ignore vertical scrollbar track drags
      if (e.clientX >= startRect.right - 14) return

      marqueeCleanupRef.current?.()

      const startX = Math.max(0, Math.min(el.clientWidth, e.clientX - startRect.left))
      const startY = Math.max(0, Math.min(el.scrollHeight, e.clientY - startRect.top + el.scrollTop))
      const additive = e.ctrlKey || e.metaKey || e.shiftKey
      const baseIds = additive
        ? new Set(useLibraryStore.getState().selectedIds)
        : new Set<number>()

      let latestClientX = e.clientX
      let latestClientY = e.clientY
      let active = false
      let scrollRaf: number | null = null
      let lastSelectionKey = ''

      const updateMarquee = () => {
        const rect = el.getBoundingClientRect()
        const curX = Math.max(0, Math.min(el.clientWidth, latestClientX - rect.left))
        const curY = Math.max(0, Math.min(el.scrollHeight, latestClientY - rect.top + el.scrollTop))
        if (!active && Math.hypot(curX - startX, curY - startY) < 5) return

        if (!active) {
          active = true
          document.body.style.userSelect = 'none'
        }

        const left = Math.min(startX, curX)
        const top = Math.min(startY, curY)
        const width = Math.abs(curX - startX)
        const height = Math.abs(curY - startY)
        setMarqueeBox({ left, top, width, height })

        const offsetTop = topSectionHeightRef.current
        const rx1 = left
        const rx2 = left + width
        const ry1 = top - offsetTop
        const ry2 = top + height - offsetTop
        const items = layoutItemsRef.current

        const hitIds: number[] = []
        if (additive && baseIds.size > 0) {
          baseIds.forEach((id) => hitIds.push(id))
        }
        for (let i = 0; i < items.length; i++) {
          const it = items[i]
          if (it.y > ry2) break
          if (it.x < rx2 && it.x + it.width > rx1 && it.y < ry2 && it.y + it.height > ry1) {
            if (!additive || !baseIds.has(it.asset.id)) {
              hitIds.push(it.asset.id)
            }
          }
        }
        const key = hitIds.join(',')
        if (key !== lastSelectionKey) {
          lastSelectionKey = key
          setSelectedIds(hitIds)
        }
      }

      const stepAutoScroll = () => {
        scrollRaf = null
        if (!active) return
        const rect = el.getBoundingClientRect()
        const edge = 36
        let delta = 0
        if (latestClientY < rect.top + edge) {
          const ratio = Math.min(1, (rect.top + edge - latestClientY) / edge)
          delta = -Math.round(8 + ratio * 14)
        } else if (latestClientY > rect.bottom - edge) {
          const ratio = Math.min(1, (latestClientY - (rect.bottom - edge)) / edge)
          delta = Math.round(8 + ratio * 14)
        }
        if (delta !== 0) {
          const nextTop = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + delta))
          if (nextTop !== el.scrollTop) {
            el.scrollTop = nextTop
            savedScrollTopRef.current = nextTop
            setScrollTop(nextTop)
            updateMarquee()
          }
          scrollRaf = requestAnimationFrame(stepAutoScroll)
        }
      }

      const onMouseMove = (ev: MouseEvent) => {
        latestClientX = ev.clientX
        latestClientY = ev.clientY
        updateMarquee()
        if (active && scrollRaf == null) {
          const rect = el.getBoundingClientRect()
          if (latestClientY < rect.top + 36 || latestClientY > rect.bottom - 36) {
            scrollRaf = requestAnimationFrame(stepAutoScroll)
          }
        }
      }

      const finish = () => {
        if (scrollRaf != null) {
          cancelAnimationFrame(scrollRaf)
          scrollRaf = null
        }
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', finish)
        window.removeEventListener('blur', finish)
        document.body.style.userSelect = ''
        marqueeCleanupRef.current = null
        setMarqueeBox(null)
        if (active) {
          justFinishedMarqueeRef.current = true
          requestAnimationFrame(() => {
            justFinishedMarqueeRef.current = false
          })
        }
      }

      marqueeCleanupRef.current = finish
      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', finish)
      window.addEventListener('blur', finish)
    },
    [assets.length, setSelectedIds]
  )

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const top = el.scrollTop
    savedScrollTopRef.current = top
    if (el.scrollHeight - top - el.clientHeight < 950) {
      const s = useLibraryStore.getState()
      if (s.hasMoreAssets && !s.loadingMore && !s.loading) {
        s.loadMoreAssets()
      }
    }
    if (scrollRafRef.current != null) return
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null
      setScrollTop(savedScrollTopRef.current)
    })
  }, [])

  const handleAddSource = async () => {
    try {
      const added = await window.api.sources.pickAndAdd()
      if (added) {
        showToast(`已添加文件夹「${added.alias}」，正在扫描...`, 'success')
        await refreshAll()
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': Error:\s*/, '') : String(err)
      showToast(msg || '添加文件夹失败', 'error')
    }
  }

  // Stable card callbacks so React.memo on AssetCard actually skips unchanged cards!
  const handleCardSelect = useCallback(
    (e: React.MouseEvent, asset: Asset) => {
      e.stopPropagation()
      selectAsset(asset.id, {
        ctrl: e.ctrlKey || e.metaKey,
        shift: e.shiftKey
      })
    },
    [selectAsset]
  )

  const handleCardDoubleClick = useCallback(
    (asset: Asset) => {
      setPreviewAssetId(asset.id)
    },
    [setPreviewAssetId]
  )

  const handleCardDragStart = useCallback(
    (e: React.DragEvent, asset: Asset) => {
      const state = useLibraryStore.getState()
      const curSelected = state.selectedIds
      const idsToDrag = curSelected.includes(asset.id) ? curSelected : [asset.id]
      const idSet = new Set(idsToDrag)
      const filePaths = state.assets.filter((a) => idSet.has(a.id)).map((a) => a.filePath)

      // Track internal drag IDs so LeftSidebar groups can accept drops while Native OS Drag-Out
      // lets the user drag real files directly out into Photoshop / Blender / AutoCAD / WeChat / Explorer!
      dragCleanupRef.current?.()
      setInternalDragAssetIds(idsToDrag)
      let dragTimeoutId: ReturnType<typeof setTimeout> | null = null
      const removeListeners = () => {
        if (dragTimeoutId != null) {
          clearTimeout(dragTimeoutId)
          dragTimeoutId = null
        }
        window.removeEventListener('mouseup', clearDragState, true)
        window.removeEventListener('drop', clearDragState, true)
        window.removeEventListener('dragend', clearDragState, true)
        window.removeEventListener('mousemove', onMoveCheckButtons, true)
        window.removeEventListener('mouseenter', onMoveCheckButtons, true)
        dragCleanupRef.current = null
      }
      const clearDragState = () => {
        if (dragTimeoutId != null) clearTimeout(dragTimeoutId)
        dragTimeoutId = setTimeout(() => {
          dragTimeoutId = null
          useLibraryStore.getState().setInternalDragAssetIds([])
        }, 120)
        window.removeEventListener('mouseup', clearDragState, true)
        window.removeEventListener('drop', clearDragState, true)
        window.removeEventListener('dragend', clearDragState, true)
        window.removeEventListener('mousemove', onMoveCheckButtons, true)
        window.removeEventListener('mouseenter', onMoveCheckButtons, true)
      }
      const onMoveCheckButtons = (ev: MouseEvent) => {
        // Normal mousemove/mouseenter only fires when no OS drag is active; if left button is up, clear stale drag IDs
        if ((ev.buttons & 1) === 0) {
          useLibraryStore.getState().setInternalDragAssetIds([])
          removeListeners()
        }
      }
      dragCleanupRef.current = removeListeners
      window.addEventListener('mouseup', clearDragState, true)
      window.addEventListener('drop', clearDragState, true)
      window.addEventListener('dragend', clearDragState, true)
      window.addEventListener('mousemove', onMoveCheckButtons, true)
      window.addEventListener('mouseenter', onMoveCheckButtons, true)

      if (filePaths.length > 0 && typeof window.api.system.startDragOut === 'function') {
        e.preventDefault()
        window.api.system.startDragOut(filePaths, asset.thumbPath)
        return
      }
      e.dataTransfer.setData('application/x-xiyun-assets', JSON.stringify(idsToDrag))
      e.dataTransfer.effectAllowed = 'copy'
    },
    [setInternalDragAssetIds]
  )

  const handleCardToggleFavorite = useCallback(
    (e: React.MouseEvent, asset: Asset) => {
      e.stopPropagation()
      toggleFavorite([asset.id])
    },
    [toggleFavorite]
  )

  const handleOpenContextMenu = useCallback(
    (e: React.MouseEvent, asset: Asset) => {
      e.preventDefault()
      e.stopPropagation()
      const curSelected = useLibraryStore.getState().selectedIds
      if (!curSelected.includes(asset.id)) {
        selectAsset(asset.id)
      }
      cancelCloseGroupMenu()
      setGroupMenuSearch('')
      const menuH = getVideoAudioState(asset) === 'yes' ? 496 : 460
      const x = Math.max(VIEWPORT_PAD, Math.min(e.clientX, window.innerWidth - MAIN_MENU_W - VIEWPORT_PAD))
      const y = Math.max(VIEWPORT_PAD, Math.min(e.clientY, window.innerHeight - menuH - VIEWPORT_PAD))
      setContextMenu({
        x,
        y,
        asset,
        groupMenuOpen: false,
        hoveredGroupPath: [],
        columnAnchorYs: []
      })
      if (asset.mediaType === 'video' && getVideoAudioState(asset) === 'unknown') {
        window.api.assets
          .inspectVideoAudio(asset.id)
          .then((res) => {
            if (res?.extraMeta) {
              patchAssetMeta(asset.id, res.extraMeta, asset.textSnippet)
            }
          })
          .catch(() => undefined)
      }
    },
    [selectAsset, cancelCloseGroupMenu, patchAssetMeta]
  )

  const handleToggleAudioPlay = useCallback(
    (e: React.MouseEvent, asset: Asset) => {
      e.stopPropagation()
      const curPlaying = useLibraryStore.getState().playingAudioId
      setPlayingAudioId(curPlaying === asset.id ? null : asset.id)
    },
    [setPlayingAudioId]
  )

  const getContextTargetIds = (asset: Asset): number[] => {
    return selectedSet.has(asset.id) && selectedIds.length > 0 ? selectedIds : [asset.id]
  }

  const handleAssignToGroup = async (targetIds: number[], group: GroupNode) => {
    try {
      await window.api.groups.assignAssets(targetIds, [group.id])
      showToast(`已将 ${targetIds.length} 项加入「${group.name}」`, 'success')
      setContextMenu(null)
      await refreshAll()
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
          : String(err)
      showToast(msg || '加入分组失败', 'error')
    }
  }

  const handleSubmitQuickCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!quickCreateGroup || creatingGroup) return
    const trimmed = quickCreateGroup.name.trim()
    if (!trimmed) return
    setCreatingGroup(true)
    try {
      const created = await window.api.groups.create({
        name: trimmed,
        parentId: quickCreateGroup.parentId,
        color: quickCreateGroup.color
      })
      if (quickCreateGroup.targetAssetIds.length > 0) {
        await window.api.groups.assignAssets(quickCreateGroup.targetAssetIds, [created.id])
        showToast(
          `已创建分组「${trimmed}」并加入 ${quickCreateGroup.targetAssetIds.length} 项`,
          'success'
        )
      } else {
        showToast(`已创建分组「${trimmed}」`, 'success')
      }
      setQuickCreateGroup(null)
      await refreshAll()
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
          : String(err)
      showToast(msg || '创建分组失败，请重试', 'error')
    } finally {
      setCreatingGroup(false)
    }
  }

  // Compute cascading horizontal group columns when context menu's "添加到分组" is expanded
  const cascadingGroupColumns = useMemo(() => {
    if (!contextMenu || !contextMenu.groupMenuOpen) return []
    const cols: Array<{
      level: number
      parent: GroupNode | null
      parentPathLabel: string | null
      nodes: GroupNode[]
      anchorY: number
    }> = []

    const rootAnchorY = contextMenu.columnAnchorYs[0] ?? contextMenu.y
    cols.push({
      level: 0,
      parent: null,
      parentPathLabel: null,
      nodes: groups,
      anchorY: rootAnchorY
    })

    let currentNodes = groups
    const parentNames: string[] = []
    for (let level = 0; level < contextMenu.hoveredGroupPath.length; level++) {
      const hoveredId = contextMenu.hoveredGroupPath[level]
      const found = currentNodes.find((n) => n.id === hoveredId)
      if (!found || found.children.length === 0) break
      parentNames.push(found.name)
      cols.push({
        level: level + 1,
        parent: found,
        parentPathLabel: parentNames.join(' / '),
        nodes: found.children,
        anchorY: contextMenu.columnAnchorYs[level + 1] ?? cols[cols.length - 1].anchorY
      })
      currentNodes = found.children
    }
    return cols
  }, [contextMenu, groups])

  const contextTargetAssets = useMemo(() => {
    if (!contextMenu) return []
    const ids =
      selectedSet.has(contextMenu.asset.id) && selectedIds.length > 0
        ? selectedIds
        : [contextMenu.asset.id]
    const byId = new Map(assets.map((a) => [a.id, a]))
    return ids.map((id) => byId.get(id)).filter((a): a is NonNullable<typeof a> => Boolean(a))
  }, [contextMenu, selectedSet, selectedIds, assets])

  const notedContextAssets = useMemo(
    () => contextTargetAssets.filter((a) => Boolean(a.note && a.note.trim().length > 0)),
    [contextTargetAssets]
  )

  const flatGroupEntries = useMemo(() => flattenGroupTree(groups), [groups])
  const filteredGroupMatches = useMemo(() => {
    const q = groupMenuSearch.trim().toLowerCase()
    if (!q) return []
    return flatGroupEntries.filter((g) => g.fullPath.toLowerCase().includes(q) || g.name.toLowerCase().includes(q))
  }, [flatGroupEntries, groupMenuSearch])

  return (
    <main
      ref={containerRef}
      onScroll={handleScroll}
      onMouseDown={handleCanvasMouseDown}
      onClick={(e) => {
        if (justFinishedMarqueeRef.current) return
        if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.canvasBg === 'true') {
          clearSelection()
        }
      }}
      className={`flex-1 min-w-0 h-full overflow-y-auto overflow-x-hidden relative ${hidden ? 'hidden' : ''}`}
    >
      {!initialized || (loading && sources.length === 0) ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-8 text-center">
          <RefreshCw className="w-6 h-6 animate-spin" style={{ color: 'var(--accent)' }} />
          <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
            正在加载素材库...
          </div>
        </div>
      ) : sources.length === 0 ? (
        <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
          <div className="mb-5 drop-shadow-lg">
            <AppLogo size={72} />
          </div>
          <h2 className="text-lg font-semibold mb-2" style={{ color: 'var(--text-primary)' }}>
            欢迎使用 PrismVault（棱镜匣）
          </h2>
          <p className="text-sm max-w-lg leading-relaxed mb-6" style={{ color: 'var(--text-secondary)' }}>
            添加电脑任意盘符中的文件夹，<strong>不复制、不改动原文件</strong>，统一浏览和管理图片（含 PSD / PSB / TIFF）、视频、音频、文档、3D 模型与 CAD 图纸，支持多级分组与 Markdown 备注。
          </p>
          <button
            type="button"
            onClick={handleAddSource}
            className="h-10 px-5 rounded-md text-sm font-medium text-white flex items-center gap-2 shadow hover:opacity-95 cursor-pointer transition-opacity"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            <FolderPlus className="w-4 h-4" />
            <span>添加第一个索引文件夹</span>
          </button>
        </div>
      ) : assets.length === 0 && !hasSubfolderSection ? (
        <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
          <SearchX className="w-12 h-12 mb-3 opacity-45" style={{ color: 'var(--text-muted)' }} />
          <div className="text-base font-medium mb-1.5" style={{ color: 'var(--text-primary)' }}>
            {smartView === 'missing'
              ? '没有离线 / 失效的素材'
              : smartView === 'hidden'
                ? '没有已隐藏的素材'
                : smartView === 'recent_viewed'
                  ? '暂无最近查看记录'
                  : '当前筛选条件下没有找到素材'}
          </div>
          <p className="text-sm mb-5" style={{ color: 'var(--text-muted)' }}>
            {smartView === 'missing'
              ? '所有已添加的本地素材都正常可用。'
              : smartView === 'hidden'
                ? '右键选择「从素材库隐藏」的素材会暂存在这里，随时可以恢复显示。'
                : smartView === 'recent_viewed'
                  ? '双击预览、对比或置顶浮窗打开过的素材，会自动出现在这里方便快速找回。'
                  : '试试切换素材类型、更换分组，或清空搜索关键词。'}
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="h-9 px-4 rounded-md text-sm font-medium border hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            查看全部素材
          </button>
        </div>
      ) : (
        <>
          {smartView === 'recent_viewed' && (
            <div
              className="sticky top-0 z-30 px-4 py-2.5 border-b flex items-center justify-between text-xs shadow-sm"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                borderLeft: '3px solid var(--accent)',
                color: 'var(--text-primary)'
              }}
            >
              <span>按最近查看时间排列（双击预览、对比或置顶浮窗打开的素材会自动记录）。</span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await confirm({
                    title: '清空最近查看记录',
                    message: '确定清空所有素材的「最近查看」记录吗？',
                    detail: '仅清空查看历史时间，不会删除素材或影响分组与备注。',
                    confirmText: '确认清空',
                    variant: 'warning'
                  })
                  if (!ok) return
                  const cleared = await window.api.assets.clearRecentlyViewed()
                  showToast(`已清空 ${cleared} 条查看记录`)
                  await refreshAll()
                }}
                className="h-8 px-3 rounded-md border text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 ml-3"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                清空查看记录
              </button>
            </div>
          )}

          {smartView === 'missing' && (
            <div
              className="sticky top-0 z-30 px-4 py-2.5 border-b flex items-center justify-between text-xs shadow-sm"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                borderLeft: '3px solid var(--warning)',
                color: 'var(--text-primary)'
              }}
            >
              <span>
                以下素材暂时找不到原文件（可能是移动硬盘未接入，或文件已被移动/删除）。接回硬盘后点击顶部「扫描更新」可自动找回。
              </span>
              <button
                type="button"
                onClick={async () => {
                  const ok = await confirm({
                    title: '清空离线 / 失效记录',
                    message: '确定清空所有离线 / 失效素材的记录吗？',
                    detail: '仅清除素材库中的失效记录和备注，不会删除硬盘上的任何文件。',
                    confirmText: '确认清空',
                    variant: 'danger'
                  })
                  if (!ok) return
                  const n = await window.api.assets.removeMissing()
                  showToast(`已清空 ${n} 条离线 / 失效记录`)
                  await refreshAll()
                }}
                className="h-8 px-3 rounded-md bg-amber-600 text-white text-xs font-medium hover:bg-amber-500 cursor-pointer shrink-0 ml-3"
              >
                清空记录
              </button>
            </div>
          )}

          {smartView === 'hidden' && (
            <div
              className="sticky top-0 z-30 px-4 py-2.5 border-b flex items-center justify-between text-xs shadow-sm"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                borderLeft: '3px solid var(--accent)',
                color: 'var(--text-primary)'
              }}
            >
              <span>
                这些素材仅在素材库中隐藏，硬盘原文件完好保留。右键可单独恢复，或一键全部恢复显示。
              </span>
              <button
                type="button"
                onClick={async () => {
                  const totalHidden = Math.max(assets.length, totalAssets)
                  const ok = await confirm({
                    title: `恢复全部已隐藏素材（${totalHidden} 项）`,
                    message: `确定将全部 ${totalHidden} 个已隐藏素材恢复到素材库中显示吗？`,
                    confirmText: '全部恢复',
                    variant: 'info'
                  })
                  if (!ok) return
                  const restored = await window.api.assets.restoreAllHidden()
                  showToast(`已恢复显示 ${restored} 个素材`, 'success')
                  await refreshAll()
                }}
                className="h-8 px-3 rounded-md text-white text-xs font-medium hover:opacity-95 cursor-pointer shrink-0 ml-3"
                style={{ backgroundColor: 'var(--accent-solid)' }}
              >
                全部恢复显示
              </button>
            </div>
          )}

          {hasSubfolderSection && activeGroup && (
            <div ref={subfolderSectionRef}>
              <SubfolderGridSection
                parentGroup={activeGroup}
                breadcrumb={activeGroupBreadcrumb}
                cardSize={cardSize}
                includeSubgroups={includeSubgroups}
                hasSearch={search.trim().length > 0}
                directAssetCount={totalAssets}
                refreshToken={statsTotalActive}
                internalDragAssetIds={internalDragAssetIds}
                onNavigateGroup={setGroupId}
                onToggleIncludeSubgroups={handleToggleIncludeSubgroups}
                onDropAssetsOnSubgroup={handleDropAssetsOnSubgroup}
              />
            </div>
          )}

          {assets.length === 0 && hasSubfolderSection && activeGroup && activeGroup.children.length === 0 && (
            <div className="w-full py-20 flex flex-col items-center justify-center p-8 text-center">
              <SearchX className="w-11 h-11 mb-3 opacity-40" style={{ color: 'var(--text-muted)' }} />
              <div className="text-sm font-medium mb-1" style={{ color: 'var(--text-primary)' }}>
                分组「{activeGroup.name}」中暂无素材
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                可将素材拖入该分组，或按 Ctrl + V 粘贴文件直接导入此处。
              </p>
            </div>
          )}

          {assets.length > 0 && (
            <div
              data-canvas-bg="true"
              className="relative w-full"
              style={{ height: `${totalHeight}px`, minHeight: hasSubfolderSection ? '160px' : '100%' }}
            >
              {visibleItems.map((item) => (
                <div
                  key={item.asset.id}
                  style={{
                    position: 'absolute',
                    transform: `translate3d(${item.x}px, ${item.y}px, 0)`,
                    width: `${item.width}px`,
                    height: `${item.height}px`
                  }}
                >
                  <AssetCard
                    asset={item.asset}
                    viewMode={viewMode}
                    gridFitMode={gridFitMode}
                    mediaHeight={item.mediaHeight}
                    footerHeight={cardFooterHeight}
                    selected={selectedSet.has(item.asset.id)}
                    isPlayingAudio={playingAudioId === item.asset.id}
                    videoHoverPreview={videoHoverPreview !== false}
                    onSelect={handleCardSelect}
                    onDoubleClick={handleCardDoubleClick}
                    onContextMenu={handleOpenContextMenu}
                    onDragStart={handleCardDragStart}
                    onToggleAudioPlay={handleToggleAudioPlay}
                    onToggleFavorite={handleCardToggleFavorite}
                  />
                </div>
              ))}
            </div>
          )}
          {hasMoreAssets && (
            <div className="py-4 flex items-center justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => loadMoreAssets()}
                className="h-8 px-4 rounded-full border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)'
                }}
              >
                {loadingMore
                  ? '正在加载更多素材...'
                  : `已加载 ${assets.length} / ${totalAssets} 项 · 点击或继续下滑加载更多`}
              </button>
            </div>
          )}
        </>
      )}

      {/* Right-click Context Menu + Horizontal Cascading Group Submenus */}
      {marqueeBox && (
        <div
          className="pointer-events-none absolute z-40 rounded border"
          style={{
            left: `${marqueeBox.left}px`,
            top: `${marqueeBox.top}px`,
            width: `${marqueeBox.width}px`,
            height: `${marqueeBox.height}px`,
            borderColor: 'var(--accent)',
            backgroundColor: 'rgba(96, 205, 255, 0.16)',
            boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.12)'
          }}
        />
      )}

      {contextMenu &&
        createPortal(
          <div ref={contextMenuRef} onClick={(e) => e.stopPropagation()}>
            {/* Main Context Menu */}
            <div
              ref={mainMenuRef}
              onMouseEnter={cancelCloseGroupMenu}
              className="fixed z-[95] rounded-xl border py-1.5 shadow-2xl text-sm"
              style={{
                width: `${MAIN_MENU_W}px`,
                left: `${contextMenu.x}px`,
                top: `${contextMenu.y}px`,
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)'
              }}
            >
              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={() => {
                  setPreviewAssetId(contextMenu.asset.id)
                  setContextMenu(null)
                }}
                className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <Eye className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                <span>内嵌预览</span>
              </button>

              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={() => {
                  window.api.system.openExternal(contextMenu.asset.filePath)
                  setContextMenu(null)
                }}
                className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <ExternalLink className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                <span>用默认软件打开</span>
              </button>

              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={() => {
                  window.api.system.revealInExplorer(contextMenu.asset.filePath)
                  setContextMenu(null)
                }}
                className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <FolderOpen className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                <span>在资源管理器中定位</span>
              </button>

              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={async () => {
                  const targetIds = getContextTargetIds(contextMenu.asset)
                  const paths = contextTargetAssets.map((a) => a.filePath)
                  setContextMenu(null)
                  const res = await window.api.system.copyFilesToClipboard(paths, 'file')
                  showToast(
                    res.ok ? `已复制 ${targetIds.length} 个文件到剪贴板` : res.error || '复制文件失败',
                    res.ok ? 'success' : 'error'
                  )
                }}
                className="w-full px-3 h-9 flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <span className="flex items-center gap-2.5">
                  <Copy className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                  <span>复制文件 ({getContextTargetIds(contextMenu.asset).length})</span>
                </span>
                <span className="text-[0.68rem] font-mono" style={{ color: 'var(--text-muted)' }}>
                  Ctrl+C
                </span>
              </button>

              {contextMenu.asset.mediaType === 'image' && contextTargetAssets.length === 1 && (
                <>
                  <button
                    type="button"
                    onMouseEnter={scheduleCloseGroupMenu}
                    onClick={async () => {
                      const p = contextMenu.asset.filePath
                      setContextMenu(null)
                      const res = await window.api.system.copyFilesToClipboard([p], 'image')
                      showToast(
                        res.ok ? '已复制图片画面到剪贴板' : res.error || '复制图片失败',
                        res.ok ? 'success' : 'error'
                      )
                    }}
                    className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  >
                    <ImageIcon className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                    <span>复制图片画面</span>
                  </button>

                  <button
                    type="button"
                    onMouseEnter={scheduleCloseGroupMenu}
                    onClick={async () => {
                      const p = contextMenu.asset.filePath
                      setContextMenu(null)
                      const res = await window.api.system.copyFilesToClipboard([p], 'light_image')
                      showToast(
                        res.ok
                          ? `已复制轻量图${res.width && res.height ? ` (${res.width}×${res.height})` : ''}，可直接粘贴聊天`
                          : res.error || '复制轻量图失败',
                        res.ok ? 'success' : 'error'
                      )
                    }}
                    className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  >
                    <ImageDown className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                    <span>复制轻量图（适合聊天）</span>
                  </button>

                  {!isArchiveExt(contextMenu.asset.ext) && !isHdriExt(contextMenu.asset.ext) && (
                    <button
                      type="button"
                      onMouseEnter={scheduleCloseGroupMenu}
                      onClick={async () => {
                        const targetId = contextMenu.asset.id
                        setContextMenu(null)
                        const res = await window.api.pinRef.open(targetId)
                        if (!res.ok) {
                          showToast(res.error || '打开参考浮窗失败', 'error')
                        } else {
                          refreshMetadata().catch(() => undefined)
                        }
                      }}
                      className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                    >
                      <Pin className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>置顶浮窗打开</span>
                    </button>
                  )}
                </>
              )}

              {contextMenu.asset.mediaType === 'video' && contextTargetAssets.length === 1 && (
                <>
                  <button
                    type="button"
                    onMouseEnter={scheduleCloseGroupMenu}
                    onClick={async () => {
                      const targetId = contextMenu.asset.id
                      setContextMenu(null)
                      const res = await window.api.pinRef.open(targetId)
                      if (!res.ok) {
                        showToast(res.error || '打开参考浮窗失败', 'error')
                      } else {
                        refreshMetadata().catch(() => undefined)
                      }
                    }}
                    className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  >
                    <Pin className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>置顶浮窗打开</span>
                  </button>
                  <button
                    type="button"
                    onMouseEnter={scheduleCloseGroupMenu}
                    onClick={() => {
                      const targetId = contextMenu.asset.id
                      setContextMenu(null)
                      openVideoClip(targetId)
                    }}
                    className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  >
                    <Scissors className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>裁切片段 / 转 GIF...</span>
                  </button>
                  {getVideoAudioState(assetById.get(contextMenu.asset.id) ?? contextMenu.asset) === 'yes' && (
                    <button
                      type="button"
                      onMouseEnter={scheduleCloseGroupMenu}
                      onClick={() => {
                        const targetId = contextMenu.asset.id
                        setContextMenu(null)
                        openVideoAudio(targetId)
                      }}
                      className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                    >
                      <Music className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>提取音频...</span>
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={async () => {
                  await window.api.system.copyPath(contextMenu.asset.filePath)
                  showToast('已复制文件路径', 'success')
                  setContextMenu(null)
                }}
                className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <Copy className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                <span>复制文件路径</span>
              </button>

              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={() => {
                  const ids = getContextTargetIds(contextMenu.asset)
                  setContextMenu(null)
                  openBatchRename(ids)
                }}
                className="w-full px-3 h-9 flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <span className="flex items-center gap-2.5">
                  <Edit3 className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                  <span>
                    {contextTargetAssets.length > 1
                      ? `批量重命名 (${contextTargetAssets.length})`
                      : '重命名'}
                  </span>
                </span>
                <span className="text-[0.68rem] font-mono" style={{ color: 'var(--text-muted)' }}>
                  F2
                </span>
              </button>

              {contextTargetAssets.length >= 2 &&
                contextTargetAssets.length <= 16 &&
                (contextTargetAssets.every((a) => a.mediaType === 'image') ||
                  contextTargetAssets.every((a) => a.mediaType === 'video')) && (
                  <button
                    type="button"
                    onMouseEnter={scheduleCloseGroupMenu}
                    onClick={() => {
                      const ids = contextTargetAssets.map((a) => a.id)
                      setContextMenu(null)
                      openCompare(ids)
                    }}
                    className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left font-medium"
                    style={{ color: 'var(--accent)' }}
                  >
                    <Columns2 className="w-4 h-4" />
                    <span>
                      {contextTargetAssets[0].mediaType === 'video'
                        ? `视频对比 (${contextTargetAssets.length} 个)`
                        : `图片对比 (${contextTargetAssets.length} 张)`}
                    </span>
                  </button>
                )}

              {contextTargetAssets.length >= 1 &&
                contextTargetAssets.every((a) => a.mediaType === 'image') && (
                  <>
                    <button
                      type="button"
                      onMouseEnter={scheduleCloseGroupMenu}
                      onClick={() => {
                        const ids = contextTargetAssets.map((a) => a.id)
                        setContextMenu(null)
                        openImageConvert(ids)
                      }}
                      className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                    >
                      <RefreshCw className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                      <span>
                        {contextTargetAssets.length === 1
                          ? '转换图片格式...'
                          : `转换图片格式 (${contextTargetAssets.length} 张)...`}
                      </span>
                    </button>

                    <button
                      type="button"
                      onMouseEnter={scheduleCloseGroupMenu}
                      onClick={() => {
                        const ids = contextTargetAssets.map((a) => a.id)
                        setContextMenu(null)
                        openImageResize(ids)
                      }}
                      className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                    >
                      <Scaling className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                      <span>
                        {contextTargetAssets.length === 1
                          ? '修改图片尺寸...'
                          : `修改图片尺寸 (${contextTargetAssets.length} 张)...`}
                      </span>
                    </button>

                    {contextTargetAssets.length === 1 &&
                      ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp', '.svg'].includes(
                        contextTargetAssets[0].ext.toLowerCase()
                      ) && (
                        <button
                          type="button"
                          onMouseEnter={scheduleCloseGroupMenu}
                          onClick={async () => {
                            const targetPath = contextTargetAssets[0].filePath
                            setContextMenu(null)
                            await updateSettings({ customBgPath: targetPath })
                            showToast('已设为软件全局画布背景（可在设置 → 外观与字体调整透明度与模糊）', 'success')
                          }}
                          className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                        >
                          <ImageIcon className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                          <span>设为软件背景</span>
                        </button>
                      )}
                  </>
                )}

              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={async () => {
                  const targetIds = getContextTargetIds(contextMenu.asset)
                  setContextMenu(null)
                  await toggleFavorite(targetIds)
                }}
                className="w-full px-3 h-9 flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <span className="flex items-center gap-2.5">
                  <Heart
                    className={`w-4 h-4 ${
                      contextTargetAssets.length > 0 && contextTargetAssets.every((a) => a.isFavorite)
                        ? 'fill-rose-500 text-rose-500'
                        : ''
                    }`}
                    style={{
                      color:
                        contextTargetAssets.length > 0 && contextTargetAssets.every((a) => a.isFavorite)
                          ? '#f43f5e'
                          : 'var(--text-muted)'
                    }}
                  />
                  <span>
                    {contextTargetAssets.length > 0 && contextTargetAssets.every((a) => a.isFavorite)
                      ? '取消收藏'
                      : '添加到我的收藏'}
                  </span>
                </span>
                <span className="text-[0.68rem] font-mono" style={{ color: 'var(--text-muted)' }}>
                  F
                </span>
              </button>

              <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

              {/* Cascading Group Trigger */}
              <button
                type="button"
                onMouseEnter={(e) => {
                  cancelCloseGroupMenu()
                  const topY = e.currentTarget.getBoundingClientRect().top
                  setContextMenu((prev) =>
                    prev
                      ? {
                          ...prev,
                          groupMenuOpen: true,
                          columnAnchorYs: [topY, ...prev.columnAnchorYs.slice(1)]
                        }
                      : null
                  )
                }}
                onClick={(e) => {
                  cancelCloseGroupMenu()
                  const topY = e.currentTarget.getBoundingClientRect().top
                  setContextMenu((prev) =>
                    prev
                      ? {
                          ...prev,
                          groupMenuOpen: !prev.groupMenuOpen,
                          hoveredGroupPath: [],
                          columnAnchorYs: [topY]
                        }
                      : null
                  )
                }}
                className="w-full px-3 h-9 flex items-center justify-between hover:bg-[var(--bg-hover)] cursor-pointer text-left transition-colors"
                style={{
                  backgroundColor: contextMenu.groupMenuOpen ? 'var(--bg-active)' : undefined,
                  color: contextMenu.groupMenuOpen ? 'var(--text-primary)' : undefined
                }}
              >
                <span className="flex items-center gap-2.5">
                  <Tag
                    className="w-4 h-4"
                    style={{ color: contextMenu.groupMenuOpen ? 'var(--accent)' : 'var(--text-muted)' }}
                  />
                  <span>添加到分组 ({getContextTargetIds(contextMenu.asset).length})</span>
                </span>
                <ChevronRight
                  className="w-4 h-4"
                  style={{ color: contextMenu.groupMenuOpen ? 'var(--accent)' : 'var(--text-muted)' }}
                />
              </button>

              {groupId != null && (
                <button
                  type="button"
                  onMouseEnter={scheduleCloseGroupMenu}
                  onClick={async () => {
                    const targetIds = getContextTargetIds(contextMenu.asset)
                    await window.api.groups.unassignAssets(targetIds, [groupId])
                    showToast(`已从当前分组移出 ${targetIds.length} 项`)
                    setContextMenu(null)
                    await refreshAll()
                  }}
                  className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                >
                  <Tag className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                  <span>从当前分组移出</span>
                </button>
              )}

              {notedContextAssets.length > 0 && (
                <button
                  type="button"
                  onMouseEnter={scheduleCloseGroupMenu}
                  onClick={async () => {
                    const targetNoteIds = notedContextAssets.map((a) => a.id)
                    setContextMenu(null)
                    const ok = await confirm({
                      title:
                        targetNoteIds.length === 1
                          ? '清空备注'
                          : `批量清空备注（${targetNoteIds.length} 项）`,
                      message:
                        targetNoteIds.length === 1
                          ? `确定清空「${notedContextAssets[0].fileName}」的备注吗？`
                          : `确定清空所选 ${targetNoteIds.length} 个素材的备注吗？`,
                      detail: '清空后无法恢复，但不会影响硬盘原文件。',
                      confirmText: '确认清空',
                      variant: 'warning'
                    })
                    if (!ok) return
                    const cleared = await window.api.assets.clearNotes(targetNoteIds)
                    showToast(`已清空 ${cleared} 个素材的备注`)
                    await refreshAll()
                  }}
                  className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-amber-500/15 cursor-pointer text-left"
                  style={{ color: 'var(--warning)' }}
                >
                  <Eraser className="w-4 h-4 shrink-0" />
                  <span>
                    {notedContextAssets.length === 1 ? '清空备注' : `清空 ${notedContextAssets.length} 个备注`}
                  </span>
                </button>
              )}

              <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

              {contextMenu.asset.status === 'hidden' ? (
                <button
                  type="button"
                  onMouseEnter={scheduleCloseGroupMenu}
                  onClick={async () => {
                    const targetIds = getContextTargetIds(contextMenu.asset)
                    await window.api.assets.setStatus(targetIds, 'active')
                    showToast(`已恢复显示 ${targetIds.length} 项`, 'success')
                    setContextMenu(null)
                    await refreshAll()
                  }}
                  className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                  style={{ color: 'var(--accent)' }}
                >
                  <Eye className="w-4 h-4" />
                  <span>取消隐藏并恢复显示</span>
                </button>
              ) : (
                <button
                  type="button"
                  onMouseEnter={scheduleCloseGroupMenu}
                  onClick={async () => {
                    const targetIds = getContextTargetIds(contextMenu.asset)
                    await window.api.assets.setStatus(targetIds, 'hidden')
                    showToast(`已从素材库隐藏 ${targetIds.length} 项（可在左侧「已隐藏」中恢复）`)
                    setContextMenu(null)
                    await refreshAll()
                  }}
                  className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                >
                  <EyeOff className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                  <span>从素材库隐藏</span>
                </button>
              )}

              <button
                type="button"
                onMouseEnter={scheduleCloseGroupMenu}
                onClick={async () => {
                  const targetIds = getContextTargetIds(contextMenu.asset)
                  setContextMenu(null)
                  const ok = await confirm({
                    title: `移至回收站（${targetIds.length} 项）`,
                    message: `确定将选中的 ${targetIds.length} 个文件移至系统回收站吗？`,
                    detail: '硬盘上的原文件将被移至系统回收站，可随时从回收站还原。',
                    confirmText: '移至回收站',
                    variant: 'danger'
                  })
                  if (!ok) return
                  const res = await window.api.assets.moveToTrash(targetIds)
                  showToast(`已将 ${res.trashed} 项移至回收站`, res.failed.length > 0 ? 'error' : 'info')
                  await refreshAll()
                }}
                className="w-full px-3 h-9 flex items-center gap-2.5 hover:bg-red-500/15 cursor-pointer text-left"
                style={{ color: 'var(--danger)' }}
              >
                <Trash2 className="w-4 h-4" />
                <span>移至回收站...</span>
              </button>
            </div>

            {/* Horizontal Cascading Group Submenu Columns (Chained Tight Positioning + Optional Col-0 Search) */}
            {cascadingGroupColumns.length > 0 &&
              (() => {
                const targetIds = getContextTargetIds(contextMenu.asset)
                const isSearching = groupMenuSearch.trim().length > 0
                const visibleColumns = isSearching ? cascadingGroupColumns.slice(0, 1) : cascadingGroupColumns

                const OVERLAP = 4
                const vw = window.innerWidth
                const colLefts: number[] = []
                let prevLeft = contextMenu.x
                let prevRight = contextMenu.x + MAIN_MENU_W
                let dir: 1 | -1 = prevRight + SUBMENU_W <= vw - VIEWPORT_PAD ? 1 : -1

                for (let i = 0; i < visibleColumns.length; i++) {
                  let nextLeft: number
                  if (dir === 1) {
                    const rightCand = prevRight - OVERLAP
                    if (rightCand + SUBMENU_W <= vw - VIEWPORT_PAD) {
                      nextLeft = rightCand
                    } else {
                      dir = -1
                      const flipLeft = prevLeft - SUBMENU_W + OVERLAP
                      if (flipLeft >= VIEWPORT_PAD) {
                        nextLeft = flipLeft
                      } else {
                        nextLeft = Math.max(VIEWPORT_PAD, Math.min(prevLeft - 28, vw - SUBMENU_W - VIEWPORT_PAD))
                      }
                    }
                  } else {
                    const leftCand = prevLeft - SUBMENU_W + OVERLAP
                    if (leftCand >= VIEWPORT_PAD) {
                      nextLeft = leftCand
                    } else {
                      const flipRight = prevRight - OVERLAP
                      if (flipRight + SUBMENU_W <= vw - VIEWPORT_PAD) {
                        dir = 1
                        nextLeft = flipRight
                      } else {
                        nextLeft = Math.min(vw - SUBMENU_W - VIEWPORT_PAD, Math.max(VIEWPORT_PAD, prevLeft + 28))
                      }
                    }
                  }
                  colLefts.push(nextLeft)
                  prevLeft = nextLeft
                  prevRight = nextLeft + SUBMENU_W
                }

                return visibleColumns.map((col, colIdx) => {
                  const estHeight = Math.min(
                    SUBMENU_MAX_H,
                    Math.max(124, col.nodes.length * 34 + (col.parent ? 78 : 88))
                  )
                  const top = Math.max(
                    VIEWPORT_PAD,
                    Math.min(col.anchorY - 6, window.innerHeight - estHeight - VIEWPORT_PAD)
                  )
                  const left = colLefts[colIdx]
                  const hoveredInThisCol = contextMenu.hoveredGroupPath[col.level]

                  return (
                    <div
                      key={col.parent ? `col-${col.parent.id}` : 'col-root'}
                      onMouseEnter={cancelCloseGroupMenu}
                      className="fixed rounded-xl border shadow-2xl flex flex-col overflow-hidden"
                      style={{
                        zIndex: 96 + colIdx,
                        width: `${SUBMENU_W}px`,
                        maxHeight: `${SUBMENU_MAX_H}px`,
                        left: `${left}px`,
                        top: `${top}px`,
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)'
                      }}
                    >
                      {/* Quick Group Search on Root Column */}
                      {col.level === 0 && groups.length > 0 && (
                        <div
                          className="p-1.5 border-b shrink-0"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                        >
                          <div className="relative flex items-center">
                            <Search
                              className="w-3.5 h-3.5 absolute left-2 pointer-events-none"
                              style={{ color: 'var(--text-muted)' }}
                            />
                            <input
                              type="text"
                              value={groupMenuSearch}
                              onChange={(e) => setGroupMenuSearch(e.target.value)}
                              onKeyDown={(e) => e.stopPropagation()}
                              placeholder="搜索多级分组..."
                              className="w-full h-7 pl-7 pr-6 rounded-md border text-xs outline-none select-text focus:border-[var(--accent)]"
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-primary)'
                              }}
                            />
                            {groupMenuSearch && (
                              <button
                                type="button"
                                onClick={() => setGroupMenuSearch('')}
                                className="absolute right-1.5 p-0.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Column Header for Sub-levels */}
                      {col.parent && (
                        <div
                          className="px-3 py-1.5 border-b flex items-center gap-1.5 text-xs font-semibold shrink-0"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)'
                          }}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: col.parent.color }}
                          />
                          <span className="truncate flex-1">{col.parent.name}</span>
                          <span className="text-[0.68rem] font-normal tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {col.nodes.length}
                          </span>
                        </div>
                      )}

                      {/* Independently Scrollable Group Items */}
                      <div className="flex-1 min-h-0 overflow-y-auto p-1 space-y-0.5">
                        {col.level === 0 && isSearching ? (
                          filteredGroupMatches.length === 0 ? (
                            <div className="px-3 py-4 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                              未找到匹配分组
                            </div>
                          ) : (
                            filteredGroupMatches.map((entry) => {
                              const isAlreadyAssigned =
                                contextTargetAssets.length > 0 &&
                                contextTargetAssets.every((a) => a.groupIds.includes(entry.id))
                              return (
                                <button
                                  key={entry.id}
                                  type="button"
                                  onClick={async () => {
                                    await window.api.groups.assignAssets(targetIds, [entry.id])
                                    showToast(`已将 ${targetIds.length} 项加入「${entry.name}」`, 'success')
                                    setContextMenu(null)
                                    await refreshAll()
                                  }}
                                  className="w-full min-h-[32px] py-1 px-2 rounded-lg flex items-center gap-2 text-xs text-left cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                                  style={{ color: 'var(--text-secondary)' }}
                                  title={entry.fullPath}
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: entry.color }}
                                  />
                                  <span className="flex-1 truncate">{entry.fullPath}</span>
                                  {isAlreadyAssigned && (
                                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                                  )}
                                </button>
                              )
                            })
                          )
                        ) : col.nodes.length === 0 ? (
                          <div className="px-3 py-4 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                            暂无自定义分组
                          </div>
                        ) : (
                          col.nodes.map((node) => {
                            const hasChildren = node.children.length > 0
                            const isHovered = hoveredInThisCol === node.id
                            const isAlreadyAssigned =
                              contextTargetAssets.length > 0 &&
                              contextTargetAssets.every((a) => a.groupIds.includes(node.id))

                            return (
                              <button
                                key={node.id}
                                type="button"
                                onMouseEnter={(e) => {
                                  cancelCloseGroupMenu()
                                  const rowTop = e.currentTarget.getBoundingClientRect().top
                                  setContextMenu((prev) => {
                                    if (!prev) return null
                                    const nextPath = [...prev.hoveredGroupPath.slice(0, col.level), node.id]
                                    const nextYs = [...prev.columnAnchorYs.slice(0, col.level + 1), rowTop]
                                    return { ...prev, hoveredGroupPath: nextPath, columnAnchorYs: nextYs }
                                  })
                                }}
                                onClick={() => handleAssignToGroup(targetIds, node)}
                                className="w-full h-8 px-2 rounded-lg flex items-center gap-2 text-xs text-left cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                                style={{
                                  backgroundColor: isHovered ? 'var(--bg-active)' : undefined,
                                  color: isHovered ? 'var(--text-primary)' : 'var(--text-secondary)'
                                }}
                                title={
                                  hasChildren
                                    ? `点击直接加入「${node.name}」，悬停展开子分组`
                                    : `点击加入「${node.name}」`
                                }
                              >
                                {hasChildren ? (
                                  <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: node.color }} />
                                ) : (
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: node.color }}
                                  />
                                )}
                                <span className={`flex-1 truncate ${hasChildren ? 'font-medium' : ''}`}>
                                  {node.name}
                                </span>
                                {isAlreadyAssigned && (
                                  <Check
                                    className="w-3.5 h-3.5 shrink-0"
                                    style={{ color: 'var(--accent)' }}
                                  />
                                )}
                                {hasChildren && (
                                  <ChevronRight
                                    className="w-3.5 h-3.5 shrink-0"
                                    style={{ color: isHovered ? 'var(--accent)' : 'var(--text-muted)' }}
                                  />
                                )}
                              </button>
                            )
                          })
                        )}
                      </div>

                      {/* Sticky Quick-Create Group Action at Bottom of Every Column */}
                      <div
                        className="p-1 border-t shrink-0"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null)
                            setQuickCreateGroup({
                              parentId: col.parent ? col.parent.id : null,
                              parentPathLabel: col.parentPathLabel,
                              targetAssetIds: targetIds,
                              name: '',
                              color: col.parent
                                ? col.parent.color
                                : GROUP_COLORS[groups.length % GROUP_COLORS.length]
                            })
                          }}
                          className="w-full h-8 px-2 rounded-lg flex items-center gap-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                          style={{ color: 'var(--accent)' }}
                          title={
                            col.parent
                              ? `在「${col.parent.name}」下新建子分组并立即加入所选素材`
                              : '新建一级分组并立即加入所选素材'
                          }
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            {col.parent ? '新建子分组并加入' : '新建分组并加入'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )
                })
              })()}
          </div>,
          document.body
        )}

      {/* Quick Create Group & Assign Assets Modal */}
      {quickCreateGroup &&
        createPortal(
          <div
            className="fixed inset-0 z-[75] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
            onClick={() => setQuickCreateGroup(null)}
          >
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSubmitQuickCreateGroup}
              className="w-96 max-w-full rounded-xl border p-5 shadow-2xl space-y-4"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)'
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {quickCreateGroup.parentId != null ? '新建子分组并加入素材' : '新建分组并加入素材'}
                </h3>
                <button
                  type="button"
                  onClick={() => setQuickCreateGroup(null)}
                  className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {quickCreateGroup.parentPathLabel && (
                <div
                  className="px-3 py-2 rounded-lg border text-xs flex items-center gap-2"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: quickCreateGroup.color }} />
                  <span className="truncate">上级分组：{quickCreateGroup.parentPathLabel}</span>
                </div>
              )}

              <div>
                <label className="block text-xs mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  分组名称
                </label>
                <input
                  ref={quickGroupInputRef}
                  type="text"
                  autoFocus
                  value={quickCreateGroup.name}
                  onChange={(e) => setQuickCreateGroup({ ...quickCreateGroup, name: e.target.value })}
                  placeholder="输入新分组名称，回车立即创建并加入..."
                  className="w-full h-9 px-3 rounded-lg border text-sm outline-none select-text focus:border-[var(--accent)]"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
              </div>

              <div>
                <label className="block text-xs mb-2" style={{ color: 'var(--text-secondary)' }}>
                  标识颜色
                </label>
                <div className="flex flex-wrap gap-2.5">
                  {GROUP_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setQuickCreateGroup({ ...quickCreateGroup, color: c })}
                      className="w-7 h-7 rounded-full cursor-pointer transition-transform hover:scale-110"
                      style={{
                        backgroundColor: c,
                        outline: quickCreateGroup.color === c ? '2px solid var(--text-primary)' : 'none',
                        outlineOffset: '2px'
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                创建后将自动把已选中的 <strong style={{ color: 'var(--accent)' }}>{quickCreateGroup.targetAssetIds.length}</strong> 个素材归入该分组。
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setQuickCreateGroup(null)}
                  className="h-9 px-4 rounded-md text-sm hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={!quickCreateGroup.name.trim() || creatingGroup}
                  className="h-9 px-4 rounded-md text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-solid)' }}
                >
                  {creatingGroup ? '正在创建...' : '创建并加入'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </main>
  )
})

AssetCanvas.displayName = 'AssetCanvas'
