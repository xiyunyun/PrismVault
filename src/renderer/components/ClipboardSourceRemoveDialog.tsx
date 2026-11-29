import React, { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { AlertTriangle, FolderArchive, Trash2, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'

export const ClipboardSourceRemoveDialog: React.FC = () => {
  const { dialog, finishClipboardRemove } = useLibraryStore(
    useShallow((s) => ({
      dialog: s.clipboardRemoveDialog,
      finishClipboardRemove: s.finishClipboardRemove
    }))
  )

  const [dontAskAgain, setDontAskAgain] = useState(false)

  useEffect(() => {
    if (!dialog) return
    setDontAskAgain(false)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        finishClipboardRemove('cancel', false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dialog, finishClipboardRemove])

  if (!dialog) return null

  const { source } = dialog

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => finishClipboardRemove('cancel', false)}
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
            style={{ backgroundColor: 'rgba(245, 158, 11, 0.15)', color: 'var(--warning)' }}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>

          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                移除剪贴板导入索引源「{source.alias}」
              </h3>
              <button
                type="button"
                onClick={() => finishClipboardRemove('cancel', false)}
                className="p-1 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              该目录为 PrismVault 剪贴板 / 拖放导入的托管存放目录（当前包含{' '}
              <strong style={{ color: 'var(--text-primary)' }}>{source.assetCount}</strong> 个已索引素材）。移除索引时，是否同时将这些本地副本移至 Windows 系统回收站？
            </p>

            <div
              className="text-xs leading-relaxed px-3 py-2 rounded-md border break-all font-mono"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)'
              }}
            >
              {source.path}
            </div>

            <label className="flex items-center gap-2 pt-1 text-xs cursor-pointer select-none" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={dontAskAgain}
                onChange={(e) => setDontAskAgain(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
              />
              <span>今后不再弹出此提示（可在「设置 → 媒体与缓存」中随时修改）</span>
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
            onClick={() => finishClipboardRemove('cancel', false)}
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
            onClick={() => finishClipboardRemove('keep_files', dontAskAgain)}
            className="h-9 px-3.5 rounded-md border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)'
            }}
          >
            <FolderArchive className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
            <span>仅移除索引（保留本地文件）</span>
          </button>
          <button
            type="button"
            onClick={() => finishClipboardRemove('trash_files', dontAskAgain)}
            className="h-9 px-3.5 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--danger)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>同时移至回收站并移除</span>
          </button>
        </div>
      </div>
    </div>
  )
}
