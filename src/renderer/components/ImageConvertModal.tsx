import React, { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { getFileMediaUrl, getThumbMediaUrl } from '../utils/mediaUrl'
import { formatFileSize, needsTranscodedImagePreview } from '@shared/mediaTypes'
import type { ImageConvertFormat, ImageConvertResult } from '@shared/types'

const FORMAT_OPTIONS: Array<{
  id: ImageConvertFormat
  label: string
  ext: string
  desc: string
  hasQuality: boolean
}> = [
  { id: 'jpg', label: 'JPG', ext: '.jpg', desc: '体积小，通用兼容', hasQuality: true },
  { id: 'png', label: 'PNG', ext: '.png', desc: '无损画质，保留透明', hasQuality: false },
  { id: 'webp', label: 'WebP', ext: '.webp', desc: '高压缩，保留透明', hasQuality: true },
  { id: 'avif', label: 'AVIF', ext: '.avif', desc: '极高压缩比新格式', hasQuality: true },
  { id: 'tiff', label: 'TIFF', ext: '.tiff', desc: '印刷/归档无损', hasQuality: false }
]

const BG_PRESETS = [
  { color: '#ffffff', label: '纯白' },
  { color: '#000000', label: '纯黑' },
  { color: '#f3f4f6', label: '浅灰' }
]

export const ImageConvertModal: React.FC = () => {
  const { assets, convertAssetIds, closeImageConvert, refreshAll, showToast } = useLibraryStore(
    useShallow((s) => ({
      assets: s.assets,
      convertAssetIds: s.convertAssetIds,
      closeImageConvert: s.closeImageConvert,
      refreshAll: s.refreshAll,
      showToast: s.showToast
    }))
  )

  const targetAssets = useMemo(() => {
    if (convertAssetIds.length === 0) return []
    const set = new Set(convertAssetIds)
    return assets.filter((a) => set.has(a.id) && a.mediaType === 'image')
  }, [assets, convertAssetIds])

  const [targetFormat, setTargetFormat] = useState<ImageConvertFormat>('jpg')
  const [quality, setQuality] = useState(90)
  const [background, setBackground] = useState('#ffffff')
  const [outputMode, setOutputMode] = useState<'same_dir' | 'custom_dir'>('same_dir')
  const [outputDir, setOutputDir] = useState('')
  const [copyMetadata, setCopyMetadata] = useState(true)
  const [trashOriginal, setTrashOriginal] = useState(false)
  const [converting, setConverting] = useState(false)
  const [result, setResult] = useState<ImageConvertResult | null>(null)

  useEffect(() => {
    if (convertAssetIds.length === 0) return
    setResult(null)
    setConverting(false)
    setTrashOriginal(false)
    // Smart default: if all selected are already jpg, default target to png/webp; otherwise jpg
    const allJpg = targetAssets.length > 0 && targetAssets.every((a) => ['.jpg', '.jpeg'].includes(a.ext.toLowerCase()))
    setTargetFormat(allJpg ? 'webp' : 'jpg')
  }, [convertAssetIds])

  useEffect(() => {
    if (convertAssetIds.length === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !converting) {
        e.preventDefault()
        closeImageConvert()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [convertAssetIds.length, converting, closeImageConvert])

  if (convertAssetIds.length === 0) return null

  const activeFormatInfo = FORMAT_OPTIONS.find((f) => f.id === targetFormat)!

  const handlePickDir = async () => {
    const picked = await window.api.assets.pickConvertOutputDir()
    if (picked) {
      setOutputDir(picked)
      setOutputMode('custom_dir')
    }
  }

  const handleStartConvert = async () => {
    if (converting || targetAssets.length === 0) return
    if (outputMode === 'custom_dir' && !outputDir.trim()) {
      showToast('请先选择要另存到的目标文件夹', 'error')
      return
    }

    setConverting(true)
    setResult(null)
    try {
      const res = await window.api.assets.convertImages({
        assetIds: targetAssets.map((a) => a.id),
        targetFormat,
        quality,
        background,
        outputMode,
        outputDir: outputMode === 'custom_dir' ? outputDir : undefined,
        copyMetadata,
        trashOriginal
      })
      await refreshAll()

      if (res.failed.length === 0) {
        const trashMsg = res.trashedOriginals > 0 ? `，已将 ${res.trashedOriginals} 个原图移至回收站` : ''
        showToast(`成功转换 ${res.converted} 张图片为 ${activeFormatInfo.label}${trashMsg}`, 'success')
        closeImageConvert()
      } else {
        setResult(res)
        showToast(`转换完成：成功 ${res.converted} 张，失败 ${res.failed.length} 张`, 'error')
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showToast(msg || '图片格式转换失败', 'error')
    } finally {
      setConverting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => !converting && closeImageConvert()}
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
            <ImageIcon className="w-4.5 h-4.5" style={{ color: 'var(--accent)' }} />
            <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              图片格式转换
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
            disabled={converting}
            onClick={closeImageConvert}
            className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Selected images preview strip */}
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
                  className="w-16 shrink-0 flex flex-col items-center gap-1"
                  title={`${a.fileName} (${formatFileSize(a.fileSize)})`}
                >
                  <div
                    className="w-14 h-12 rounded-md border overflow-hidden flex items-center justify-center bg-black/20"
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
                </div>
              )
            })}
            {targetAssets.length > 12 && (
              <div className="px-2 text-xs shrink-0" style={{ color: 'var(--text-muted)' }}>
                +{targetAssets.length - 12} 张
              </div>
            )}
          </div>

          {/* Target format cards */}
          <div className="space-y-2">
            <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              目标格式
            </div>
            <div className="grid grid-cols-5 gap-2">
              {FORMAT_OPTIONS.map((fmt) => {
                const active = targetFormat === fmt.id
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    disabled={converting}
                    onClick={() => setTargetFormat(fmt.id)}
                    className="p-2.5 rounded-lg border text-left cursor-pointer transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-elevated)',
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)'
                    }}
                  >
                    <div
                      className="text-sm font-bold"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                    >
                      {fmt.label}
                    </div>
                    <div className="text-[0.66rem] mt-0.5 leading-tight" style={{ color: 'var(--text-muted)' }}>
                      {fmt.desc}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Quality slider for lossy-capable formats */}
          {activeFormatInfo.hasQuality && (
            <div
              className="rounded-lg border p-3 space-y-2.5"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  输出画质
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
                disabled={converting}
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
                      disabled={converting}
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

          {/* Transparency flatten color when target is JPG */}
          {targetFormat === 'jpg' && (
            <div
              className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  透明区域填充底色
                </div>
                <div className="text-[0.7rem]" style={{ color: 'var(--text-muted)' }}>
                  JPG 不支持透明背景，透明区域将自动填充此颜色
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {BG_PRESETS.map((p) => {
                  const active = background.toLowerCase() === p.color
                  return (
                    <button
                      key={p.color}
                      type="button"
                      onClick={() => setBackground(p.color)}
                      className="h-7 px-2.5 rounded-md border text-xs flex items-center gap-1.5 cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        color: active ? 'var(--accent)' : 'var(--text-secondary)'
                      }}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-black/25"
                        style={{ backgroundColor: p.color }}
                      />
                      <span>{p.label}</span>
                    </button>
                  )
                })}
                <input
                  type="color"
                  value={background}
                  onChange={(e) => setBackground(e.target.value)}
                  className="w-7 h-7 rounded border cursor-pointer bg-transparent p-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  title="自定义填充色"
                />
              </div>
            </div>
          )}

          {/* Output directory mode */}
          <div
            className="rounded-lg border p-3 space-y-2.5"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              保存位置（同名自动编号，不覆盖原图）
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={converting}
                onClick={() => setOutputMode('same_dir')}
                className="h-9 px-3 rounded-lg border text-xs font-medium text-left flex items-center gap-2 cursor-pointer"
                style={{
                  backgroundColor: outputMode === 'same_dir' ? 'var(--bg-active)' : 'var(--bg-surface)',
                  borderColor: outputMode === 'same_dir' ? 'var(--accent)' : 'var(--border-subtle)',
                  color: outputMode === 'same_dir' ? 'var(--accent)' : 'var(--text-secondary)'
                }}
              >
                <span className="truncate">保存到原文件夹（自动加入素材库）</span>
              </button>
              <button
                type="button"
                disabled={converting}
                onClick={() => setOutputMode('custom_dir')}
                className="h-9 px-3 rounded-lg border text-xs font-medium text-left flex items-center gap-2 cursor-pointer"
                style={{
                  backgroundColor: outputMode === 'custom_dir' ? 'var(--bg-active)' : 'var(--bg-surface)',
                  borderColor: outputMode === 'custom_dir' ? 'var(--accent)' : 'var(--border-subtle)',
                  color: outputMode === 'custom_dir' ? 'var(--accent)' : 'var(--text-secondary)'
                }}
              >
                <span className="truncate">另存到指定文件夹</span>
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
                  disabled={converting}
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
          </div>

          {/* Options */}
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={copyMetadata}
                disabled={converting}
                onChange={(e) => setCopyMetadata(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
              />
              <span>同步保留原图的分组、收藏与备注</span>
            </label>

            <label className="flex items-start gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={trashOriginal}
                disabled={converting}
                onChange={(e) => setTrashOriginal(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-amber-500 cursor-pointer shrink-0"
              />
              <span style={{ color: trashOriginal ? 'var(--warning)' : 'var(--text-secondary)' }}>
                转换成功后将原图移至系统回收站
                {trashOriginal && '（仅在确认保存成功后才会移走原图，可从回收站还原）'}
              </span>
            </label>
          </div>

          {/* Error report if partial failure */}
          {result && result.failed.length > 0 && (
            <div
              className="rounded-lg border p-3 space-y-1.5 text-xs"
              style={{ backgroundColor: 'rgba(239, 68, 68, 0.08)', borderColor: 'rgba(239, 68, 68, 0.35)' }}
            >
              <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--danger)' }}>
                <AlertTriangle className="w-4 h-4" />
                <span>
                  部分转换失败（成功 {result.converted} 张 / 失败 {result.failed.length} 张）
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
            {trashOriginal ? (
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
              disabled={converting}
              onClick={closeImageConvert}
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
              disabled={converting || targetAssets.length === 0}
              onClick={handleStartConvert}
              className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
            >
              {converting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>{converting ? '正在转换...' : `开始转换 (${targetAssets.length} 张)`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
