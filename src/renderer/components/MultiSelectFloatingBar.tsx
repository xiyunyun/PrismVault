import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Columns2, Edit3, FolderPlus, Heart, LayoutGrid, Search, Trash2, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { flattenGroupTree } from '../utils/mediaUrl'

export const MultiSelectFloatingBar: React.FC = React.memo(() => {
  const {
    selectedIds,
    assetById,
    groups,
    clearSelection,
    toggleFavorite,
    openCompare,
    openCollage,
    openBatchRename,
    refreshAll,
    showToast,
    confirm
  } = useLibraryStore(
    useShallow((s) => ({
      selectedIds: s.selectedIds,
      assetById: s.assetById,
      groups: s.groups,
      clearSelection: s.clearSelection,
      toggleFavorite: s.toggleFavorite,
      openCompare: s.openCompare,
      openCollage: s.openCollage,
      openBatchRename: s.openBatchRename,
      refreshAll: s.refreshAll,
      showToast: s.showToast,
      confirm: s.confirm
    }))
  )

  const [groupMenuOpen, setGroupMenuOpen] = useState(false)
  const [groupQuery, setGroupQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const selectedAssets = useMemo(() => {
    const out = []
    for (let i = 0; i < selectedIds.length; i++) {
      const hit = assetById.get(selectedIds[i])
      if (hit) out.push(hit)
    }
    return out
  }, [selectedIds, assetById])

  const allImages = useMemo(
    () => selectedAssets.length >= 2 && selectedAssets.length <= 16 && selectedAssets.every((a) => a.mediaType === 'image'),
    [selectedAssets]
  )

  const canCompare = useMemo(() => {
    if (selectedAssets.length < 2 || selectedAssets.length > 16) return false
    return (
      selectedAssets.every((a) => a.mediaType === 'image') ||
      selectedAssets.every((a) => a.mediaType === 'video')
    )
  }, [selectedAssets])

  const allFavorited = useMemo(
    () => selectedAssets.length > 0 && selectedAssets.every((a) => a.isFavorite),
    [selectedAssets]
  )

  const flatGroups = useMemo(() => flattenGroupTree(groups), [groups])
  const filteredGroups = useMemo(() => {
    const q = groupQuery.trim().toLowerCase()
    if (!q) return flatGroups
    return flatGroups.filter(
      (g) => g.name.toLowerCase().includes(q) || g.fullPath.toLowerCase().includes(q)
    )
  }, [flatGroups, groupQuery])

  useEffect(() => {
    if (selectedIds.length <= 1 && groupMenuOpen) {
      setGroupMenuOpen(false)
      setGroupQuery('')
    }
  }, [selectedIds.length, groupMenuOpen])

  useEffect(() => {
    if (!groupMenuOpen) return
    const raf = requestAnimationFrame(() => searchRef.current?.focus())
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return
      setGroupMenuOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setGroupMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [groupMenuOpen])

  if (selectedIds.length <= 1) return null

  const handleAssignGroup = async (gid: number, gName: string) => {
    const ids = [...selectedIds]
    setGroupMenuOpen(false)
    setGroupQuery('')
    try {
      await window.api.groups.assignAssets(ids, [gid])
      showToast(`已将 ${ids.length} 项加入「${gName}」`, 'success')
      await refreshAll()
    } catch {
      showToast('批量加入分组失败，请重试', 'error')
    }
  }

  const handleMoveToTrash = async () => {
    const ids = [...selectedIds]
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
  }

  return (
    <div
      ref={rootRef}
      className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-full border shadow-2xl backdrop-blur-md"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)'
      }}
    >
      <span
        className="text-xs font-semibold tabular-nums px-1.5 whitespace-nowrap"
        style={{ color: 'var(--accent)' }}
      >
        已选 {selectedIds.length} 项
      </span>

      <span className="w-[1px] h-4 shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

      {canCompare && (
        <button
          type="button"
          onClick={() => openCompare(selectedAssets.map((a) => a.id))}
          className="h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
          style={{ color: 'var(--text-primary)' }}
          title="对比所选素材 (C)"
        >
          <Columns2 className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
          <span>对比</span>
        </button>
      )}

      {allImages && (
        <button
          type="button"
          onClick={() => openCollage(selectedAssets.map((a) => a.id))}
          className="h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
          style={{ color: 'var(--text-primary)' }}
          title="将选中的图片拼接为参考图"
        >
          <LayoutGrid className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
          <span>拼图</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => openBatchRename(selectedIds)}
        className="h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
        style={{ color: 'var(--text-primary)' }}
        title="批量重命名所选素材 (F2)"
      >
        <Edit3 className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
        <span>重命名</span>
      </button>

      <button
        type="button"
        onClick={() => toggleFavorite(selectedIds)}
        className="h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
        style={{ color: allFavorited ? '#f43f5e' : 'var(--text-primary)' }}
        title={allFavorited ? '取消收藏 (F)' : '收藏所选 (F)'}
      >
        <Heart className={`w-3.5 h-3.5 ${allFavorited ? 'fill-rose-500' : ''}`} />
        <span>{allFavorited ? '取消收藏' : '收藏'}</span>
      </button>

      <div className="relative">
        <button
          type="button"
          onClick={() => setGroupMenuOpen((v) => !v)}
          className="h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
          style={{
            backgroundColor: groupMenuOpen ? 'var(--bg-active)' : 'transparent',
            color: groupMenuOpen ? 'var(--accent)' : 'var(--text-primary)'
          }}
          title="批量归入分组"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          <span>归入分组</span>
        </button>

        {groupMenuOpen && (
          <div
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-60 rounded-xl border shadow-2xl overflow-hidden flex flex-col max-h-64"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)'
            }}
          >
            <div
              className="p-2 border-b flex items-center gap-1.5 shrink-0"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <input
                ref={searchRef}
                type="text"
                value={groupQuery}
                onChange={(e) => setGroupQuery(e.target.value)}
                placeholder="筛选分组..."
                className="flex-1 bg-transparent outline-none text-xs placeholder:text-[var(--text-muted)]"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5 max-h-60">
              {filteredGroups.length === 0 ? (
                <div className="py-4 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  暂无匹配分组
                </div>
              ) : (
                filteredGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => handleAssignGroup(g.id, g.name)}
                    className="w-full h-8 px-2 rounded-md flex items-center gap-2 text-xs hover:bg-[var(--bg-hover)] cursor-pointer text-left"
                    style={{
                      color: 'var(--text-primary)',
                      paddingLeft: `${8 + (groupQuery.trim() ? 0 : Math.min(g.depth, 5) * 10)}px`
                    }}
                    title={g.fullPath}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: g.color }}
                    />
                    <span className="truncate">
                      {groupQuery.trim() ? g.fullPath : g.name}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={handleMoveToTrash}
        className="h-7 px-2.5 rounded-full text-xs font-medium flex items-center gap-1 hover:bg-red-500/15 cursor-pointer whitespace-nowrap"
        style={{ color: 'var(--danger)' }}
        title="移至回收站 (Delete)"
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>移至回收站</span>
      </button>

      <span className="w-[1px] h-4 shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

      <button
        type="button"
        onClick={clearSelection}
        className="w-6 h-6 rounded-full flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
        style={{ color: 'var(--text-muted)' }}
        title="取消选择 (Esc)"
        aria-label="取消选择"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
})

MultiSelectFloatingBar.displayName = 'MultiSelectFloatingBar'
