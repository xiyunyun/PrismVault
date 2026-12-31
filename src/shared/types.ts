import type { MediaType } from './mediaTypes'

export type AssetStatus = 'active' | 'missing' | 'hidden'
export type SmartView = 'all' | 'favorites' | 'ungrouped' | 'recent' | 'recent_viewed' | 'missing' | 'hidden'
export type SortField = 'name' | 'created_at' | 'modified_at' | 'indexed_at' | 'last_viewed_at' | 'file_size'
export type SortOrder = 'asc' | 'desc'
export type ViewMode = 'waterfall' | 'grid'
export type GridAspectRatio = '4:3' | '1:1' | '16:9'
export type GridFitMode = 'cover' | 'contain'
export type BackdropStyle = 'aurora' | 'mica' | 'pastel' | 'solid'
export type AspectFilter = 'all' | 'landscape' | 'portrait' | 'square'
export type FileSizeFilter = 'all' | 'small' | 'medium' | 'large'
export type ClipboardRemoveAction = 'ask' | 'keep_files' | 'trash_files'
export type GroupDragDropPolicy = 'ask' | 'move' | 'copy'
export type CustomGroupCreationMode = 'ask' | 'virtual' | 'physical'
export type GroupKind = 'structured' | 'custom_physical' | 'virtual'

export interface AssetExtraMeta {
  fps?: number
  videoCodec?: string
  audioCodec?: string
  bitrate?: number
  sampleRate?: number
  channels?: number
  artist?: string
  album?: string
  title?: string
  noEmbeddedCover?: boolean
  lineCount?: number
  charCount?: number
  format?: string
  layerCount?: number
  layerNames?: string[]
  colorMode?: string
  bitsPerChannel?: number
  // 3D model metadata
  vertexCount?: number
  triangleCount?: number
  meshCount?: number
  materialCount?: number
  animationCount?: number
  animationNames?: string[]
  boundsX?: number
  boundsY?: number
  boundsZ?: number
  // CAD (DWG / DXF) metadata
  cadVersion?: string
  cadEntityCount?: number
  cadLayerCount?: number
  cadBlockCount?: number
  cadLayers?: string[]
  cadHasEmbeddedPreview?: boolean
  // PDF / AI / Font metadata
  pageCount?: number
  noPdfCover?: boolean
  fontFamilyName?: string
  fontSubfamilyName?: string
  metaInspectedV2?: boolean
  // AI Generation metadata (A1111 / NovelAI)
  aiMeta?: AiGenerationMeta
  // Camera EXIF metadata
  exif?: ExifMeta
  // Archive / Office metadata
  archiveFileCount?: number
  archiveImageCount?: number
  noArchiveCover?: boolean
  officeSlideCount?: number
  officeSheetCount?: number
}

export interface AiGenerationMeta {
  source: 'a1111' | 'novelai' | 'unknown'
  prompt?: string
  negativePrompt?: string
  model?: string
  modelHash?: string
  loras?: string[]
  steps?: string
  cfgScale?: string
  sampler?: string
  scheduler?: string
  seed?: string
  size?: string
  rawParameters?: string
}

export interface ExifMeta {
  cameraMake?: string
  cameraModel?: string
  lensModel?: string
  focalLength?: string
  aperture?: string
  shutterSpeed?: string
  iso?: number
  dateTaken?: string
  exposureBias?: string
  software?: string
}

export interface OfficeSheetData {
  name: string
  rows: string[][]
  totalRows: number
  truncated: boolean
}

export interface OfficeSlideData {
  index: number
  title: string
  paragraphs: string[]
}

export interface OfficePreviewData {
  ok: boolean
  kind: 'docx' | 'xlsx' | 'pptx'
  paragraphs?: Array<{ text: string; isHeading?: boolean }>
  sheets?: OfficeSheetData[]
  slides?: OfficeSlideData[]
  truncated?: boolean
  error?: string
}

export interface ArchiveEntryInfo {
  index: number
  path: string
  name: string
  size: number
  compressedSize: number
  isImage: boolean
  ext: string
}

