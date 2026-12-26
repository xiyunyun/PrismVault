import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ArrowLeft, ArrowRight, Download, LayoutGrid, Loader2, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { getFileMediaUrl } from '../utils/mediaUrl'
import type { Asset } from '@shared/types'

type CollageLayout = 'grid' | 'horizontal' | 'vertical' | 'masonry'
type FitMode = 'contain' | 'cover'

const BG_PRESETS = [
  { label: '深色', value: '#111318' },
  { label: '中性灰', value: '#808080' },
  { label: '纯白', value: '#ffffff' },
  { label: '透明', value: 'transparent' }
]

interface LoadedImg {
  asset: Asset
  img: HTMLImageElement
  w: number
  h: number
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, rr)
}

function renderCollageToCanvas(
  canvas: HTMLCanvasElement,
  items: LoadedImg[],
  opts: {
    layout: CollageLayout
    targetWidth: number
    gap: number
    padding: number
    radius: number
    bg: string
    fit: FitMode
    showLabels: boolean
  }
) {
  if (items.length === 0) return
  const { layout, targetWidth, gap, padding, radius, bg, fit, showLabels } = opts
  const labelH = showLabels ? Math.round(Math.max(22, targetWidth * 0.016)) : 0
  const innerW = Math.max(100, targetWidth - padding * 2)

  interface Placement {
    item: LoadedImg
    x: number
    y: number
    w: number
    h: number
  }
  const placements: Placement[] = []
  let canvasW = targetWidth
  let canvasH = targetWidth

  if (layout === 'horizontal') {
    const rowH = Math.max(
      180,
      Math.round(
        (innerW - gap * (items.length - 1)) /
          items.reduce((sum, it) => sum + it.w / Math.max(1, it.h), 0)
      )
    )
    let cx = padding
    for (const it of items) {
      const iw = Math.round(rowH * (it.w / Math.max(1, it.h)))
      placements.push({ item: it, x: cx, y: padding, w: iw, h: rowH })
      cx += iw + gap
    }
    canvasW = cx - gap + padding
    canvasH = padding * 2 + rowH + labelH
  } else if (layout === 'vertical') {
    let cy = padding
    for (const it of items) {
      const ih = Math.round(innerW * (it.h / Math.max(1, it.w)))
      placements.push({ item: it, x: padding, y: cy, w: innerW, h: ih })
      cy += ih + gap + labelH
    }
    canvasW = targetWidth
    canvasH = cy - gap + padding
  } else if (layout === 'masonry') {
    const cols = items.length <= 2 ? 2 : items.length <= 6 ? 3 : 4
    const colW = (innerW - gap * (cols - 1)) / cols
    const colY = new Array<number>(cols).fill(padding)
    for (const it of items) {
      let bestCol = 0
      for (let c = 1; c < cols; c++) {
        if (colY[c] < colY[bestCol]) bestCol = c
      }
      const ih = Math.round(colW * (it.h / Math.max(1, it.w)))
      placements.push({
        item: it,
        x: padding + bestCol * (colW + gap),
        y: colY[bestCol],
        w: colW,
        h: ih
      })
      colY[bestCol] += ih + gap + labelH
    }
    canvasW = targetWidth
    canvasH = Math.max(...colY) - gap + padding
  } else {
    // Balanced smart grid
    const cols = Math.ceil(Math.sqrt(items.length))
    const rows = Math.ceil(items.length / cols)
    const cellW = (innerW - gap * (cols - 1)) / cols
    const avgRatio =
      items.reduce((s, it) => s + it.w / Math.max(1, it.h), 0) / items.length
    const clampedRatio = Math.max(0.65, Math.min(1.85, avgRatio || 1.33))
    const cellH = Math.round(cellW / clampedRatio)

    items.forEach((it, idx) => {
      const r = Math.floor(idx / cols)
      const c = idx % cols
      placements.push({
        item: it,
        x: padding + c * (cellW + gap),
        y: padding + r * (cellH + gap + labelH),
        w: cellW,
        h: cellH
      })
    })
    canvasW = targetWidth
    canvasH = padding * 2 + rows * (cellH + labelH) + Math.max(0, rows - 1) * gap
  }

  // Keep canvas safely inside browser pixel caps
  const maxDim = 8192
  const scale = Math.min(1, maxDim / Math.max(canvasW, canvasH, 1))
  canvas.width = Math.max(1, Math.round(canvasW * scale))
  canvas.height = Math.max(1, Math.round(canvasH * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, canvasW, canvasH)

  if (bg !== 'transparent') {
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, canvasW, canvasH)
  }

  const labelColor = bg === '#ffffff' ? '#1e293b' : '#e2e8f0'

  for (const p of placements) {
    const { item, x, y, w, h } = p
    ctx.save()
    drawRoundedRect(ctx, x, y, w, h, radius)
    ctx.clip()

    const imgRatio = item.w / Math.max(1, item.h)
    const boxRatio = w / Math.max(1, h)
    if (fit === 'cover') {
      let sx = 0
      let sy = 0
      let sw = item.w
      let sh = item.h
      if (imgRatio > boxRatio) {
        sw = item.h * boxRatio
        sx = (item.w - sw) / 2
      } else {
        sh = item.w / boxRatio
        sy = (item.h - sh) / 2
      }
      ctx.drawImage(item.img, sx, sy, sw, sh, x, y, w, h)
    } else {
      let dw = w
      let dh = h
      if (imgRatio > boxRatio) {
        dh = w / imgRatio
      } else {
        dw = h * imgRatio
      }
      const dx = x + (w - dw) / 2
      const dy = y + (h - dh) / 2
      ctx.drawImage(item.img, dx, dy, dw, dh)
    }
    ctx.restore()

    if (showLabels) {
      ctx.fillStyle = labelColor
      ctx.font = `${Math.max(12, Math.round(labelH * 0.62))}px sans-serif`
      ctx.textBaseline = 'middle'
      ctx.fillText(item.asset.fileName, x + 2, y + h + labelH / 2, w - 4)
    }
  }
}

