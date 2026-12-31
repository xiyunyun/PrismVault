import { create } from 'zustand'
import type {
  AppInfo,
  AppSettings,
  AspectFilter,
  Asset,
  AssetQueryFilter,
  ConflictResolution,
  FileSizeFilter,
  GroupNode,
  ImportConflictItem,
  LibraryStats,
  ScanProgress,
  SmartView,
  SortField,
  SortOrder,
  SourceRoot,
  ThumbProgress,
  TrashProgress,
  UpdateState
} from '@shared/types'
import { classifyExtension, type MediaType } from '@shared/mediaTypes'
import { getChangelogForVersion } from '@shared/changelog'
import { applyTypographyToDocument } from '../utils/fonts'

const PAGE_SIZE = 600

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  backdropStyle: 'aurora',
  backdropMotion: true,
  customBgPath: '',
  customBgOpacity: 35,
  customBgBlur: 6,
  fontFamily: 'system',
  fontSize: 15,
  viewMode: 'waterfall',
  gridAspectRatio: '4:3',
  gridFitMode: 'cover',
  cardSize: 230,
  ffmpegPath: '',
  thumbCacheDir: '',
  clipboardDir: '',
  clipboardMaxFiles: 10,
  clipboardMaxSizeMB: 30,
  clipboardRemoveFilePolicy: 'ask',
  previewWheelMode: 'zoom',
  includeOtherFiles: false,
  autoScanOnStartup: false,
  closeToTray: true,
  autoLaunch: true,
  videoHoverPreview: true,
  quickSearchEnabled: false,
  quickSearchShortcut: 'Alt+Space',
  autoCheckUpdates: true,
  updateMirrorUrl: '',
  deleteThumbsOnRemoveSource: true,
  syncStructuredGroupsToDisk: false,
  structuredGroupSyncNoticeSeen: false,
  groupDragDropPolicy: 'ask',
  customGroupCreationMode: 'ask',
  customPhysicalGroupBaseDir: '',
  webClipperEnabled: true,
  webClipperPort: 39876,
  webClipperAutoNote: true,
  webClipperDefaultGroupId: null,
  lastSeenVersion: ''
}

export interface ConfirmDialogOptions {
  title: string
  message: string
  detail?: string
  confirmText?: string
  cancelText?: string
  variant?: 'danger' | 'warning' | 'info'
}

interface ConfirmDialogState extends ConfirmDialogOptions {
  resolve: (accepted: boolean) => void
}

interface ImportConflictDialogState {
  conflicts: ImportConflictItem[]
  resolve: (resolutions: Record<string, ConflictResolution> | null) => void
}

export type ClipboardRemoveChoice = 'cancel' | 'keep_files' | 'trash_files'

interface ClipboardRemoveDialogState {
  source: SourceRoot
  resolve: (res: { action: ClipboardRemoveChoice; dontAskAgain: boolean }) => void
}

interface StructuredGroupNoticeDialogState {
  resolve: () => void
}

export type GroupDragDropChoice = 'cancel' | 'move' | 'copy'

interface GroupDragDropDialogState {
  assetIds: number[]
  targetGroup: GroupNode
  sourceGroupId: number | null
  isPhysicalTarget: boolean
  resolve: (res: { action: GroupDragDropChoice; dontAskAgain: boolean }) => void
}

const EMPTY_STATS: LibraryStats = {
  totalActive: 0,
  favoriteCount: 0,
  ungroupedCount: 0,
  recentCount: 0,
  recentViewedCount: 0,
  missingCount: 0,
  hiddenCount: 0,
  maskedOtherCount: 0,
  byType: { image: 0, video: 0, audio: 0, text: 0, model: 0, other: 0 },
  byRoot: {},
  extensions: [],
  extensionsByType: { image: [], video: [], audio: [], text: [], model: [], other: [] }
}

const EMPTY_THUMB_PROGRESS: ThumbProgress = {
  running: false,
  completed: 0,
  total: 0,
  pending: 0
}

interface ToastMessage {
  id: number
  text: string
  tone?: 'info' | 'success' | 'error'
}

interface LibraryState {
  initialized: boolean
  loading: boolean
  loadingMore: boolean
  hasMoreAssets: boolean
  settings: AppSettings
  sources: SourceRoot[]
  groups: GroupNode[]
  stats: LibraryStats
  assets: Asset[]
  assetById: Map<number, Asset>
  totalAssets: number

  // Active filter & sort state
  smartView: SmartView
  mediaTypes: MediaType[]
  extensions: string[]
  aspectFilter: AspectFilter
  sizeFilter: FileSizeFilter
  hasNoteOnly: boolean
  colorHex: string | null
  filterBarOpen: boolean
  groupId: number | null
  groupIds: number[]
  includeSubgroups: boolean
  rootId: number | null
  rootIds: number[]
  search: string
  sortField: SortField
  sortOrder: SortOrder

  // UI & selection state
  selectedIds: number[]
  lastClickedId: number | null
  previewAssetId: number | null
  compareAssetIds: number[]
  convertAssetIds: number[]
  resizeAssetIds: number[]
  renameAssetIds: number[]
  cropAssetId: number | null
  collageAssetIds: number[]
  exportGroupNode: GroupNode | null
  videoClipModal: { assetId: number; initialStart?: number; initialEnd?: number } | null
  videoAudioModal: { assetId: number } | null
  duplicatesOpen: boolean
  internalDragAssetIds: number[]
  settingsOpen: boolean
  settingsInitialTab: 'sources' | 'media' | 'controls' | 'webclipper' | 'appearance' | 'about' | 'changelog'
  settingsBusy: boolean
  leftPanelOpen: boolean
  rightPanelOpen: boolean
  scanProgress: ScanProgress
  thumbProgress: ThumbProgress
  modelThumbProgress: ThumbProgress
  trashProgress: TrashProgress
  toast: ToastMessage | null
  confirmDialog: ConfirmDialogState | null
  importConflictDialog: ImportConflictDialogState | null
  clipboardRemoveDialog: ClipboardRemoveDialogState | null
  structuredGroupNoticeDialog: StructuredGroupNoticeDialogState | null
  groupDragDropDialog: GroupDragDropDialogState | null

