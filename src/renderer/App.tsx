import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FolderDown, Trash2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { TitleBar } from './components/TitleBar'
import { LeftSidebar } from './components/LeftSidebar'
import { TopToolbar } from './components/TopToolbar'
import { AssetCanvas } from './components/AssetCanvas'
import { MultiSelectFloatingBar } from './components/MultiSelectFloatingBar'
import { RightInspector } from './components/RightInspector'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ClipboardSourceRemoveDialog } from './components/ClipboardSourceRemoveDialog'
import { StructuredGroupNoticeDialog } from './components/StructuredGroupNoticeDialog'
import { GroupDragDropDialog } from './components/GroupDragDropDialog'
import { ImportConflictDialog } from './components/ImportConflictDialog'
import { useLibraryStore } from './store/useLibraryStore'
import { flattenGroupTree, getCustomBgMediaUrl } from './utils/mediaUrl'
import { formatFileSize } from '@shared/mediaTypes'
import type { ClipboardInspectResult, ConflictResolution } from '@shared/types'

const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
)
const InlinePreview = React.lazy(() =>
  import('./components/InlinePreview').then((m) => ({ default: m.InlinePreview }))
)
const CompareView = React.lazy(() =>
  import('./components/CompareView').then((m) => ({ default: m.CompareView }))
)
const VideoCompareView = React.lazy(() =>
  import('./components/VideoCompareView').then((m) => ({ default: m.VideoCompareView }))
)
const ImageConvertModal = React.lazy(() =>
  import('./components/ImageConvertModal').then((m) => ({ default: m.ImageConvertModal }))
)
const ImageResizeModal = React.lazy(() =>
  import('./components/ImageResizeModal').then((m) => ({ default: m.ImageResizeModal }))
)
const BatchRenameModal = React.lazy(() =>
  import('./components/BatchRenameModal').then((m) => ({ default: m.BatchRenameModal }))
)
const ImageCropModal = React.lazy(() =>
  import('./components/ImageCropModal').then((m) => ({ default: m.ImageCropModal }))
)
const CollageModal = React.lazy(() =>
  import('./components/CollageModal').then((m) => ({ default: m.CollageModal }))
)
const GroupExportModal = React.lazy(() =>
  import('./components/GroupExportModal').then((m) => ({ default: m.GroupExportModal }))
)
const VideoClipModal = React.lazy(() =>
  import('./components/VideoClipModal').then((m) => ({ default: m.VideoClipModal }))
)
const VideoAudioModal = React.lazy(() =>
  import('./components/VideoAudioModal').then((m) => ({ default: m.VideoAudioModal }))
)
const DuplicateFinderModal = React.lazy(() =>
  import('./components/DuplicateFinderModal').then((m) => ({ default: m.DuplicateFinderModal }))
)
const UpdateModal = React.lazy(() =>
  import('./components/UpdateModal').then((m) => ({ default: m.UpdateModal }))
)
const WhatsNewModal = React.lazy(() =>
  import('./components/UpdateModal').then((m) => ({ default: m.WhatsNewModal }))
)

const LEFT_WIDTH_KEY = 'pv_left_width'
const RIGHT_WIDTH_KEY = 'pv_right_width'

function readStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return fallback
    return Math.min(max, Math.max(min, Math.round(parsed)))
  } catch {
    return fallback
  }
}

let modelThumbProgressSubscribed = false
async function enqueueMissing3DThumbsLazily(): Promise<void> {
  const missing = await window.api.assets.getMissingModelThumbs()
  if (missing.length === 0) return
  // Only load Three.js bundle into memory when there are actually 3D models lacking thumbnails
  const { modelThumbQueue } = await import('./utils/model3d')
  if (!modelThumbProgressSubscribed) {
    modelThumbProgressSubscribed = true
    modelThumbQueue.onProgress((p) => {
      useLibraryStore.getState().setModelThumbProgress(p)
    })
  }
  modelThumbQueue.enqueueMany(missing)
}

async function enqueueMissingPdfThumbsLazily(): Promise<void> {
  const missing = await window.api.assets.getMissingPdfThumbs()
  if (missing.length === 0) return
  const { pdfThumbQueue } = await import('./utils/pdfThumb')
  pdfThumbQueue.enqueueMany(missing)
}

