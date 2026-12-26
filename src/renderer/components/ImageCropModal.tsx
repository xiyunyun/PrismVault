import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Check, Crop, Loader2, RotateCcw, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { getFileMediaUrl } from '../utils/mediaUrl'

interface CropBox {
  // Normalized 0..1 relative to rendered image bounds
  x: number
  y: number
  w: number
  h: number
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e'

const ASPECT_OPTIONS: Array<{ label: string; ratio: number | null }> = [
  { label: '自由', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '3:4', ratio: 3 / 4 },
  { label: '16:9', ratio: 16 / 9 },
  { label: '9:16', ratio: 9 / 16 }
]

export const ImageCropModal: React.FC = () => {
  const { cropAssetId, assetById, closeImageCrop, refreshAll, showToast, confirm } = useLibraryStore(
    useShallow((s) => ({
      cropAssetId: s.cropAssetId,
      assetById: s.assetById,
      closeImageCrop: s.closeImageCrop,
      refreshAll: s.refreshAll,
      showToast: s.showToast,
      confirm: s.confirm
    }))
  )

  const asset = cropAssetId != null ? assetById.get(cropAssetId) ?? null : null
  const imgRef = useRef<HTMLImageElement>(null)
  const [natSize, setNatSize] = useState<{ w: number; h: number } | null>(null)
  const [crop, setCrop] = useState<CropBox>({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 })
  const [aspect, setAspect] = useState<number | null>(null)
  const [mode, setMode] = useState<'save_as' | 'overwrite'>('save_as')
  const [saving, setSaving] = useState(false)

  const dragRef = useRef<{
    handle: DragHandle
    startClientX: number
    startClientY: number
    startCrop: CropBox
    imgRect: DOMRect
  } | null>(null)

  useEffect(() => {
    setCrop({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 })
    setAspect(null)
    setNatSize(null)
  }, [cropAssetId])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) closeImageCrop()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeImageCrop, saving])

  const applyAspectPreset = useCallback(
    (ratio: number | null) => {
      setAspect(ratio)
      if (!ratio || !natSize) return
      const imgAspect = natSize.w / Math.max(1, natSize.h)
      // In normalized coordinates, target normW / normH = ratio / imgAspect
      const targetNormRatio = ratio / imgAspect
      let w = 0.82
      let h = w / targetNormRatio
      if (h > 0.84) {
        h = 0.84
        w = h * targetNormRatio
      }
      setCrop({ x: (1 - w) / 2, y: (1 - h) / 2, w, h })
    },
    [natSize]
  )

  const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
    const img = imgRef.current
    if (!img) return
    e.preventDefault()
    e.stopPropagation()
    const rect = img.getBoundingClientRect()
    dragRef.current = {
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: { ...crop },
      imgRect: rect
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
  }

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const dx = (e.clientX - d.startClientX) / Math.max(1, d.imgRect.width)
      const dy = (e.clientY - d.startClientY) / Math.max(1, d.imgRect.height)
      const s = d.startCrop
      const minSize = 0.04

      let { x, y, w, h } = s
      if (d.handle === 'move') {
        x = Math.max(0, Math.min(1 - w, s.x + dx))
        y = Math.max(0, Math.min(1 - h, s.y + dy))
      } else {
        let left = s.x
        let right = s.x + s.w
        let top = s.y
        let bottom = s.y + s.h

        if (d.handle.includes('w')) left = Math.max(0, Math.min(right - minSize, s.x + dx))
        if (d.handle.includes('e')) right = Math.min(1, Math.max(left + minSize, s.x + s.w + dx))
        if (d.handle.includes('n')) top = Math.max(0, Math.min(bottom - minSize, s.y + dy))
        if (d.handle.includes('s')) bottom = Math.min(1, Math.max(top + minSize, s.y + s.h + dy))

        w = right - left
        h = bottom - top

        if (aspect && natSize) {
          const normRatio = aspect / (natSize.w / Math.max(1, natSize.h))
          if (d.handle === 'n' || d.handle === 's') {
            w = h * normRatio
            if (left + w > 1) {
              w = 1 - left
              h = w / normRatio
            }
          } else {
            h = w / normRatio
            if (top + h > 1) {
              h = 1 - top
              w = h * normRatio
            }
          }
          if (d.handle.includes('w')) left = Math.max(0, s.x + s.w - w)
          if (d.handle.includes('n')) top = Math.max(0, s.y + s.h - h)
        }

        x = left
        y = top
      }

      setCrop({ x, y, w, h })
    },
    [aspect, natSize]
  )

  const onPointerUp = useCallback(() => {
    dragRef.current = null
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
  }, [onPointerMove])

  useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [onPointerMove, onPointerUp])

  if (!asset) return null

  const pxLeft = natSize ? Math.round(crop.x * natSize.w) : 0
  const pxTop = natSize ? Math.round(crop.y * natSize.h) : 0
  const pxW = natSize ? Math.max(1, Math.round(crop.w * natSize.w)) : 0
  const pxH = natSize ? Math.max(1, Math.round(crop.h * natSize.h)) : 0

  const handleSave = async () => {
    if (!natSize || saving) return
    if (mode === 'overwrite') {
      const ok = await confirm({
        title: '覆盖保存裁剪结果',
        message: `确定直接覆盖原图「${asset.fileName}」吗？`,
        detail: `裁剪后尺寸为 ${pxW} × ${pxH} px。如需保留原图，请选择「另存为副本」。`,
        confirmText: '确认覆盖保存',
        variant: 'warning'
      })
      if (!ok) return
    }
    setSaving(true)
    try {
      const res = await window.api.assets.cropImage({
        assetId: asset.id,
        left: pxLeft,
        top: pxTop,
        width: pxW,
        height: pxH,
        mode
      })
      if (!res.ok) {
        showToast(res.error || '裁剪保存失败', 'error')
        return
      }
      await refreshAll()
      showToast(
        mode === 'overwrite'
          ? `已裁剪并覆盖保存（${res.width}×${res.height}）`
          : `已另存为裁剪副本（${res.width}×${res.height}）`,
        'success'
      )
      closeImageCrop()
    } catch {
      showToast('裁剪保存失败，请重试', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[72] flex items-center justify-center bg-black/75 backdrop-blur-sm p-5"
      onClick={() => {
        if (!saving) closeImageCrop()
      }}
    >
      <div
        className="w-full max-w-5xl h-[86vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="px-5 py-3 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Crop className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="text-sm font-semibold truncate">快速裁剪 · {asset.fileName}</span>
            {natSize && (
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-black/20 shrink-0" style={{ color: 'var(--text-secondary)' }}>
                选区 {pxW} × {pxH} px
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={closeImageCrop}
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Crop Stage */}
        <div className="flex-1 min-h-0 flex items-center justify-center p-6 bg-[#0f1116] overflow-hidden select-none">
          <div className="relative inline-flex max-w-full max-h-full">
            <img
              ref={imgRef}
              src={getFileMediaUrl(asset.id, asset.modifiedAt)}
              alt={asset.fileName}
              draggable={false}
              onLoad={(e) => {
                setNatSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
              }}
              className="max-w-full max-h-[64vh] w-auto h-auto block pointer-events-none"
            />
            {natSize && (
              <>
                {/* Dimmed outer mask using box-shadow */}
                <div
                  onPointerDown={(e) => startDrag('move', e)}
                  className="absolute cursor-move border-2 border-white"
                  style={{
                    left: `${crop.x * 100}%`,
                    top: `${crop.y * 100}%`,
                    width: `${crop.w * 100}%`,
                    height: `${crop.h * 100}%`,
                    boxShadow: '0 0 0 9999px rgba(0,0,0,0.58)'
                  }}
                >
                  {/* Rule-of-thirds grid lines */}
                  <div className="absolute inset-0 pointer-events-none">
                    <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/35" />
                    <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/35" />
                    <div className="absolute top-1/3 left-0 right-0 h-px bg-white/35" />
                    <div className="absolute top-2/3 left-0 right-0 h-px bg-white/35" />
                  </div>

                  {/* Corner & edge resize handles */}
                  {(
                    [
                      ['nw', '-left-1.5 -top-1.5 cursor-nwse-resize'],
                      ['ne', '-right-1.5 -top-1.5 cursor-nesw-resize'],
                      ['sw', '-left-1.5 -bottom-1.5 cursor-nesw-resize'],
                      ['se', '-right-1.5 -bottom-1.5 cursor-nwse-resize'],
                      ['n', 'left-1/2 -translate-x-1/2 -top-1.5 cursor-ns-resize'],
                      ['s', 'left-1/2 -translate-x-1/2 -bottom-1.5 cursor-ns-resize'],
                      ['w', 'top-1/2 -translate-y-1/2 -left-1.5 cursor-ew-resize'],
                      ['e', 'top-1/2 -translate-y-1/2 -right-1.5 cursor-ew-resize']
                    ] as Array<[DragHandle, string]>
                  ).map(([h, cls]) => (
                    <div
                      key={h}
                      onPointerDown={(e) => startDrag(h, e)}
                      className={`absolute w-3 h-3 rounded-sm bg-white border border-black/50 shadow ${cls}`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Footer Controls */}
        <div
          className="px-5 py-3 border-t flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs mr-1" style={{ color: 'var(--text-muted)' }}>
              比例
            </span>
            {ASPECT_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => applyAspectPreset(opt.ratio)}
                className="px-2.5 h-7 rounded-md border text-xs cursor-pointer"
                style={{
                  backgroundColor: aspect === opt.ratio ? 'var(--accent-solid)' : 'var(--bg-elevated)',
                  borderColor: aspect === opt.ratio ? 'var(--accent-solid)' : 'var(--border-subtle)',
                  color: aspect === opt.ratio ? '#fff' : 'var(--text-secondary)'
                }}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setAspect(null)
                setCrop({ x: 0, y: 0, w: 1, h: 1 })
              }}
              className="px-2 h-7 rounded-md border text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer ml-1"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <RotateCcw className="w-3 h-3" />
              全图
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center p-0.5 rounded-md border text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => setMode('save_as')}
                className="px-2.5 h-7 rounded cursor-pointer"
                style={{
                  backgroundColor: mode === 'save_as' ? 'var(--bg-active)' : 'transparent',
                  color: mode === 'save_as' ? 'var(--accent)' : 'var(--text-secondary)'
                }}
              >
                另存为副本
              </button>
              <button
                type="button"
                onClick={() => setMode('overwrite')}
                className="px-2.5 h-7 rounded cursor-pointer"
                style={{
                  backgroundColor: mode === 'overwrite' ? 'rgba(245, 158, 11, 0.18)' : 'transparent',
                  color: mode === 'overwrite' ? 'var(--warning)' : 'var(--text-secondary)'
                }}
              >
                覆盖原图
              </button>
            </div>

            <button
              type="button"
              disabled={saving || !natSize}
              onClick={handleSave}
              className="h-8 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{saving ? '保存中...' : '确认裁剪并保存'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
