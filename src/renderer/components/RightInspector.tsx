import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Box,
  Camera,
  Check,
  Clock,
  Copy,
  Crop,
  Edit3,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  File,
  FileText,
  Film,
  FolderOpen,
  Heart,
  ImageDown,
  Info,
  Layers,
  LayoutGrid,
  Music,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  Scaling,
  Scissors,
  Sparkles,
  StickyNote,
  Tag,
  Trash2,
  X
} from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { SAFE_MARKDOWN_COMPONENTS } from '../utils/markdown'
import type { Components } from 'react-markdown'
import {
  extractTimestampsFromNote,
  formatTimestampTag,
  getActiveMediaTime,
  parseTimestampToSeconds,
  requestMediaSeek
} from '../utils/mediaPlaybackBus'
import { flattenGroupTree, getFileMediaUrl, getThumbMediaUrl } from '../utils/mediaUrl'
import { detectImageTransparency } from '../utils/imageAlpha'
import {
  formatDateTime,
  formatDuration,
  formatFileSize,
  getVideoAudioState,
  isArchiveExt,
  isCadExt,
  isFontExt,
  isHdriExt,
  MEDIA_TYPE_LABELS,
  needsTranscodedImagePreview
} from '@shared/mediaTypes'
import type { Asset } from '@shared/types'

interface RightInspectorProps {
  width: number
}