export interface ArchiveListResult {
  ok: boolean
  entries: ArchiveEntryInfo[]
  totalFiles: number
  imageCount: number
  error?: string
}

export interface CadLayerInfo {
  name: string
  color: string
  entityCount: number
  visible: boolean
}

export interface CadBatch {
  layerIndex: number
  /** '#rrggbb' or 'default' for theme-adaptive ACI 7 / foreground color */
  color: string
  /** Flat [x1, y1, x2, y2, ...] line segments relative to scene origin */
  segments: Float32Array
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface CadTextItem {
  layerIndex: number
  color: string
  x: number
  y: number
  height: number
  rotation: number
  text: string
}

export interface CadPreviewData {
  ok: boolean
  format: 'dwg' | 'dxf'
  version?: string
  layers: CadLayerInfo[]
  batches: CadBatch[]
  texts: CadTextItem[]
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null
  entityCount: number
  segmentCount: number
  blockCount: number
  unknownEntityCount?: number
  spaceUsed?: 'model' | 'paper'
  parseMs?: number
  embeddedPreviewDataUrl: string | null
  error?: string
}

export interface MissingModelThumbItem {
  id: number
  filePath: string
  fileName: string
  ext: string
}

export interface SourceRoot {
  id: number
  path: string
  alias: string
  watchEnabled: boolean
  ignorePatterns: string[]
  lastScannedAt: number | null
  createdAt: number
  assetCount: number
  isClipboardRoot?: boolean
}

export interface ConvertSourceToGroupsResult {
  ok: boolean
  rootGroupId: number
  rootGroupName: string
  createdGroups: number
  reusedGroups: number
  assignedAssets: number
  error?: string
}

export interface PickedPhysicalBaseDir {
  pickedDir: string
  resolvedBaseDir: string
  isDriveRoot: boolean
}

export interface ConvertGroupToPhysicalResult {
  ok: boolean
  rootDir: string
  foldersCreated: number
  filesProcessed: number
  error?: string
}

export interface Asset {
  id: number
  rootId: number
  filePath: string
  fileName: string
  ext: string
  mediaType: MediaType
  mimeType: string
  fileSize: number
  createdAt: number
  modifiedAt: number
  fingerprint: string | null
  width: number | null
  height: number | null
  duration: number | null
  extraMeta: AssetExtraMeta | null
  note: string
  thumbPath: string | null
  textSnippet: string | null
  status: AssetStatus
  indexedAt: number
  lastViewedAt?: number | null
  isFavorite: boolean
  dominantColors: string[]
  groupIds: number[]
}

export interface GroupFlat {
  id: number
  parentId: number | null
  name: string
  color: string
  sortOrder: number
  createdAt: number
  assetCount: number
  sourceRootId?: number | null
  linkedDirPath?: string | null
  groupKind?: GroupKind
}

export interface GroupNode extends GroupFlat {
  totalCount: number
  children: GroupNode[]
}

export interface GroupPreviewThumb {
  assetId: number
  thumbPath: string | null
  mediaType: MediaType
  fileName: string
}

export interface AssetQueryFilter {
  smartView: SmartView
  mediaTypes: MediaType[]
  groupId: number | null
  groupIds?: number[]
  includeSubgroups?: boolean
  rootId: number | null
  rootIds?: number[]
  search: string
  sortField: SortField
  sortOrder: SortOrder
  extensions?: string[]
  aspectFilter?: AspectFilter
  sizeFilter?: FileSizeFilter
  hasNoteOnly?: boolean
  colorHex?: string | null
  limit?: number
  offset?: number
}

export interface AssetQueryResult {
  items: Asset[]
  total: number
  hasMore: boolean
}

export interface LibraryStats {
  totalActive: number
  favoriteCount: number
  ungroupedCount: number
  recentCount: number
  recentViewedCount: number
  missingCount: number
  hiddenCount: number
  maskedOtherCount: number
  byType: Record<MediaType, number>
  byRoot: Record<number, number>
  extensions: Array<{ ext: string; count: number }>
  extensionsByType: Record<MediaType, Array<{ ext: string; count: number }>>
}

export interface DuplicateGroup {
  fingerprint: string
  fileSize: number
  count: number
  items: Asset[]
}

export interface ThumbProgress {
  running: boolean
  completed: number
  total: number
  pending: number
}

export interface TrashProgress {
  running: boolean
  processed: number
  total: number
  phase: 'trashing' | 'cleaning'
}

export interface ScanProgress {
  running: boolean
  rootId?: number
  rootName?: string
  scanned: number
  added: number
  updated: number
  relinked: number
  missing: number
  currentFile?: string
}

export interface AppSettings {
  theme: 'dark' | 'light'
  backdropStyle: BackdropStyle
  backdropMotion: boolean
  customBgPath: string
  customBgOpacity: number
  customBgBlur: number
  fontFamily: string
  fontSize: number
  viewMode: ViewMode
  gridAspectRatio: GridAspectRatio
  gridFitMode: GridFitMode
  cardSize: number
  ffmpegPath: string
  thumbCacheDir: string
  clipboardDir: string
  clipboardMaxFiles: number
  clipboardMaxSizeMB: number
  clipboardRemoveFilePolicy: ClipboardRemoveAction
  previewWheelMode: 'zoom' | 'navigate'
  includeOtherFiles: boolean
  autoScanOnStartup: boolean
  closeToTray: boolean
  autoLaunch: boolean
  videoHoverPreview: boolean
  quickSearchEnabled: boolean
  quickSearchShortcut: string
  autoCheckUpdates: boolean
  updateMirrorUrl: string
  deleteThumbsOnRemoveSource: boolean
  syncStructuredGroupsToDisk: boolean
  structuredGroupSyncNoticeSeen: boolean
  groupDragDropPolicy: GroupDragDropPolicy
  customGroupCreationMode: CustomGroupCreationMode
  customPhysicalGroupBaseDir: string
  webClipperEnabled: boolean
  webClipperPort: number
  webClipperAutoNote: boolean
  webClipperDefaultGroupId: number | null
  lastSeenVersion: string
}

export interface WebClipperStatus {
  running: boolean
  port: number
  error: string | null
  lastPingAt: number | null
  lastImportAt: number | null
  sessionImportedCount: number
  extensionDir: string
}

export type AppInstallType = 'installer' | 'portable' | 'dev'

export interface AppInfo {
  version: string
  installType: AppInstallType
  isPackaged: boolean
  platform: string
  arch: string
  micaSupported: boolean
  repoUrl: string
  releasesUrl: string
}

export interface UpdateAssetInfo {
  name: string
  size: number
  downloadUrl: string
  kind: 'installer' | 'portable'
  sha256?: string
}

export interface UpdateReleaseInfo {
  version: string
  tagName: string
  name: string
  notes: string
  publishedAt: string | null
  htmlUrl: string
  installerAsset: UpdateAssetInfo | null
  portableAsset: UpdateAssetInfo | null
  recommendedAsset: UpdateAssetInfo | null
  mirrors?: string[]
  checkSource?: string
}

export interface UpdateDownloadProgress {
  fileName: string
  filePath: string
  kind: 'installer' | 'portable'
  transferredBytes: number
  totalBytes: number
  percent: number
  bytesPerSecond: number
  routeLabel?: string
  verifiedSha256?: boolean
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdateState {
  status: UpdateStatus
  currentVersion: string
  installType: AppInstallType
  release: UpdateReleaseInfo | null
  download: UpdateDownloadProgress | null
  error: string | null
  checkedAt: number | null
  silent: boolean
}

export interface UpdateInstallResult {
  ok: boolean
  action: 'launched-installer' | 'revealed-portable' | 'error'
  filePath?: string
  error?: string
}

export type ConflictResolution = 'replace' | 'skip' | 'keep_both'

export type ImageConvertFormat = 'jpg' | 'png' | 'webp' | 'avif' | 'tiff'

export interface ImageConvertOptions {
  assetIds: number[]
  targetFormat: ImageConvertFormat
  quality: number
  background: string
  outputMode: 'same_dir' | 'custom_dir'
  outputDir?: string
  copyMetadata: boolean
  trashOriginal: boolean
}

export interface ImageConvertResult {
  converted: number
  skipped: number
  failed: Array<{ fileName: string; error: string }>
  createdAssetIds: number[]
  trashedOriginals: number
}

export type ImageResizeMode = 'dimensions' | 'percent' | 'long_edge' | 'short_edge'
export type ImageResizeFit = 'inside' | 'fill' | 'cover'

export interface ImageResizeOptions {
  assetIds: number[]
  mode: ImageResizeMode
  width?: number
  height?: number
  keepAspectRatio: boolean
  fit?: ImageResizeFit
  percent?: number
  edgeLength?: number
  withoutEnlargement: boolean
  quality: number
  outputMode: 'same_dir' | 'custom_dir' | 'overwrite'
  outputDir?: string
  copyMetadata: boolean
  trashOriginal: boolean
}

export interface ImageResizeResult {
  resized: number
  skipped: number
  failed: Array<{ fileName: string; error: string }>
  createdAssetIds: number[]
  updatedAssetIds: number[]
  trashedOriginals: number
}

export interface ImportConflictItem {
  incomingPath: string
  fileName: string
  incomingSize: number
  incomingModifiedAt: number
  incomingWidth?: number | null
  incomingHeight?: number | null
  incomingMediaType: MediaType
  incomingExt: string
  incomingThumbDataUrl?: string | null
  incomingTextSnippet?: string | null
  existingAsset: Asset
}

export interface ClipboardInspectResult {
  hasContent: boolean
  kind: 'files' | 'image' | 'empty'
  fileCount: number
  totalBytes: number
  filePaths?: string[]
  conflicts: ImportConflictItem[]
  reason?: string
}

export interface ClipboardImportResult {
  ok: boolean
  assets: Asset[]
  importedCount: number
  replacedCount: number
  skippedCount: number
  reason?: string
}

export interface MoveThumbCacheResult {
  oldDir: string
  newDir: string
  movedCount: number
  failedCount: number
}

export interface ClipboardStats {
  dir: string
  isCustom: boolean
  fileCount: number
  totalBytes: number
}

export interface EagleInspectResult {
  valid: boolean
  libraryPath: string
  libraryName: string
  folderCount: number
  itemCount: number
  error?: string
}

export interface EagleMigrationProgress {
  running: boolean
  total: number
  processed: number
  imported: number
  skipped: number
  failed: number
  currentFile?: string
}

export interface EagleMigrationResult {
  imported: number
  skipped: number
  failed: number
  groupsCreated: number
  deletedOriginals: number
  targetDir: string
  rootId: number
}

export interface CacheStats {
  thumbCount: number
  thumbBytes: number
  dbBytes: number
  cacheDir: string
  dbPath: string
}

export interface FfmpegStatus {
  available: boolean
  ffmpegPath: string | null
  ffprobePath: string | null
}

export interface TextContentResult {
  content: string
  truncated: boolean
  totalBytes: number
}

export interface ImageEditResult {
  ok: boolean
  filePath?: string
  createdAssetId?: number
  width?: number
  height?: number
  error?: string
}

export interface ImageRotateSaveOptions {
  assetId: number
  angle: 90 | 180 | 270
  mode: 'overwrite' | 'save_as'
}

export interface ImageCropOptions {
  assetId: number
  left: number
  top: number
  width: number
  height: number
  mode: 'overwrite' | 'save_as'
}

export interface CollageSaveRequest {
  dataUrl: string
  format: 'png' | 'jpg'
  defaultName?: string
}

export interface CollageSaveResult {
  ok: boolean
  filePath?: string
  indexed?: boolean
  error?: string
}

export interface BatchRenameItem {
  assetId: number
  newFileName: string
}

export interface BatchRenameResult {
  renamed: number
  skipped: number
  failed: Array<{ assetId: number; fileName: string; error: string }>
}

export interface GroupExportOptions {
  groupId: number
  format: 'zip' | 'folder'
  targetPath: string
  includeSubgroups: boolean
  preserveTree: boolean
  includeNotes: boolean
}

export interface GroupExportProgress {
  running: boolean
  processed: number
  total: number
  currentFile?: string
}

export interface GroupExportResult {
  ok: boolean
  exported: number
  skippedMissing: number
  failed: number
  outputPath: string
  error?: string
}

export interface VideoFrameCaptureResult {
  ok: boolean
  filePath?: string
  createdAssetId?: number
  error?: string
}

export interface VideoClipExportOptions {
  assetId: number
  format: 'mp4' | 'gif'
  startSec: number
  endSec: number
  outputMode: 'same_dir' | 'custom_path'
  customPath?: string
  mp4Mode?: 'fast_copy' | 'accurate'
  keepAudio?: boolean
  gifFps?: number
  gifMaxWidth?: number
}

export interface VideoClipExportResult {
  ok: boolean
  filePath?: string
  createdAssetId?: number
  fileSize?: number
  error?: string
}

export type VideoAudioFormat = 'mp3' | 'm4a' | 'wav' | 'flac'

export interface VideoAudioProbeResult {
  hasAudio: boolean
  audioCodec?: string
  sampleRate?: number
  channels?: number
  extraMeta: AssetExtraMeta | null
}

export interface VideoAudioExportOptions {
  assetId: number
  format: VideoAudioFormat
  outputMode: 'same_dir' | 'custom_path'
  customPath?: string
  /** Target bitrate in kbps for lossy encoding (mp3 / re-encoded m4a) */
  bitrateKbps?: 128 | 192 | 256 | 320
  /** For m4a output when source audio codec is already AAC: stream-copy without re-encoding */
  aacMode?: 'copy' | 'encode'
}

export interface VideoAudioExportResult {
  ok: boolean
  filePath?: string
  createdAssetId?: number
  fileSize?: number
  error?: string
}

export interface XiyunApi {
  sources: {
    list: () => Promise<SourceRoot[]>
    pickAndAdd: () => Promise<SourceRoot | null>
    addPath: (dirPath: string, alias?: string) => Promise<SourceRoot>
    remove: (
      id: number,
      opts?: { deleteClipboardFiles?: boolean }
    ) => Promise<{ removedThumbs: number; trashedFiles: number }>
    update: (id: number, patch: { alias?: string; watchEnabled?: boolean; ignorePatterns?: string[] }) => Promise<SourceRoot>
    scan: (id?: number) => Promise<void>
    convertToGroups: (id: number) => Promise<ConvertSourceToGroupsResult>
  }
  assets: {
    query: (filter: AssetQueryFilter) => Promise<AssetQueryResult>
    getStats: () => Promise<LibraryStats>
    getById: (id: number) => Promise<Asset | null>
    updateNote: (id: number, note: string) => Promise<void>
    batchAppendNote: (ids: number[], text: string) => Promise<void>
    clearNotes: (ids: number[]) => Promise<number>
    setStatus: (ids: number[], status: AssetStatus) => Promise<void>
    restoreAllHidden: () => Promise<number>
    setFavorite: (ids: number[], isFavorite: boolean) => Promise<void>
    moveToTrash: (ids: number[]) => Promise<{ trashed: number; failed: string[] }>
    readTextContent: (id: number) => Promise<TextContentResult>
    removeMissing: (ids?: number[]) => Promise<number>
    findDuplicates: () => Promise<DuplicateGroup[]>
    mergeDuplicates: (
      keepId: number,
      removeIds: number[],
      moveToTrash: boolean
    ) => Promise<{ removed: number; failed: string[] }>
    backfillColors: () => Promise<number>
    parseCad: (id: number) => Promise<CadPreviewData>
    saveRenderedThumb: (
      id: number,
      pngDataUrl: string,
      extraMetaPatch?: Partial<AssetExtraMeta>
    ) => Promise<string | null>
    getMissingModelThumbs: () => Promise<MissingModelThumbItem[]>
    getMissingPdfThumbs: () => Promise<MissingModelThumbItem[]>
    readOfficeContent: (id: number) => Promise<OfficePreviewData>
    listArchiveEntries: (id: number) => Promise<ArchiveListResult>
    inspectImageMeta: (id: number) => Promise<{ extraMeta: AssetExtraMeta | null; textSnippet: string | null } | null>
    readRawAiWorkflow: (id: number) => Promise<string | null>
    convertImages: (opts: ImageConvertOptions) => Promise<ImageConvertResult>
    resizeImages: (opts: ImageResizeOptions) => Promise<ImageResizeResult>
    rotateImageSave: (opts: ImageRotateSaveOptions) => Promise<ImageEditResult>
    cropImage: (opts: ImageCropOptions) => Promise<ImageEditResult>
    saveCollageImage: (req: CollageSaveRequest) => Promise<CollageSaveResult>
    batchRename: (items: BatchRenameItem[]) => Promise<BatchRenameResult>
    pickConvertOutputDir: () => Promise<string | null>
    markViewed: (ids: number[]) => Promise<void>
    clearRecentlyViewed: () => Promise<number>
    saveVideoFrameAsImage: (assetId: number, pngDataUrl: string, timeSec: number) => Promise<VideoFrameCaptureResult>
    exportVideoClip: (opts: VideoClipExportOptions) => Promise<VideoClipExportResult>
    pickVideoExportPath: (opts: { defaultName: string; format: 'mp4' | 'gif' }) => Promise<string | null>
    inspectVideoAudio: (id: number) => Promise<VideoAudioProbeResult | null>
    exportVideoAudio: (opts: VideoAudioExportOptions) => Promise<VideoAudioExportResult>
    pickVideoAudioExportPath: (opts: {
      defaultName: string
      format: VideoAudioFormat
      assetId?: number
    }) => Promise<string | null>
  }
  groups: {
    listTree: () => Promise<GroupNode[]>
    create: (data: {
      name: string
      parentId?: number | null
      color?: string
      storageMode?: 'virtual' | 'physical'
      physicalBaseDir?: string
    }) => Promise<GroupFlat>
    update: (id: number, patch: { name?: string; parentId?: number | null; color?: string; sortOrder?: number }) => Promise<GroupFlat>
    reorder: (id: number, targetParentId: number | null, orderedSiblingIds: number[]) => Promise<void>
    delete: (id: number) => Promise<void>
    assignAssets: (
      assetIds: number[],
      groupIds: number[],
      opts?: { mode?: 'move' | 'copy'; sourceGroupId?: number | null }
    ) => Promise<void>
    unassignAssets: (assetIds: number[], groupIds: number[]) => Promise<void>
    pickPhysicalBaseDir: () => Promise<PickedPhysicalBaseDir | null>
    convertToPhysical: (opts: {
      groupId: number
      baseDir: string
      fileAction: 'copy' | 'move'
    }) => Promise<ConvertGroupToPhysicalResult>
    getPreviewThumbs: (
      groupIds: number[],
      limitPerGroup?: number
    ) => Promise<Record<number, GroupPreviewThumb[]>>
    pickExportTarget: (opts: { groupName: string; format: 'zip' | 'folder' }) => Promise<string | null>
    exportAssets: (opts: GroupExportOptions) => Promise<GroupExportResult>
  }
  settings: {
    getAll: () => Promise<AppSettings>
    update: (patch: Partial<AppSettings>) => Promise<AppSettings>
    getCacheStats: () => Promise<CacheStats>
    clearThumbCache: () => Promise<void>
    rebuildMissingThumbs: () => Promise<number>
    pickAndMoveThumbCacheDir: () => Promise<MoveThumbCacheResult | null>
    resetThumbCacheDir: () => Promise<MoveThumbCacheResult | null>
    exportDbBackup: () => Promise<string | null>
    pickFfmpegPath: () => Promise<string | null>
    pickCustomBgImage: () => Promise<string | null>
  }
  system: {
    revealInExplorer: (filePath: string) => Promise<void>
    openExternal: (filePath: string) => Promise<void>
    openExternalUrl: (url: string) => Promise<void>
    copyPath: (filePath: string) => Promise<void>
    copyFilesToClipboard: (
      filePaths: string[],
      mode?: 'file' | 'image' | 'light_image'
    ) => Promise<{ ok: boolean; error?: string; width?: number; height?: number }>
    startDragOut: (filePaths: string[], thumbPath?: string | null) => void
    checkFfmpeg: () => Promise<FfmpegStatus>
    getPathForFile: (file: File) => string
    getAppInfo: () => Promise<AppInfo>
    windowMinimize: () => Promise<void>
    windowToggleMaximize: () => Promise<boolean>
    windowClose: () => Promise<void>
    windowIsMaximized: () => Promise<boolean>
  }
  quickSearch: {
    hide: () => Promise<void>
    openAssetInMain: (assetId: number) => Promise<void>
    getShortcutStatus: () => Promise<{ registered: boolean; shortcut: string; error: string | null }>
  }
  updater: {
    getState: () => Promise<UpdateState>
    check: (opts?: { silent?: boolean }) => Promise<UpdateState>
    download: (kind?: 'installer' | 'portable') => Promise<UpdateState>
    cancelDownload: () => Promise<UpdateState>
    install: () => Promise<UpdateInstallResult>
    openReleasesPage: () => Promise<void>
  }
  clipboard: {
    inspect: (targetGroupId?: number | null) => Promise<ClipboardInspectResult>
    inspectPaths: (paths: string[], targetGroupId?: number | null) => Promise<ClipboardInspectResult>
    commitImport: (opts: {
      targetGroupId?: number | null
      filePaths?: string[]
      resolutions?: Record<string, ConflictResolution>
    }) => Promise<ClipboardImportResult>
    getStats: () => Promise<ClipboardStats>
    pickAndMoveDir: () => Promise<MoveThumbCacheResult | null>
    resetDir: () => Promise<MoveThumbCacheResult | null>
  }
  eagle: {
    pickLibrary: () => Promise<EagleInspectResult | null>
    pickTargetDir: () => Promise<string | null>
    migrate: (opts: { eagleDir: string; targetDir: string; deleteOriginals: boolean }) => Promise<EagleMigrationResult>
  }
  webClipper: {
    getStatus: () => Promise<WebClipperStatus>
    restart: () => Promise<WebClipperStatus>
    openExtensionFolder: () => Promise<{ ok: boolean; path: string }>
  }
  pinRef: {
    open: (assetId: number) => Promise<{ ok: boolean; error?: string }>
    setOpacity: (opacity: number) => Promise<void>
    setAlwaysOnTop: (flag: boolean) => Promise<boolean>
    beginDrag: () => void
    updateDrag: () => void
    endDrag: () => void
  }
  events: {
    onScanProgress: (cb: (progress: ScanProgress) => void) => () => void
    onThumbReady: (
      cb: (payload: {
        assetId: number
        thumbPath: string
        width?: number | null
        height?: number | null
        dominantColors?: string[]
      }) => void
    ) => () => void
    onThumbProgress: (cb: (progress: ThumbProgress) => void) => () => void
    onAssetsChanged: (cb: () => void) => () => void
    onEagleProgress: (cb: (progress: EagleMigrationProgress) => void) => () => void
    onUpdateState: (cb: (state: UpdateState) => void) => () => void
    onFocusAsset: (cb: (assetId: number) => void) => () => void
    onDragOutEnded: (cb: () => void) => () => void
    onQuickSearchOpened: (cb: () => void) => () => void
    onWindowMaximized: (cb: (maximized: boolean) => void) => () => void
    onWebClipperImported: (cb: (info: { count: number; label: string; duplicate?: boolean }) => void) => () => void
    onTrashProgress: (cb: (progress: TrashProgress) => void) => () => void
    onGroupExportProgress: (cb: (progress: GroupExportProgress) => void) => () => void
  }
}
