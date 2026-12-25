import React, { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Layers,
  Link2,
  Link2Off,
  RefreshCw,
  Scaling,
  Trash2,
  X
} from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { getFileMediaUrl, getThumbMediaUrl } from '../utils/mediaUrl'
import { formatFileSize, needsTranscodedImagePreview } from '@shared/mediaTypes'
import type { ImageResizeFit, ImageResizeMode, ImageResizeResult } from '@shared/types'

const MODE_OPTIONS: Array<{ id: ImageResizeMode; label: string; desc: string }> = [
  { id: 'dimensions', label: '指定像素', desc: '输入宽 × 高' },
  { id: 'percent', label: '按百分比', desc: '等比缩放倍率' },
  { id: 'long_edge', label: '限制最长边', desc: '批量统一长边' },
  { id: 'short_edge', label: '限制最短边', desc: '批量统一短边' }
]

const DIMENSION_PRESETS = [
  { label: '1280×720', w: 1280, h: 720 },
  { label: '1920×1080', w: 1920, h: 1080 },
  { label: '2560×1440', w: 2560, h: 1440 },
  { label: '3840×2160', w: 3840, h: 2160 },
  { label: '1080×1080', w: 1080, h: 1080 },
  { label: '800×800', w: 800, h: 800 }
]

const PERCENT_PRESETS = [25, 50, 75, 125, 150, 200]
const EDGE_PRESETS = [640, 1080, 1280, 1920, 2560]

const LOSSY_EXTS = new Set(['.jpg', '.jpeg', '.webp', '.avif'])

