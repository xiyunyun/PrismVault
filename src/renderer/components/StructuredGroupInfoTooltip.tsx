import React, { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, FolderSync } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'

interface StructuredGroupInfoTooltipProps {
  className?: string
}

export const StructuredGroupInfoTooltip: React.FC<StructuredGroupInfoTooltipProps> = ({ className = '' }) => {
  const syncEnabled = useLibraryStore((s) => s.settings.syncStructuredGroupsToDisk)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  const handleOpen = () => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const cardW = 300
    const cardH = 168
    const pad = 10
    let left = rect.left + rect.width / 2 - cardW / 2
    left = Math.max(pad, Math.min(left, window.innerWidth - cardW - pad))
    let top = rect.bottom + 8
    if (top + cardH > window.innerHeight - pad) {
      top = Math.max(pad, rect.top - cardH - 8)
    }
    setPos({ left, top })
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onMouseEnter={handleOpen}
        onMouseLeave={() => setPos(null)}
        onFocus={handleOpen}
        onBlur={() => setPos(null)}
        onClick={(e) => e.stopPropagation()}
        aria-label="分组与本地文件夹说明"
        className={`inline-flex items-center justify-center w-5 h-5 rounded-full hover:bg-[var(--bg-hover)] transition-colors cursor-help shrink-0 ${className}`}
        style={{ color: syncEnabled ? 'var(--accent)' : 'var(--text-muted)' }}
      >
        <AlertCircle className="w-3.5 h-3.5" />
      </button>

      {pos &&
        createPortal(
          <div
            className="pointer-events-none fixed z-[97] w-[300px] rounded-xl border p-3.5 shadow-2xl space-y-2 text-xs leading-relaxed"
            style={{
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)'
            }}
          >
            <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
              <FolderSync className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span>分组与本地文件夹说明</span>
            </div>
            <p>
              通过「按目录生成分组」创建的分组，默认<strong style={{ color: 'var(--text-primary)' }}>不会</strong>修改硬盘上的文件夹结构。如需同步修改本地文件夹，可前往{' '}
              <strong style={{ color: 'var(--accent)' }}>设置 → 文件夹与分组</strong>{' '}
              开启对应开关。
            </p>
            <div
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[0.7rem] font-medium"
              style={{
                backgroundColor: syncEnabled ? 'rgba(245, 158, 11, 0.16)' : 'var(--bg-elevated)',
                color: syncEnabled ? 'var(--warning)' : 'var(--text-muted)'
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: syncEnabled ? 'var(--warning)' : 'var(--text-muted)' }}
              />
              <span>
                {syncEnabled ? '已开启：目录结构分组同步本地文件夹' : '当前默认：仅保存在软件内，不改本地目录'}
              </span>
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