export const App: React.FC = () => {
  const {
    init,
    refreshAll,
    setScanProgress,
    setThumbProgress,
    setTrashProgress,
    trashProgress,
    setUpdateState,
    focusAssetById,
    patchThumbsReadyBatch,
    leftPanelOpen,
    rightPanelOpen,
    previewAssetId,
    compareAssetIds,
    compareMediaType,
    settingsOpen,
    duplicatesOpen,
    updateModalOpen,
    whatsNewOpen,
    hasConvertAssets,
    hasResizeAssets,
    hasRenameAssets,
    hasCropAsset,
    hasCollageAssets,
    hasExportGroup,
    hasVideoClipModal,
    hasVideoAudioModal,
    backdropStyle,
    backdropMotion,
    customBgPath,
    customBgOpacity,
    customBgBlur,
    groupId,
    groups,
    syncStructuredGroupsToDisk,
    toast,
    showToast
  } = useLibraryStore(
    useShallow((s) => ({
      init: s.init,
      refreshAll: s.refreshAll,
      setScanProgress: s.setScanProgress,
      setThumbProgress: s.setThumbProgress,
      setTrashProgress: s.setTrashProgress,
      trashProgress: s.trashProgress,
      setUpdateState: s.setUpdateState,
      focusAssetById: s.focusAssetById,
      patchThumbsReadyBatch: s.patchThumbsReadyBatch,
      leftPanelOpen: s.leftPanelOpen,
      rightPanelOpen: s.rightPanelOpen,
      previewAssetId: s.previewAssetId,
      compareAssetIds: s.compareAssetIds,
      compareMediaType:
        s.compareAssetIds.length >= 2
          ? (s.assetById.get(s.compareAssetIds[0])?.mediaType ?? null)
          : null,
      settingsOpen: s.settingsOpen,
      duplicatesOpen: s.duplicatesOpen,
      updateModalOpen: s.updateModalOpen,
      whatsNewOpen: s.whatsNewOpen,
      hasConvertAssets: s.convertAssetIds.length > 0,
      hasResizeAssets: s.resizeAssetIds.length > 0,
      hasRenameAssets: s.renameAssetIds.length > 0,
      hasCropAsset: s.cropAssetId != null,
      hasCollageAssets: s.collageAssetIds.length > 0,
      hasExportGroup: s.exportGroupNode != null,
      hasVideoClipModal: s.videoClipModal != null,
      hasVideoAudioModal: s.videoAudioModal != null,
      backdropStyle: s.settings.backdropStyle,
      backdropMotion: s.settings.backdropMotion,
      customBgPath: s.settings.customBgPath,
      customBgOpacity: s.settings.customBgOpacity,
      customBgBlur: s.settings.customBgBlur,
      groupId: s.groupId,
      groups: s.groups,
      syncStructuredGroupsToDisk: s.settings.syncStructuredGroupsToDisk,
      toast: s.toast,
      showToast: s.showToast
    }))
  )

  const [leftWidth, setLeftWidth] = useState(() => readStoredWidth(LEFT_WIDTH_KEY, 268, 210, 400))
  const [rightWidth, setRightWidth] = useState(() => readStoredWidth(RIGHT_WIDTH_KEY, 330, 280, 480))
  const [externalDragOver, setExternalDragOver] = useState(false)
  const [customBgError, setCustomBgError] = useState(false)
  const dragDepthRef = useRef(0)
  const importingRef = useRef(false)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  const leftWidthRef = useRef(leftWidth)
  const rightWidthRef = useRef(rightWidth)
  leftWidthRef.current = leftWidth
  rightWidthRef.current = rightWidth

  const activeGroupInfo = useMemo(() => {
    if (groupId == null) return null
    const flat = flattenGroupTree(groups)
    const found = flat.find((g) => g.id === groupId)
    if (!found) return null
    const isPhysicalSync = Boolean(
      found.linkedDirPath &&
        (found.groupKind === 'custom_physical' ||
          (found.groupKind === 'structured' && syncStructuredGroupsToDisk))
    )
    return {
      fullPath: found.fullPath,
      linkedDirPath: found.linkedDirPath || null,
      isPhysicalSync
    }
  }, [groupId, groups, syncStructuredGroupsToDisk])

  /**
   * Unified import pipeline shared by BOTH external Drag-and-Drop AND Ctrl+V Clipboard paste:
   * 1. Batch count/size threshold warning dialog
   * 2. Side-by-side thumbnail conflict resolution dialog (Replace / Skip / Keep Both)
   * 3. Commit import into active group (or ungrouped when no group is selected)
   */
  const executeImportFlow = useCallback(async (info: ClipboardInspectResult, sourceLabel: string) => {
    if (!info.hasContent) {
      useLibraryStore.getState().showToast(info.reason || `${sourceLabel}中没有可导入的文件`, 'info')
      return
    }

    const { clipboardMaxFiles, clipboardMaxSizeMB } = useLibraryStore.getState().settings
    const exceedsCount = clipboardMaxFiles > 0 && info.fileCount > clipboardMaxFiles
    const exceedsSize = clipboardMaxSizeMB > 0 && info.totalBytes > clipboardMaxSizeMB * 1024 * 1024

    if (exceedsCount || exceedsSize) {
      let message = ''
      if (exceedsCount && exceedsSize) {
        message = `本次将导入 ${info.fileCount} 个文件（共 ${formatFileSize(info.totalBytes)}），超过了设置的提醒上限（${clipboardMaxFiles} 个 / ${clipboardMaxSizeMB} MB），确定全部导入吗？`
      } else if (exceedsCount) {
        message = `本次将导入 ${info.fileCount} 个文件（共 ${formatFileSize(info.totalBytes)}），超过了 ${clipboardMaxFiles} 个的提醒上限，确定全部导入吗？`
      } else {
        message = `本次将导入 ${info.fileCount} 个文件（共 ${formatFileSize(info.totalBytes)}），超过了 ${clipboardMaxSizeMB} MB 的提醒上限，确定全部导入吗？`
      }

      const ok = await useLibraryStore.getState().confirm({
        title: '批量导入确认',
        message,
        detail: '可在「设置 → 操作与交互」中调整单次导入的数量或大小提醒上限。',
        confirmText: '确定导入',
        variant: 'warning'
      })
      if (!ok) return
    }

    // Check filename conflicts and present side-by-side thumbnail comparison dialog
    let resolutions: Record<string, ConflictResolution> | undefined
    if (info.conflicts && info.conflicts.length > 0) {
      const userChoice = await useLibraryStore.getState().resolveImportConflicts(info.conflicts)
      if (userChoice === null) {
        useLibraryStore.getState().showToast('已取消本次导入')
        return
      }
      resolutions = userChoice
    }

    const targetGroupId = useLibraryStore.getState().groupId
    const res = await window.api.clipboard.commitImport({
      targetGroupId,
      filePaths: info.filePaths,
      resolutions
    })

    if (res.ok) {
      await useLibraryStore.getState().refreshAll()
      if (res.assets.length > 0) {
        useLibraryStore.getState().setSelectedIds(res.assets.map((a) => a.id))
      }

      const summaryParts: string[] = []
      if (res.importedCount > 0) summaryParts.push(`新增 ${res.importedCount} 个`)
      if (res.replacedCount > 0) summaryParts.push(`替换 ${res.replacedCount} 个`)
      if (res.skippedCount > 0) summaryParts.push(`跳过 ${res.skippedCount} 个`)

      const groupHint = targetGroupId != null ? '（已归入当前分组）' : '（已放入未分类）'
      if (summaryParts.length > 0) {
        useLibraryStore
          .getState()
          .showToast(`${sourceLabel}导入完成：${summaryParts.join('，')}${res.assets.length > 0 ? groupHint : ''}`, 'success')
      } else {
        useLibraryStore.getState().showToast('未导入任何文件', 'info')
      }
    } else {
      useLibraryStore.getState().showToast(res.reason || `${sourceLabel}导入失败`, 'error')
    }
  }, [])

  useEffect(() => {
    init().then(() => {
      // Kick off low-priority background 3D model thumbnail generation only if needed (lazy loads Three.js)
      setTimeout(() => {
        enqueueMissing3DThumbsLazily().catch(() => undefined)
      }, 600)
      setTimeout(() => {
        enqueueMissingPdfThumbsLazily().catch(() => undefined)
      }, 950)
    })

    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    let modelThumbTimer: ReturnType<typeof setTimeout> | null = null
    let thumbBatchTimer: ReturnType<typeof setTimeout> | null = null
    const pendingThumbs = new Map<
      number,
      {
        assetId: number
        thumbPath: string
        width?: number | null
        height?: number | null
        dominantColors?: string[]
      }
    >()

    const flushThumbBatch = () => {
      thumbBatchTimer = null
      if (pendingThumbs.size === 0) return
      const batch = Array.from(pendingThumbs.values())
      pendingThumbs.clear()
      patchThumbsReadyBatch(batch)
    }

    const scheduleModelThumbs = () => {
      if (modelThumbTimer) clearTimeout(modelThumbTimer)
      modelThumbTimer = setTimeout(() => {
        enqueueMissing3DThumbsLazily().catch(() => undefined)
        enqueueMissingPdfThumbsLazily().catch(() => undefined)
      }, 800)
    }
    const scheduleRefresh = (fromEvent = false) => {
      if (refreshTimer) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => {
        refreshAll(fromEvent ? { fromEvent: true } : undefined)
        scheduleModelThumbs()
      }, 220)
    }

    const unsubProgress = window.api.events.onScanProgress((progress) => {
      const prevRunning = useLibraryStore.getState().scanProgress.running
      setScanProgress(progress)
      if (prevRunning && !progress.running) {
        const parts: string[] = []
        if (progress.added > 0) parts.push(`新增 ${progress.added}`)
        if (progress.updated > 0) parts.push(`更新 ${progress.updated}`)
        if (progress.relinked > 0) parts.push(`找回 ${progress.relinked}`)
        if (progress.missing > 0) parts.push(`离线/失效 ${progress.missing}`)
        showToast(parts.length > 0 ? `扫描完成：${parts.join('，')}` : '扫描完成，暂无变更', 'success')
        scheduleRefresh()
      }
    })

    const unsubThumb = window.api.events.onThumbReady((payload) => {
      pendingThumbs.set(payload.assetId, payload)
      if (!thumbBatchTimer) {
        thumbBatchTimer = setTimeout(flushThumbBatch, 140)
      }
    })

    const unsubThumbProgress = window.api.events.onThumbProgress((progress) => {
      setThumbProgress(progress)
    })

    const unsubFocusAsset = window.api.events.onFocusAsset((assetId) => {
      focusAssetById(assetId).catch(() => undefined)
    })

    const unsubDragOutEnded = window.api.events.onDragOutEnded(() => {
      useLibraryStore.getState().setInternalDragAssetIds([])
      dragDepthRef.current = 0
      setExternalDragOver(false)
    })

    const unsubChanged = window.api.events.onAssetsChanged(() => {
      scheduleRefresh(true)
    })

    const unsubWebClipper = window.api.events.onWebClipperImported((info) => {
      if (info.duplicate) {
        showToast(`浏览器插件素材已存在，已同步：${info.label}`, 'info')
      } else {
        showToast(`浏览器插件已采集：${info.label}`, 'success')
      }
      scheduleRefresh()
    })

    const unsubTrashProgress = window.api.events.onTrashProgress((progress) => {
      setTrashProgress(progress)
    })

    let notifiedVersion: string | null = null
    const unsubUpdate = window.api.events.onUpdateState((nextState) => {
      setUpdateState(nextState)
      if (
        nextState.silent &&
        (nextState.status === 'available' || nextState.status === 'downloaded') &&
        nextState.release &&
        notifiedVersion !== nextState.release.version
      ) {
        notifiedVersion = nextState.release.version
        showToast(`发现新版本 v${nextState.release.version}，可点击左上角「有更新」按钮查看详情`, 'info')
      }
    })

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer)
      if (modelThumbTimer) clearTimeout(modelThumbTimer)
      if (thumbBatchTimer) clearTimeout(thumbBatchTimer)
      unsubProgress()
      unsubThumb()
      unsubThumbProgress()
      unsubFocusAsset()
      unsubDragOutEnded()
      unsubChanged()
      unsubWebClipper()
      unsubTrashProgress()
      unsubUpdate()
    }
  }, [])

  // Global keyboard shortcuts (including Ctrl+V clipboard multi-file/image import)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const state = useLibraryStore.getState()
      const hasBlockingOverlay =
        state.confirmDialog != null ||
        state.clipboardRemoveDialog != null ||
        state.structuredGroupNoticeDialog != null ||
        state.groupDragDropDialog != null ||
        state.importConflictDialog != null ||
        state.convertAssetIds.length > 0 ||
        state.resizeAssetIds.length > 0 ||
        state.renameAssetIds.length > 0 ||
        state.cropAssetId != null ||
        state.collageAssetIds.length > 0 ||
        state.updateModalOpen ||
        state.whatsNewOpen

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        if (
          !hasBlockingOverlay &&
          !state.settingsOpen &&
          state.previewAssetId == null &&
          state.compareAssetIds.length === 0 &&
          !state.duplicatesOpen
        ) {
          e.preventDefault()
          window.dispatchEvent(new Event('pv:focus-search'))
        }
        return
      }

      const tag = (e.target as HTMLElement)?.tagName
      const isEditing = tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable
      if (isEditing) return

      if (hasBlockingOverlay) return
      if (state.settingsOpen) {
        if (e.key === 'Escape') {
          if (state.settingsBusy) {
            state.showToast('正在执行迁移任务，请等待完成后再关闭', 'info')
          } else {
            state.closeSettings()
          }
        }
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (!document.hasFocus() || importingRef.current) return
        e.preventDefault()
        importingRef.current = true
        const activeGroupId = state.groupId
        ;(async () => {
          try {
            const info = await window.api.clipboard.inspect(activeGroupId)
            await executeImportFlow(info, '剪贴板')
          } catch {
            useLibraryStore.getState().showToast('读取剪贴板内容失败', 'error')
          } finally {
            importingRef.current = false
          }
        })()
        return
      }

      if (state.previewAssetId != null || state.compareAssetIds.length > 0 || state.duplicatesOpen) return

      // Ctrl + C: Copy selected asset file(s) directly to Windows system clipboard (paste into WeChat / Explorer / Blender / CAD / PS)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && state.selectedIds.length > 0) {
        const selText = window.getSelection()?.toString()
        if (selText && selText.length > 0) return
        e.preventDefault()
        const paths = state.selectedIds
          .map((id) => state.assetById.get(id)?.filePath)
          .filter((p): p is string => Boolean(p))
        if (paths.length > 0) {
          window.api.system
            .copyFilesToClipboard(paths, 'file')
            .then((res) => {
              state.showToast(
                res.ok ? `已复制 ${paths.length} 个文件到剪贴板` : res.error || '复制文件失败',
                res.ok ? 'success' : 'error'
              )
            })
            .catch(() => undefined)
        }
        return
      }

      if (e.key === 'F2' && state.selectedIds.length > 0) {
        e.preventDefault()
        state.openBatchRename(state.selectedIds)
      } else if ((e.code === 'Space' || e.key === 'Enter') && state.selectedIds.length === 1) {
        e.preventDefault()
        state.setPreviewAssetId(state.selectedIds[0])
      } else if (e.key === 'Delete' && state.selectedIds.length > 0) {
        e.preventDefault()
        const ids = [...state.selectedIds]
        ;(async () => {
          const ok = await state.confirm({
            title: ids.length > 1 ? `移至回收站（${ids.length} 项）` : '移至回收站',
            message:
              ids.length > 1
                ? `确定将选中的 ${ids.length} 个文件移至系统回收站吗？`
                : '确定将选中的文件移至系统回收站吗？',
            detail: '硬盘上的原文件将被移至系统回收站，可随时从回收站还原。',
            confirmText: '移至回收站',
            variant: 'danger'
          })
          if (!ok) return
          try {
            const res = await window.api.assets.moveToTrash(ids)
            useLibraryStore.getState().showToast(`已将 ${res.trashed} 项移至回收站`)
            await useLibraryStore.getState().refreshAll()
          } catch {
            useLibraryStore.getState().showToast('移至回收站失败，请重试', 'error')
          }
        })()
      } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && state.selectedIds.length > 0) {
        e.preventDefault()
        state.toggleFavorite(state.selectedIds)
      } else if (
        e.key.toLowerCase() === 'c' &&
        !e.ctrlKey &&
        !e.metaKey &&
        state.selectedIds.length >= 2 &&
        state.selectedIds.length <= 16
      ) {
        const selected = state.selectedIds
          .map((id) => state.assetById.get(id))
          .filter((a): a is NonNullable<typeof a> => Boolean(a))
        if (selected.length >= 2 && selected.length <= 16) {
          const allImages = selected.every((a) => a.mediaType === 'image')
          const allVideos = selected.every((a) => a.mediaType === 'video')
          if (allImages || allVideos) {
            e.preventDefault()
            state.openCompare(selected.map((a) => a.id))
          }
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        state.selectAll()
      } else if (e.key === 'Escape' && state.selectedIds.length > 0) {
        state.clearSelection()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [executeImportFlow])

  // External OS File Drag-and-Drop onto window (ignore when internal native Drag-Out is active!)
  const isExternalFileDrag = (e: React.DragEvent): boolean => {
    if (useLibraryStore.getState().internalDragAssetIds.length > 0) return false
    const types = Array.from(e.dataTransfer.types || [])
    return (
      types.includes('Files') &&
      !types.includes('application/x-xiyun-assets') &&
      !types.includes('application/x-xiyun-group')
    )
  }

  const handleWindowDragEnter = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return
    e.preventDefault()
    dragDepthRef.current++
    setExternalDragOver(true)
  }

  const handleWindowDragOver = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  const handleWindowDragLeave = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setExternalDragOver(false)
    }
  }

  const handleWindowDrop = async (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return
    e.preventDefault()
    dragDepthRef.current = 0
    setExternalDragOver(false)

    if (importingRef.current) return
    const files = Array.from(e.dataTransfer.files || [])
    const paths = files
      .map((f) => {
        try {
          return window.api.system.getPathForFile(f)
        } catch {
          return ''
        }
      })
      .filter((p) => p && p.length > 0)

    if (paths.length === 0) return

    importingRef.current = true
    try {
      const activeGroupId = useLibraryStore.getState().groupId
      const info = await window.api.clipboard.inspectPaths(paths, activeGroupId)
      await executeImportFlow(info, '拖放')
    } catch {
      useLibraryStore.getState().showToast('拖放导入文件失败', 'error')
    } finally {
      importingRef.current = false
    }
  }

  // Docked left & right sidebar drag resizing (listeners bound only during active drag + rAF throttled)
  const startResize = useCallback((side: 'left' | 'right') => {
    resizeCleanupRef.current?.()
    document.body.style.cursor = 'col-resize'
    let rafId: number | null = null
    let latestClientX = 0

    const applyMove = () => {
      rafId = null
      if (side === 'left') {
        const next = Math.min(400, Math.max(210, Math.round(latestClientX)))
        leftWidthRef.current = next
        setLeftWidth(next)
      } else {
        const next = Math.min(480, Math.max(280, Math.round(window.innerWidth - latestClientX)))
        rightWidthRef.current = next
        setRightWidth(next)
      }
    }

    const onMouseMove = (e: MouseEvent) => {
      latestClientX = e.clientX
      if (rafId == null) {
        rafId = requestAnimationFrame(applyMove)
      }
    }

    const cleanup = (persist: boolean) => {
      if (rafId != null) {
        cancelAnimationFrame(rafId)
        rafId = null
      }
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      document.body.style.cursor = ''
      resizeCleanupRef.current = null
      if (persist) {
        try {
          if (side === 'left') localStorage.setItem(LEFT_WIDTH_KEY, String(leftWidthRef.current))
          else localStorage.setItem(RIGHT_WIDTH_KEY, String(rightWidthRef.current))
        } catch {
          // ignore storage errors
        }
      }
    }

    const onMouseUp = () => cleanup(true)

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    resizeCleanupRef.current = () => cleanup(false)
  }, [])

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.()
    }
  }, [])

  const isPreviewing = previewAssetId != null
  const isComparing = !isPreviewing && compareAssetIds.length >= 2
  const isCanvasHidden = isPreviewing || isComparing
  const activeBackdrop = backdropStyle || 'aurora'
  const pauseAmbientMotion = !backdropMotion || isCanvasHidden
  const customBgUrl = useMemo(() => getCustomBgMediaUrl(customBgPath), [customBgPath])
  const safeBgOpacity = Math.max(0.05, Math.min(1, (customBgOpacity ?? 35) / 100))
  const safeBgBlur = Math.max(0, Math.min(40, customBgBlur ?? 6))
  const bgScale = safeBgBlur > 0 ? 1 + Math.min(0.14, safeBgBlur * 0.004) : 1

  useEffect(() => {
    setCustomBgError(false)
  }, [customBgUrl])

  useEffect(() => {
    document.documentElement.setAttribute('data-custom-bg', customBgUrl && !customBgError ? 'on' : 'off')
  }, [customBgUrl, customBgError])

  return (
    <div
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
      className={`h-screen w-screen flex flex-col overflow-hidden relative ${pauseAmbientMotion ? 'prism-motion-paused' : ''}`}
      style={{ backgroundColor: activeBackdrop === 'mica' ? 'transparent' : 'var(--bg-mica)' }}
    >
      {/* Ambient Fluid Prism / Pastel / Custom Image Backdrop Layer (strictly bottom z-0, pointer-events-none) */}
      {(activeBackdrop === 'aurora' || activeBackdrop === 'pastel' || Boolean(customBgUrl)) && (
        <div className="prism-backdrop-layer" aria-hidden="true">
          {activeBackdrop === 'aurora' && (
            <>
              <div className="prism-aurora-orb prism-aurora-orb-1" />
              <div className="prism-aurora-orb prism-aurora-orb-2" />
              <div className="prism-aurora-orb prism-aurora-orb-3" />
              <div className="prism-aurora-orb prism-aurora-orb-4" />
            </>
          )}
          {activeBackdrop === 'pastel' && <div className="prism-pastel-mesh" />}
          {customBgUrl && !customBgError && (
            <img
              src={customBgUrl}
              alt=""
              draggable={false}
              onError={() => setCustomBgError(true)}
              className="absolute inset-0 w-full h-full object-cover select-none pointer-events-none"
              style={{
                opacity: safeBgOpacity,
                filter: safeBgBlur > 0 ? `blur(${safeBgBlur}px)` : undefined,
                transform: bgScale > 1 ? `scale(${bgScale})` : undefined,
                transformOrigin: 'center center'
              }}
            />
          )}
        </div>
      )}

      {/* Unified Frameless WinUI 3 TitleBar */}
      <div className="relative z-10 shrink-0">
        <TitleBar />
      </div>

      {/* Unified Full-Height Three-Column Docked Workspace */}
      <div className="relative z-10 flex-1 flex min-h-0 min-w-0 overflow-hidden">
        {leftPanelOpen && (
          <>
            <LeftSidebar width={leftWidth} />
            <div
              onMouseDown={() => startResize('left')}
              className="w-[3px] shrink-0 cursor-col-resize hover:bg-[var(--accent)]/60 transition-colors"
              title="拖拽调整左侧边栏宽度"
            />
          </>
        )}

        <div className="prism-glass-canvas relative flex-1 min-w-0 h-full flex flex-col overflow-hidden">
          {!isCanvasHidden && <TopToolbar />}
          <AssetCanvas hidden={isCanvasHidden} />
          {!isCanvasHidden && <MultiSelectFloatingBar />}
          <Suspense fallback={null}>
            {isPreviewing && <InlinePreview />}
            {isComparing && (compareMediaType === 'video' ? <VideoCompareView /> : <CompareView />)}
          </Suspense>
        </div>

        {rightPanelOpen && (
          <>
            <div
              onMouseDown={() => startResize('right')}
              className="w-[3px] shrink-0 cursor-col-resize hover:bg-[var(--accent)]/60 transition-colors"
              title="拖拽调整右侧信息栏宽度"
            />
            <RightInspector width={rightWidth} />
          </>
        )}
      </div>

      {/* External File Drop Overlay */}
      {externalDragOver && (
        <div className="pointer-events-none fixed inset-0 z-[65] flex items-center justify-center bg-black/50 backdrop-blur-[3px] p-6">
          <div
            className="w-full max-w-md rounded-2xl border-2 border-dashed p-8 text-center shadow-2xl space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--accent)'
            }}
          >
            <div
              className="w-14 h-14 rounded-2xl mx-auto flex items-center justify-center"
              style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
            >
              <FolderDown className="w-8 h-8" />
            </div>
            <div className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              松开鼠标即可导入文件
            </div>
            <div className="text-xs space-y-1" style={{ color: 'var(--text-secondary)' }}>
              {activeGroupInfo ? (
                <>
                  <div>
                    {activeGroupInfo.isPhysicalSync ? '将直接保存到本地实体文件夹：' : '将自动归入当前选中分组：'}
                    <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                      「{activeGroupInfo.fullPath}」
                    </span>
                  </div>
                  {activeGroupInfo.isPhysicalSync && activeGroupInfo.linkedDirPath && (
                    <div className="text-[11px] font-mono break-all opacity-80" style={{ color: 'var(--text-muted)' }}>
                      {activeGroupInfo.linkedDirPath}
                    </div>
                  )}
                </>
              ) : (
                <>
                  当前未选中分组，导入后将保存至默认导入目录并放入
                  <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                    「未分类」
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Settings, Duplicate Finder, Update/WhatsNew & Image Tool Modals (Lazy-loaded on demand) */}
      <Suspense fallback={null}>
        {settingsOpen && <SettingsModal />}
        {duplicatesOpen && <DuplicateFinderModal />}
        {updateModalOpen && <UpdateModal />}
        {whatsNewOpen && <WhatsNewModal />}
        {hasConvertAssets && <ImageConvertModal />}
        {hasResizeAssets && <ImageResizeModal />}
        {hasRenameAssets && <BatchRenameModal />}
        {hasCropAsset && <ImageCropModal />}
        {hasCollageAssets && <CollageModal />}
        {hasExportGroup && <GroupExportModal />}
        {hasVideoClipModal && <VideoClipModal />}
        {hasVideoAudioModal && <VideoAudioModal />}
      </Suspense>
      <ConfirmDialog />
      <ClipboardSourceRemoveDialog />
      <StructuredGroupNoticeDialog />
      <GroupDragDropDialog />
      <ImportConflictDialog />

      {/* Floating Delete / Recycle Bin Progress Card */}
      {trashProgress.running && trashProgress.total > 0 && (
        <div
          className="fixed bottom-5 right-5 z-[84] w-72 rounded-xl border p-3.5 shadow-2xl space-y-2 pointer-events-none"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)'
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'rgba(239, 68, 68, 0.14)', color: 'var(--danger)' }}
              >
                <Trash2 className="w-3.5 h-3.5 animate-pulse" />
              </div>
              <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                {trashProgress.phase === 'cleaning' ? '正在清理索引与缩略图' : '正在删除文件'}
              </span>
            </div>
            <span className="font-mono font-semibold tabular-nums shrink-0" style={{ color: 'var(--accent)' }}>
              {trashProgress.processed} / {trashProgress.total}
            </span>
          </div>

          <div
            className="w-full h-2 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-150"
              style={{
                width: `${Math.max(
                  4,
                  Math.min(100, Math.round((trashProgress.processed / Math.max(1, trashProgress.total)) * 100))
                )}%`,
                backgroundColor: 'var(--accent-solid)'
              }}
            />
          </div>

          <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>正移入系统回收站（可还原）</span>
            <span className="font-mono tabular-nums">
              {Math.min(100, Math.round((trashProgress.processed / Math.max(1, trashProgress.total)) * 100))}%
            </span>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[85] px-4 py-2.5 rounded-lg border shadow-2xl text-sm font-medium backdrop-blur-md pointer-events-none"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor:
              toast.tone === 'success'
                ? 'var(--success)'
                : toast.tone === 'error'
                ? 'var(--danger)'
                : 'var(--border-strong)',
            color: 'var(--text-primary)'
          }}
        >
          {toast.text}
        </div>
      )}
    </div>
  )
}
