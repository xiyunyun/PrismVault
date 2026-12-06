import React, { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { FolderSync, Info, Settings } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'

const FORCED_SECONDS = 3

export const StructuredGroupNoticeDialog: React.FC = () => {
  const { dialog, finishStructuredGroupNotice, openSettings } = useLibraryStore(
    useShallow((s) => ({
      dialog: s.structuredGroupNoticeDialog,
      finishStructuredGroupNotice: s.finishStructuredGroupNotice,
      openSettings: s.openSettings
    }))
  )

  const [remaining, setRemaining] = useState(FORCED_SECONDS)

  useEffect(() => {
    if (!dialog) return
    setRemaining(FORCED_SECONDS)
    const timer = window.setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer)
          return 0
        }
        return prev - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [dialog])

  if (!dialog) return null

  const locked = remaining > 0

  return (
    <div className="fixed inset-0 z-[94] flex items-center justify-center bg-black/60 backdrop-blur-[3px] p-4">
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
            <FolderSync className="w-5 h-5" />
          </div>

          <div className="flex-1 min-w-0 space-y-2.5">
            <h3 className="text-base font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
              关于目录结构分组与本地文件夹
            </h3>

            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              生成的目录结构分组在默认情况下<strong style={{ color: 'var(--text-primary)' }}>不会改变</strong>
              硬盘上的本地文件夹，所有改名、拖拽调整和归类仅保存在素材库中。
            </p>

            <div
              className="rounded-lg border p-3 text-xs leading-relaxed flex items-start gap-2"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)'
              }}
            >
              <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
              <div>
                如需在修改这些分组时<strong style={{ color: 'var(--text-primary)' }}>同步修改本地文件夹</strong>，可前往{' '}
                <strong style={{ color: 'var(--accent)' }}>「设置 → 文件夹与分组」</strong>{' '}
                开启「目录结构分组同步到本地文件夹」（仅对该类分组生效）。
              </div>
            </div>

            <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
              此提示仅显示一次，之后可随时将鼠标移到左侧「用户分组」旁的感叹号上查看。
            </div>
          </div>
        </div>

        <div
          className="px-5 py-3.5 border-t flex items-center justify-between gap-2.5"
          style={{
            backgroundColor: 'var(--bg-sidebar)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <button
            type="button"
            disabled={locked}
            onClick={async () => {
              await finishStructuredGroupNotice()
              openSettings('sources')
            }}
            className="h-9 px-3 rounded-md border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>前往设置查看</span>
          </button>

          <button
            type="button"
            disabled={locked}
            onClick={() => void finishStructuredGroupNotice()}
            className="h-9 px-5 rounded-md text-sm font-medium text-white disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-opacity hover:opacity-90 tabular-nums"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            {locked ? `我知道了 (${remaining}s)` : '我知道了'}
          </button>
        </div>
      </div>
    </div>
  )
}
