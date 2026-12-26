import React, { useEffect, useState } from 'react'
import { AlertCircle, ExternalLink, FileSpreadsheet, FileText, Loader2, Presentation } from 'lucide-react'
import type { Asset, OfficePreviewData } from '@shared/types'

interface OfficePreviewProps {
  asset: Asset
}

export const OfficePreview: React.FC<OfficePreviewProps> = ({ asset }) => {
  const [data, setData] = useState<OfficePreviewData | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeSheetIdx, setActiveSheetIdx] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setData(null)
    setActiveSheetIdx(0)
    window.api.assets
      .readOfficeContent(asset.id)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) {
          const kind =
            asset.ext.toLowerCase() === '.xlsx'
              ? 'xlsx'
              : asset.ext.toLowerCase() === '.pptx'
                ? 'pptx'
                : 'docx'
          setData({ ok: false, kind, error: String(err) })
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [asset.id, asset.ext])

  const lower = asset.ext.toLowerCase()
  const accentColor = lower === '.xlsx' ? '#10b981' : lower === '.pptx' ? '#f97316' : '#3b82f6'
  const label = lower === '.xlsx' ? 'Excel 工作簿' : lower === '.pptx' ? 'PowerPoint 演示文稿' : 'Word 文档'
  const Icon = lower === '.xlsx' ? FileSpreadsheet : lower === '.pptx' ? Presentation : FileText

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: accentColor }} />
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          正在读取 {label} 内容...
        </span>
      </div>
    )
  }

  if (!data || !data.ok) {
    return (
      <div className="w-full h-full flex items-center justify-center p-6">
        <div
          className="max-w-md rounded-xl border p-6 text-center space-y-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <AlertCircle className="w-10 h-10 mx-auto text-amber-400" />
          <div className="text-sm font-semibold">无法离线预览此文档</div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {data?.error || '文件可能已加密或格式不受支持。'}
          </p>
          <button
            type="button"
            onClick={() => window.api.system.openExternal(asset.filePath)}
            className="h-9 px-4 rounded-md text-xs font-medium text-white cursor-pointer"
            style={{ backgroundColor: accentColor }}
          >
            用系统办公软件打开
          </button>
        </div>
      </div>
    )
  }

  const activeSheet = data.sheets?.[activeSheetIdx]

  return (
    <div className="w-full h-full flex flex-col overflow-hidden">
      {/* Top Info Strip */}
      <div
        className="px-4 py-2 border-b flex items-center justify-between gap-3 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 text-xs min-w-0">
          <Icon className="w-4 h-4 shrink-0" style={{ color: accentColor }} />
          <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {label}离线文字预览
          </span>
          {data.kind === 'docx' && data.paragraphs && (
            <span style={{ color: 'var(--text-muted)' }}>· {data.paragraphs.length} 段</span>
          )}
          {data.kind === 'xlsx' && data.sheets && (
            <span style={{ color: 'var(--text-muted)' }}>· {data.sheets.length} 个工作表</span>
          )}
          {data.kind === 'pptx' && data.slides && (
            <span style={{ color: 'var(--text-muted)' }}>· {data.slides.length} 页幻灯片</span>
          )}
          {data.truncated && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400">内容较长，已截断显示</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => window.api.system.openExternal(asset.filePath)}
          className="h-7 px-2.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <ExternalLink className="w-3.5 h-3.5" style={{ color: accentColor }} />
          用系统办公软件打开
        </button>
      </div>

      {/* Sheet tabs for XLSX */}
      {data.kind === 'xlsx' && data.sheets && data.sheets.length > 0 && (
        <div
          className="px-3 py-1.5 border-b flex items-center gap-1 overflow-x-auto shrink-0"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          {data.sheets.map((s, idx) => (
            <button
              key={`${s.name}-${idx}`}
              type="button"
              onClick={() => setActiveSheetIdx(idx)}
              className="px-3 h-7 rounded-md text-xs font-medium shrink-0 cursor-pointer transition-colors"
              style={{
                backgroundColor: idx === activeSheetIdx ? accentColor : 'transparent',
                color: idx === activeSheetIdx ? '#ffffff' : 'var(--text-secondary)'
              }}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-auto p-6 select-text">
        {data.kind === 'docx' && (
          <div
            className="max-w-3xl mx-auto rounded-xl border shadow-sm px-9 py-8 space-y-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {(data.paragraphs ?? []).length === 0 ? (
              <div className="text-sm text-center py-8" style={{ color: 'var(--text-muted)' }}>
                （未提取到文字内容）
              </div>
            ) : (
              data.paragraphs!.map((p, idx) =>
                p.isHeading ? (
                  <h2
                    key={idx}
                    className="text-lg font-bold pt-2 pb-1 leading-snug"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {p.text}
                  </h2>
                ) : (
                  <p
                    key={idx}
                    className="text-sm leading-7 whitespace-pre-wrap break-words m-0"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {p.text}
                  </p>
                )
              )
            )}
          </div>
        )}

        {data.kind === 'xlsx' && activeSheet && (
          <div className="space-y-2">
            {activeSheet.truncated && (
              <div className="text-xs px-3 py-1.5 rounded bg-amber-500/12 text-amber-400 inline-block">
                当前工作表共 {activeSheet.totalRows} 行，仅展示前 {activeSheet.rows.length} 行
              </div>
            )}
            <div
              className="rounded-lg border overflow-auto"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {activeSheet.rows.length === 0 ? (
                    <tr>
                      <td className="p-6 text-center" style={{ color: 'var(--text-muted)' }}>
                        （空工作表）
                      </td>
                    </tr>
                  ) : (
                    activeSheet.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className={rIdx === 0 ? 'font-semibold' : ''}
                        style={{
                          backgroundColor: rIdx === 0 ? 'var(--bg-elevated)' : rIdx % 2 === 0 ? 'rgba(128,128,128,0.04)' : 'transparent'
                        }}
                      >
                        <td
                          className="px-2 py-1.5 border-r border-b text-right font-mono select-none w-10"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                        >
                          {rIdx + 1}
                        </td>
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="px-2.5 py-1.5 border-r border-b whitespace-nowrap max-w-[260px] truncate"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                            title={cell}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {data.kind === 'pptx' && (
          <div className="max-w-4xl mx-auto grid grid-cols-1 gap-4">
            {(data.slides ?? []).length === 0 ? (
              <div className="text-sm text-center py-8" style={{ color: 'var(--text-muted)' }}>
                （未提取到幻灯片文字）
              </div>
            ) : (
              data.slides!.map((slide) => (
                <div
                  key={slide.index}
                  className="rounded-xl border p-6 shadow-sm space-y-2.5"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="px-2 py-0.5 rounded text-xs font-mono font-bold shrink-0"
                      style={{ backgroundColor: 'rgba(249, 115, 22, 0.16)', color: accentColor }}
                    >
                      #{slide.index}
                    </span>
                    <div className="text-base font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                      {slide.title}
                    </div>
                  </div>
                  {slide.paragraphs.length > 0 && (
                    <div className="pl-11 space-y-1.5">
                      {slide.paragraphs.map((line, i) => (
                        <div key={i} className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  )
}