export const CollageModal: React.FC = () => {
  const { collageAssetIds, assetById, closeCollage, refreshAll, showToast } = useLibraryStore(
    useShallow((s) => ({
      collageAssetIds: s.collageAssetIds,
      assetById: s.assetById,
      closeCollage: s.closeCollage,
      refreshAll: s.refreshAll,
      showToast: s.showToast
    }))
  )

  const [orderedIds, setOrderedIds] = useState<number[]>(collageAssetIds)
  const [loadedItems, setLoadedItems] = useState<LoadedImg[]>([])
  const [loading, setLoading] = useState(true)
  const [layout, setLayout] = useState<CollageLayout>('masonry')
  const [targetWidth, setTargetWidth] = useState(2560)
  const [gap, setGap] = useState(16)
  const [radius, setRadius] = useState(10)
  const [bg, setBg] = useState('#111318')
  const [fit, setFit] = useState<FitMode>('cover')
  const [showLabels, setShowLabels] = useState(false)
  const [format, setFormat] = useState<'png' | 'jpg'>('png')
  const [exporting, setExporting] = useState(false)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    setOrderedIds(collageAssetIds)
  }, [collageAssetIds])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) closeCollage()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeCollage, exporting])

  const initialAssets = useMemo(
    () => collageAssetIds.map((id) => assetById.get(id)).filter((a): a is Asset => Boolean(a)),
    [collageAssetIds, assetById]
  )

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    Promise.all(
      initialAssets.map(
        (asset) =>
          new Promise<LoadedImg | null>((resolve) => {
            const img = new Image()
            img.crossOrigin = 'anonymous'
            img.onload = () =>
              resolve({ asset, img, w: img.naturalWidth || 1, h: img.naturalHeight || 1 })
            img.onerror = () => resolve(null)
            img.src = getFileMediaUrl(asset.id, asset.modifiedAt)
          })
      )
    ).then((res) => {
      if (!cancelled) {
        setLoadedItems(res.filter((x): x is LoadedImg => x !== null))
        setLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [initialAssets])

  const orderedLoaded = useMemo(() => {
    const byId = new Map(loadedItems.map((it) => [it.asset.id, it]))
    return orderedIds.map((id) => byId.get(id)).filter((x): x is LoadedImg => Boolean(x))
  }, [orderedIds, loadedItems])

  useEffect(() => {
    const canvas = previewCanvasRef.current
    if (!canvas || orderedLoaded.length === 0) return
    renderCollageToCanvas(canvas, orderedLoaded, {
      layout,
      targetWidth: Math.min(1440, targetWidth),
      gap: Math.round((gap * Math.min(1440, targetWidth)) / targetWidth),
      padding: Math.round((gap * Math.min(1440, targetWidth)) / targetWidth),
      radius: Math.round((radius * Math.min(1440, targetWidth)) / targetWidth),
      bg,
      fit,
      showLabels
    })
  }, [orderedLoaded, layout, targetWidth, gap, radius, bg, fit, showLabels])

  const moveItem = (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= orderedIds.length) return
    setOrderedIds((prev) => {
      const next = [...prev]
      ;[next[idx], next[target]] = [next[target], next[idx]]
      return next
    })
  }

  const handleExport = async () => {
    if (orderedLoaded.length === 0 || exporting) return
    setExporting(true)
    try {
      const outCanvas = document.createElement('canvas')
      const exportFormat = bg === 'transparent' ? 'png' : format
      const effectiveBg = exportFormat === 'jpg' && bg === 'transparent' ? '#111318' : bg
      renderCollageToCanvas(outCanvas, orderedLoaded, {
        layout,
        targetWidth,
        gap,
        padding: gap,
        radius,
        bg: effectiveBg,
        fit,
        showLabels
      })
      const dataUrl =
        exportFormat === 'jpg'
          ? outCanvas.toDataURL('image/jpeg', 0.92)
          : outCanvas.toDataURL('image/png')
      const res = await window.api.assets.saveCollageImage({
        dataUrl,
        format: exportFormat
      })
      if (res.error === 'cancelled') return
      if (!res.ok) {
        showToast(res.error || '导出拼图失败', 'error')
        return
      }
      if (res.indexed) await refreshAll()
      showToast(
        res.indexed ? '参考拼图已导出并自动收入素材库' : '参考拼图已导出保存',
        'success'
      )
      closeCollage()
    } catch {
      showToast('导出拼图失败，请重试', 'error')
    } finally {
      setExporting(false)
    }
  }

  if (collageAssetIds.length === 0) return null

  return (
    <div
      className="fixed inset-0 z-[72] flex items-center justify-center bg-black/75 backdrop-blur-sm p-5"
      onClick={() => {
        if (!exporting) closeCollage()
      }}
    >
      <div
        className="w-full max-w-6xl h-[88vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-5 py-3 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span className="text-sm font-semibold">多图拼参考图（已选 {orderedLoaded.length} 张）</span>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={closeCollage}
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Live Canvas Preview */}
          <div className="flex-1 min-w-0 p-6 flex items-center justify-center overflow-auto bg-[#0f1116]">
            {loading ? (
              <div className="flex flex-col items-center gap-2 text-neutral-300 text-xs">
                <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                <span>正在加载图片并排版...</span>
              </div>
            ) : orderedLoaded.length === 0 ? (
              <div className="text-xs text-neutral-400">没有可拼接的图片（请确保选中的图片支持解码）</div>
            ) : (
              <canvas
                ref={previewCanvasRef}
                className={`max-w-full max-h-full rounded shadow-2xl ${bg === 'transparent' ? 'alpha-checkerboard' : ''}`}
              />
            )}
          </div>

          {/* Right Config Sidebar */}
          <div
            className="w-72 shrink-0 border-l p-4 overflow-y-auto space-y-4 text-xs"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="space-y-2">
              <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                排版模式
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['masonry', '参考板拼贴'],
                    ['grid', '智能网格'],
                    ['horizontal', '横向长图'],
                    ['vertical', '纵向长图']
                  ] as Array<[CollageLayout, string]>
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setLayout(k)}
                    className="h-8 rounded-md border cursor-pointer"
                    style={{
                      backgroundColor: layout === k ? 'var(--accent-solid)' : 'var(--bg-elevated)',
                      borderColor: layout === k ? 'var(--accent-solid)' : 'var(--border-subtle)',
                      color: layout === k ? '#fff' : 'var(--text-secondary)'
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>输出宽度</span>
                <span className="font-mono">{targetWidth} px</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[1920, 2560, 3840].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setTargetWidth(w)}
                    className="h-7 rounded border font-mono cursor-pointer"
                    style={{
                      backgroundColor: targetWidth === w ? 'var(--bg-active)' : 'var(--bg-elevated)',
                      borderColor: targetWidth === w ? 'var(--accent)' : 'var(--border-subtle)',
                      color: targetWidth === w ? 'var(--accent)' : 'var(--text-secondary)'
                    }}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>间距与边距</span>
                <span className="font-mono">{gap} px</span>
              </div>
              <input
                type="range"
                min={0}
                max={48}
                step={2}
                value={gap}
                onChange={(e) => setGap(Number(e.target.value))}
                className="w-full accent-sky-500"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>图片圆角</span>
                <span className="font-mono">{radius} px</span>
              </div>
              <input
                type="range"
                min={0}
                max={24}
                step={2}
                value={radius}
                onChange={(e) => setRadius(Number(e.target.value))}
                className="w-full accent-sky-500"
              />
            </div>

            <div className="space-y-2">
              <div style={{ color: 'var(--text-secondary)' }}>背景底色</div>
              <div className="grid grid-cols-4 gap-1.5">
                {BG_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setBg(p.value)}
                    className="h-7 rounded border cursor-pointer"
                    style={{
                      backgroundColor: bg === p.value ? 'var(--bg-active)' : 'var(--bg-elevated)',
                      borderColor: bg === p.value ? 'var(--accent)' : 'var(--border-subtle)',
                      color: bg === p.value ? 'var(--accent)' : 'var(--text-secondary)'
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div style={{ color: 'var(--text-secondary)' }}>画面适应</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setFit('cover')}
                  className="h-7 rounded border cursor-pointer"
                  style={{
                    backgroundColor: fit === 'cover' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: fit === 'cover' ? 'var(--accent)' : 'var(--border-subtle)',
                    color: fit === 'cover' ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                >
                  填满格子
                </button>
                <button
                  type="button"
                  onClick={() => setFit('contain')}
                  className="h-7 rounded border cursor-pointer"
                  style={{
                    backgroundColor: fit === 'contain' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: fit === 'contain' ? 'var(--accent)' : 'var(--border-subtle)',
                    color: fit === 'contain' ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                >
                  保留完整
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showLabels}
                onChange={(e) => setShowLabels(e.target.checked)}
              />
              <span style={{ color: 'var(--text-primary)' }}>在每张图下方显示文件名</span>
            </label>

            <div className="space-y-2">
              <div style={{ color: 'var(--text-secondary)' }}>导出格式</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setFormat('png')}
                  className="h-7 rounded border font-mono cursor-pointer"
                  style={{
                    backgroundColor: (bg === 'transparent' ? 'png' : format) === 'png' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: (bg === 'transparent' ? 'png' : format) === 'png' ? 'var(--accent)' : 'var(--border-subtle)',
                    color: (bg === 'transparent' ? 'png' : format) === 'png' ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                >
                  PNG
                </button>
                <button
                  type="button"
                  disabled={bg === 'transparent'}
                  onClick={() => setFormat('jpg')}
                  className="h-7 rounded border font-mono disabled:opacity-40 cursor-pointer"
                  style={{
                    backgroundColor: format === 'jpg' && bg !== 'transparent' ? 'var(--bg-active)' : 'var(--bg-elevated)',
                    borderColor: format === 'jpg' && bg !== 'transparent' ? 'var(--accent)' : 'var(--border-subtle)',
                    color: format === 'jpg' && bg !== 'transparent' ? 'var(--accent)' : 'var(--text-secondary)'
                  }}
                >
                  JPG
                </button>
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <div style={{ color: 'var(--text-secondary)' }}>图片顺序（点击微调）</div>
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {orderedLoaded.map((item, idx) => (
                  <div
                    key={item.asset.id}
                    className="flex items-center gap-1.5 p-1 rounded border"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <span className="font-mono text-[11px] w-5 text-center shrink-0" style={{ color: 'var(--text-muted)' }}>
                      {idx + 1}
                    </span>
                    <span className="truncate flex-1" style={{ color: 'var(--text-primary)' }}>
                      {item.asset.fileName}
                    </span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveItem(idx, -1)}
                      className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
                      title="前移"
                    >
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === orderedLoaded.length - 1}
                      onClick={() => moveItem(idx, 1)}
                      className="p-0.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30 cursor-pointer"
                      title="后移"
                    >
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={exporting || orderedLoaded.length === 0}
              onClick={handleExport}
              className="w-full h-9 rounded-md text-xs font-medium text-white flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>{exporting ? '导出中...' : '导出参考拼图'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