export const ImageResizeModal: React.FC = () => {
  const { assets, resizeAssetIds, closeImageResize, refreshAll, showToast, confirm } = useLibraryStore(
    useShallow((s) => ({
      assets: s.assets,
      resizeAssetIds: s.resizeAssetIds,
      closeImageResize: s.closeImageResize,
      refreshAll: s.refreshAll,
      showToast: s.showToast,
      confirm: s.confirm
    }))
  )

  const targetAssets = useMemo(() => {
    if (resizeAssetIds.length === 0) return []
    const set = new Set(resizeAssetIds)
    return assets.filter((a) => set.has(a.id) && a.mediaType === 'image')
  }, [assets, resizeAssetIds])

  const firstAsset = targetAssets[0] ?? null
  const firstOrigW = firstAsset?.width && firstAsset.width > 0 ? firstAsset.width : 1920
  const firstOrigH = firstAsset?.height && firstAsset.height > 0 ? firstAsset.height : 1080
  const firstRatio = firstOrigW / Math.max(1, firstOrigH)

  const hasLossyTarget = useMemo(
    () => targetAssets.some((a) => LOSSY_EXTS.has(a.ext.toLowerCase())),
    [targetAssets]
  )

  const [mode, setMode] = useState<ImageResizeMode>('dimensions')
  const [widthInput, setWidthInput] = useState<string>('1280')
  const [heightInput, setHeightInput] = useState<string>('720')
  const [keepAspectRatio, setKeepAspectRatio] = useState(true)
  const [fit, setFit] = useState<ImageResizeFit>('fill')
  const [percent, setPercent] = useState(50)
  const [edgeLength, setEdgeLength] = useState<string>('1280')
  const [withoutEnlargement, setWithoutEnlargement] = useState(false)
  const [quality, setQuality] = useState(90)
  const [outputMode, setOutputMode] = useState<'same_dir' | 'custom_dir' | 'overwrite'>('same_dir')
  const [outputDir, setOutputDir] = useState('')
  const [copyMetadata, setCopyMetadata] = useState(true)
  const [trashOriginal, setTrashOriginal] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [result, setResult] = useState<ImageResizeResult | null>(null)

  useEffect(() => {
    if (resizeAssetIds.length === 0) return
    setResult(null)
    setResizing(false)
    setTrashOriginal(false)
    setOutputMode('same_dir')
    const primary = targetAssets[0]
    if (primary && primary.width && primary.height) {
      setWidthInput(String(primary.width))
      setHeightInput(String(primary.height))
      setEdgeLength(String(Math.min(1920, Math.max(primary.width, primary.height))))
    } else {
      setWidthInput('1280')
      setHeightInput('720')
      setEdgeLength('1280')
    }
  }, [resizeAssetIds])

  useEffect(() => {
    if (resizeAssetIds.length === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !resizing && !useLibraryStore.getState().confirmDialog) {
        e.preventDefault()
        closeImageResize()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [resizeAssetIds.length, resizing, closeImageResize])

  if (resizeAssetIds.length === 0) return null

  const parsedW = Math.max(0, Math.round(Number(widthInput) || 0))
  const parsedH = Math.max(0, Math.round(Number(heightInput) || 0))
  const parsedEdge = Math.max(0, Math.round(Number(edgeLength) || 0))

  // Live preview of resulting dimensions for single image
  const singlePreviewDims = (() => {
    if (targetAssets.length !== 1 || !firstAsset?.width || !firstAsset?.height) return null
    const ow = firstAsset.width
    const oh = firstAsset.height
    if (mode === 'percent') {
      const rw = Math.max(1, Math.round((ow * percent) / 100))
      const rh = Math.max(1, Math.round((oh * percent) / 100))
      if (withoutEnlargement && percent > 100) return { w: ow, h: oh }
      return { w: rw, h: rh }
    }
    if (mode === 'long_edge') {
      if (parsedEdge <= 0) return null
      const longSide = Math.max(ow, oh)
      const scale = withoutEnlargement ? Math.min(1, parsedEdge / longSide) : parsedEdge / longSide
      return { w: Math.max(1, Math.round(ow * scale)), h: Math.max(1, Math.round(oh * scale)) }
    }
    if (mode === 'short_edge') {
      if (parsedEdge <= 0) return null
      const shortSide = Math.min(ow, oh)
      const scale = withoutEnlargement ? Math.min(1, parsedEdge / shortSide) : parsedEdge / shortSide
      return { w: Math.max(1, Math.round(ow * scale)), h: Math.max(1, Math.round(oh * scale)) }
    }
    if (parsedW <= 0 && parsedH <= 0) return null
    if (keepAspectRatio) {
      let scale = 1
      if (parsedW > 0 && parsedH > 0) {
        scale = Math.min(parsedW / ow, parsedH / oh)
      } else if (parsedW > 0) {
        scale = parsedW / ow
      } else {
        scale = parsedH / oh
      }
      if (withoutEnlargement) scale = Math.min(1, scale)
      return { w: Math.max(1, Math.round(ow * scale)), h: Math.max(1, Math.round(oh * scale)) }
    }
    const fw = parsedW > 0 ? parsedW : ow
    const fh = parsedH > 0 ? parsedH : oh
    if (withoutEnlargement) {
      return { w: Math.min(ow, fw), h: Math.min(oh, fh) }
    }
    return { w: fw, h: fh }
  })()

  const handleWidthChange = (raw: string) => {
    setWidthInput(raw)
    if (keepAspectRatio && targetAssets.length === 1) {
      const num = Number(raw)
      if (Number.isFinite(num) && num > 0) {
        setHeightInput(String(Math.max(1, Math.round(num / firstRatio))))
      }
    }
  }

  const handleHeightChange = (raw: string) => {
    setHeightInput(raw)
    if (keepAspectRatio && targetAssets.length === 1) {
      const num = Number(raw)
      if (Number.isFinite(num) && num > 0) {
        setWidthInput(String(Math.max(1, Math.round(num * firstRatio))))
      }
    }
  }

  const handleApplyDimensionPreset = (w: number, h: number) => {
    setMode('dimensions')
    setWidthInput(String(w))
    setHeightInput(String(h))
  }

  const handlePickDir = async () => {
    const picked = await window.api.assets.pickConvertOutputDir()
    if (picked) {
      setOutputDir(picked)
      setOutputMode('custom_dir')
    }
  }

  const handleStartResize = async () => {
    if (resizing || targetAssets.length === 0) return
    if (mode === 'dimensions' && parsedW <= 0 && parsedH <= 0) {
      showToast('请输入有效的目标宽度或高度', 'error')
      return
    }
    if ((mode === 'long_edge' || mode === 'short_edge') && parsedEdge <= 0) {
      showToast('请输入有效的目标边长像素值', 'error')
      return
    }
    if (outputMode === 'custom_dir' && !outputDir.trim()) {
      showToast('请先选择要另存到的目标文件夹', 'error')
      return
    }
    if (outputMode === 'overwrite') {
      const ok = await confirm({
        title: `覆盖原始图片（${targetAssets.length} 张）`,
        message: `确定直接覆盖这 ${targetAssets.length} 张原图文件吗？`,
        detail: '覆盖后原始分辨率与像素数据将被永久替换且无法从回收站恢复，建议确认参数或改用「原文件夹另存」。',
        confirmText: '确认覆盖原图',
        variant: 'danger'
      })
      if (!ok) return
    }

    setResizing(true)
    setResult(null)
    try {
      const res = await window.api.assets.resizeImages({
        assetIds: targetAssets.map((a) => a.id),
        mode,
        width: mode === 'dimensions' && parsedW > 0 ? parsedW : undefined,
        height: mode === 'dimensions' && parsedH > 0 ? parsedH : undefined,
        keepAspectRatio,
        fit: keepAspectRatio ? 'inside' : fit,
        percent: mode === 'percent' ? percent : undefined,
        edgeLength: mode === 'long_edge' || mode === 'short_edge' ? parsedEdge : undefined,
        withoutEnlargement,
        quality,
        outputMode,
        outputDir: outputMode === 'custom_dir' ? outputDir : undefined,
        copyMetadata,
        trashOriginal: outputMode === 'overwrite' ? false : trashOriginal
      })
      await refreshAll()

      if (res.failed.length === 0) {
        const extra =
          outputMode === 'overwrite'
            ? '（已直接更新原图）'
            : res.trashedOriginals > 0
              ? `，已将 ${res.trashedOriginals} 个原图移至回收站`
              : ''
        showToast(`成功调整 ${res.resized} 张图片尺寸${extra}`, 'success')
        closeImageResize()
      } else {
        setResult(res)
        showToast(`处理完成：成功 ${res.resized} 张，失败 ${res.failed.length} 张`, 'error')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showToast(msg || '修改图片尺寸失败', 'error')
    } finally {
      setResizing(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => !resizing && closeImageResize()}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)'
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-sidebar)' }}
        >
          <div className="flex items-center gap-2.5">
            <Scaling className="w-4.5 h-4.5" style={{ color: 'var(--accent)' }} />
            <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              修改图片尺寸
            </h3>
            <span
              className="text-xs px-2 py-0.5 rounded-full font-medium"
              style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
            >
              {targetAssets.length} 张图片
            </span>
          </div>
          <button
            type="button"
            disabled={resizing}
            onClick={closeImageResize}
            className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Preview strip with original dimensions */}
          <div
            className="rounded-lg border p-2.5 flex items-center gap-2 overflow-x-auto"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            {targetAssets.slice(0, 12).map((a) => {
              const thumbUrl = getThumbMediaUrl(a.thumbPath)
              const src = !thumbUrl && needsTranscodedImagePreview(a.ext) ? null : thumbUrl || getFileMediaUrl(a.id)
              return (
                <div
                  key={a.id}
                  className="w-20 shrink-0 flex flex-col items-center gap-1"
                  title={`${a.fileName}${a.width && a.height ? ` (${a.width}×${a.height})` : ''} · ${formatFileSize(a.fileSize)}`}
                >
                  <div
                    className="w-16 h-12 rounded-md border overflow-hidden flex items-center justify-center bg-black/20"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {src ? (
                      <img src={src} alt={a.fileName} className="w-full h-full object-cover" />
                    ) : (
                      <Layers className="w-5 h-5" style={{ color: '#31a8ff' }} />
                    )}
                  </div>
                  <span className="w-full text-[0.65rem] truncate text-center" style={{ color: 'var(--text-secondary)' }}>
                    {a.fileName}
                  </span>
                  {a.width && a.height && (
                    <span className="text-[0.62rem] font-mono" style={{ color: 'var(--text-muted)' }}>
                      {a.width}×{a.height}
                    </span>
                  )}
                </div>
              )
            })}
            {targetAssets.length > 12 && (
              <div className="px-2 text-xs shrink-0" style={{ color: 'var(--text-muted)' }}>
                +{targetAssets.length - 12} 张
              </div>
            )}
          </div>

          {/* Resize mode selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                调整方式
              </span>
              {singlePreviewDims && firstAsset?.width && firstAsset?.height && (
                <span
                  className="text-xs font-mono px-2 py-0.5 rounded-md"
                  style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                >
                  {firstAsset.width}×{firstAsset.height} → {singlePreviewDims.w}×{singlePreviewDims.h}
                </span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {MODE_OPTIONS.map((opt) => {
                const active = mode === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={resizing}
                    onClick={() => setMode(opt.id)}
                    className="p-2.5 rounded-lg border text-left cursor-pointer transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-elevated)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)'
                    }}
                  >
                    <div
                      className="text-xs font-bold"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                    >
                      {opt.label}
                    </div>
                    <div className="text-[0.66rem] mt-0.5 leading-tight" style={{ color: 'var(--text-muted)' }}>
                      {opt.desc}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Mode-specific parameter panel */}
          <div
            className="rounded-lg border p-3.5 space-y-3"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            {mode === 'dimensions' && (
              <>
                <div className="flex items-end gap-2.5">
                  <div className="flex-1 space-y-1">
                    <label className="text-[0.7rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                      宽度 (px)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={32768}
                      value={widthInput}
                      disabled={resizing}
                      onChange={(e) => handleWidthChange(e.target.value)}
                      placeholder="自动"
                      className="w-full h-9 px-3 rounded-lg border text-sm font-mono outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    disabled={resizing}
                    onClick={() => setKeepAspectRatio((v) => !v)}
                    className="h-9 px-2.5 rounded-lg border flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0 transition-colors"
                    style={{
                      backgroundColor: keepAspectRatio ? 'var(--bg-active)' : 'var(--bg-surface)',
                      borderColor: keepAspectRatio ? 'var(--accent)' : 'var(--border-subtle)',
                      color: keepAspectRatio ? 'var(--accent)' : 'var(--text-muted)'
                    }}
                    title={keepAspectRatio ? '已锁定宽高比（防止画面变形）' : '已解除锁定（可自由设定宽高）'}
                  >
                    {keepAspectRatio ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
                    <span>{keepAspectRatio ? '锁定比例' : '自由比例'}</span>
                  </button>

                  <div className="flex-1 space-y-1">
                    <label className="text-[0.7rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                      高度 (px)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={32768}
                      value={heightInput}
                      disabled={resizing}
                      onChange={(e) => handleHeightChange(e.target.value)}
                      placeholder="自动"
                      className="w-full h-9 px-3 rounded-lg border text-sm font-mono outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                </div>

                {!keepAspectRatio && (
                  <div className="flex items-center justify-between gap-2 text-xs pt-0.5">
                    <span style={{ color: 'var(--text-secondary)' }}>非等比适配方式：</span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'fill', label: '拉伸填满（保留全图）' },
                          { id: 'cover', label: '居中裁剪（不变形）' }
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setFit(f.id)}
                          className="h-7 px-2.5 rounded-md border text-[0.7rem] cursor-pointer"
                          style={{
                            backgroundColor: fit === f.id ? 'var(--bg-active)' : 'var(--bg-surface)',
                            borderColor: fit === f.id ? 'var(--accent)' : 'var(--border-subtle)',
                            color: fit === f.id ? 'var(--accent)' : 'var(--text-secondary)'
                          }}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Quick resolution presets */}
                <div className="space-y-1.5">
                  <div className="text-[0.7rem]" style={{ color: 'var(--text-muted)' }}>
                    常用分辨率快捷填充：
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {targetAssets.length === 1 && firstAsset?.width && firstAsset?.height && (
                      <button
                        type="button"
                        disabled={resizing}
                        onClick={() => handleApplyDimensionPreset(firstAsset.width!, firstAsset.height!)}
                        className="h-6 px-2 rounded-md border text-[0.68rem] font-mono cursor-pointer hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        原图 ({firstAsset.width}×{firstAsset.height})
                      </button>
                    )}
                    {DIMENSION_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        disabled={resizing}
                        onClick={() => handleApplyDimensionPreset(p.w, p.h)}
                        className="h-6 px-2 rounded-md border text-[0.68rem] font-mono cursor-pointer hover:bg-[var(--bg-hover)]"
                        style={{
                          backgroundColor:
                            parsedW === p.w && parsedH === p.h ? 'var(--bg-active)' : 'var(--bg-surface)',
                          borderColor:
                            parsedW === p.w && parsedH === p.h ? 'var(--accent)' : 'var(--border-subtle)',
                          color: parsedW === p.w && parsedH === p.h ? 'var(--accent)' : 'var(--text-secondary)'
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {mode === 'percent' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    缩放比例
                  </span>
                  <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                    {percent}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={200}
                  step={1}
                  value={Math.min(200, Math.max(10, percent))}
                  disabled={resizing}
                  onChange={(e) => setPercent(Number(e.target.value))}
                  className="w-full accent-[var(--accent-solid)] cursor-pointer"
                />
                <div className="flex justify-between text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                  <span>10%（大幅缩小）</span>
                  <span>100%（原尺寸）</span>
                  <span>200%（放大两倍）</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {PERCENT_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      disabled={resizing}
                      onClick={() => setPercent(p)}
                      className="h-6 px-2.5 rounded-md border text-[0.68rem] font-mono cursor-pointer"
                      style={{
                        backgroundColor: percent === p ? 'var(--bg-active)' : 'var(--bg-surface)',
                        borderColor: percent === p ? 'var(--accent)' : 'var(--border-subtle)',
                        color: percent === p ? 'var(--accent)' : 'var(--text-secondary)'
                      }}
                    >
                      {p}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(mode === 'long_edge' || mode === 'short_edge') && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-3">
                  <label className="text-xs font-semibold shrink-0" style={{ color: 'var(--text-primary)' }}>
                    {mode === 'long_edge' ? '目标最长边 (px)' : '目标最短边 (px)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={32768}
                    value={edgeLength}
                    disabled={resizing}
                    onChange={(e) => setEdgeLength(e.target.value)}
                    className="w-36 h-9 px-3 rounded-lg border text-sm font-mono outline-none focus:border-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  />
                  <span className="text-[0.7rem]" style={{ color: 'var(--text-muted)' }}>
                    自动保持每张图的原始纵横比
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {EDGE_PRESETS.map((px) => (
                    <button
                      key={px}
                      type="button"
                      disabled={resizing}
                      onClick={() => setEdgeLength(String(px))}
                      className="h-6 px-2.5 rounded-md border text-[0.68rem] font-mono cursor-pointer"
                      style={{
                        backgroundColor: parsedEdge === px ? 'var(--bg-active)' : 'var(--bg-surface)',
                        borderColor: parsedEdge === px ? 'var(--accent)' : 'var(--border-subtle)',
                        color: parsedEdge === px ? 'var(--accent)' : 'var(--text-secondary)'
                      }}
                    >
                      {px}px
                    </button>
                  ))}
                </div>
              </div>
            )}

            <label
              className="flex items-center gap-2 text-xs pt-2 border-t cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={withoutEnlargement}
                disabled={resizing}
                onChange={(e) => setWithoutEnlargement(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
              />
              <span>不放大原图（当原图已小于目标尺寸时，保持原分辨率不拉伸）</span>
            </label>
          </div>

          {/* Quality slider when any target is JPG / WebP / AVIF */}
          {hasLossyTarget && (
            <div
              className="rounded-lg border p-3 space-y-2.5"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  输出画质（仅对 JPG / WebP / AVIF 生效）
                </span>
                <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                  {quality}%
                </span>
              </div>
              <input
                type="range"
                min={10}
                max={100}
                step={1}
                value={quality}
                disabled={resizing}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="w-full accent-[var(--accent-solid)] cursor-pointer"
              />
              <div className="flex justify-between text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                <span>10%（体积最小）</span>
                <span>55%（中等画质）</span>
                <span>100%（极高画质）</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                {[
                  { value: 60, label: '60% 轻量' },
                  { value: 80, label: '80% 均衡' },
                  { value: 90, label: '90% 推荐' },
                  { value: 100, label: '100% 极高' }
                ].map((preset) => {
                  const active = quality === preset.value
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      disabled={resizing}
                      onClick={() => setQuality(preset.value)}
                      className="h-6 px-2.5 rounded-md border text-[0.68rem] font-medium cursor-pointer transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        color: active ? 'var(--accent)' : 'var(--text-secondary)'
                      }}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Output directory / overwrite mode */}
          <div
            className="rounded-lg border p-3 space-y-2.5"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              保存方式
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={resizing}
                onClick={() => setOutputMode('same_dir')}
                className="h-9 px-2.5 rounded-lg border text-xs font-medium text-center cursor-pointer"
                style={{
                  backgroundColor: outputMode === 'same_dir' ? 'var(--bg-active)' : 'var(--bg-surface)',
                  borderColor: outputMode === 'same_dir' ? 'var(--accent)' : 'var(--border-subtle)',
                  color: outputMode === 'same_dir' ? 'var(--accent)' : 'var(--text-secondary)'
                }}
                title="另存为新文件（文件名自动附加 _宽x高 后缀），保留原图"
              >
                原文件夹另存
              </button>
              <button
                type="button"
                disabled={resizing}
                onClick={() => setOutputMode('custom_dir')}
                className="h-9 px-2.5 rounded-lg border text-xs font-medium text-center cursor-pointer"
                style={{
                  backgroundColor: outputMode === 'custom_dir' ? 'var(--bg-active)' : 'var(--bg-surface)',
                  borderColor: outputMode === 'custom_dir' ? 'var(--accent)' : 'var(--border-subtle)',
                  color: outputMode === 'custom_dir' ? 'var(--accent)' : 'var(--text-secondary)'
                }}
              >
                另存指定文件夹
              </button>
              <button
                type="button"
                disabled={resizing}
                onClick={() => setOutputMode('overwrite')}
                className="h-9 px-2.5 rounded-lg border text-xs font-medium text-center cursor-pointer"
                style={{
                  backgroundColor: outputMode === 'overwrite' ? 'rgba(245, 158, 11, 0.14)' : 'var(--bg-surface)',
                  borderColor: outputMode === 'overwrite' ? 'var(--warning)' : 'var(--border-subtle)',
                  color: outputMode === 'overwrite' ? 'var(--warning)' : 'var(--text-secondary)'
                }}
              >
                直接覆盖原图
              </button>
            </div>

            {outputMode === 'custom_dir' && (
              <div className="flex items-center gap-2">
                <div
                  className="flex-1 h-8 px-2.5 rounded-md border text-xs font-mono flex items-center truncate"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: outputDir ? 'var(--text-primary)' : 'var(--text-muted)'
                  }}
                  title={outputDir || '尚未选择输出目录'}
                >
                  {outputDir || '尚未选择输出目录...'}
                </div>
                <button
                  type="button"
                  disabled={resizing}
                  onClick={handlePickDir}
                  className="h-8 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>选择文件夹</span>
                </button>
              </div>
            )}

            {outputMode === 'overwrite' && (
              <div
                className="rounded-md border px-2.5 py-2 text-[0.72rem] flex items-start gap-2"
                style={{
                  backgroundColor: 'rgba(245, 158, 11, 0.09)',
                  borderColor: 'rgba(245, 158, 11, 0.35)',
                  color: 'var(--warning)'
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  将直接替换原图片文件（不进回收站）。PSD / SVG 等源文件仍会安全另存为 PNG，不会破坏源文件。
                </span>
              </div>
            )}
          </div>

          {/* Options (when creating new files) */}
          {outputMode !== 'overwrite' && (
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={copyMetadata}
                  disabled={resizing}
                  onChange={(e) => setCopyMetadata(e.target.checked)}
                  className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
                />
                <span>同步保留原图的分组、收藏与备注</span>
              </label>

              <label className="flex items-start gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={trashOriginal}
                  disabled={resizing}
                  onChange={(e) => setTrashOriginal(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-amber-500 cursor-pointer shrink-0"
                />
                <span style={{ color: trashOriginal ? 'var(--warning)' : 'var(--text-secondary)' }}>
                  调整成功后将原图移至系统回收站
                  {trashOriginal && '（仅在确认保存成功后才会移走原图，可从回收站还原）'}
                </span>
              </label>
            </div>
          )}

          {/* Error report if partial failure */}
          {result && result.failed.length > 0 && (
            <div
              className="rounded-lg border p-3 space-y-1.5 text-xs"
              style={{ backgroundColor: 'rgba(239, 68, 68, 0.08)', borderColor: 'rgba(239, 68, 68, 0.35)' }}
            >
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--danger)' }}>
                <AlertTriangle className="w-4 h-4" />
                <span>
                  部分处理失败（成功 {result.resized} 张 / 失败 {result.failed.length} 张）
                </span>
              </div>
              <div className="max-h-24 overflow-y-auto space-y-1 text-[0.72rem]" style={{ color: 'var(--text-secondary)' }}>
                {result.failed.map((f, i) => (
                  <div key={i} className="truncate">
                    • {f.fileName}：{f.error}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3.5 border-t flex items-center justify-between gap-3 shrink-0"
          style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
            {outputMode === 'overwrite' ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>将直接覆盖原图文件</span>
              </>
            ) : trashOriginal ? (
              <>
                <Trash2 className="w-3.5 h-3.5 text-amber-400" />
                <span>原图将移入回收站</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" style={{ color: 'var(--success)' }} />
                <span>保留原图不变</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={resizing}
              onClick={closeImageResize}
              className="h-9 px-4 rounded-md border text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            >
              {result ? '关闭' : '取消'}
            </button>
            <button
              type="button"
              disabled={resizing || targetAssets.length === 0}
              onClick={handleStartResize}
              className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
            >
              {resizing && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>{resizing ? '正在处理...' : `开始调整 (${targetAssets.length} 张)`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
