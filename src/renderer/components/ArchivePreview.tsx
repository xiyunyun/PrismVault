import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  File,
  FileArchive,
  Image as ImageIcon,
  List,
  Loader2,
  Search
} from 'lucide-react'
import type { ArchiveListResult, Asset } from '@shared/types'
import { formatFileSize } from '@shared/mediaTypes'
import { getArchiveEntryMediaUrl } from '../utils/mediaUrl'

interface ArchivePreviewProps {
  asset: Asset
}

export const ArchivePreview: React.FC<ArchivePreviewProps> = ({ asset }) => {
  const [data, setData] = useState<ArchiveListResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'reader' | 'files'>('reader')
  const [pageIdx, setPageIdx] = useState(0)
  const [search, setSearch] = useState('')
  const activeThumbRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setData(null)
    setPageIdx(0)
    setSearch('')
    window.api.assets
      .listArchiveEntries(asset.id)
      .then((res) => {
        if (!cancelled) {
          setData(res)
          setTab(res.imageCount > 0 ? 'reader' : 'files')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setData({ ok: false, entries: [], totalFiles: 0, imageCount: 0, error: String(err) })
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [asset.id])

  const imageEntries = useMemo(() => (data?.entries ?? []).filter((e) => e.isImage), [data])
  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    const all = data?.entries ?? []
    if (!q) return all
    return all.filter((e) => e.path.toLowerCase().includes(q))
  }, [data, search])

  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [pageIdx, tab])

  // Capture Left/Right arrows while in image reader mode so page-flipping doesn't switch assets
  useEffect(() => {
    if (tab !== 'reader' || imageEntries.length <= 1) return
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        e.stopPropagation()
        setPageIdx((i) => Math.max(0, i - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        e.stopPropagation()
        setPageIdx((i) => Math.min(imageEntries.length - 1, i + 1))
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [tab, imageEntries.length])

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-6 h-6 animate-spin" style={{ color: 'var(--accent)' }} />
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          正在读取压缩包目录...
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
          <div className="text-sm font-semibold">无法读取此压缩包</div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {data?.error || '文件可能已加密或损坏。'}
          </p>
          <button
            type="button"
            onClick={() => window.api.system.openExternal(asset.filePath)}
            className="h-9 px-4 rounded-md text-xs font-medium text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-solid)' }}
          >
            用系统解压软件打开
          </button>
        </div>
      </div>
    )
  }

  const currentImg = imageEntries[pageIdx] ?? null

  return (
    <div className="w-full h-full flex flex-col overflow-hidden">
      {/* Top Toolbar */}
      <div
        className="px-4 py-2 border-b flex items-center justify-between gap-3 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center p-0.5 rounded-md border" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              disabled={imageEntries.length === 0}
              onClick={() => setTab('reader')}
              className="px-2.5 h-7 rounded text-xs flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              style={{
                backgroundColor: tab === 'reader' ? 'var(--accent-solid)' : 'transparent',
                color: tab === 'reader' ? '#ffffff' : 'var(--text-secondary)'
              }}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              图片浏览 ({data.imageCount})
            </button>
            <button
              type="button"
              onClick={() => setTab('files')}
              className="px-2.5 h-7 rounded text-xs flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: tab === 'files' ? 'var(--accent-solid)' : 'transparent',
                color: tab === 'files' ? '#ffffff' : 'var(--text-secondary)'
              }}
            >
              <List className="w-3.5 h-3.5" />
              文件列表 ({data.totalFiles})
            </button>
          </div>

          {tab === 'reader' && currentImg && (
            <div className="flex items-center gap-2 min-w-0">
              {imageEntries.length > 1 && (
                <div
                  className="flex items-center rounded-md border overflow-hidden shrink-0"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                >
                  <button
                    type="button"
                    disabled={pageIdx <= 0}
                    onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
                    className="h-7 w-7 flex items-center justify-center hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
                    title="上一页 (←)"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span
                    className="px-2 text-xs font-mono tabular-nums border-x"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {pageIdx + 1} / {imageEntries.length}
                  </span>
                  <button
                    type="button"
                    disabled={pageIdx >= imageEntries.length - 1}
                    onClick={() => setPageIdx((i) => Math.min(imageEntries.length - 1, i + 1))}
                    className="h-7 w-7 flex items-center justify-center hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
                    title="下一页 (→)"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <span className="text-xs font-mono truncate" style={{ color: 'var(--text-secondary)' }} title={currentImg.path}>
                {imageEntries.length <= 1 ? `${pageIdx + 1} / ${imageEntries.length} · ` : ''}
                {currentImg.name}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => window.api.system.openExternal(asset.filePath)}
          className="h-7 px-2.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <ExternalLink className="w-3.5 h-3.5" />
          用系统打开
        </button>
      </div>

      {tab === 'reader' && currentImg ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Main image stage */}
          <div className="flex-1 min-h-0 relative flex items-center justify-center p-4 overflow-hidden select-none">
            <img
              key={currentImg.index}
              src={getArchiveEntryMediaUrl(asset.id, currentImg.index)}
              alt={currentImg.name}
              draggable={false}
              className="max-w-full max-h-full w-auto h-auto rounded-lg shadow-lg object-contain"
            />
            {pageIdx > 0 && (
              <button
                type="button"
                onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
                className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-16 rounded-xl bg-black/55 hover:bg-black/75 border border-white/15 text-white flex items-center justify-center cursor-pointer"
                title="上一页 (←)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            {pageIdx < imageEntries.length - 1 && (
              <button
                type="button"
                onClick={() => setPageIdx((i) => Math.min(imageEntries.length - 1, i + 1))}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-16 rounded-xl bg-black/55 hover:bg-black/75 border border-white/15 text-white flex items-center justify-center cursor-pointer"
                title="下一页 (→)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Bottom Thumbnail Strip */}
          {imageEntries.length > 1 && (
            <div
              className="h-20 px-3 py-2 border-t flex items-center gap-2 overflow-x-auto shrink-0"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              {imageEntries.map((img, i) => {
                const active = i === pageIdx
                return (
                  <button
                    key={img.index}
                    ref={active ? activeThumbRef : null}
                    type="button"
                    onClick={() => setPageIdx(i)}
                    className={`h-14 w-14 rounded-md overflow-hidden border-2 shrink-0 cursor-pointer relative transition-transform ${
                      active ? 'scale-105' : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{ borderColor: active ? 'var(--accent)' : 'transparent' }}
                    title={`${i + 1}. ${img.path}`}
                  >
                    <img
                      src={getArchiveEntryMediaUrl(asset.id, img.index)}
                      alt={img.name}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-4 gap-3">
          <div className="relative max-w-sm">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选压缩包内的文件名..."
              className="w-full h-8 pl-8 pr-3 rounded-md border text-xs outline-none focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div
            className="flex-1 min-h-0 overflow-auto rounded-lg border"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {filteredEntries.length === 0 ? (
              <div className="p-8 text-center text-xs flex flex-col items-center gap-2" style={{ color: 'var(--text-muted)' }}>
                <FileArchive className="w-8 h-8 opacity-40" />
                <span>没有匹配的文件</span>
              </div>
            ) : (
              <table className="w-full border-collapse text-xs">
                <thead className="sticky top-0" style={{ backgroundColor: 'var(--bg-elevated)' }}>
                  <tr className="text-left" style={{ color: 'var(--text-muted)' }}>
                    <th className="px-3 py-2 border-b font-medium" style={{ borderColor: 'var(--border-subtle)' }}>
                      路径
                    </th>
                    <th className="px-3 py-2 border-b font-medium w-24 text-right" style={{ borderColor: 'var(--border-subtle)' }}>
                      原始大小
                    </th>
                    <th className="px-3 py-2 border-b font-medium w-24 text-right" style={{ borderColor: 'var(--border-subtle)' }}>
                      压缩后
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEntries.map((entry) => {
                    const imgPos = entry.isImage ? imageEntries.findIndex((x) => x.index === entry.index) : -1
                    return (
                      <tr
                        key={entry.index}
                        onClick={() => {
                          if (imgPos >= 0) {
                            setPageIdx(imgPos)
                            setTab('reader')
                          }
                        }}
                        className={`border-b ${imgPos >= 0 ? 'cursor-pointer hover:bg-[var(--bg-hover)]' : ''}`}
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <td className="px-3 py-2 font-mono break-all">
                          <span className="inline-flex items-center gap-2">
                            {entry.isImage ? (
                              <ImageIcon className="w-3.5 h-3.5 shrink-0 text-sky-400" />
                            ) : (
                              <File className="w-3.5 h-3.5 shrink-0 opacity-55" />
                            )}
                            <span style={{ color: entry.isImage ? 'var(--accent)' : 'var(--text-primary)' }}>
                              {entry.path}
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {formatFileSize(entry.size)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {formatFileSize(entry.compressedSize)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