export const RightInspector: React.FC<RightInspectorProps> = React.memo(({ width }) => {
  const {
    assetById,
    groups,
    stats,
    selectedIds,
    previewAssetId,
    setPreviewAssetId,
    openImageConvert,
    openImageResize,
    openImageCrop,
    openCollage,
    openBatchRename,
    openVideoClip,
    openVideoAudio,
    toggleFavorite,
    setColorHex,
    updateAssetNoteLocal,
    patchAssetMeta,
    refreshMetadata,
    refreshAll,
    showToast,
    confirm
  } = useLibraryStore(
    useShallow((s) => ({
      assetById: s.assetById,
      groups: s.groups,
      stats: s.stats,
      selectedIds: s.selectedIds,
      previewAssetId: s.previewAssetId,
      setPreviewAssetId: s.setPreviewAssetId,
      openImageConvert: s.openImageConvert,
      openImageResize: s.openImageResize,
      openImageCrop: s.openImageCrop,
      openCollage: s.openCollage,
      openBatchRename: s.openBatchRename,
      openVideoClip: s.openVideoClip,
      openVideoAudio: s.openVideoAudio,
      toggleFavorite: s.toggleFavorite,
      setColorHex: s.setColorHex,
      updateAssetNoteLocal: s.updateAssetNoteLocal,
      patchAssetMeta: s.patchAssetMeta,
      refreshMetadata: s.refreshMetadata,
      refreshAll: s.refreshAll,
      showToast: s.showToast,
      confirm: s.confirm
    }))
  )

  const selectedAssets = useMemo(() => {
    if (selectedIds.length === 0) return []
    const out: Asset[] = []
    for (let i = 0; i < selectedIds.length; i++) {
      const hit = assetById.get(selectedIds[i])
      if (hit) out.push(hit)
    }
    return out
  }, [assetById, selectedIds])

  const singleAsset: Asset | null = selectedAssets.length === 1 ? selectedAssets[0] : null
  const flatGroups = useMemo(() => flattenGroupTree(groups), [groups])
  const groupById = useMemo(() => new Map(flatGroups.map((g) => [g.id, g])), [flatGroups])

  const [noteMode, setNoteMode] = useState<'edit' | 'preview'>('edit')
  const [draftNote, setDraftNote] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [groupPickerOpen, setGroupPickerOpen] = useState(false)
  const [batchNote, setBatchNote] = useState('')
  const [miniHasAlpha, setMiniHasAlpha] = useState(false)
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null)

  const activeAssetIdRef = useRef<number | null>(null)
  const pendingNoteRef = useRef<{ id: number; note: string } | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flushPendingNote = async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const pending = pendingNoteRef.current
    if (!pending) return
    pendingNoteRef.current = null
    await window.api.assets.updateNote(pending.id, pending.note)
    updateAssetNoteLocal(pending.id, pending.note)
  }

  useEffect(() => {
    const nextId = singleAsset?.id ?? null
    if (activeAssetIdRef.current !== nextId) {
      flushPendingNote().catch(() => undefined)
      activeAssetIdRef.current = nextId
      setDraftNote(singleAsset?.note ?? '')
      setSaveState('idle')
      setGroupPickerOpen(false)
      setMiniHasAlpha(false)
    }
  }, [singleAsset?.id])

  // On-demand AI generation (A1111 / NovelAI) & EXIF inspection for images indexed before v1.2.0
  useEffect(() => {
    if (!singleAsset || singleAsset.mediaType !== 'image' || singleAsset.status === 'missing') return
    if (singleAsset.extraMeta?.metaInspectedV2) return
    const lower = singleAsset.ext.toLowerCase()
    const inspectable = new Set([
      '.png', '.webp', '.jpg', '.jpeg', '.jfif',
      '.tif', '.tiff', '.cr2', '.cr3', '.nef', '.arw', '.dng', '.raf', '.heic', '.heif'
    ])
    if (!inspectable.has(lower)) return

    let cancelled = false
    window.api.assets
      .inspectImageMeta(singleAsset.id)
      .then((res) => {
        if (!cancelled && res) {
          patchAssetMeta(singleAsset.id, res.extraMeta, res.textSnippet)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [singleAsset?.id, singleAsset?.mediaType, singleAsset?.status, singleAsset?.ext, singleAsset?.extraMeta?.metaInspectedV2, patchAssetMeta])

  // On-demand audio track probe for legacy videos indexed before FFmpeg was configured
  useEffect(() => {
    if (!singleAsset || singleAsset.mediaType !== 'video' || singleAsset.status === 'missing') return
    if (getVideoAudioState(singleAsset) !== 'unknown') return
    let cancelled = false
    window.api.assets
      .inspectVideoAudio(singleAsset.id)
      .then((res) => {
        if (!cancelled && res?.extraMeta) {
          patchAssetMeta(singleAsset.id, res.extraMeta, singleAsset.textSnippet)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [singleAsset?.id, singleAsset?.mediaType, singleAsset?.status, singleAsset?.extraMeta?.videoCodec, singleAsset?.extraMeta?.audioCodec, patchAssetMeta])

  // Sync external note updates (e.g. duplicate merge or batch append) when user has no unsaved local edits
  useEffect(() => {
    if (
      singleAsset &&
      activeAssetIdRef.current === singleAsset.id &&
      saveState !== 'saving' &&
      !pendingNoteRef.current &&
      singleAsset.note !== draftNote
    ) {
      setDraftNote(singleAsset.note)
    }
  }, [singleAsset?.id, singleAsset?.note, saveState])

  useEffect(() => {
    return () => {
      flushPendingNote().catch(() => undefined)
    }
  }, [])

  const handleNoteChange = (val: string) => {
    if (!singleAsset) return
    setDraftNote(val)
    setSaveState('saving')
    const id = singleAsset.id
    pendingNoteRef.current = { id, note: val }
    updateAssetNoteLocal(id, val)

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(async () => {
      const pending = pendingNoteRef.current
      if (!pending || pending.id !== id) return
      pendingNoteRef.current = null
      try {
        await window.api.assets.updateNote(pending.id, pending.note)
        if (activeAssetIdRef.current === id) setSaveState('saved')
      } catch {
        if (activeAssetIdRef.current === id) setSaveState('idle')
        showToast('保存备注失败，请重试', 'error')
      }
    }, 350)
  }

  const handleToggleGroupForSingle = async (gid: number) => {
    if (!singleAsset) return
    const has = singleAsset.groupIds.includes(gid)
    try {
      if (has) {
        await window.api.groups.unassignAssets([singleAsset.id], [gid])
      } else {
        await window.api.groups.assignAssets([singleAsset.id], [gid])
      }
      await refreshAll()
    } catch {
      showToast('更新分组失败，请重试', 'error')
    }
  }

  // ===================== Empty State =====================
  if (selectedAssets.length === 0) {
    return (
      <aside
        className="prism-glass-sidebar shrink-0 h-full border-l flex flex-col p-4 overflow-y-auto"
        style={{
          width: `${width}px`,
          borderColor: 'var(--border-subtle)'
        }}
      >
        <div className="flex items-center gap-2 mb-4">
          <Info className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            信息与备注
          </h3>
        </div>

        <div
          className="rounded-lg border p-4 text-center space-y-2 mb-5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <StickyNote className="w-8 h-8 mx-auto opacity-45" style={{ color: 'var(--text-muted)' }} />
          <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            未选中素材
          </div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            点击任意素材可查看详细信息、管理分组，并编写 Markdown 备注。
          </p>
        </div>

        <div className="space-y-3">
          <div className="text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
            素材库概览
          </div>
          <div
            className="rounded-lg border p-3.5 space-y-2 text-xs"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex justify-between">
              <span style={{ color: 'var(--text-secondary)' }}>素材总数</span>
              <span className="font-mono font-semibold">{stats.totalActive}</span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: 'var(--text-secondary)' }}>图片 / 视频</span>
              <span className="font-mono">
                {stats.byType.image} / {stats.byType.video}
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: 'var(--text-secondary)' }}>音频 / 文本</span>
              <span className="font-mono">
                {stats.byType.audio} / {stats.byType.text}
              </span>
            </div>
            <div className="flex justify-between">
              <span style={{ color: 'var(--text-secondary)' }}>未分类</span>
              <span className="font-mono">{stats.ungroupedCount}</span>
            </div>
          </div>

          <div className="pt-1 text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
            快捷键
          </div>
          <div
            className="rounded-lg border p-3.5 space-y-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            <div className="flex justify-between items-center">
              <span>搜索素材</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">Ctrl + F</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>快速预览</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">Space / Enter / 双击</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>方向键切换</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">↑ ↓ ← →</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>图 / 视频对比</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">C</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>收藏 / 取消收藏</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">F</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>旋转 / 吸管取色</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">R / Shift+R / I</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>镜像翻转 / 灰度</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">H / G</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>视频 A–B 循环</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">[ / ] / \</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>移至回收站</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">Delete</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>空白处框选</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">拖拽左键</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>重命名 / 批量改名</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">F2</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>多选 / 连选</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">Ctrl / Shift</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>快速归组</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">拖拽至分组</kbd>
            </div>
            <div className="flex justify-between items-center">
              <span>粘贴导入</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/25 font-mono text-xs">Ctrl + V</kbd>
            </div>
          </div>
        </div>
      </aside>
    )
  }

  // ===================== Multi-Selection Batch Panel =====================
  if (selectedAssets.length > 1) {
    const totalSize = selectedAssets.reduce((sum, a) => sum + a.fileSize, 0)
    const ids = selectedAssets.map((a) => a.id)

    return (
      <aside
        className="prism-glass-sidebar shrink-0 h-full border-l flex flex-col p-4 overflow-y-auto space-y-5"
        style={{
          width: `${width}px`,
          borderColor: 'var(--border-subtle)'
        }}
      >
        <div
          className="rounded-lg border p-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            已选中 {selectedAssets.length} 个素材
          </div>
          <div className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            合计大小：{formatFileSize(totalSize)}
          </div>
        </div>

        {/* Batch Group Assignment */}
        <section className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <Tag className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span>批量添加到分组</span>
          </div>
          {flatGroups.length === 0 ? (
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              暂无分组，请先在左侧栏新建。
            </div>
          ) : (
            <div
              className="max-h-48 overflow-y-auto rounded-lg border p-1.5 space-y-1"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              {flatGroups.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center justify-between gap-2 h-8 px-2 rounded hover:bg-[var(--bg-hover)] text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0" style={{ paddingLeft: `${g.depth * 10}px` }}>
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                    <span className="truncate">{g.name}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await window.api.groups.assignAssets(ids, [g.id])
                          showToast(`已将 ${ids.length} 项加入「${g.name}」`, 'success')
                          await refreshAll()
                        } catch {
                          showToast('批量加入分组失败，请重试', 'error')
                        }
                      }}
                      className="px-2 py-0.5 rounded text-xs font-medium text-white cursor-pointer"
                      style={{ backgroundColor: 'var(--accent-solid)' }}
                    >
                      加入
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await window.api.groups.unassignAssets(ids, [g.id])
                          showToast(`已从「${g.name}」移出 ${ids.length} 项`)
                          await refreshAll()
                        } catch {
                          showToast('批量移出分组失败，请重试', 'error')
                        }
                      }}
                      className="px-2 py-0.5 rounded text-xs hover:bg-black/20 cursor-pointer"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      移出
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Batch Append Note */}
        <section className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <StickyNote className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span>批量追加备注</span>
          </div>
          <textarea
            rows={4}
            value={batchNote}
            onChange={(e) => setBatchNote(e.target.value)}
            placeholder="输入要追加的备注内容（支持 Markdown）..."
            className="w-full p-3 rounded-lg border text-sm outline-none resize-y focus:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
          <button
            type="button"
            disabled={!batchNote.trim()}
            onClick={async () => {
              try {
                await window.api.assets.batchAppendNote(ids, batchNote)
                setBatchNote('')
                showToast(`已为 ${ids.length} 项追加备注`, 'success')
                await refreshAll()
              } catch {
                showToast('批量追加备注失败，请重试', 'error')
              }
            }}
            className="w-full h-9 rounded-md text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            应用到已选中的 {ids.length} 个素材
          </button>
          {(() => {
            const notedIds = selectedAssets
              .filter((a) => Boolean(a.note && a.note.trim().length > 0))
              .map((a) => a.id)
            if (notedIds.length === 0) return null
            return (
              <button
                type="button"
                onClick={async () => {
                  const ok = await confirm({
                    title: `清空备注（${notedIds.length} 项）`,
                    message: `确定清空已选中的 ${notedIds.length} 个素材的备注吗？`,
                    detail: '清空后无法恢复，但不会影响硬盘原文件。',
                    confirmText: '确认清空',
                    variant: 'warning'
                  })
                  if (!ok) return
                  try {
                    const cleared = await window.api.assets.clearNotes(notedIds)
                    showToast(`已清空 ${cleared} 个素材的备注`)
                    await refreshAll()
                  } catch {
                    showToast('清空备注失败，请重试', 'error')
                  }
                }}
                className="w-full h-8 rounded-md border text-xs flex items-center justify-center gap-1.5 hover:bg-amber-500/10 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--warning)' }}
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>清空已选中的 {notedIds.length} 个备注</span>
              </button>
            )
          })()}
        </section>

        <section className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={() => openBatchRename(ids)}
            className="w-full h-9 rounded-md border text-xs font-medium flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>批量重命名 ({ids.length} 项)...</span>
          </button>
          {selectedAssets.every((a) => a.mediaType === 'image') && (
            <>
              <button
                type="button"
                onClick={() => openCollage(ids)}
                className="w-full h-9 rounded-md border text-xs font-medium flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>多图拼参考图 ({Math.min(ids.length, 16)} 张)...</span>
              </button>
              <button
                type="button"
                onClick={() => openImageConvert(ids)}
                className="w-full h-9 rounded-md border text-xs font-medium flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>批量转换图片格式 ({ids.length} 张)...</span>
              </button>
              <button
                type="button"
                onClick={() => openImageResize(ids)}
                className="w-full h-9 rounded-md border text-xs font-medium flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
              >
                <Scaling className="w-3.5 h-3.5" />
                <span>批量修改图片尺寸 ({ids.length} 张)...</span>
              </button>
            </>
          )}
          {selectedAssets.every((a) => a.status === 'hidden') ? (
            <button
              type="button"
              onClick={async () => {
                try {
                  await window.api.assets.setStatus(ids, 'active')
                  showToast(`已恢复显示 ${ids.length} 项`, 'success')
                  await refreshAll()
                } catch {
                  showToast('恢复显示失败，请重试', 'error')
                }
              }}
              className="w-full h-9 rounded-md border text-xs font-medium flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
            >
              <Eye className="w-4 h-4" />
              <span>取消隐藏并恢复显示</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                try {
                  await window.api.assets.setStatus(ids, 'hidden')
                  showToast(`已从素材库隐藏 ${ids.length} 项（可在左侧「已隐藏」中恢复）`)
                  await refreshAll()
                } catch {
                  showToast('隐藏素材失败，请重试', 'error')
                }
              }}
              className="w-full h-9 rounded-md border text-xs flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <EyeOff className="w-4 h-4" />
              <span>从素材库隐藏（不删原文件）</span>
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              const ok = await confirm({
                title: `移至回收站（${ids.length} 项）`,
                message: `确定将选中的 ${ids.length} 个文件移至系统回收站吗？`,
                detail: '硬盘上的原文件将被移至系统回收站，可随时从回收站还原。',
                confirmText: '移至回收站',
                variant: 'danger'
              })
              if (!ok) return
              try {
                const res = await window.api.assets.moveToTrash(ids)
                showToast(`已将 ${res.trashed} 项移至回收站`)
                await refreshAll()
              } catch {
                showToast('移至回收站失败，请重试', 'error')
              }
            }}
            className="w-full h-9 rounded-md border text-xs flex items-center justify-center gap-2 hover:bg-red-500/15 cursor-pointer"
            style={{ borderColor: 'rgba(239, 68, 68, 0.35)', color: 'var(--danger)' }}
          >
            <Trash2 className="w-4 h-4" />
            <span>移至回收站</span>
          </button>
        </section>
      </aside>
    )
  }

  // ===================== Single Asset Inspector =====================
  const asset = singleAsset!
  const thumbUrl = getThumbMediaUrl(asset.thumbPath)
  const fileUrl = getFileMediaUrl(asset.id)
  const isCurrentlyPreviewing = previewAssetId === asset.id

  const renderMiniPreview = () => {
    if (asset.mediaType === 'image') {
      if (!thumbUrl && needsTranscodedImagePreview(asset.ext)) {
        return <Layers className="w-10 h-10" style={{ color: '#31a8ff' }} />
      }
      const src = asset.ext === '.svg' || asset.ext === '.gif' ? fileUrl : thumbUrl || fileUrl
      return (
        <img
          src={src}
          alt={asset.fileName}
          crossOrigin="anonymous"
          onLoad={(e) => setMiniHasAlpha(detectImageTransparency(e.currentTarget, asset.ext))}
          className={`max-w-full max-h-full w-auto h-auto ${miniHasAlpha ? 'alpha-checkerboard' : ''}`}
        />
      )
    }
    if (asset.mediaType === 'video') {
      if (thumbUrl) return <img src={thumbUrl} alt={asset.fileName} className="w-full h-full object-contain" />
      return <Film className="w-10 h-10 opacity-60" />
    }
    if (asset.mediaType === 'audio') {
      if (thumbUrl) return <img src={thumbUrl} alt={asset.fileName} className="w-full h-full object-cover" />
      return <Music className="w-10 h-10 text-emerald-400" />
    }
    if (asset.mediaType === 'text') {
      return <FileText className="w-10 h-10 text-amber-400" />
    }
    if (asset.mediaType === 'model') {
      if (thumbUrl) return <img src={thumbUrl} alt={asset.fileName} className="w-full h-full object-contain" />
      return isCadExt(asset.ext) ? (
        <Layers className="w-10 h-10 text-sky-400" />
      ) : (
        <Box className="w-10 h-10 text-orange-400" />
      )
    }
    return <File className="w-10 h-10 opacity-60" />
  }

  const metaRows: Array<{ label: string; value: string; title?: string }> = [
    {
      label: '文件类型',
      value: `${MEDIA_TYPE_LABELS[asset.mediaType]} (${asset.ext.toUpperCase() || '未知'})`
    },
    {
      label: '文件大小',
      value: formatFileSize(asset.fileSize),
      title: `${asset.fileSize.toLocaleString()} 字节`
    },
    { label: '创建时间', value: formatDateTime(asset.createdAt) },
    { label: '修改时间', value: formatDateTime(asset.modifiedAt) }
  ]

  if (asset.width && asset.height) {
    metaRows.push({ label: '分辨率', value: `${asset.width} × ${asset.height}` })
  }
  if (asset.extraMeta?.colorMode) {
    const bits = asset.extraMeta.bitsPerChannel ? ` / ${asset.extraMeta.bitsPerChannel}-bit` : ''
    metaRows.push({ label: '色彩模式', value: `${asset.extraMeta.colorMode}${bits}` })
  }
  if (asset.extraMeta?.layerCount != null && asset.extraMeta.layerCount > 0) {
    metaRows.push({ label: 'PSD 图层数', value: `${asset.extraMeta.layerCount} 层` })
  }
  if (asset.extraMeta?.pageCount != null && asset.extraMeta.pageCount > 0) {
    metaRows.push({ label: '页数', value: `${asset.extraMeta.pageCount} 页` })
  }
  if (asset.extraMeta?.archiveFileCount != null) {
    const imgs = asset.extraMeta.archiveImageCount ? `（含 ${asset.extraMeta.archiveImageCount} 张图）` : ''
    metaRows.push({ label: '压缩包内容', value: `${asset.extraMeta.archiveFileCount} 个文件${imgs}` })
  }
  if (asset.extraMeta?.officeSlideCount != null) {
    metaRows.push({ label: '幻灯片页数', value: `${asset.extraMeta.officeSlideCount} 页` })
  }
  if (asset.extraMeta?.officeSheetCount != null) {
    metaRows.push({ label: '工作表数量', value: `${asset.extraMeta.officeSheetCount} 张` })
  }
  if (asset.duration != null) {
    metaRows.push({ label: '时长', value: formatDuration(asset.duration) })
  }
  if (asset.extraMeta?.fps) {
    metaRows.push({ label: '帧率', value: `${asset.extraMeta.fps} fps` })
  }
  if (asset.extraMeta?.videoCodec || asset.extraMeta?.audioCodec) {
    const codecs = [asset.extraMeta.videoCodec, asset.extraMeta.audioCodec].filter(Boolean).join(' / ')
    metaRows.push({ label: '编解码', value: codecs })
  }
  if (asset.extraMeta?.bitrate) {
    metaRows.push({ label: '码率', value: `${Math.round(asset.extraMeta.bitrate / 1000)} kbps` })
  }
  if (asset.extraMeta?.sampleRate) {
    metaRows.push({ label: '采样率', value: `${(asset.extraMeta.sampleRate / 1000).toFixed(1)} kHz` })
  }
  if (asset.extraMeta?.artist) {
    metaRows.push({ label: '艺术家', value: asset.extraMeta.artist })
  }
  if (asset.extraMeta?.album) {
    metaRows.push({ label: '专辑', value: asset.extraMeta.album })
  }
  if (asset.extraMeta?.triangleCount != null) {
    metaRows.push({ label: '三角面数', value: asset.extraMeta.triangleCount.toLocaleString() })
  }
  if (asset.extraMeta?.vertexCount != null) {
    metaRows.push({ label: '顶点数', value: asset.extraMeta.vertexCount.toLocaleString() })
  }
  if (asset.extraMeta?.meshCount != null) {
    const mats = asset.extraMeta.materialCount != null ? ` · ${asset.extraMeta.materialCount} 材质` : ''
    metaRows.push({ label: '网格 / 材质', value: `${asset.extraMeta.meshCount} 网格${mats}` })
  }
  if (asset.extraMeta?.animationCount != null && asset.extraMeta.animationCount > 0) {
    metaRows.push({ label: '内置动画', value: `${asset.extraMeta.animationCount} 段` })
  }
  if (
    asset.extraMeta?.boundsX != null &&
    asset.extraMeta?.boundsY != null &&
    asset.extraMeta?.boundsZ != null
  ) {
    metaRows.push({
      label: '模型尺寸',
      value: `${asset.extraMeta.boundsX} × ${asset.extraMeta.boundsY} × ${asset.extraMeta.boundsZ}`
    })
  }
  if (asset.extraMeta?.cadVersion) {
    metaRows.push({ label: 'CAD 版本', value: asset.extraMeta.cadVersion })
  }
  if (asset.extraMeta?.cadEntityCount != null) {
    metaRows.push({ label: '图形数量', value: `${asset.extraMeta.cadEntityCount.toLocaleString()} 个` })
  }
  if (asset.extraMeta?.cadLayerCount != null) {
    const blocks = asset.extraMeta.cadBlockCount ? ` · ${asset.extraMeta.cadBlockCount} 块` : ''
    metaRows.push({ label: 'CAD 图层', value: `${asset.extraMeta.cadLayerCount} 层${blocks}` })
  }

  return (
    <aside
      className="prism-glass-sidebar shrink-0 h-full border-l flex flex-col overflow-y-auto"
      style={{
        width: `${width}px`,
        borderColor: 'var(--border-subtle)'
      }}
    >
      {/* Top Preview & Filename */}
      <div className="p-4 border-b space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
        {!isCurrentlyPreviewing && (
          <div
            onClick={() => setPreviewAssetId(asset.id)}
            className="h-44 rounded-lg overflow-hidden flex items-center justify-center relative cursor-pointer group border"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)'
            }}
            title="点击在中间窗口打开内嵌预览"
          >
            {renderMiniPreview()}
            <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute inset-0 bg-black/35 flex items-center justify-center">
              <span className="px-3 py-1.5 rounded-md bg-black/75 text-white text-xs flex items-center gap-1.5">
                <Eye className="w-4 h-4" />
                内嵌预览
              </span>
            </div>
          </div>
        )}

        <div className="flex items-start justify-between gap-2">
          <div
            className="text-sm font-semibold break-all leading-snug select-text flex-1"
            style={{ color: 'var(--text-primary)' }}
          >
            {asset.fileName}
          </div>
          <button
            type="button"
            onClick={() => toggleFavorite([asset.id])}
            className="p-1.5 rounded-lg border hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 transition-colors"
            style={{
              backgroundColor: asset.isFavorite ? 'rgba(244, 63, 94, 0.14)' : 'var(--bg-surface)',
              borderColor: asset.isFavorite ? 'rgba(244, 63, 94, 0.45)' : 'var(--border-subtle)',
              color: asset.isFavorite ? '#f43f5e' : 'var(--text-muted)'
            }}
            title={asset.isFavorite ? '取消收藏 (F)' : '添加到我的收藏 (F)'}
          >
            <Heart className={`w-4 h-4 ${asset.isFavorite ? 'fill-rose-500' : ''}`} />
          </button>
        </div>

        {/* Dominant Color Palette Swatches (Click to copy HEX, Shift/Right-click to filter similar colors) */}
        {asset.dominantColors && asset.dominantColors.length > 0 && (
          <div className="space-y-1.5 pt-0.5">
            <div className="flex items-center justify-between text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
              <span className="flex items-center gap-1">
                <Palette className="w-3 h-3" />
                主色调板
              </span>
              <span>点击复制 · 右键找同色</span>
            </div>
            <div className="flex items-center gap-1.5">
              {asset.dominantColors.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={async () => {
                    await window.api.system.copyPath(hex.toUpperCase())
                    showToast(`已复制色值 ${hex.toUpperCase()}`, 'success')
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setColorHex(hex)
                    showToast(`正在筛选接近 ${hex.toUpperCase()} 色调的素材`, 'info')
                  }}
                  className="flex-1 h-6 rounded-md border cursor-pointer transition-transform hover:scale-105"
                  style={{
                    backgroundColor: hex,
                    borderColor: 'rgba(128,128,128,0.35)'
                  }}
                  title={`${hex.toUpperCase()}（左键复制色值，右键按此色筛选素材）`}
                />
              ))}
            </div>
          </div>
        )}

        {/* Quick action buttons */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => window.api.system.revealInExplorer(asset.filePath)}
            className="h-8 rounded-md border flex items-center justify-center gap-1.5 text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
            title="在资源管理器中定位"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>定位</span>
          </button>
          <button
            type="button"
            onClick={() => window.api.system.openExternal(asset.filePath)}
            className="h-8 rounded-md border flex items-center justify-center gap-1.5 text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
            title="用默认软件打开"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>系统打开</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                await window.api.system.copyPath(asset.filePath)
                showToast('已复制文件路径', 'success')
              } catch {
                showToast('复制文件路径失败', 'error')
              }
            }}
            className="h-8 rounded-md border flex items-center justify-center gap-1.5 text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
            title="复制文件路径"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>路径</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => openBatchRename([asset.id])}
          className="w-full h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
          title="重命名此文件 (F2)"
        >
          <Edit3 className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
          <span>重命名 (F2)</span>
        </button>

        {isFontExt(asset.ext) && (
          <button
            type="button"
            onClick={() => window.api.system.openExternal(asset.filePath)}
            className="w-full h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--accent)'
            }}
            title="调用系统字体查看器预览或安装此字体"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>安装 / 用系统打开字体</span>
          </button>
        )}

        {asset.mediaType === 'image' && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              {!isArchiveExt(asset.ext) && !isHdriExt(asset.ext) && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await window.api.pinRef.open(asset.id)
                    if (!res.ok) {
                      showToast(res.error || '打开参考浮窗失败', 'error')
                    } else {
                      refreshMetadata().catch(() => undefined)
                    }
                  }}
                  className="h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--accent)'
                  }}
                  title="以独立置顶参考浮窗打开（方便画画/创作对照）"
                >
                  <Pin className="w-3.5 h-3.5" />
                  <span>置顶浮窗</span>
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const res = await window.api.system.copyFilesToClipboard([asset.filePath], 'light_image')
                  showToast(
                    res.ok
                      ? `已复制轻量图${res.width && res.height ? ` (${res.width}×${res.height})` : ''}`
                      : res.error || '复制轻量图失败',
                    res.ok ? 'success' : 'error'
                  )
                }}
                className={`h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer ${
                  isArchiveExt(asset.ext) || isHdriExt(asset.ext) ? 'col-span-2' : ''
                }`}
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
                title="自动压缩并复制位图（适合直接粘贴进微信 / QQ）"
              >
                <ImageDown className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>轻量复制</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => openImageCrop(asset.id)}
              className="w-full h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent)'
              }}
              title="快速裁剪图片并另存为副本或覆盖保存"
            >
              <Crop className="w-3.5 h-3.5" />
              <span>快速裁剪图片...</span>
            </button>
            <button
              type="button"
              onClick={() => openImageConvert([asset.id])}
              className="w-full h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent)'
              }}
              title="转换图片格式为 JPG / PNG / WebP / AVIF / TIFF"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>转换图片格式...</span>
            </button>
            <button
              type="button"
              onClick={() => openImageResize([asset.id])}
              className="w-full h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent)'
              }}
              title="调整图片像素尺寸或按比例缩放"
            >
              <Scaling className="w-3.5 h-3.5" />
              <span>修改图片尺寸...</span>
            </button>
          </>
        )}

        {asset.mediaType === 'video' && (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={async () => {
                const res = await window.api.pinRef.open(asset.id)
                if (!res.ok) {
                  showToast(res.error || '打开参考浮窗失败', 'error')
                } else {
                  refreshMetadata().catch(() => undefined)
                }
              }}
              className="h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent)'
              }}
              title="以独立置顶参考浮窗打开（方便边看动作边创作）"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>置顶浮窗</span>
            </button>
            <button
              type="button"
              onClick={() => openVideoClip(asset.id)}
              className="h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--accent)'
              }}
              title="截取选区为 MP4 片段或 GIF 动图"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>裁切 / 转 GIF</span>
            </button>
            {getVideoAudioState(asset) === 'yes' && (
              <button
                type="button"
                onClick={() => openVideoAudio(asset.id)}
                className="col-span-2 h-8 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--accent)'
                }}
                title="单独提取并导出视频中的音频轨道"
              >
                <Music className="w-3.5 h-3.5" />
                <span>提取音频</span>
              </button>
            )}
          </div>
        )}

        {asset.status === 'hidden' && (
          <button
            type="button"
            onClick={async () => {
              try {
                await window.api.assets.setStatus([asset.id], 'active')
                showToast('已恢复到素材库显示', 'success')
                await refreshAll()
              } catch {
                showToast('恢复显示失败，请重试', 'error')
              }
            }}
            className="w-full h-8 rounded-md text-xs font-medium text-white flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-95"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>取消隐藏并恢复显示</span>
          </button>
        )}
      </div>

      {/* Markdown Note Section */}
      <div className="p-4 border-b space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <StickyNote className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="text-sm font-semibold shrink-0" style={{ color: 'var(--text-primary)' }}>
              文件备注
            </span>
            {saveState === 'saving' && (
              <span className="text-xs shrink-0" style={{ color: 'var(--text-muted)' }}>
                保存中...
              </span>
            )}
            {saveState === 'saved' && (
              <span className="text-xs flex items-center gap-0.5 shrink-0" style={{ color: 'var(--success)' }}>
                <Check className="w-3 h-3" />
                已保存
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {(asset.mediaType === 'video' || asset.mediaType === 'audio') && (
              <button
                type="button"
                onClick={() => {
                  const cur = getActiveMediaTime(asset.id)
                  if (cur == null) {
                    showToast('请先打开预览播放此音视频，再插入当前时间点', 'info')
                    return
                  }
                  const stamp = formatTimestampTag(cur)
                  const ta = noteTextareaRef.current
                  let next = draftNote
                  if (noteMode === 'edit' && ta) {
                    const start = ta.selectionStart ?? draftNote.length
                    const end = ta.selectionEnd ?? draftNote.length
                    const prefix = start > 0 && draftNote[start - 1] !== '\n' ? '\n' : ''
                    const insert = `${prefix}${stamp} `
                    next = `${draftNote.slice(0, start)}${insert}${draftNote.slice(end)}`
                    handleNoteChange(next)
                    requestAnimationFrame(() => {
                      ta.focus()
                      const pos = start + insert.length
                      ta.setSelectionRange(pos, pos)
                    })
                  } else {
                    const prefix = draftNote.trim() ? '\n' : ''
                    next = `${draftNote}${prefix}${stamp} `
                    setNoteMode('edit')
                    handleNoteChange(next)
                  }
                  showToast(`已插入时间点 ${stamp}`, 'success')
                }}
                className="px-2 h-7 rounded-md border text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--accent)'
                }}
                title="将当前播放进度插入到备注中（点击时间点可随时跳回）"
              >
                <Clock className="w-3 h-3" />
                <span>时间点</span>
              </button>
            )}

            <div
              className="flex items-center p-0.5 rounded-md border text-xs"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => setNoteMode('edit')}
                className="px-2 h-6 rounded flex items-center gap-1 cursor-pointer"
                style={{
                  backgroundColor: noteMode === 'edit' ? 'var(--accent-solid)' : 'transparent',
                  color: noteMode === 'edit' ? '#fff' : 'var(--text-secondary)'
                }}
              >
                <Edit3 className="w-3 h-3" />
                编辑
              </button>
              <button
                type="button"
                onClick={() => setNoteMode('preview')}
                className="px-2 h-6 rounded flex items-center gap-1 cursor-pointer"
                style={{
                  backgroundColor: noteMode === 'preview' ? 'var(--accent-solid)' : 'transparent',
                  color: noteMode === 'preview' ? '#fff' : 'var(--text-secondary)'
                }}
              >
                <Eye className="w-3 h-3" />
                预览
              </button>
            </div>
          </div>
        </div>

        {noteMode === 'edit' ? (
          <>
            <textarea
              ref={noteTextareaRef}
              value={draftNote}
              onChange={(e) => handleNoteChange(e.target.value)}
              rows={5}
              placeholder={
                asset.mediaType === 'video' || asset.mediaType === 'audio'
                  ? '添加备注（支持 Markdown 与 01:23 时间点跳转，自动保存）...'
                  : '添加备注（支持 Markdown，自动保存）...'
              }
              className="w-full p-3 rounded-lg border text-sm leading-relaxed outline-none resize-y select-text focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
            {(asset.mediaType === 'video' || asset.mediaType === 'audio') && (() => {
              const stamps = extractTimestampsFromNote(draftNote)
              if (stamps.length === 0) return null
              return (
                <div className="flex flex-wrap items-center gap-1.5">
                  {stamps.map((st) => (
                    <button
                      key={st.seconds}
                      type="button"
                      onClick={() => {
                        if (previewAssetId !== asset.id) setPreviewAssetId(asset.id)
                        requestMediaSeek(asset.id, st.seconds)
                      }}
                      className="px-2 py-0.5 rounded-full border text-[11px] font-mono inline-flex items-center gap-1 hover:border-[var(--accent)] cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--accent)'
                      }}
                      title={st.snippet ? `跳转到 ${st.label}：${st.snippet}` : `跳转到 ${st.label}`}
                    >
                      <Clock className="w-2.5 h-2.5" />
                      {st.label}
                    </button>
                  ))}
                </div>
              )
            })()}
          </>
        ) : (
          <div
            onClick={() => {
              if (!draftNote.trim()) setNoteMode('edit')
            }}
            className="min-h-[120px] max-h-64 overflow-y-auto p-3 rounded-lg border select-text"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            {draftNote.trim() ? (
              <div className="markdown-body">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={
                    asset.mediaType === 'video' || asset.mediaType === 'audio'
                      ? (() => {
                          const linkifyTimestamps = (children: React.ReactNode): React.ReactNode =>
                            React.Children.map(children, (child) => {
                              if (typeof child !== 'string') return child
                              const re = /(?<![\d:])((?:\d{1,2}:)?[0-5]?\d:[0-5]\d)(?![\d:])/g
                              const parts: React.ReactNode[] = []
                              let last = 0
                              let m: RegExpExecArray | null
                              while ((m = re.exec(child)) !== null) {
                                const secs = parseTimestampToSeconds(m[1])
                                if (secs == null) continue
                                if (m.index > last) parts.push(child.slice(last, m.index))
                                const label = m[1]
                                parts.push(
                                  <button
                                    key={`${label}-${m.index}`}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      if (previewAssetId !== asset.id) setPreviewAssetId(asset.id)
                                      requestMediaSeek(asset.id, secs)
                                    }}
                                    className="inline-flex items-center px-1.5 py-0 mx-0.5 rounded font-mono text-[0.9em] cursor-pointer hover:underline"
                                    style={{
                                      backgroundColor: 'var(--bg-active)',
                                      color: 'var(--accent)'
                                    }}
                                    title={`跳转到 ${label}`}
                                  >
                                    {label}
                                  </button>
                                )
                                last = m.index + label.length
                              }
                              if (parts.length === 0) return child
                              if (last < child.length) parts.push(child.slice(last))
                              return parts
                            })
                          const custom: Components = {
                            ...SAFE_MARKDOWN_COMPONENTS,
                            p: ({ children }) => <p>{linkifyTimestamps(children)}</p>,
                            li: ({ children }) => <li>{linkifyTimestamps(children)}</li>,
                            blockquote: ({ children }) => <blockquote>{linkifyTimestamps(children)}</blockquote>
                          }
                          return custom
                        })()
                      : SAFE_MARKDOWN_COMPONENTS
                  }
                >
                  {draftNote}
                </ReactMarkdown>
              </div>
            ) : (
              <div className="text-xs italic cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                暂无备注，点击此处开始编辑...
              </div>
            )}
          </div>
        )}
      </div>

      {/* Custom Groups Section */}
      <div className="p-4 border-b space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              所属分组
            </span>
          </div>
          <button
            type="button"
            onClick={() => setGroupPickerOpen((v) => !v)}
            className="h-7 px-2.5 rounded-md text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{groupPickerOpen ? '收起' : '管理'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {asset.groupIds.length === 0 ? (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              未归属任何分组
            </span>
          ) : (
            asset.groupIds.map((gid) => {
              const g = groupById.get(gid)
              if (!g) return null
              return (
                <span
                  key={gid}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                  title={g.fullPath}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: g.color }} />
                  <span className="max-w-[150px] truncate">{g.name}</span>
                  <button
                    type="button"
                    onClick={() => handleToggleGroupForSingle(gid)}
                    className="hover:text-[var(--danger)] cursor-pointer ml-0.5"
                    title="移出该分组"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              )
            })
          )}
        </div>

        {groupPickerOpen && (
          <div
            className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border p-1.5 space-y-0.5"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {flatGroups.length === 0 ? (
              <div className="p-2 text-xs text-center" style={{ color: 'var(--text-muted)' }}>
                请先在左侧栏新建分组
              </div>
            ) : (
              flatGroups.map((g) => {
                const checked = asset.groupIds.includes(g.id)
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => handleToggleGroupForSingle(g.id)}
                    className="w-full h-8 px-2 rounded flex items-center gap-2 hover:bg-[var(--bg-hover)] cursor-pointer text-xs text-left"
                    style={{ paddingLeft: `${8 + g.depth * 12}px` }}
                  >
                    <span
                      className="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: checked ? 'var(--accent-solid)' : 'transparent',
                        borderColor: checked ? 'var(--accent-solid)' : 'var(--border-strong)'
                      }}
                    >
                      {checked && <Check className="w-3 h-3 text-white" />}
                    </span>
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                    <span className="truncate flex-1">{g.name}</span>
                  </button>
                )
              })
            )}
          </div>
        )}
      </div>

      {/* File Metadata Section */}
      <div className="p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4" style={{ color: 'var(--accent)' }} />
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            文件信息
          </span>
        </div>

        <div className="space-y-2.5 text-xs">
          {metaRows.map((row) => (
            <div key={row.label} className="flex items-start justify-between gap-2.5" title={row.title}>
              <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
                {row.label}
              </span>
              <span
                className="text-right font-mono break-all select-text"
                style={{ color: 'var(--text-primary)' }}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>

        {/* AI Generation Parameters Panel (A1111 / NovelAI) */}
        {asset.extraMeta?.aiMeta &&
          (asset.extraMeta.aiMeta as { source?: string }).source !== 'comfyui' &&
          (() => {
          const ai = asset.extraMeta.aiMeta!
          const sourceLabel =
            ai.source === 'a1111'
              ? 'SD / A1111'
              : ai.source === 'novelai'
                ? 'NovelAI'
                : 'AI 绘图'
          const copyText = async (label: string, text: string) => {
            await window.api.system.copyPath(text)
            showToast(`已复制${label}`, 'success')
          }
          const copyRawWorkflow = async () => {
            try {
              const raw = await window.api.assets.readRawAiWorkflow(asset.id)
              if (!raw) {
                showToast('未读取到原始参数数据', 'error')
                return
              }
              await window.api.system.copyPath(raw)
              showToast('已复制完整生成参数', 'success')
            } catch {
              showToast('复制完整参数失败', 'error')
            }
          }
          const kvPairs = [
            ai.model ? { k: '模型', v: ai.model } : null,
            ai.steps ? { k: 'Steps', v: ai.steps } : null,
            ai.cfgScale ? { k: 'CFG', v: ai.cfgScale } : null,
            ai.sampler ? { k: '采样器', v: ai.sampler } : null,
            ai.scheduler ? { k: '调度器', v: ai.scheduler } : null,
            ai.seed ? { k: 'Seed', v: ai.seed } : null
          ].filter(Boolean) as Array<{ k: string; v: string }>

          return (
            <div
              className="rounded-lg border p-3 space-y-2.5 text-xs"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'rgba(168, 85, 247, 0.35)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                  <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                  AI 绘画生成参数
                </span>
                <span className="px-1.5 py-0.5 rounded text-[11px] font-mono bg-purple-500/15 text-purple-300 shrink-0">
                  {sourceLabel}
                </span>
              </div>

              {ai.prompt && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-muted)' }}>正向提示词</span>
                    <button
                      type="button"
                      onClick={() => copyText('正向提示词', ai.prompt!)}
                      className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                    >
                      <Copy className="w-3 h-3" />
                      复制
                    </button>
                  </div>
                  <div
                    className="max-h-24 overflow-y-auto p-2 rounded border font-mono text-[11px] leading-relaxed break-words select-text"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                  >
                    {ai.prompt}
                  </div>
                </div>
              )}

              {ai.negativePrompt && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-muted)' }}>反向提示词</span>
                    <button
                      type="button"
                      onClick={() => copyText('反向提示词', ai.negativePrompt!)}
                      className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                    >
                      <Copy className="w-3 h-3" />
                      复制
                    </button>
                  </div>
                  <div
                    className="max-h-20 overflow-y-auto p-2 rounded border font-mono text-[11px] leading-relaxed break-words select-text"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {ai.negativePrompt}
                  </div>
                </div>
              )}

              {ai.loras && ai.loras.length > 0 && (
                <div className="space-y-1">
                  <div style={{ color: 'var(--text-muted)' }}>LoRA</div>
                  <div className="flex flex-wrap gap-1">
                    {ai.loras.map((l) => (
                      <span
                        key={l}
                        className="px-1.5 py-0.5 rounded font-mono text-[11px] bg-purple-500/12 text-purple-300 break-all"
                      >
                        {l}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {kvPairs.length > 0 && (
                <div className="space-y-1 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  {kvPairs.map((pair) => (
                    <div key={pair.k} className="flex items-start justify-between gap-2 text-[11px]">
                      <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
                        {pair.k}
                      </span>
                      <span className="font-mono text-right break-all select-text" style={{ color: 'var(--text-primary)' }}>
                        {pair.v}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => void copyRawWorkflow()}
                className="w-full h-7 rounded-md border text-[11px] font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--accent)'
                }}
              >
                <Copy className="w-3 h-3" />
                <span>复制完整参数</span>
              </button>
            </div>
          )
        })()}

        {/* Camera EXIF Metadata Panel */}
        {asset.extraMeta?.exif && (() => {
          const ex = asset.extraMeta.exif!
          const rows = [
            ex.cameraMake || ex.cameraModel
              ? { k: '相机', v: [ex.cameraMake, ex.cameraModel].filter(Boolean).join(' ') }
              : null,
            ex.lensModel ? { k: '镜头', v: ex.lensModel } : null,
            ex.focalLength ? { k: '焦距', v: ex.focalLength } : null,
            ex.aperture ? { k: '光圈', v: ex.aperture } : null,
            ex.shutterSpeed ? { k: '快门', v: ex.shutterSpeed } : null,
            ex.iso != null ? { k: 'ISO', v: String(ex.iso) } : null,
            ex.exposureBias ? { k: '曝光补偿', v: ex.exposureBias } : null,
            ex.dateTaken ? { k: '拍摄时间', v: ex.dateTaken } : null,
            ex.software ? { k: '后期软件', v: ex.software } : null
          ].filter(Boolean) as Array<{ k: string; v: string }>
          if (rows.length === 0) return null
          return (
            <div
              className="rounded-lg border p-3 space-y-2 text-xs"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Camera className="w-3.5 h-3.5 text-sky-400" />
                相机 EXIF 信息
              </div>
              <div className="space-y-1.5">
                {rows.map((r) => (
                  <div key={r.k} className="flex items-start justify-between gap-2 text-[11px]">
                    <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
                      {r.k}
                    </span>
                    <span className="font-mono text-right break-all select-text" style={{ color: 'var(--text-primary)' }}>
                      {r.v}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )
        })()}

        {asset.extraMeta?.layerNames && asset.extraMeta.layerNames.length > 0 && (
          <div className="pt-1">
            <div className="text-xs mb-1.5" style={{ color: 'var(--text-muted)' }}>
              图层结构预览（前 {asset.extraMeta.layerNames.length} 项）
            </div>
            <div
              className="max-h-32 overflow-y-auto rounded-lg border p-2 space-y-1 text-xs"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              {asset.extraMeta.layerNames.map((name, idx) => (
                <div key={`${name}-${idx}`} className="truncate font-mono" style={{ color: 'var(--text-secondary)' }}>
                  • {name}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pt-1">
          <div className="text-xs mb-1.5" style={{ color: 'var(--text-muted)' }}>
            文件路径
          </div>
          <div
            onClick={async () => {
              try {
                await window.api.system.copyPath(asset.filePath)
                showToast('已复制文件路径', 'success')
              } catch {
                showToast('复制文件路径失败', 'error')
              }
            }}
            className="p-2.5 rounded-lg border text-xs font-mono break-all cursor-pointer hover:border-[var(--accent)] transition-colors select-text"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
            title="点击复制文件路径"
          >
            {asset.filePath}
          </div>
        </div>
      </div>
    </aside>
  )
})

RightInspector.displayName = 'RightInspector'
