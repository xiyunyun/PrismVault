import React, { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ArrowRightLeft, Copy, FolderInput, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'

export const GroupDragDropDialog: React.FC = () => {
  const { dialog, finishGroupDragDrop } = useLibraryStore(
    useShallow((s) => ({
      dialog: s.groupDragDropDialog,
      finishGroupDragDrop: s.finishGroupDragDrop
    }))
  )

  const [dontAskAgain, setDontAskAgain] = useState(false)

  useEffect(() => {
    if (!dialog) return
    setDontAskAgain(false)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        finishGroupDragDrop('cancel', false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dialog, finishGroupDragDrop])

  if (!dialog) return null

  const { assetIds, targetGroup, isPhysicalTarget } = dialog
  const count = assetIds.length

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => finishGroupDragDrop('cancel', false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl border shadow-2xl overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)'
        }}
      >
        <div className="p-5 flex items-start gap-3.5">
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
            style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
          >
            <ArrowRightLeft className="w-5 h-5" />
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                拖拽素材至分组「{targetGroup.name}」
              </h3>
              <button
                type="button"
                onClick={() => finishGroupDragDrop('cancel', false)}
                className="p-1 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              本次将 <strong style={{ color: 'var(--text-primary)' }}>{count}</strong> 个素材拖入「
              <strong style={{ color: 'var(--text-primary)' }}>{targetGroup.name}</strong>」，请选择执行方式：
            </p>

            <div
              className="text-xs leading-relaxed px-3 py-2.5 rounded-lg border space-y-1.5"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)'
              }}
            >
              <div>
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  移动：
                </span>
                {isPhysicalTarget
                  ? '将原文件移动到目标本地文件夹，并从原分组移出。'
                  : '从原分组移出，仅放入目标分组（不改动硬盘原文件）。'}
              </div>
              <div>
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  复制：
                </span>
                {isPhysicalTarget
                  ? '在目标本地文件夹中复制一份，原文件与原分组保持不变。'
                  : '原分组与目标分组中同时保留该素材。'}
              </div>
            </div>

            <label
              className="flex items-center gap-2 pt-1 text-xs cursor-pointer select-none"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={dontAskAgain}
                onChange={(e) => setDontAskAgain(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
              />
              <span>今后不再提示（可在「设置 → 操作与交互」中随时修改）</span>
            </label>
          </div>
        </div>

        <div
          className="px-5 py-3.5 border-t flex flex-wrap items-center justify-end gap-2"
          style={{
            backgroundColor: 'var(--bg-sidebar)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <button
            type="button"
            onClick={() => finishGroupDragDrop('cancel', false)}
            className="h-9 px-3.5 rounded-md border text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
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
            onClick={() => finishGroupDragDrop('copy', dontAskAgain)}
            className="h-9 px-3.5 rounded-md border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)'
            }}
          >
            <Copy className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
            <span>复制（保留原处）</span>
          </button>
          <button
            type="button"
            onClick={() => finishGroupDragDrop('move', dontAskAgain)}
            className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            <FolderInput className="w-3.5 h-3.5" />
            <span>移动（推荐）</span>
          </button>
        </div>
      </div>
    </div>
  )
}
