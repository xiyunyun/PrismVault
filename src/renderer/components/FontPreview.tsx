import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  Sun,
  Type
} from 'lucide-react'
import type { Asset } from '@shared/types'
import { formatFileSize } from '@shared/mediaTypes'
import {
  groupFontAssetsIntoFamilies,
  pickBestMatchingStyle,
  type FontFamilyGroup,
  type FontStyleEntry
} from '../utils/fontFamily'
import { loadAssetFont } from '../utils/fontLoader'

const SAMPLE_STORAGE_KEY = 'pv_font_sample_text'

const SAMPLE_PRESETS = [
  { label: '中英混排', text: 'PrismVault 棱镜匣 — 设计灵感触手可及\nABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz 0123456789' },
  { label: '设计标题', text: '光影交错 · 构图至上\nCINEMATIC TYPOGRAPHY 2026' },
  { label: '极简字母', text: 'The quick brown fox jumps over the lazy dog.\nPACK MY BOX WITH FIVE DOZEN LIQUOR JUGS.' },
  { label: '数字标点', text: '0123456789  ¥1,299.00  $49.99  100%\n！？。，；：“”‘’（）【】《》—…·' },
  { label: 'UI 界面', text: '全部素材 · 我的收藏 · 最近添加\n搜索文件名、备注或路径（Ctrl + F）\n保存成功，已同步至本地文件夹。' }
]

const WATERFALL_SIZES = [14, 18, 24, 36, 52]

const FontWeightRow: React.FC<{
  entry: FontStyleEntry
  sampleLine: string
  letterSpacing: number
  textColor: string
  mutedColor: string
  isActive: boolean
  onSelect: () => void
}> = React.memo(({ entry, sampleLine, letterSpacing, textColor, mutedColor, isActive, onSelect }) => {
  const rowRef = useRef<HTMLButtonElement>(null)
  const [family, setFamily] = useState<string | null>(null)

  useEffect(() => {
    const el = rowRef.current
    if (!el) return
    let cancelled = false
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect()
          loadAssetFont(entry.asset.id).then((f) => {
            if (!cancelled && f) setFamily(f)
          })
        }
      },
      { rootMargin: '160px' }
    )
    observer.observe(el)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [entry.asset.id])

  return (
    <button
      ref={rowRef}
      type="button"
      onClick={onSelect}
      className="w-full py-2.5 px-2 rounded-lg flex items-baseline gap-4 overflow-hidden text-left hover:bg-white/5 cursor-pointer transition-colors"
      style={{ backgroundColor: isActive ? 'rgba(96, 165, 250, 0.1)' : 'transparent' }}
      title={`点击切换至 ${entry.asset.fileName}`}
    >
      <span
        className="w-28 shrink-0 text-xs font-mono truncate"
        style={{ color: isActive ? 'var(--accent)' : mutedColor }}
      >
        {entry.styleLabel}
      </span>
      <div
        className="min-w-0 flex-1 truncate text-2xl leading-snug"
        style={{
          fontFamily: family ? `"${family}", var(--app-font-family)` : undefined,
          letterSpacing: `${letterSpacing}px`,
          color: textColor
        }}
      >
        {sampleLine}
      </div>
    </button>
  )
})

FontWeightRow.displayName = 'FontWeightRow'