  // Inline quick audio playback state
  playingAudioId: number | null

  // App metadata & Cloud Updater state
  appInfo: AppInfo | null
  updateState: UpdateState | null
  updateModalOpen: boolean
  whatsNewOpen: boolean

  // Actions
  init: () => Promise<void>
  refreshMetadata: () => Promise<void>
  refreshAssets: (opts?: { preservePagination?: boolean }) => Promise<void>
  loadMoreAssets: () => Promise<void>
  refreshAll: (opts?: { fromEvent?: boolean }) => Promise<void>

  setSmartView: (view: SmartView) => void
  toggleMediaType: (type: MediaType, multi: boolean) => void
  clearMediaTypes: () => void
  toggleExtension: (ext: string) => void
  removeExtensions: (exts: string[]) => void
  clearExtensions: () => void
  setAspectFilter: (aspect: AspectFilter) => void
  setSizeFilter: (size: FileSizeFilter) => void
  setHasNoteOnly: (val: boolean) => void
  setColorHex: (hex: string | null) => void
  toggleFilterBar: () => void
  clearAdvancedFilters: () => void
  setGroupId: (groupId: number | null) => void
  toggleGroupId: (groupId: number, multi: boolean) => void
  clearGroupIds: () => void
  setIncludeSubgroups: (includeSubgroups: boolean) => void
  setRootId: (rootId: number | null) => void
  toggleRootId: (rootId: number, multi: boolean) => void
  clearRootIds: () => void
  setSearch: (search: string) => void
  setSort: (field: SortField, order?: SortOrder) => void
  resetFilters: () => void

  updateSettings: (patch: Partial<AppSettings>) => Promise<void>
  updateAppearanceLocal: (patch: Partial<Pick<AppSettings, 'customBgOpacity' | 'customBgBlur' | 'fontSize'>>) => void
  setCardSizeLocal: (cardSize: number) => void
  setSettingsBusy: (busy: boolean) => void

  selectAsset: (id: number, opts?: { ctrl?: boolean; shift?: boolean }) => void
  setSelectedIds: (ids: number[]) => void
  selectAll: () => void
  clearSelection: () => void

  toggleFavorite: (ids: number[], forceValue?: boolean) => Promise<void>
  setPreviewAssetId: (id: number | null) => void
  openCompare: (ids: number[]) => void
  reorderCompareAssets: (orderedIds: number[]) => void
  closeCompare: () => void
  openImageConvert: (ids: number[]) => void
  closeImageConvert: () => void
  openImageResize: (ids: number[]) => void
  closeImageResize: () => void
  openBatchRename: (ids: number[]) => void
  closeBatchRename: () => void
  openImageCrop: (assetId: number) => void
  closeImageCrop: () => void
  openCollage: (ids: number[]) => void
  closeCollage: () => void
  openGroupExport: (node: GroupNode) => void
  closeGroupExport: () => void
  openVideoClip: (assetId: number, initialStart?: number, initialEnd?: number) => void
  closeVideoClip: () => void
  openVideoAudio: (assetId: number) => void
  closeVideoAudio: () => void
  openDuplicates: () => void
  closeDuplicates: () => void
  setInternalDragAssetIds: (ids: number[]) => void
  focusAssetById: (assetId: number) => Promise<void>
  openSettings: (tab?: 'sources' | 'media' | 'controls' | 'webclipper' | 'appearance' | 'about' | 'changelog') => void
  closeSettings: () => void
  toggleLeftPanel: () => void
  toggleRightPanel: () => void

  setScanProgress: (progress: ScanProgress) => void
  setThumbProgress: (progress: ThumbProgress) => void
  setModelThumbProgress: (progress: ThumbProgress) => void
  setTrashProgress: (progress: TrashProgress) => void
  setUpdateState: (state: UpdateState) => void
  openUpdateModal: () => void
  closeUpdateModal: () => void
  dismissWhatsNew: () => Promise<void>
  patchThumbReady: (payload: {
    assetId: number
    thumbPath: string
    width?: number | null
    height?: number | null
    dominantColors?: string[]
  }) => void
  patchThumbsReadyBatch: (
    payloads: Array<{
      assetId: number
      thumbPath: string
      width?: number | null
      height?: number | null
      dominantColors?: string[]
    }>
  ) => void
  updateAssetNoteLocal: (id: number, note: string) => void
  patchAssetMeta: (id: number, extraMeta: Asset['extraMeta'], textSnippet?: string | null) => void
  setPlayingAudioId: (id: number | null) => void
  showToast: (text: string, tone?: 'info' | 'success' | 'error') => void
  confirm: (options: ConfirmDialogOptions) => Promise<boolean>
  resolveConfirm: (accepted: boolean) => void
  resolveImportConflicts: (conflicts: ImportConflictItem[]) => Promise<Record<string, ConflictResolution> | null>
  finishImportConflicts: (resolutions: Record<string, ConflictResolution> | null) => void
  requestRemoveSource: (src: SourceRoot) => Promise<boolean>
  finishClipboardRemove: (action: ClipboardRemoveChoice, dontAskAgain: boolean) => void
  showStructuredGroupNoticeIfNeeded: () => Promise<void>
  finishStructuredGroupNotice: () => Promise<void>
  promptGroupDragDrop: (opts: {
    assetIds: number[]
    targetGroup: GroupNode
    sourceGroupId: number | null
    isPhysicalTarget: boolean
  }) => Promise<{ action: GroupDragDropChoice; dontAskAgain: boolean }>
  finishGroupDragDrop: (action: GroupDragDropChoice, dontAskAgain: boolean) => void
}

