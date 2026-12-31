import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { XiyunApi } from '@shared/types'

const api: XiyunApi = {
  sources: {
    list: () => ipcRenderer.invoke('sources:list'),
    pickAndAdd: () => ipcRenderer.invoke('sources:pickAndAdd'),
    addPath: (dirPath, alias) => ipcRenderer.invoke('sources:addPath', dirPath, alias),
    remove: (id, opts) => ipcRenderer.invoke('sources:remove', id, opts),
    update: (id, patch) => ipcRenderer.invoke('sources:update', id, patch),
    scan: (id) => ipcRenderer.invoke('sources:scan', id),
    convertToGroups: (id) => ipcRenderer.invoke('sources:convertToGroups', id)
  },
  assets: {
    query: (filter) => ipcRenderer.invoke('assets:query', filter),
    getStats: () => ipcRenderer.invoke('assets:getStats'),
    getById: (id) => ipcRenderer.invoke('assets:getById', id),
    updateNote: (id, note) => ipcRenderer.invoke('assets:updateNote', id, note),
    batchAppendNote: (ids, text) => ipcRenderer.invoke('assets:batchAppendNote', ids, text),
    clearNotes: (ids) => ipcRenderer.invoke('assets:clearNotes', ids),
    setStatus: (ids, status) => ipcRenderer.invoke('assets:setStatus', ids, status),
    restoreAllHidden: () => ipcRenderer.invoke('assets:restoreAllHidden'),
    setFavorite: (ids, isFavorite) => ipcRenderer.invoke('assets:setFavorite', ids, isFavorite),
    moveToTrash: (ids) => ipcRenderer.invoke('assets:moveToTrash', ids),
    readTextContent: (id) => ipcRenderer.invoke('assets:readTextContent', id),
    removeMissing: (ids) => ipcRenderer.invoke('assets:removeMissing', ids),
    findDuplicates: () => ipcRenderer.invoke('assets:findDuplicates'),
    mergeDuplicates: (keepId, removeIds, moveToTrash) =>
      ipcRenderer.invoke('assets:mergeDuplicates', keepId, removeIds, moveToTrash),
    backfillColors: () => ipcRenderer.invoke('assets:backfillColors'),
    parseCad: (id) => ipcRenderer.invoke('assets:parseCad', id),
    saveRenderedThumb: (id, pngDataUrl, extraMetaPatch) =>
      ipcRenderer.invoke('assets:saveRenderedThumb', id, pngDataUrl, extraMetaPatch),
    getMissingModelThumbs: () => ipcRenderer.invoke('assets:getMissingModelThumbs'),
    getMissingPdfThumbs: () => ipcRenderer.invoke('assets:getMissingPdfThumbs'),
    readOfficeContent: (id) => ipcRenderer.invoke('assets:readOfficeContent', id),
    listArchiveEntries: (id) => ipcRenderer.invoke('assets:listArchiveEntries', id),
    inspectImageMeta: (id) => ipcRenderer.invoke('assets:inspectImageMeta', id),
    readRawAiWorkflow: (id) => ipcRenderer.invoke('assets:readRawAiWorkflow', id),
    convertImages: (opts) => ipcRenderer.invoke('assets:convertImages', opts),
    resizeImages: (opts) => ipcRenderer.invoke('assets:resizeImages', opts),
    rotateImageSave: (opts) => ipcRenderer.invoke('assets:rotateImageSave', opts),
    cropImage: (opts) => ipcRenderer.invoke('assets:cropImage', opts),
    saveCollageImage: (req) => ipcRenderer.invoke('assets:saveCollageImage', req),
    batchRename: (items) => ipcRenderer.invoke('assets:batchRename', items),
    pickConvertOutputDir: () => ipcRenderer.invoke('assets:pickConvertOutputDir'),
    markViewed: (ids) => ipcRenderer.invoke('assets:markViewed', ids),
    clearRecentlyViewed: () => ipcRenderer.invoke('assets:clearRecentlyViewed'),
    saveVideoFrameAsImage: (assetId, pngDataUrl, timeSec) =>
      ipcRenderer.invoke('assets:saveVideoFrameAsImage', assetId, pngDataUrl, timeSec),
    exportVideoClip: (opts) => ipcRenderer.invoke('assets:exportVideoClip', opts),
    pickVideoExportPath: (opts) => ipcRenderer.invoke('assets:pickVideoExportPath', opts),
    inspectVideoAudio: (id) => ipcRenderer.invoke('assets:inspectVideoAudio', id),
    exportVideoAudio: (opts) => ipcRenderer.invoke('assets:exportVideoAudio', opts),
    pickVideoAudioExportPath: (opts) => ipcRenderer.invoke('assets:pickVideoAudioExportPath', opts)
  },
  groups: {
    listTree: () => ipcRenderer.invoke('groups:listTree'),
    create: (data) => ipcRenderer.invoke('groups:create', data),
    update: (id, patch) => ipcRenderer.invoke('groups:update', id, patch),
    reorder: (id, targetParentId, orderedSiblingIds) =>
      ipcRenderer.invoke('groups:reorder', id, targetParentId, orderedSiblingIds),
    delete: (id) => ipcRenderer.invoke('groups:delete', id),
    assignAssets: (assetIds, groupIds, opts) => ipcRenderer.invoke('groups:assignAssets', assetIds, groupIds, opts),
    unassignAssets: (assetIds, groupIds) => ipcRenderer.invoke('groups:unassignAssets', assetIds, groupIds),
    pickPhysicalBaseDir: () => ipcRenderer.invoke('groups:pickPhysicalBaseDir'),
    convertToPhysical: (opts) => ipcRenderer.invoke('groups:convertToPhysical', opts),
    getPreviewThumbs: (groupIds, limitPerGroup) =>
      ipcRenderer.invoke('groups:getPreviewThumbs', groupIds, limitPerGroup),
    pickExportTarget: (opts) => ipcRenderer.invoke('groups:pickExportTarget', opts),
    exportAssets: (opts) => ipcRenderer.invoke('groups:exportAssets', opts)
  },
  settings: {
    getAll: () => ipcRenderer.invoke('settings:getAll'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    getCacheStats: () => ipcRenderer.invoke('settings:getCacheStats'),
    clearThumbCache: () => ipcRenderer.invoke('settings:clearThumbCache'),
    rebuildMissingThumbs: () => ipcRenderer.invoke('settings:rebuildMissingThumbs'),
    pickAndMoveThumbCacheDir: () => ipcRenderer.invoke('settings:pickAndMoveThumbCacheDir'),
    resetThumbCacheDir: () => ipcRenderer.invoke('settings:resetThumbCacheDir'),
    exportDbBackup: () => ipcRenderer.invoke('settings:exportDbBackup'),
    pickFfmpegPath: () => ipcRenderer.invoke('settings:pickFfmpegPath'),
    pickCustomBgImage: () => ipcRenderer.invoke('settings:pickCustomBgImage')
  },
  system: {
    revealInExplorer: (filePath) => ipcRenderer.invoke('system:revealInExplorer', filePath),
    openExternal: (filePath) => ipcRenderer.invoke('system:openExternal', filePath),
    openExternalUrl: (url) => ipcRenderer.invoke('system:openExternalUrl', url),
    copyPath: (filePath) => ipcRenderer.invoke('system:copyPath', filePath),
    copyFilesToClipboard: (filePaths, mode) =>
      ipcRenderer.invoke('system:copyFilesToClipboard', filePaths, mode),
    startDragOut: (filePaths, thumbPath) => ipcRenderer.send('system:startDragOut', filePaths, thumbPath),
    checkFfmpeg: () => ipcRenderer.invoke('system:checkFfmpeg'),
    getPathForFile: (file) => webUtils.getPathForFile(file),
    getAppInfo: () => ipcRenderer.invoke('system:getAppInfo'),
    windowMinimize: () => ipcRenderer.invoke('system:windowMinimize'),
    windowToggleMaximize: () => ipcRenderer.invoke('system:windowToggleMaximize'),
    windowClose: () => ipcRenderer.invoke('system:windowClose'),
    windowIsMaximized: () => ipcRenderer.invoke('system:windowIsMaximized')
  },
  quickSearch: {
    hide: () => ipcRenderer.invoke('quickSearch:hide'),
    openAssetInMain: (assetId) => ipcRenderer.invoke('quickSearch:openAssetInMain', assetId),
    getShortcutStatus: () => ipcRenderer.invoke('quickSearch:getShortcutStatus')
  },
  updater: {
    getState: () => ipcRenderer.invoke('updater:getState'),
    check: (opts) => ipcRenderer.invoke('updater:check', opts),
    download: (kind) => ipcRenderer.invoke('updater:download', kind),
    cancelDownload: () => ipcRenderer.invoke('updater:cancelDownload'),
    install: () => ipcRenderer.invoke('updater:install'),
    openReleasesPage: () => ipcRenderer.invoke('updater:openReleasesPage')
  },
  clipboard: {
    inspect: (targetGroupId) => ipcRenderer.invoke('clipboard:inspect', targetGroupId),
    inspectPaths: (paths, targetGroupId) => ipcRenderer.invoke('clipboard:inspectPaths', paths, targetGroupId),
    commitImport: (opts) => ipcRenderer.invoke('clipboard:commitImport', opts),
    getStats: () => ipcRenderer.invoke('clipboard:getStats'),
    pickAndMoveDir: () => ipcRenderer.invoke('clipboard:pickAndMoveDir'),
    resetDir: () => ipcRenderer.invoke('clipboard:resetDir')
  },
  eagle: {
    pickLibrary: () => ipcRenderer.invoke('eagle:pickLibrary'),
    pickTargetDir: () => ipcRenderer.invoke('eagle:pickTargetDir'),
    migrate: (opts) => ipcRenderer.invoke('eagle:migrate', opts)
  },
  webClipper: {
    getStatus: () => ipcRenderer.invoke('webClipper:getStatus'),
    restart: () => ipcRenderer.invoke('webClipper:restart'),
    openExtensionFolder: () => ipcRenderer.invoke('webClipper:openExtensionFolder')
  },
  pinRef: {
    open: (assetId) => ipcRenderer.invoke('pinRef:open', assetId),
    setOpacity: (opacity) => ipcRenderer.invoke('pinRef:setOpacity', opacity),
    setAlwaysOnTop: (flag) => ipcRenderer.invoke('pinRef:setAlwaysOnTop', flag),
    beginDrag: () => ipcRenderer.send('pinRef:beginDrag'),
    updateDrag: () => ipcRenderer.send('pinRef:updateDrag'),
    endDrag: () => ipcRenderer.send('pinRef:endDrag')
  },
  events: {
    onScanProgress: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]) => cb(progress)
      ipcRenderer.on('event:scan-progress', listener)
      return () => ipcRenderer.removeListener('event:scan-progress', listener)
    },
    onThumbReady: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload)
      ipcRenderer.on('event:thumb-ready', listener)
      return () => ipcRenderer.removeListener('event:thumb-ready', listener)
    },
    onThumbProgress: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]) => cb(progress)
      ipcRenderer.on('event:thumb-progress', listener)
      return () => ipcRenderer.removeListener('event:thumb-progress', listener)
    },
    onAssetsChanged: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('event:assets-changed', listener)
      return () => ipcRenderer.removeListener('event:assets-changed', listener)
    },
    onEagleProgress: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]) => cb(progress)
      ipcRenderer.on('event:eagle-progress', listener)
      return () => ipcRenderer.removeListener('event:eagle-progress', listener)
    },
    onUpdateState: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, state: Parameters<typeof cb>[0]) => cb(state)
      ipcRenderer.on('event:update-state', listener)
      return () => ipcRenderer.removeListener('event:update-state', listener)
    },
    onFocusAsset: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, assetId: number) => cb(assetId)
      ipcRenderer.on('event:focus-asset', listener)
      return () => ipcRenderer.removeListener('event:focus-asset', listener)
    },
    onDragOutEnded: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('event:drag-out-ended', listener)
      return () => ipcRenderer.removeListener('event:drag-out-ended', listener)
    },
    onQuickSearchOpened: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('event:quicksearch-opened', listener)
      return () => ipcRenderer.removeListener('event:quicksearch-opened', listener)
    },
    onWindowMaximized: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, maximized: boolean) => cb(Boolean(maximized))
      ipcRenderer.on('event:window-maximized', listener)
      return () => ipcRenderer.removeListener('event:window-maximized', listener)
    },
    onWebClipperImported: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, info: { count: number; label: string; duplicate?: boolean }) =>
        cb(info)
      ipcRenderer.on('event:webclipper-imported', listener)
      return () => ipcRenderer.removeListener('event:webclipper-imported', listener)
    },
    onTrashProgress: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]) => cb(progress)
      ipcRenderer.on('event:trash-progress', listener)
      return () => ipcRenderer.removeListener('event:trash-progress', listener)
    },
    onGroupExportProgress: (cb) => {
      const listener = (_e: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]) => cb(progress)
      ipcRenderer.on('event:group-export-progress', listener)
      return () => ipcRenderer.removeListener('event:group-export-progress', listener)
    }
  }
}

const isTrustedRendererOrigin =
  typeof window !== 'undefined' &&
  (window.location.protocol === 'file:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1')

if (isTrustedRendererOrigin) {
  contextBridge.exposeInMainWorld('api', api)
}
