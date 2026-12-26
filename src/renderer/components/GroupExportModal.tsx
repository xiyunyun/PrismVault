import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, FolderOutput, FolderOpen, Package, RefreshCw, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import type { GroupExportProgress, GroupExportResult } from '@shared/types'

export const GroupExportModal: React.FC = () => {
  const node = useLibraryStore((s) => s.exportGroupNode)
  const closeGroupExport = useLibraryStore((s) => s.closeGroupExport)
  const showToast = useLibraryStore((s) => s.showToast)

  const [format, setFormat] = useState<'zip' | 'folder'>('zip')
  const [includeSubgroups, setIncludeSubgroups] = useState(true)
  const [preserveTree, setPreserveTree] = useState(true)
  const [includeNotes, setIncludeNotes] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState<GroupExportProgress | null>(null)
  const [result, setResult] = useState<GroupExportResult | null>(null)

  useEffect(() => {
    const unsub = window.api.events.onGroupExportProgress((p) => {
      setProgress(p)
    })
    return unsub
  }, [])

  useEffect(() => {
    if (!node) return
    setResult(null)
    setProgress(null)
    setIncludeSubgroups(node.children.length > 0)
    setPreserveTree(true)
  }, [node?.id])

  useEffect(() => {
    if (!node) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        closeGroupExport()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [node, exporting, closeGroupExport])

  if (!node) return null

  const estimatedCount = includeSubgroups ? node.totalCount : node.assetCount

  const handleStartExport = async () => {
    if (exporting) return
    if (estimatedCount <= 0) {
      showToast('当前分组内没有可导出的素材', 'info')
      return
    }
    const targetPath = await window.api.groups.pickExportTarget({
      groupName: node.name,
      format
    })
    if (!targetPath) return

    setExporting(true)
    setResult(null)
    try {
      const res = await window.api.groups.exportAssets({
        groupId: node.id,
        format,
        targetPath,
        includeSubgroups,
        preserveTree: includeSubgroups ? preserveTree : false,
        includeNotes
      })
      setResult(res)
      if (!res.ok) {
        showToast(res.error || '导出分组失败', 'error')
      } else {
        showToast(`已导出 ${res.exported} 个素材`, 'success')
      }
    } catch {
      showToast('导出分组失败，请重试', 'error')
    } finally {
      setExporting(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => {
        if (!exporting) closeGroupExport()
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] rounded-2xl border shadow-2xl overflow-hidden flex flex-col"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)'
        }}
      >
        <div
          className="px-5 py-4 border-b flex items-center justify-between"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Package className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
            <div className="min-w-0">
              <h3 className="text-base font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                打包 / 导出分组素材
              </h3>
              <div className="flex items-center gap-1.5 text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: node.color }} />
                <span className="truncate font-medium">{node.name}</span>
                <span style={{ color: 'var(--text-muted)' }}>· 共 {estimatedCount} 项</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={closeGroupExport}
            className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {result && result.ok ? (
            <div className="space-y-4">
              <div
                className="rounded-xl border p-4 flex items-start gap-3"
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.1)',
                  borderColor: 'rgba(16, 185, 129, 0.35)'
                }}
              >
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1 text-xs">
                  <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    导出完成
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    成功导出 <strong>{result.exported}</strong> 个素材
                    {result.skippedMissing > 0 ? `，跳过离线 ${result.skippedMissing} 个` : ''}
                    {result.failed > 0 ? `，失败 ${result.failed} 个` : ''}
                  </div>
                  <div
                    className="font-mono text-[11px] break-all pt-1 select-text"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {result.outputPath}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => window.api.system.revealInExplorer(result.outputPath)}
                  className="h-9 px-3.5 rounded-md border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <FolderOpen className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                  <span>在资源管理器中打开</span>
                </button>
                <button
                  type="button"
                  onClick={closeGroupExport}
                  className="h-9 px-4 rounded-md text-xs font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-solid)' }}
                >
                  完成
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => setFormat('zip')}
                  className="p-3 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: format === 'zip' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: format === 'zip' ? 'var(--accent)' : 'var(--border-subtle)'
                  }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <Package className="w-4 h-4" style={{ color: format === 'zip' ? 'var(--accent)' : 'var(--text-muted)' }} />
                    <span>打包为 ZIP</span>
                  </div>
                  <div className="text-[11px] mt-1 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    方便发给同事或归档分享，支持大视频流式打包
                  </div>
                </button>

                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => setFormat('folder')}
                  className="p-3 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: format === 'folder' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: format === 'folder' ? 'var(--accent)' : 'var(--border-subtle)'
                  }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <FolderOutput className="w-4 h-4" style={{ color: format === 'folder' ? 'var(--accent)' : 'var(--text-muted)' }} />
                    <span>导出到文件夹</span>
                  </div>
                  <div className="text-[11px] mt-1 leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    原文件无损拷贝至新文件夹，不改变原库位置
                  </div>
                </button>
              </div>

              <div
                className="rounded-xl border p-3.5 space-y-2.5 text-xs"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                {node.children.length > 0 && (
                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={exporting}
                      checked={includeSubgroups}
                      onChange={(e) => setIncludeSubgroups(e.target.checked)}
                      className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer"
                    />
                    <span style={{ color: 'var(--text-primary)' }}>
                      包含所有子分组素材（共 {node.totalCount} 项）
                    </span>
                  </label>
                )}

                {node.children.length > 0 && (
                  <label
                    className={`flex items-center gap-2.5 select-none ${
                      includeSubgroups ? 'cursor-pointer' : 'opacity-45 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={exporting || !includeSubgroups}
                      checked={includeSubgroups && preserveTree}
                      onChange={(e) => setPreserveTree(e.target.checked)}
                      className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer"
                    />
                    <span style={{ color: 'var(--text-primary)' }}>
                      保留子分组目录层级结构
                    </span>
                  </label>
                )}

                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={exporting}
                    checked={includeNotes}
                    onChange={(e) => setIncludeNotes(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer"
                  />
                  <span style={{ color: 'var(--text-primary)' }}>
                    同步导出备注汇总（生成 <code className="font-mono text-[11px]">备注汇总.md</code>）
                  </span>
                </label>
              </div>

              {exporting && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                      <span className="truncate">
                        {progress?.currentFile ? `正在导出：${progress.currentFile}` : '正在准备导出...'}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums shrink-0" style={{ color: 'var(--accent)' }}>
                      {progress ? `${progress.processed} / ${progress.total}` : ''}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full overflow-hidden bg-black/20">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{
                        width: `${
                          progress && progress.total > 0
                            ? Math.max(4, Math.min(100, Math.round((progress.processed / progress.total) * 100)))
                            : 5
                        }%`,
                        backgroundColor: 'var(--accent-solid)'
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={closeGroupExport}
                  className="h-9 px-3.5 rounded-md border text-xs hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={exporting || estimatedCount <= 0}
                  onClick={() => void handleStartExport()}
                  className="h-9 px-4 rounded-md text-xs font-medium text-white disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-solid)' }}
                >
                  {exporting
                    ? '正在导出...'
                    : format === 'zip'
                      ? '选择保存位置并打包'
                      : '选择目录并导出'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