const FontFamilyListItem: React.FC<{
  group: FontFamilyGroup
  isPinnedFamily: boolean
  pinnedAssetId: number
  isHoveredFamily: boolean
  expanded: boolean
  onToggleExpand: () => void
  onSelectFamily: () => void
  onSelectStyle: (entry: FontStyleEntry) => void
  onHoverFamilyStart: () => void
  onHoverFamilyEnd: () => void
  onHoverStyleStart: (entry: FontStyleEntry) => void
}> = React.memo(
  ({
    group,
    isPinnedFamily,
    pinnedAssetId,
    isHoveredFamily,
    expanded,
    onToggleExpand,
    onSelectFamily,
    onSelectStyle,
    onHoverFamilyStart,
    onHoverFamilyEnd,
    onHoverStyleStart
  }) => {
    const rowRef = useRef<HTMLDivElement>(null)
    const [familyCss, setFamilyCss] = useState<string | null>(null)

    useEffect(() => {
      const el = rowRef.current
      if (!el) return
      let cancelled = false
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer.disconnect()
            loadAssetFont(group.representativeAsset.id).then((f) => {
              if (!cancelled && f) setFamilyCss(f)
            })
          }
        },
        { rootMargin: '120px' }
      )
      observer.observe(el)
      return () => {
        cancelled = true
        observer.disconnect()
      }
    }, [group.representativeAsset.id])

    const hasMultiple = group.styles.length > 1
    const singleExt = group.representativeAsset.ext.replace('.', '').toUpperCase()

    return (
      <div ref={rowRef} className="space-y-0.5">
        <div
          onClick={onSelectFamily}
          onMouseEnter={onHoverFamilyStart}
          onMouseLeave={onHoverFamilyEnd}
          className="w-full px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer border flex items-start gap-1.5"
          style={{
            backgroundColor: isPinnedFamily
              ? 'var(--bg-active)'
              : isHoveredFamily
                ? 'var(--bg-hover)'
                : 'transparent',
            borderColor: isPinnedFamily ? 'var(--accent)' : 'transparent'
          }}
        >
          {hasMultiple ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onToggleExpand()
              }}
              className="mt-0.5 p-0.5 rounded hover:bg-black/15 shrink-0 cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
              title={expanded ? '收起字重列表' : '展开字重列表'}
            >
              {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          <div className="min-w-0 flex-1">
            <div
              className="text-sm leading-snug truncate"
              style={{
                color: isPinnedFamily ? 'var(--accent)' : 'var(--text-primary)',
                fontFamily: familyCss ? `"${familyCss}", var(--app-font-family)` : undefined
              }}
              title={group.displayName}
            >
              {group.displayName}
            </div>
            <div
              className="flex items-center justify-between gap-2 mt-0.5 text-[11px] font-mono"
              style={{ color: 'var(--text-muted)' }}
            >
              <span>{hasMultiple ? `${group.styles.length} 种字重` : singleExt}</span>
              <span>{formatFileSize(group.representativeAsset.fileSize)}</span>
            </div>
          </div>
        </div>

        {hasMultiple && expanded && (
          <div className="pl-6 pr-1 py-0.5 space-y-0.5">
            {group.styles.map((st) => {
              const active = st.asset.id === pinnedAssetId
              return (
                <button
                  key={st.asset.id}
                  type="button"
                  onClick={() => onSelectStyle(st)}
                  onMouseEnter={() => onHoverStyleStart(st)}
                  onMouseLeave={onHoverFamilyEnd}
                  className="w-full px-2 py-1 rounded text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                  title={st.asset.fileName}
                >
                  <span className="truncate">{st.styleLabel}</span>
                  <span className="text-[10px] font-mono opacity-70 shrink-0">
                    {st.asset.ext.replace('.', '').toUpperCase()}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }
)

FontFamilyListItem.displayName = 'FontFamilyListItem'

interface FontPreviewProps {
  asset: Asset
  onSelectFontAsset?: (assetId: number) => void
}

export const FontPreview: React.FC<FontPreviewProps> = ({ asset, onSelectFontAsset }) => {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [libraryFonts, setLibraryFonts] = useState<Asset[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(true)
  const [pinnedAsset, setPinnedAsset] = useState<Asset>(asset)
  const [hoveredAsset, setHoveredAsset] = useState<Asset | null>(null)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set())

  const [activeFamilyCss, setActiveFamilyCss] = useState<string | null>(null)
  const [fontLoading, setFontLoading] = useState(false)
  const [fontError, setFontError] = useState(false)

  const [sampleText, setSampleText] = useState(() => {
    try {
      return localStorage.getItem(SAMPLE_STORAGE_KEY) || SAMPLE_PRESETS[0].text
    } catch {
      return SAMPLE_PRESETS[0].text
    }
  })
  const [fontSize, setFontSize] = useState(44)
  const [lineHeight, setLineHeight] = useState(1.45)
  const [letterSpacing, setLetterSpacing] = useState(0)
  const [align, setAlign] = useState<'left' | 'center' | 'right'>('left')
  const [canvasTheme, setCanvasTheme] = useState<'dark' | 'light'>('dark')

  // Sync external asset switch (prev/next arrows in InlinePreview)
  useEffect(() => {
    setPinnedAsset(asset)
    setHoveredAsset(null)
  }, [asset.id])

  // Load all font files from the library once for family grouping & hot-reload switching
  useEffect(() => {
    let cancelled = false
    setListLoading(true)
    window.api.assets
      .query({
        smartView: 'all',
        mediaTypes: [],
        extensions: ['.ttf', '.otf', '.woff', '.woff2'],
        groupId: null,
        rootId: null,
        search: '',
        sortField: 'name',
        sortOrder: 'asc',
        limit: 1000,
        offset: 0
      })
      .then((res) => {
        if (cancelled) return
        const hasCurrent = res.items.some((a) => a.id === asset.id)
        setLibraryFonts(hasCurrent ? res.items : [asset, ...res.items])
      })
      .catch(() => {
        if (!cancelled) setLibraryFonts([asset])
      })
      .finally(() => {
        if (!cancelled) setListLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [asset.id])

  const allFamilies = useMemo(() => groupFontAssetsIntoFamilies(libraryFonts), [libraryFonts])

  const familyByAssetId = useMemo(() => {
    const m = new Map<number, { family: FontFamilyGroup; style: FontStyleEntry }>()
    for (const fam of allFamilies) {
      for (const st of fam.styles) {
        m.set(st.asset.id, { family: fam, style: st })
      }
    }
    return m
  }, [allFamilies])

  const filteredFamilies = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return allFamilies
    return allFamilies.filter(
      (fam) =>
        fam.displayName.toLowerCase().includes(q) ||
        fam.styles.some(
          (st) => st.styleLabel.toLowerCase().includes(q) || st.asset.fileName.toLowerCase().includes(q)
        )
    )
  }, [allFamilies, search])

  const pinnedInfo = familyByAssetId.get(pinnedAsset.id) ?? null
  const previewTarget = hoverPreviewEnabled && hoveredAsset ? hoveredAsset : pinnedAsset
  const previewInfo = familyByAssetId.get(previewTarget.id) ?? pinnedInfo
  const previewFamily = previewInfo?.family ?? null
  const isHoverPreviewing = Boolean(hoverPreviewEnabled && hoveredAsset && hoveredAsset.id !== pinnedAsset.id)

  useEffect(() => {
    let cancelled = false
    setFontLoading(true)
    setFontError(false)
    loadAssetFont(previewTarget.id).then((fam) => {
      if (cancelled) return
      if (fam) {
        setActiveFamilyCss(fam)
        setFontError(false)
      } else {
        setActiveFamilyCss(null)
        setFontError(true)
      }
      setFontLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [previewTarget.id])

  const handleSampleChange = (val: string) => {
    setSampleText(val)
    try {
      localStorage.setItem(SAMPLE_STORAGE_KEY, val)
    } catch {
      // ignore storage errors
    }
  }

  const handlePinFont = useCallback(
    (item: Asset) => {
      setPinnedAsset(item)
      setHoveredAsset(null)
      onSelectFontAsset?.(item.id)
    },
    [onSelectFontAsset]
  )

  const handleToggleExpand = useCallback((key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const preferredWeightRank = pinnedInfo?.style.weightRank ?? 400
  const preferredItalic = pinnedInfo?.style.isItalic ?? false

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (filteredFamilies.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    const idx = filteredFamilies.findIndex((f) => f.key === pinnedInfo?.family.key)
    const nextIdx =
      e.key === 'ArrowDown'
        ? Math.min(filteredFamilies.length - 1, idx + 1)
        : Math.max(0, (idx === -1 ? 0 : idx) - 1)
    const targetFam = filteredFamilies[nextIdx]
    if (targetFam) {
      const best = pickBestMatchingStyle(targetFam, preferredWeightRank, preferredItalic)
      handlePinFont(best.asset)
    }
  }

  const fontCssFamily = activeFamilyCss
    ? `"${activeFamilyCss}", var(--app-font-family)`
    : 'var(--app-font-family)'

  const surfaceBg = canvasTheme === 'dark' ? '#141720' : '#ffffff'
  const surfaceText = canvasTheme === 'dark' ? '#f5f7fb' : '#141925'
  const surfaceMuted = canvasTheme === 'dark' ? 'rgba(203,213,225,0.65)' : 'rgba(67,80,102,0.65)'
  const surfaceBorder = canvasTheme === 'dark' ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.1)'

  const firstSampleLine = useMemo(
    () => (sampleText.split(/\r?\n/).find((l) => l.trim().length > 0) || 'PrismVault 棱镜匣 2026').slice(0, 60),
    [sampleText]
  )

  return (
    <div className="w-full h-full flex min-h-0 overflow-hidden">
      {/* Left Hot-Reload Font Family Switcher Sidebar */}
      {sidebarOpen && (
        <aside
          tabIndex={0}
          onKeyDown={handleListKeyDown}
          onMouseLeave={() => setHoveredAsset(null)}
          className="w-[264px] shrink-0 border-r flex flex-col min-h-0 outline-none"
          style={{
            backgroundColor: 'var(--bg-sidebar)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <div className="p-2.5 border-b space-y-2 shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-semibold flex items-center gap-1.5 min-w-0" style={{ color: 'var(--text-primary)' }}>
                <Type className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate">字体系列 ({filteredFamilies.length})</span>
              </span>
              <button
                type="button"
                onClick={() => setHoverPreviewEnabled((v) => !v)}
                className="px-2 py-0.5 rounded-full border text-[11px] cursor-pointer transition-colors shrink-0"
                style={{
                  backgroundColor: hoverPreviewEnabled ? 'var(--bg-active)' : 'transparent',
                  borderColor: hoverPreviewEnabled ? 'var(--accent)' : 'var(--border-subtle)',
                  color: hoverPreviewEnabled ? 'var(--accent)' : 'var(--text-muted)'
                }}
                title="开启后鼠标悬停任意字体系列即可实时切换右侧预览样式"
              >
                {hoverPreviewEnabled ? '悬停热预览：开' : '悬停热预览：关'}
              </button>
            </div>

            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              已智能归并 {libraryFonts.length} 个字体文件为 {allFamilies.length} 个系列
            </div>

            <div
              className="flex items-center gap-1.5 h-8 px-2.5 rounded-md border"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选字体系列或字重..."
                className="flex-1 bg-transparent outline-none text-xs placeholder:text-[var(--text-muted)]"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {listLoading ? (
              <div className="py-10 flex flex-col items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                <RefreshCw className="w-4 h-4 animate-spin" style={{ color: 'var(--accent)' }} />
                <span>正在归并字体系列...</span>
              </div>
            ) : filteredFamilies.length === 0 ? (
              <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                未找到匹配的字体系列
              </div>
            ) : (
              filteredFamilies.map((group) => (
                <FontFamilyListItem
                  key={group.key}
                  group={group}
                  isPinnedFamily={pinnedInfo?.family.key === group.key}
                  pinnedAssetId={pinnedAsset.id}
                  isHoveredFamily={Boolean(
                    hoverPreviewEnabled &&
                      hoveredAsset &&
                      familyByAssetId.get(hoveredAsset.id)?.family.key === group.key
                  )}
                  expanded={expandedKeys.has(group.key)}
                  onToggleExpand={() => handleToggleExpand(group.key)}
                  onSelectFamily={() => {
                    const best = pickBestMatchingStyle(group, preferredWeightRank, preferredItalic)
                    handlePinFont(best.asset)
                  }}
                  onSelectStyle={(st) => handlePinFont(st.asset)}
                  onHoverFamilyStart={() => {
                    if (!hoverPreviewEnabled) return
                    const best = pickBestMatchingStyle(group, preferredWeightRank, preferredItalic)
                    setHoveredAsset(best.asset)
                  }}
                  onHoverFamilyEnd={() => {
                    setHoveredAsset(null)
                  }}
                  onHoverStyleStart={(st) => {
                    if (hoverPreviewEnabled) setHoveredAsset(st.asset)
                  }}
                />
              ))
            )}
          </div>
        </aside>
      )}

      {/* Right Live Specimen Studio */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden">
        {/* Studio Toolbar */}
        <div
          className="px-4 py-2 border-b flex flex-wrap items-center gap-2 shrink-0"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="h-8 w-8 rounded-md border flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            title={sidebarOpen ? '收起字体系列列表' : '展开字体系列列表'}
          >
            {sidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
          </button>

          {/* Sample Presets */}
          <div className="flex items-center gap-1 flex-wrap">
            {SAMPLE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => handleSampleChange(p.text)}
                className="h-7 px-2.5 rounded-md border text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{
                  backgroundColor: sampleText === p.text ? 'var(--bg-active)' : 'var(--bg-elevated)',
                  borderColor: sampleText === p.text ? 'var(--accent)' : 'var(--border-subtle)',
                  color: sampleText === p.text ? 'var(--accent)' : 'var(--text-secondary)'
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex-1" />

          {/* Sliders */}
          <div className="flex items-center gap-3 text-xs shrink-0 flex-wrap">
            <label className="flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <span>字号</span>
              <input
                type="range"
                min={16}
                max={96}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
                className="w-20 accent-[var(--accent-solid)] cursor-pointer"
              />
              <span className="font-mono w-8 tabular-nums">{fontSize}</span>
            </label>

            <label className="flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <span>行距</span>
              <input
                type="range"
                min={1.1}
                max={2.2}
                step={0.05}
                value={lineHeight}
                onChange={(e) => setLineHeight(Number(e.target.value))}
                className="w-16 accent-[var(--accent-solid)] cursor-pointer"
              />
              <span className="font-mono w-8 tabular-nums">{lineHeight.toFixed(2)}</span>
            </label>

            <label className="flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <span>字距</span>
              <input
                type="range"
                min={-2}
                max={14}
                step={0.5}
                value={letterSpacing}
                onChange={(e) => setLetterSpacing(Number(e.target.value))}
                className="w-16 accent-[var(--accent-solid)] cursor-pointer"
              />
              <span className="font-mono w-7 tabular-nums">{letterSpacing}</span>
            </label>
          </div>

          {/* Alignment + Canvas Light/Dark + Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="flex items-center rounded-md border overflow-hidden"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
            >
              {(
                [
                  { id: 'left', icon: AlignLeft, title: '左对齐' },
                  { id: 'center', icon: AlignCenter, title: '居中' },
                  { id: 'right', icon: AlignRight, title: '右对齐' }
                ] as const
              ).map((a) => {
                const Icon = a.icon
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setAlign(a.id)}
                    className="h-7 w-7 flex items-center justify-center cursor-pointer"
                    style={{
                      backgroundColor: align === a.id ? 'var(--bg-active)' : 'transparent',
                      color: align === a.id ? 'var(--accent)' : 'var(--text-secondary)'
                    }}
                    title={a.title}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              onClick={() => setCanvasTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="h-7 w-7 rounded-md border flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              title={canvasTheme === 'dark' ? '切换为浅色预览纸面' : '切换为深色预览画板'}
            >
              {canvasTheme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => window.api.system.revealInExplorer(previewTarget.filePath)}
              className="h-7 px-2 rounded-md border text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              title="在资源管理器中定位"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>定位</span>
            </button>

            <button
              type="button"
              onClick={() => window.api.system.openExternal(previewTarget.filePath)}
              className="h-7 px-2.5 rounded-md text-xs font-medium text-white flex items-center gap-1 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
              title="调用系统字体查看器预览或安装"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>打开 / 安装</span>
            </button>
          </div>
        </div>

        {/* Specimen Scroll Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Active Font Indicator Bar */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="px-2 py-0.5 rounded font-mono font-semibold shrink-0"
                  style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                >
                  {previewTarget.ext.replace('.', '').toUpperCase()}
                </span>
                <span className="font-semibold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                  {previewFamily?.displayName || previewTarget.fileName}
                </span>
                {previewInfo && (
                  <span
                    className="px-2 py-0.5 rounded font-mono text-[11px]"
                    style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                  >
                    {previewInfo.style.styleLabel}
                  </span>
                )}
                {isHoverPreviewing && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                    style={{ backgroundColor: 'rgba(245, 158, 11, 0.16)', color: 'var(--warning)' }}
                  >
                    悬停热预览中（点击左侧固定）
                  </span>
                )}
                {fontLoading && (
                  <span className="flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    载入字体中...
                  </span>
                )}
                {fontError && (
                  <span style={{ color: 'var(--danger)' }}>
                    该字体文件可能已损坏或浏览器暂不支持直接解析
                  </span>
                )}
              </div>
              <span className="font-mono" style={{ color: 'var(--text-muted)' }}>
                {previewTarget.fileName} · {formatFileSize(previewTarget.fileSize)} · ↑/↓ 切系列
              </span>
            </div>

            {/* Weight / Style Switch Pills inside the active Font Family */}
            {previewFamily && previewFamily.styles.length > 1 && (
              <div
                className="flex flex-wrap items-center gap-1.5"
                onMouseLeave={() => setHoveredAsset(null)}
              >
                <span className="text-[11px] mr-1" style={{ color: 'var(--text-muted)' }}>
                  字重 / 样式（{previewFamily.styles.length}）：
                </span>
                {previewFamily.styles.map((st) => {
                  const isActiveStyle = st.asset.id === previewTarget.id
                  const isPinnedStyle = st.asset.id === pinnedAsset.id
                  return (
                    <button
                      key={st.asset.id}
                      type="button"
                      onClick={() => handlePinFont(st.asset)}
                      onMouseEnter={() => {
                        if (hoverPreviewEnabled) setHoveredAsset(st.asset)
                      }}
                      className="h-7 px-2.5 rounded-full border text-xs cursor-pointer transition-colors"
                      style={{
                        backgroundColor: isActiveStyle
                          ? 'var(--accent-solid)'
                          : isPinnedStyle
                            ? 'var(--bg-active)'
                            : 'var(--bg-elevated)',
                        borderColor: isActiveStyle || isPinnedStyle ? 'var(--accent)' : 'var(--border-subtle)',
                        color: isActiveStyle ? '#ffffff' : 'var(--text-secondary)'
                      }}
                      title={st.asset.fileName}
                    >
                      {st.styleLabel}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Hero Editable Specimen Box */}
          <div
            className="rounded-2xl border p-6 shadow-sm transition-colors"
            style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder }}
          >
            <textarea
              value={sampleText}
              onChange={(e) => handleSampleChange(e.target.value)}
              rows={4}
              spellCheck={false}
              className="w-full bg-transparent outline-none resize-y select-text"
              style={{
                fontFamily: fontCssFamily,
                fontSize: `${fontSize}px`,
                lineHeight,
                letterSpacing: `${letterSpacing}px`,
                textAlign: align,
                color: surfaceText
              }}
              placeholder="在此输入任意文字实时试打预览..."
            />
          </div>

          {/* All Weights Side-by-Side Comparison within Current Family */}
          {previewFamily && previewFamily.styles.length > 1 && (
            <div
              className="rounded-2xl border p-5 space-y-2"
              style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder }}
            >
              <div className="text-xs font-semibold tracking-wide" style={{ color: surfaceMuted }}>
                全字重同屏对比（点击任意字重切换）
              </div>
              <div className="divide-y" style={{ borderColor: surfaceBorder }}>
                {previewFamily.styles.map((st) => (
                  <FontWeightRow
                    key={st.asset.id}
                    entry={st}
                    sampleLine={firstSampleLine}
                    letterSpacing={letterSpacing}
                    textColor={surfaceText}
                    mutedColor={surfaceMuted}
                    isActive={st.asset.id === previewTarget.id}
                    onSelect={() => handlePinFont(st.asset)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Multi-size Waterfall */}
          <div
            className="rounded-2xl border p-5 space-y-3"
            style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder }}
          >
            <div className="text-xs font-semibold tracking-wide" style={{ color: surfaceMuted }}>
              字号阶梯对比（瀑布流）
            </div>
            <div className="divide-y" style={{ borderColor: surfaceBorder }}>
              {WATERFALL_SIZES.map((sz) => (
                <div
                  key={sz}
                  className="py-2.5 flex items-baseline gap-4 overflow-hidden"
                  style={{ borderColor: surfaceBorder }}
                >
                  <span
                    className="w-11 shrink-0 text-xs font-mono tabular-nums"
                    style={{ color: surfaceMuted }}
                  >
                    {sz}px
                  </span>
                  <div
                    className="min-w-0 flex-1 truncate"
                    style={{
                      fontFamily: fontCssFamily,
                      fontSize: `${sz}px`,
                      letterSpacing: `${letterSpacing}px`,
                      color: surfaceText,
                      lineHeight: 1.28
                    }}
                  >
                    {firstSampleLine}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Character / Glyph Strip */}
          <div
            className="rounded-2xl border p-5 space-y-2.5"
            style={{ backgroundColor: surfaceBg, borderColor: surfaceBorder }}
          >
            <div className="text-xs font-semibold tracking-wide" style={{ color: surfaceMuted }}>
              常用字符概览
            </div>
            <div
              className="text-2xl leading-relaxed break-all select-text space-y-1.5"
              style={{ fontFamily: fontCssFamily, color: surfaceText }}
            >
              <div>ABCDEFGHIJKLMNOPQRSTUVWXYZ</div>
              <div>abcdefghijklmnopqrstuvwxyz</div>
              <div>0123456789  !@#$%^&amp;*()_+-=[]&#123;&#125;;:&apos;&quot;,.?/</div>
              <div style={{ color: surfaceMuted }}>
                永和九年，岁在癸丑，暮春之初，会于会稽山阴之兰亭。
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