let toastTimer: ReturnType<typeof setTimeout> | null = null
let toastCounter = 0
let querySeq = 0
let metadataSeq = 0
let activeRefreshAll: Promise<void> | null = null
let pendingRefreshAll = false
let lastRefreshAllDoneAt = 0

function buildAssetMap(items: Asset[]): Map<number, Asset> {
  const map = new Map<number, Asset>()
  for (let i = 0; i < items.length; i++) {
    map.set(items[i].id, items[i])
  }
  return map
}

function buildFilter(state: LibraryState, opts?: { limit?: number; offset?: number }): AssetQueryFilter {
  return {
    smartView: state.smartView,
    mediaTypes: state.mediaTypes,
    extensions: state.extensions,
    aspectFilter: state.aspectFilter,
    sizeFilter: state.sizeFilter,
    hasNoteOnly: state.hasNoteOnly,
    colorHex: state.colorHex,
    groupId: state.groupId,
    groupIds: state.groupIds,
    includeSubgroups: state.includeSubgroups || state.search.trim().length > 0,
    rootId: state.rootId,
    rootIds: state.rootIds,
    search: state.search,
    sortField: state.sortField,
    sortOrder: state.sortOrder,
    limit: opts?.limit ?? PAGE_SIZE,
    offset: opts?.offset ?? 0
  }
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  initialized: false,
  loading: false,
  loadingMore: false,
  hasMoreAssets: false,
  settings: DEFAULT_SETTINGS,
  sources: [],
  groups: [],
  stats: EMPTY_STATS,
  assets: [],
  assetById: new Map(),
  totalAssets: 0,

  smartView: 'all',
  mediaTypes: [],
  extensions: [],
  aspectFilter: 'all',
  sizeFilter: 'all',
  hasNoteOnly: false,
  colorHex: null,
  filterBarOpen: false,
  groupId: null,
  groupIds: [],
  includeSubgroups: false,
  rootId: null,
  rootIds: [],
  search: '',
  sortField: 'modified_at',
  sortOrder: 'desc',

  selectedIds: [],
  lastClickedId: null,
  previewAssetId: null,
  compareAssetIds: [],
  convertAssetIds: [],
  resizeAssetIds: [],
  renameAssetIds: [],
  cropAssetId: null,
  collageAssetIds: [],
  exportGroupNode: null,
  videoClipModal: null,
  videoAudioModal: null,
  duplicatesOpen: false,
  internalDragAssetIds: [],
  settingsOpen: false,
  settingsInitialTab: 'sources',
  settingsBusy: false,
  leftPanelOpen: true,
  rightPanelOpen: true,
  scanProgress: { running: false, scanned: 0, added: 0, updated: 0, relinked: 0, missing: 0 },
  thumbProgress: EMPTY_THUMB_PROGRESS,
  modelThumbProgress: EMPTY_THUMB_PROGRESS,
  trashProgress: { running: false, processed: 0, total: 0, phase: 'trashing' },
  toast: null,
  confirmDialog: null,
  importConflictDialog: null,
  clipboardRemoveDialog: null,
  structuredGroupNoticeDialog: null,
  groupDragDropDialog: null,
  playingAudioId: null,
  appInfo: null,
  updateState: null,
  updateModalOpen: false,
  whatsNewOpen: false,

  init: async () => {
    const [settings, appInfo, updateState] = await Promise.all([
      window.api.settings.getAll(),
      window.api.system.getAppInfo(),
      window.api.updater.getState()
    ])
    const effectiveBackdrop =
      settings.backdropStyle === 'mica' && !appInfo.micaSupported ? 'aurora' : settings.backdropStyle || 'aurora'
    const normalizedSettings =
      effectiveBackdrop === settings.backdropStyle ? settings : { ...settings, backdropStyle: effectiveBackdrop }

    document.documentElement.setAttribute('data-theme', normalizedSettings.theme)
    document.documentElement.setAttribute('data-backdrop', normalizedSettings.backdropStyle)
    document.documentElement.setAttribute('data-motion', normalizedSettings.backdropMotion === false ? 'off' : 'on')
    document.documentElement.setAttribute(
      'data-custom-bg',
      (normalizedSettings.customBgPath || '').trim() ? 'on' : 'off'
    )
    applyTypographyToDocument(normalizedSettings.fontFamily, normalizedSettings.fontSize)

    const curVer = appInfo.version.trim().replace(/^[vV]+/, '')
    const seenVer = (normalizedSettings.lastSeenVersion || '').trim().replace(/^[vV]+/, '')
    const shouldShowWhatsNew = Boolean(curVer && seenVer !== curVer && getChangelogForVersion(curVer))

    set({ settings: normalizedSettings, appInfo, updateState, whatsNewOpen: shouldShowWhatsNew, initialized: true })
    await get().refreshAll()
  },

  refreshMetadata: async () => {
    const seq = ++metadataSeq
    const [sources, groups, stats] = await Promise.all([
      window.api.sources.list(),
      window.api.groups.listTree(),
      window.api.assets.getStats()
    ])
    if (seq !== metadataSeq) return
    set({ sources, groups, stats })
  },

  refreshAssets: async (opts) => {
    const seq = ++querySeq
    set({ loading: true })
    try {
      const state = get()
      const prevPreviewId = state.previewAssetId
      const prevPreviewIdx = prevPreviewId != null ? state.assets.findIndex((a) => a.id === prevPreviewId) : -1
      // Keep already-loaded pagination depth only when refreshing in-place so filter/sort switches reset to PAGE_SIZE
      const desiredLimit = opts?.preservePagination
        ? Math.max(PAGE_SIZE, Math.min(state.assets.length || PAGE_SIZE, 10000))
        : PAGE_SIZE
      const result = await window.api.assets.query(buildFilter(state, { limit: desiredLimit, offset: 0 }))
      if (seq !== querySeq) return

      let items = result.items
      const validSet = new Set(items.map((a) => a.id))
      let nextPreviewId: number | null =
        prevPreviewId != null && validSet.has(prevPreviewId) ? prevPreviewId : null

      if (prevPreviewId != null && nextPreviewId == null) {
        const stillExists = await window.api.assets.getById(prevPreviewId)
        if (seq !== querySeq) return
        const inUnfilteredAll =
          state.smartView === 'all' &&
          state.groupIds.length === 0 &&
          state.rootIds.length === 0 &&
          !state.search.trim() &&
          !state.colorHex &&
          state.mediaTypes.length === 0 &&
          state.extensions.length === 0 &&
          state.aspectFilter === 'all' &&
          state.sizeFilter === 'all' &&
          !state.hasNoteOnly
        if (stillExists && stillExists.status === 'active' && inUnfilteredAll) {
          items = [...items, stillExists]
          validSet.add(stillExists.id)
          nextPreviewId = stillExists.id
        } else if (items.length > 0 && prevPreviewIdx >= 0) {
          // Smoothly advance to neighbor when current item leaves filtered view (e.g. unfavorited in Favorites or trashed)
          nextPreviewId = items[Math.min(prevPreviewIdx, items.length - 1)].id
        }
      }

      set((s) => {
        const nextCompare = s.compareAssetIds.filter((id) => validSet.has(id))
        return {
          assets: items,
          assetById: buildAssetMap(items),
          totalAssets: result.total,
          hasMoreAssets: result.hasMore,
          loading: false,
          loadingMore: false,
          selectedIds:
            nextPreviewId != null && s.previewAssetId != null
              ? [nextPreviewId]
              : s.selectedIds.filter((id) => validSet.has(id)),
          previewAssetId: nextPreviewId,
          compareAssetIds: nextCompare.length >= 2 ? nextCompare : []
        }
      })
    } catch {
      if (seq === querySeq) set({ loading: false })
    }
  },

  loadMoreAssets: async () => {
    const state = get()
    if (state.loading || state.loadingMore || !state.hasMoreAssets) return
    const seq = querySeq
    set({ loadingMore: true })
    try {
      const result = await window.api.assets.query(
        buildFilter(state, { limit: PAGE_SIZE, offset: state.assets.length })
      )
      if (seq !== querySeq) return
      set((s) => {
        const seen = new Set(s.assets.map((a) => a.id))
        const appended = result.items.filter((a) => !seen.has(a.id))
        const nextAssets = appended.length > 0 ? [...s.assets, ...appended] : s.assets
        const nextAssetById = appended.length > 0 ? buildAssetMap(nextAssets) : s.assetById
        return {
          assets: nextAssets,
          assetById: nextAssetById,
          totalAssets: result.total,
          hasMoreAssets: result.hasMore && appended.length > 0,
          loadingMore: false
        }
      })
    } catch {
      if (seq === querySeq) set({ loadingMore: false })
    }
  },

  refreshAll: async (opts) => {
    if (opts?.fromEvent && !activeRefreshAll && Date.now() - lastRefreshAllDoneAt < 250) {
      return
    }
    if (activeRefreshAll) {
      pendingRefreshAll = true
      return activeRefreshAll
    }
    const run = (async () => {
      try {
        await Promise.all([get().refreshMetadata(), get().refreshAssets({ preservePagination: true })])
      } finally {
        lastRefreshAllDoneAt = Date.now()
        activeRefreshAll = null
        if (pendingRefreshAll) {
          pendingRefreshAll = false
          await get().refreshAll()
        }
      }
    })()
    activeRefreshAll = run
    return run
  },

  setSmartView: (smartView) => {
    set((state) => ({
      smartView,
      sortField:
        smartView === 'recent_viewed'
          ? 'last_viewed_at'
          : state.sortField === 'last_viewed_at'
            ? 'modified_at'
            : state.sortField,
      sortOrder:
        smartView === 'recent_viewed'
          ? 'desc'
          : state.sortField === 'last_viewed_at'
            ? 'desc'
            : state.sortOrder,
      groupId: null,
      groupIds: [],
      rootId: null,
      rootIds: [],
      previewAssetId: null,
      compareAssetIds: []
    }))
    get().refreshAssets()
  },

  toggleMediaType: (type, multi) => {
    set((state) => {
      let nextMediaTypes: MediaType[]
      if (multi) {
        const exists = state.mediaTypes.includes(type)
        nextMediaTypes = exists ? state.mediaTypes.filter((t) => t !== type) : [...state.mediaTypes, type]
      } else if (state.mediaTypes.length === 1 && state.mediaTypes[0] === type) {
        nextMediaTypes = []
      } else {
        nextMediaTypes = [type]
      }

      const nextExtensions =
        nextMediaTypes.length > 0
          ? state.extensions.filter((ext) => nextMediaTypes.includes(classifyExtension(ext)))
          : state.extensions.filter((ext) => classifyExtension(ext) !== type)

      return {
        mediaTypes: nextMediaTypes,
        extensions: nextExtensions,
        previewAssetId: null,
        compareAssetIds: []
      }
    })
    get().refreshAssets()
  },

  clearMediaTypes: () => {
    set({ mediaTypes: [], extensions: [], previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  toggleExtension: (ext) => {
    const lower = ext.toLowerCase()
    const norm = lower.startsWith('.') ? lower : `.${lower}`
    set((s) => ({
      extensions: s.extensions.includes(norm) ? s.extensions.filter((x) => x !== norm) : [...s.extensions, norm],
      previewAssetId: null,
      compareAssetIds: []
    }))
    get().refreshAssets()
  },

  removeExtensions: (exts) => {
    if (exts.length === 0) return
    const dropSet = new Set(exts.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`)))
    set((s) => ({
      extensions: s.extensions.filter((x) => !dropSet.has(x)),
      previewAssetId: null,
      compareAssetIds: []
    }))
    get().refreshAssets()
  },

  clearExtensions: () => {
    set({ extensions: [] })
    get().refreshAssets()
  },

  setAspectFilter: (aspectFilter) => {
    set({ aspectFilter, previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  setSizeFilter: (sizeFilter) => {
    set({ sizeFilter, previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  setHasNoteOnly: (hasNoteOnly) => {
    set({ hasNoteOnly, previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  setColorHex: (colorHex) => {
    set({ colorHex, previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  toggleFilterBar: () => set((s) => ({ filterBarOpen: !s.filterBarOpen })),

  clearAdvancedFilters: () => {
    set({
      extensions: [],
      aspectFilter: 'all',
      sizeFilter: 'all',
      hasNoteOnly: false,
      colorHex: null
    })
    get().refreshAssets()
  },

  setGroupId: (groupId) => {
    const groupIds = groupId != null ? [groupId] : []
    set({
      groupId,
      groupIds,
      smartView: 'all',
      rootId: null,
      rootIds: [],
      previewAssetId: null,
      compareAssetIds: []
    })
    get().refreshAssets()
  },

  toggleGroupId: (id, multi) => {
    set((state) => {
      let nextIds: number[]
      if (multi) {
        nextIds = state.groupIds.includes(id) ? state.groupIds.filter((g) => g !== id) : [...state.groupIds, id]
      } else if (state.groupIds.length === 1 && state.groupIds[0] === id) {
        nextIds = []
      } else {
        nextIds = [id]
      }
      return {
        groupIds: nextIds,
        groupId: nextIds.length === 1 ? nextIds[0] : null,
        smartView: 'all',
        rootId: null,
        rootIds: [],
        previewAssetId: null,
        compareAssetIds: []
      }
    })
    get().refreshAssets()
  },

  clearGroupIds: () => {
    set({ groupId: null, groupIds: [], previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  setIncludeSubgroups: (includeSubgroups) => {
    set({ includeSubgroups, previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  setRootId: (rootId) => {
    const rootIds = rootId != null ? [rootId] : []
    set({
      rootId,
      rootIds,
      smartView: 'all',
      groupId: null,
      groupIds: [],
      previewAssetId: null,
      compareAssetIds: []
    })
    get().refreshAssets()
  },

  toggleRootId: (id, multi) => {
    set((state) => {
      let nextIds: number[]
      if (multi) {
        nextIds = state.rootIds.includes(id) ? state.rootIds.filter((r) => r !== id) : [...state.rootIds, id]
      } else if (state.rootIds.length === 1 && state.rootIds[0] === id) {
        nextIds = []
      } else {
        nextIds = [id]
      }
      return {
        rootIds: nextIds,
        rootId: nextIds.length === 1 ? nextIds[0] : null,
        smartView: 'all',
        groupId: null,
        groupIds: [],
        previewAssetId: null,
        compareAssetIds: []
      }
    })
    get().refreshAssets()
  },

  clearRootIds: () => {
    set({ rootId: null, rootIds: [], previewAssetId: null, compareAssetIds: [] })
    get().refreshAssets()
  },

  setSearch: (search) => {
    set({ search })
    get().refreshAssets()
  },

  setSort: (sortField, order) => {
    set((state) => {
      if (order) return { sortField, sortOrder: order }
      if (state.sortField === sortField) {
        return { sortOrder: state.sortOrder === 'asc' ? 'desc' : 'asc' }
      }
      return { sortField, sortOrder: sortField === 'name' ? 'asc' : 'desc' }
    })
    get().refreshAssets()
  },

  resetFilters: () => {
    set({
      smartView: 'all',
      mediaTypes: [],
      extensions: [],
      aspectFilter: 'all',
      sizeFilter: 'all',
      hasNoteOnly: false,
      colorHex: null,
      groupId: null,
      groupIds: [],
      rootId: null,
      rootIds: [],
      search: '',
      previewAssetId: null,
      compareAssetIds: []
    })
    get().refreshAssets()
  },

  updateSettings: async (patch) => {
    const next = await window.api.settings.update(patch)
    if (patch.theme !== undefined) {
      document.documentElement.setAttribute('data-theme', next.theme)
    }
    if (patch.backdropStyle !== undefined) {
      document.documentElement.setAttribute('data-backdrop', next.backdropStyle)
    }
    if (patch.backdropMotion !== undefined) {
      document.documentElement.setAttribute('data-motion', next.backdropMotion ? 'on' : 'off')
    }
    if (patch.customBgPath !== undefined) {
      document.documentElement.setAttribute('data-custom-bg', (next.customBgPath || '').trim() ? 'on' : 'off')
    }
    if (patch.fontFamily !== undefined || patch.fontSize !== undefined) {
      applyTypographyToDocument(next.fontFamily, next.fontSize)
    }
    if (patch.includeOtherFiles !== undefined) {
      set((state) => ({
        settings: next,
        mediaTypes: next.includeOtherFiles ? state.mediaTypes : state.mediaTypes.filter((t) => t !== 'other'),
        extensions: next.includeOtherFiles
          ? state.extensions
          : state.extensions.filter((ext) => classifyExtension(ext) !== 'other')
      }))
      await get().refreshAll()
      return
    }
    set({ settings: next })
  },

  updateAppearanceLocal: (patch) => {
    set((state) => {
      const next = { ...state.settings, ...patch }
      if (patch.fontSize !== undefined) {
        applyTypographyToDocument(next.fontFamily, next.fontSize)
      }
      return { settings: next }
    })
  },

  setCardSizeLocal: (cardSize) => {
    set((state) =>
      state.settings.cardSize === cardSize ? state : { settings: { ...state.settings, cardSize } }
    )
  },

  setSettingsBusy: (settingsBusy) => set({ settingsBusy }),

  selectAsset: (id, opts) => {
    const state = get()
    if (opts?.shift && state.lastClickedId != null) {
      const idxA = state.assets.findIndex((a) => a.id === state.lastClickedId)
      const idxB = state.assets.findIndex((a) => a.id === id)
      if (idxA !== -1 && idxB !== -1) {
        const start = Math.min(idxA, idxB)
        const end = Math.max(idxA, idxB)
        const rangeIds = state.assets.slice(start, end + 1).map((a) => a.id)
        const merged = opts.ctrl ? Array.from(new Set([...state.selectedIds, ...rangeIds])) : rangeIds
        set({ selectedIds: merged })
        return
      }
    }
    if (opts?.ctrl) {
      const exists = state.selectedIds.includes(id)
      const next = exists ? state.selectedIds.filter((x) => x !== id) : [...state.selectedIds, id]
      set({ selectedIds: next, lastClickedId: id })
      return
    }
    set({ selectedIds: [id], lastClickedId: id })
  },

  setSelectedIds: (ids) => set({ selectedIds: ids }),

  selectAll: () => {
    const state = get()
    const loadedIds = state.assets.map((a) => a.id)
    set({ selectedIds: loadedIds })
    if (state.hasMoreAssets && state.totalAssets > loadedIds.length) {
      state.showToast(`已选中当前加载的 ${loadedIds.length} 项（共 ${state.totalAssets} 项）`, 'info')
    }
  },

  clearSelection: () => set({ selectedIds: [], lastClickedId: null }),

  toggleFavorite: async (ids, forceValue) => {
    if (ids.length === 0) return
    const state = get()
    const idSet = new Set(ids)
    const targetAssets = state.assets.filter((a) => idSet.has(a.id))
    const nextVal =
      forceValue !== undefined
        ? forceValue
        : !(targetAssets.length > 0 && targetAssets.every((a) => a.isFavorite))

    const prevAssets = state.assets
    const prevAssetById = state.assetById
    const prevPreviewId = state.previewAssetId
    const prevSelectedIds = state.selectedIds
    const prevCompareIds = state.compareAssetIds

    // Optimistic update
    set((s) => {
      if (s.smartView === 'favorites' && !nextVal) {
        const nextAssets = s.assets.filter((a) => !idSet.has(a.id))
        let nextPreviewId = s.previewAssetId
        if (s.previewAssetId != null && idSet.has(s.previewAssetId)) {
          const oldIdx = s.assets.findIndex((a) => a.id === s.previewAssetId)
          nextPreviewId =
            nextAssets.length > 0 ? nextAssets[Math.min(Math.max(0, oldIdx), nextAssets.length - 1)].id : null
        }
        const nextSelectedIds =
          s.previewAssetId != null && nextPreviewId != null && nextPreviewId !== s.previewAssetId
            ? [nextPreviewId]
            : s.selectedIds.filter((id) => !idSet.has(id))
        const filteredCompare = s.compareAssetIds.filter((id) => !idSet.has(id))
        return {
          assets: nextAssets,
          assetById: buildAssetMap(nextAssets),
          previewAssetId: nextPreviewId,
          selectedIds: nextSelectedIds,
          compareAssetIds: filteredCompare.length >= 2 ? filteredCompare : []
        }
      }
      const nextAssets = s.assets.map((a) => (idSet.has(a.id) ? { ...a, isFavorite: nextVal } : a))
      return {
        assets: nextAssets,
        assetById: buildAssetMap(nextAssets)
      }
    })

    try {
      await window.api.assets.setFavorite(ids, nextVal)
    } catch {
      set({
        assets: prevAssets,
        assetById: prevAssetById,
        previewAssetId: prevPreviewId,
        selectedIds: prevSelectedIds,
        compareAssetIds: prevCompareIds
      })
      get().showToast('收藏状态更新失败，请重试', 'error')
      return
    }
    get().showToast(
      nextVal
        ? ids.length > 1
          ? `已收藏 ${ids.length} 个素材`
          : '已添加到「我的收藏」'
        : ids.length > 1
          ? `已取消收藏 ${ids.length} 个素材`
          : '已取消收藏',
      'success'
    )
    await get().refreshMetadata()
  },

  setPreviewAssetId: (previewAssetId) => {
    set((state) => ({
      previewAssetId,
      compareAssetIds: previewAssetId != null ? [] : state.compareAssetIds,
      playingAudioId: previewAssetId != null ? null : state.playingAudioId,
      selectedIds: previewAssetId != null ? [previewAssetId] : state.selectedIds
    }))
    if (previewAssetId != null) {
      window.api.assets
        .markViewed([previewAssetId])
        .then(() => get().refreshMetadata())
        .catch(() => undefined)
    }
  },

  openCompare: (ids) => {
    const unique = Array.from(new Set(ids)).slice(0, 16)
    if (unique.length < 2) return
    set({ compareAssetIds: unique, previewAssetId: null, playingAudioId: null })
    window.api.assets
      .markViewed(unique)
      .then(() => get().refreshMetadata())
      .catch(() => undefined)
  },

  reorderCompareAssets: (orderedIds) => {
    const unique = Array.from(new Set(orderedIds)).slice(0, 16)
    if (unique.length >= 2) {
      set({ compareAssetIds: unique })
    }
  },

  closeCompare: () => set({ compareAssetIds: [] }),

  openImageConvert: (ids) => set({ convertAssetIds: ids }),
  closeImageConvert: () => set({ convertAssetIds: [] }),

  openImageResize: (ids) => set({ resizeAssetIds: ids }),
  closeImageResize: () => set({ resizeAssetIds: [] }),

  openBatchRename: (ids) => set({ renameAssetIds: ids }),
  closeBatchRename: () => set({ renameAssetIds: [] }),

  openImageCrop: (assetId) => set({ cropAssetId: assetId }),
  closeImageCrop: () => set({ cropAssetId: null }),

  openCollage: (ids) => set({ collageAssetIds: Array.from(new Set(ids)).slice(0, 16) }),
  closeCollage: () => set({ collageAssetIds: [] }),

  openGroupExport: (node) => set({ exportGroupNode: node }),
  closeGroupExport: () => set({ exportGroupNode: null }),

  openVideoClip: (assetId, initialStart, initialEnd) =>
    set({ videoClipModal: { assetId, initialStart, initialEnd } }),
  closeVideoClip: () => set({ videoClipModal: null }),

  openVideoAudio: (assetId) => set({ videoAudioModal: { assetId } }),
  closeVideoAudio: () => set({ videoAudioModal: null }),

  openDuplicates: () => set({ duplicatesOpen: true }),
  closeDuplicates: () => set({ duplicatesOpen: false }),

  setInternalDragAssetIds: (internalDragAssetIds) => set({ internalDragAssetIds }),

  focusAssetById: async (assetId) => {
    // Reset filters if the asset isn't in current list so user can always jump straight to it
    const cur = get().assets.find((a) => a.id === assetId)
    if (!cur) {
      set({
        smartView: 'all',
        mediaTypes: [],
        extensions: [],
        aspectFilter: 'all',
        sizeFilter: 'all',
        hasNoteOnly: false,
        colorHex: null,
        groupId: null,
        groupIds: [],
        rootId: null,
        rootIds: [],
        search: '',
        compareAssetIds: []
      })
      await get().refreshAssets()
    }
    const found = get().assets.find((a) => a.id === assetId)
    if (found) {
      set({ selectedIds: [assetId], lastClickedId: assetId, previewAssetId: assetId })
    } else {
      const single = await window.api.assets.getById(assetId)
      if (single) {
        set((s) => {
          const nextAssets = [single, ...s.assets.filter((a) => a.id !== single.id)]
          return {
            assets: nextAssets,
            assetById: buildAssetMap(nextAssets),
            selectedIds: [assetId],
            lastClickedId: assetId,
            previewAssetId: assetId
          }
        })
      }
    }
  },

  openSettings: (tab = 'sources') => set({ settingsOpen: true, settingsInitialTab: tab }),
  closeSettings: () => set({ settingsOpen: false }),

  toggleLeftPanel: () => set((state) => ({ leftPanelOpen: !state.leftPanelOpen })),
  toggleRightPanel: () => set((state) => ({ rightPanelOpen: !state.rightPanelOpen })),

  setScanProgress: (scanProgress) => set({ scanProgress }),
  setThumbProgress: (thumbProgress) => set({ thumbProgress }),
  setModelThumbProgress: (modelThumbProgress) => set({ modelThumbProgress }),
  setTrashProgress: (trashProgress) => set({ trashProgress }),
  setUpdateState: (updateState) => set({ updateState }),
  openUpdateModal: () => set({ updateModalOpen: true }),
  closeUpdateModal: () => set({ updateModalOpen: false }),
  dismissWhatsNew: async () => {
    const ver = get().appInfo?.version?.trim().replace(/^[vV]+/, '') || ''
    set({ whatsNewOpen: false })
    if (ver) {
      await get().updateSettings({ lastSeenVersion: ver })
    }
  },

  patchThumbReady: (payload) => {
    get().patchThumbsReadyBatch([payload])
  },

  patchThumbsReadyBatch: (payloads) => {
    if (payloads.length === 0) return
    const map = new Map<
      number,
      { thumbPath: string; width?: number | null; height?: number | null; dominantColors?: string[] }
    >()
    for (const p of payloads) {
      map.set(p.assetId, p)
    }
    set((state) => {
      let changed = false
      const nextAssets = state.assets.map((a) => {
        const hit = map.get(a.id)
        if (!hit) return a
        changed = true
        return {
          ...a,
          thumbPath: hit.thumbPath,
          width: hit.width ?? a.width,
          height: hit.height ?? a.height,
          dominantColors: hit.dominantColors && hit.dominantColors.length > 0 ? hit.dominantColors : a.dominantColors
        }
      })
      return changed ? { assets: nextAssets, assetById: buildAssetMap(nextAssets) } : state
    })
  },

  updateAssetNoteLocal: (id, note) => {
    set((state) => {
      const idx = state.assets.findIndex((a) => a.id === id)
      if (idx === -1 || state.assets[idx].note === note) return state
      const updatedAsset = { ...state.assets[idx], note }
      const nextAssets = state.assets.slice()
      nextAssets[idx] = updatedAsset
      const nextAssetById = new Map(state.assetById)
      nextAssetById.set(id, updatedAsset)
      return { assets: nextAssets, assetById: nextAssetById }
    })
  },

  patchAssetMeta: (id, extraMeta, textSnippet) => {
    set((state) => {
      const idx = state.assets.findIndex((a) => a.id === id)
      if (idx === -1) return state
      const prev = state.assets[idx]
      const updatedAsset = {
        ...prev,
        extraMeta,
        textSnippet: textSnippet !== undefined ? textSnippet : prev.textSnippet
      }
      const nextAssets = state.assets.slice()
      nextAssets[idx] = updatedAsset
      const nextAssetById = new Map(state.assetById)
      nextAssetById.set(id, updatedAsset)
      return { assets: nextAssets, assetById: nextAssetById }
    })
  },

  setPlayingAudioId: (playingAudioId) => set({ playingAudioId }),

  showToast: (text, tone = 'info') => {
    if (toastTimer) clearTimeout(toastTimer)
    const id = ++toastCounter
    set({ toast: { id, text, tone } })
    toastTimer = setTimeout(() => {
      set((state) => (state.toast?.id === id ? { toast: null } : state))
    }, 2800)
  },

  confirm: (options) => {
    return new Promise<boolean>((resolve) => {
      const existing = get().confirmDialog
      if (existing) existing.resolve(false)
      set({ confirmDialog: { ...options, resolve } })
    })
  },

  resolveConfirm: (accepted) => {
    const cur = get().confirmDialog
    if (cur) {
      set({ confirmDialog: null })
      cur.resolve(accepted)
    }
  },

  resolveImportConflicts: (conflicts) => {
    return new Promise<Record<string, ConflictResolution> | null>((resolve) => {
      const existing = get().importConflictDialog
      if (existing) existing.resolve(null)
      set({ importConflictDialog: { conflicts, resolve } })
    })
  },

  finishImportConflicts: (resolutions) => {
    const cur = get().importConflictDialog
    if (cur) {
      set({ importConflictDialog: null })
      cur.resolve(resolutions)
    }
  },

  requestRemoveSource: async (src) => {
    const { settings, confirm, rootId, setRootId, showToast, refreshAll, updateSettings } = get()
    let deleteClipboardFiles = false

    if (src.isClipboardRoot) {
      const policy = settings.clipboardRemoveFilePolicy ?? 'ask'
      if (policy === 'ask') {
        const result = await new Promise<{ action: ClipboardRemoveChoice; dontAskAgain: boolean }>((resolve) => {
          const existing = get().clipboardRemoveDialog
          if (existing) existing.resolve({ action: 'cancel', dontAskAgain: false })
          set({ clipboardRemoveDialog: { source: src, resolve } })
        })
        if (result.action === 'cancel') return false
        deleteClipboardFiles = result.action === 'trash_files'
        if (result.dontAskAgain) {
          await updateSettings({
            clipboardRemoveFilePolicy: result.action === 'trash_files' ? 'trash_files' : 'keep_files'
          })
        }
      } else {
        deleteClipboardFiles = policy === 'trash_files'
      }
    } else {
      const willCleanThumbs = settings.deleteThumbsOnRemoveSource
      const ok = await confirm({
        title: `移除索引文件夹「${src.alias}」`,
        message: `确定从素材库中移除「${src.alias}」吗？`,
        detail: willCleanThumbs
          ? '将清除该文件夹在软件中的记录、备注与分组关联，并同步清理对应缩略图缓存（可在「设置 → 媒体与缓存」中关闭）；不会删除硬盘上的任何原文件。'
          : '仅清除该文件夹在软件中的记录、备注与分组关联，保留缩略图缓存（可在「设置 → 媒体与缓存」中开启自动清理）；不会删除硬盘上的任何原文件。',
        confirmText: '确认移除',
        variant: 'danger'
      })
      if (!ok) return false
    }

    const res = await window.api.sources.remove(src.id, { deleteClipboardFiles })
    const curRoots = get().rootIds
    if (curRoots.includes(src.id)) {
      const nextRoots = curRoots.filter((r) => r !== src.id)
      set({ rootIds: nextRoots, rootId: nextRoots.length === 1 ? nextRoots[0] : null })
    }

    const details: string[] = []
    if (res.trashedFiles > 0) {
      details.push(`已将 ${res.trashedFiles} 个剪贴板文件移至回收站`)
    } else if (src.isClipboardRoot && !deleteClipboardFiles) {
      details.push('本地剪贴板文件已保留')
    }
    if (res.removedThumbs > 0) {
      details.push(`清理 ${res.removedThumbs} 个缩略图缓存`)
    }
    showToast(
      details.length > 0 ? `已移除「${src.alias}」（${details.join('，')}）` : `已移除索引文件夹「${src.alias}」`,
      res.trashedFiles > 0 ? 'info' : 'info'
    )
    await refreshAll()
    return true
  },

  finishClipboardRemove: (action, dontAskAgain) => {
    const cur = get().clipboardRemoveDialog
    if (cur) {
      set({ clipboardRemoveDialog: null })
      cur.resolve({ action, dontAskAgain })
    }
  },

  showStructuredGroupNoticeIfNeeded: async () => {
    if (get().settings.structuredGroupSyncNoticeSeen) return
    await new Promise<void>((resolve) => {
      const existing = get().structuredGroupNoticeDialog
      if (existing) existing.resolve()
      set({ structuredGroupNoticeDialog: { resolve } })
    })
  },

  finishStructuredGroupNotice: async () => {
    const cur = get().structuredGroupNoticeDialog
    if (!cur) return
    set({ structuredGroupNoticeDialog: null })
    await get().updateSettings({ structuredGroupSyncNoticeSeen: true })
    cur.resolve()
  },

  promptGroupDragDrop: (opts) => {
    return new Promise<{ action: GroupDragDropChoice; dontAskAgain: boolean }>((resolve) => {
      const existing = get().groupDragDropDialog
      if (existing) existing.resolve({ action: 'cancel', dontAskAgain: false })
      set({ groupDragDropDialog: { ...opts, resolve } })
    })
  },

  finishGroupDragDrop: (action, dontAskAgain) => {
    const cur = get().groupDragDropDialog
    if (cur) {
      set({ groupDragDropDialog: null })
      cur.resolve({ action, dontAskAgain })
    }
  }
}))
