import React, { useEffect, useMemo, useState } from 'react'
import { FolderOpen, FolderSync, HardDrive, Info, Loader2, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import type { GroupNode } from '@shared/types'
import { useLibraryStore } from '../store/useLibraryStore'

const ROOT_CONTAINER = 'user_costom_PrismVault'

function previewPhysicalBaseDir(rawDir: string): { resolvedBaseDir: string; isDriveRoot: boolean } {
  const trimmed = rawDir.trim()
  if (!trimmed) return { resolvedBaseDir: '', isDriveRoot: false }
  const isWinDriveRoot = /^[a-zA-Z]:[\\/]?$/.test(trimmed)
  if (isWinDriveRoot) {
    const drive = trimmed.slice(0, 2)
    return { resolvedBaseDir: `${drive}\\${ROOT_CONTAINER}`, isDriveRoot: true }
  }
  const normalized = trimmed.replace(/[\\/]+$/, '')
  return { resolvedBaseDir: normalized, isDriveRoot: false }
}

function countDescendantGroups(node: GroupNode): number {
  let count = 0
  for (const child of node.children) {
    count += 1 + countDescendantGroups(child)
  }
  return count
}

interface ConvertGroupToPhysicalModalProps {
  group: GroupNode | null
  onClose: () => void
}

export const ConvertGroupToPhysicalModal: React.FC<ConvertGroupToPhysicalModalProps> = ({ group, onClose }) => {
  const { customPhysicalGroupBaseDir, updateSettings, refreshAll, showToast } = useLibraryStore(
    useShallow((s) => ({
      customPhysicalGroupBaseDir: s.settings.customPhysicalGroupBaseDir,
      updateSettings: s.updateSettings,
      refreshAll: s.refreshAll,
      showToast: s.showToast
    }))
  )

  const [baseDir, setBaseDir] = useState('')
  const [fileAction, setFileAction] = useState<'copy' | 'move'>('copy')
  const [rememberBaseDir, setRememberBaseDir] = useState(true)
  const [converting, setConverting] = useState(false)

  useEffect(() => {
    if (!group) return
    setBaseDir(customPhysicalGroupBaseDir || '')
    setFileAction('copy')
    setRememberBaseDir(!customPhysicalGroupBaseDir)
    setConverting(false)
  }, [group, customPhysicalGroupBaseDir])

  useEffect(() => {
    if (!group) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !converting) {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [group, converting, onClose])

  const preview = useMemo(() => previewPhysicalBaseDir(baseDir), [baseDir])
  const subgroupCount = useMemo(() => (group ? countDescendantGroups(group) : 0), [group])

  if (!group) return null

  const finalPathPreview = preview.resolvedBaseDir ? `${preview.resolvedBaseDir}\\${group.name}` : ''

  const handlePickDir = async () => {
    const picked = await window.api.groups.pickPhysicalBaseDir()
    if (picked) {
      setBaseDir(picked.pickedDir)
    }
  }

  const handleConvert = async () => {
    if (!baseDir.trim()) {
      showToast('请先选择本地存放目录', 'error')
      return
    }
    setConverting(true)
    try {
      const res = await window.api.groups.convertToPhysical({
        groupId: group.id,
        baseDir: baseDir.trim(),
        fileAction
      })
      if (!res.ok) {
        showToast(res.error || '转换为实体文件夹失败', 'error')
        setConverting(false)
        return
      }
      if (rememberBaseDir) {
        await updateSettings({ customPhysicalGroupBaseDir: preview.resolvedBaseDir || baseDir.trim() })
      }
      await refreshAll()
      const fileText =
        res.filesProcessed > 0
          ? `，已${fileAction === 'move' ? '移动' : '复制'} ${res.filesProcessed} 个文件`
          : ''
      showToast(`已将「${group.name}」转为本地实体文件夹（创建 ${res.foldersCreated} 个目录${fileText}）`, 'success')
      onClose()
    } catch (err) {
      showToast(`转换失败：${err instanceof Error ? err.message : String(err)}`, 'error')
      setConverting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[76] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => {
        if (!converting) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)'
        }}
      >
        <div className="p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
              style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
            >
              <FolderSync className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-base font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                  将「{group.name}」转换为本地实体文件夹
                </h3>
                <button
                  type="button"
                  disabled={converting}
                  onClick={onClose}
                  className="p-1 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                将在本地硬盘为该分组及 {subgroupCount} 个子分组创建真实文件夹（共 {group.totalCount} 项素材），后续新建子分组、改名、粘贴或拖入都会自动同步到本地。
              </p>
            </div>
          </div>

          {/* Directory Picker */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium block" style={{ color: 'var(--text-secondary)' }}>
              本地存放位置
            </label>
            <div className="flex items-center gap-2">
              <div
                className="flex-1 min-w-0 h-9 px-3 rounded-md border flex items-center text-xs font-mono truncate"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: baseDir ? 'var(--text-primary)' : 'var(--text-muted)'
                }}
                title={baseDir || '尚未选择目录'}
              >
                {baseDir || '请选择一个文件夹或磁盘分区...'}
              </div>
              <button
                type="button"
                disabled={converting}
                onClick={handlePickDir}
                className="h-9 px-3 rounded-md border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)'
                }}
              >
                <FolderOpen className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>选择目录</span>
              </button>
            </div>

            {finalPathPreview && (
              <div
                className="rounded-lg border px-3 py-2 text-xs space-y-1"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)'
                }}
              >
                <div className="flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                  <HardDrive className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                  <span>最终生成的文件夹路径：</span>
                </div>
                <div className="font-mono break-all text-[11px]" style={{ color: 'var(--text-primary)' }}>
                  {finalPathPreview}
                </div>
                {preview.isDriveRoot && (
                  <div className="flex items-start gap-1.5 pt-0.5 text-[11px]" style={{ color: 'var(--accent)' }}>
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      你选择了磁盘根目录，为保持根目录整洁，将自动创建专属文件夹{' '}
                      <code className="font-mono font-semibold">{ROOT_CONTAINER}</code>。
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Existing files handling */}
          {group.totalCount > 0 && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium block" style={{ color: 'var(--text-secondary)' }}>
                已有素材文件处理方式
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={converting}
                  onClick={() => setFileAction('copy')}
                  className="p-2.5 rounded-lg border text-left transition-colors cursor-pointer"
                  style={{
                    backgroundColor: fileAction === 'copy' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: fileAction === 'copy' ? 'var(--accent)' : 'var(--border-subtle)'
                  }}
                >
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    复制到新文件夹（推荐）
                  </div>
                  <div className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    保留硬盘原文件，在新文件夹中复制一份
                  </div>
                </button>
                <button
                  type="button"
                  disabled={converting}
                  onClick={() => setFileAction('move')}
                  className="p-2.5 rounded-lg border text-left transition-colors cursor-pointer"
                  style={{
                    backgroundColor: fileAction === 'move' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: fileAction === 'move' ? 'var(--accent)' : 'var(--border-subtle)'
                  }}
                >
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    移动到新文件夹
                  </div>
                  <div className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    直接把原文件移到新文件夹，不占双份空间
                  </div>
                </button>
              </div>
            </div>
          )}

          <label
            className="flex items-center gap-2 text-xs cursor-pointer select-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            <input
              type="checkbox"
              checked={rememberBaseDir}
              disabled={converting}
              onChange={(e) => setRememberBaseDir(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
            />
            <span>记住该位置，作为后续新建本地实体文件夹的默认目录</span>
          </label>
        </div>

        <div
          className="px-5 py-3.5 border-t flex items-center justify-end gap-2"
          style={{
            backgroundColor: 'var(--bg-sidebar)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <button
            type="button"
            disabled={converting}
            onClick={onClose}
            className="h-9 px-3.5 rounded-md border text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            取消
          </button>
          <button
            type="button"
            disabled={converting || !baseDir.trim()}
            onClick={handleConvert}
            className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            {converting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{converting ? '正在转换...' : '开始转换为实体文件夹'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
