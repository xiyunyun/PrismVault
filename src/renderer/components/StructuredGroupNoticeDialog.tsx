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
              关于结构化自定义分组与本地文件夹结构
            </h3>

            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              自定义分组在默认情况下<strong style={{ color: 'var(--text-primary)' }}>不会改变</strong>
              你电脑硬盘上的本地文件夹与文件结构，所有增删改、拖拽调整层级和归类仅保存在 PrismVault 索引库中。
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
                如果你希望<strong style={{ color: 'var(--text-primary)' }}>通过结构化转换生成的自定义分组</strong>
                在新建子分组、重命名、拖拽改层级或拖入素材时<strong style={{ color: 'var(--text-primary)' }}>同步改变本地文件夹结构</strong>，
                可前往{' '}
                <strong style={{ color: 'var(--accent)' }}>「设置 → 索引目录源」</strong>{' '}
                中开启「结构化分组变更同步到本地文件夹」功能（仅限结构化分组生效，普通手动创建的自定义分组不会影响本地目录）。
              </div>
            </div>

            <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
              此提示仅在首次使用时显示一次；日后可随时将鼠标悬停在「自定义分组」旁的小感叹号图标上重新查看。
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
            {locked ? `我已知晓 (${remaining}s)` : '我已知晓'}
          </button>
        </div>
      </div>
    </div>
  )
}
