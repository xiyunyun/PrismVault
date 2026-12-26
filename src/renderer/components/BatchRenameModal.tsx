import React, { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { AlertCircle, ArrowRight, CheckCircle2, Edit3, RefreshCw, X } from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import type { Asset, BatchRenameResult } from '@shared/types'

type RenameMode = 'template' | 'replace' | 'affix'
type CaseMode = 'keep' | 'lower' | 'upper' | 'title'

const INVALID_WIN_CHARS = /[<>:"/\\|?*\x00-\x1f]/
const RESERVED_WIN_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i

function splitBaseAndExt(fileName: string): { base: string; ext: string } {
  const idx = fileName.lastIndexOf('.')
  if (idx <= 0) return { base: fileName, ext: '' }
  return { base: fileName.slice(0, idx), ext: fileName.slice(idx) }
}

function getDirKey(filePath: string): string {
  const sep = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'))
  return sep >= 0 ? filePath.slice(0, sep).toLowerCase() : ''
}

function formatDateToken(ts: number): string {
  const d = new Date(ts || Date.now())
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}${m}${day}`
}

function toTitleCase(input: string): string {
  return input.replace(/\b([a-zA-Z])/g, (ch) => ch.toUpperCase())
}

function validateName(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return '不能为空'
  if (trimmed === '.' || trimmed === '..') return '名称不合法'
  if (INVALID_WIN_CHARS.test(trimmed)) return '包含非法字符'
  if (/[.\s]$/.test(trimmed)) return '不能以空格或句点结尾'
  if (RESERVED_WIN_NAMES.test(trimmed)) return '系统保留名称'
  if (trimmed.length > 240) return '名称过长'
  return null
}

const TEMPLATE_TOKENS = [
  { token: '{name}', label: '原文件名' },
  { token: '{num}', label: '序号' },
  { token: '{date}', label: '日期' },
  { token: '{w}x{h}', label: '分辨率' },
  { token: '{ext}', label: '后缀' }
]

export const BatchRenameModal: React.FC = () => {
  const { assetById, renameAssetIds, closeBatchRename, refreshAll, showToast } = useLibraryStore(
    useShallow((s) => ({
      assetById: s.assetById,
      renameAssetIds: s.renameAssetIds,
      closeBatchRename: s.closeBatchRename,
      refreshAll: s.refreshAll,
      showToast: s.showToast
    }))
  )

  const targetAssets = useMemo<Asset[]>(() => {
    const out: Asset[] = []
    for (const id of renameAssetIds) {
      const hit = assetById.get(id)
      if (hit) out.push(hit)
    }
    return out
  }, [assetById, renameAssetIds])

  const isSingle = targetAssets.length === 1
  const [mode, setMode] = useState<RenameMode>('template')
  const [template, setTemplate] = useState(() => (isSingle ? '{name}' : '{name}_{num}'))
  const [startNum, setStartNum] = useState(1)
  const [padDigits, setPadDigits] = useState(3)
  const [keepExt, setKeepExt] = useState(true)

  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [useRegex, setUseRegex] = useState(false)

  const [prefix, setPrefix] = useState('')
  const [suffix, setSuffix] = useState('')
  const [caseMode, setCaseMode] = useState<CaseMode>('keep')

  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<BatchRenameResult | null>(null)

  useEffect(() => {
    if (renameAssetIds.length === 0) return
    setResult(null)
    setTemplate(renameAssetIds.length === 1 ? '{name}' : '{name}_{num}')
  }, [renameAssetIds])

  useEffect(() => {
    if (renameAssetIds.length === 0) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) {
        e.preventDefault()
        closeBatchRename()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [renameAssetIds.length, running, closeBatchRename])

  const regexError = useMemo(() => {
    if (mode !== 'replace' || !useRegex || !findText) return null
    try {
      new RegExp(findText, caseSensitive ? 'g' : 'gi')
      return null
    } catch (err) {
      return err instanceof Error ? err.message : '正则表达式语法错误'
    }
  }, [mode, useRegex, findText, caseSensitive])

  const previewRows = useMemo(() => {
    const dirSeen = new Map<string, number>()

    const rawRows = targetAssets.map((asset, idx) => {
      const { base, ext } = splitBaseAndExt(asset.fileName)
      const extNoDot = ext.startsWith('.') ? ext.slice(1) : ext
      let nextName = asset.fileName

      if (mode === 'template') {
        const seq = String(startNum + idx).padStart(padDigits, '0')
        const dateStr = formatDateToken(asset.modifiedAt || asset.createdAt)
        const wStr = asset.width && asset.width > 0 ? String(asset.width) : ''
        const hStr = asset.height && asset.height > 0 ? String(asset.height) : ''
        let rendered = template
          .replace(/\{name\}/g, base)
          .replace(/\{num\}/g, seq)
          .replace(/\{date\}/g, dateStr)
          .replace(/\{w\}/g, wStr)
          .replace(/\{h\}/g, hStr)
          .replace(/\{ext\}/g, extNoDot)
        rendered = rendered.trim()
        if (keepExt) {
          nextName = rendered + ext
        } else {
          nextName = rendered
        }
      } else if (mode === 'replace') {
        let nextBase = base
        if (findText && !regexError) {
          if (useRegex) {
            const re = new RegExp(findText, caseSensitive ? 'g' : 'gi')
            nextBase = base.replace(re, replaceText)
          } else if (caseSensitive) {
            nextBase = base.split(findText).join(replaceText)
          } else {
            const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            nextBase = base.replace(new RegExp(escaped, 'gi'), () => replaceText)
          }
        }
        nextName = nextBase.trim() + ext
      } else {
        let nextBase = `${prefix}${base}${suffix}`
        if (caseMode === 'lower') nextBase = nextBase.toLowerCase()
        else if (caseMode === 'upper') nextBase = nextBase.toUpperCase()
        else if (caseMode === 'title') nextBase = toTitleCase(nextBase)
        nextName = nextBase.trim() + ext
      }

      const vErr = validateName(nextName)
      return {
        asset,
        newFileName: nextName.trim(),
        dirKey: getDirKey(asset.filePath),
        error: vErr ?? (regexError && mode === 'replace' ? regexError : null)
      }
    })

    // Intra-batch duplicate target detection per directory
    for (const row of rawRows) {
      if (row.error) continue
      const key = `${row.dirKey}\\${row.newFileName.toLowerCase()}`
      dirSeen.set(key, (dirSeen.get(key) ?? 0) + 1)
    }

    return rawRows.map((row) => {
      if (row.error) {
        return { ...row, status: 'error' as const }
      }
      const key = `${row.dirKey}\\${row.newFileName.toLowerCase()}`
      if ((dirSeen.get(key) ?? 0) > 1) {
        return { ...row, status: 'error' as const, error: '与列表中其他文件重名' }
      }
      if (row.newFileName === row.asset.fileName) {
        return { ...row, status: 'unchanged' as const }
      }
      return { ...row, status: 'ok' as const }
    })
  }, [targetAssets, mode, template, startNum, padDigits, keepExt, findText, replaceText, caseSensitive, useRegex, regexError, prefix, suffix, caseMode])

  const stats = useMemo(() => {
    let ok = 0
    let unchanged = 0
    let error = 0
    for (const r of previewRows) {
      if (r.status === 'ok') ok++
      else if (r.status === 'unchanged') unchanged++
      else error++
    }
    return { ok, unchanged, error }
  }, [previewRows])

  if (targetAssets.length === 0) return null

  const handleConfirm = async () => {
    if (running || stats.error > 0 || stats.ok === 0) return
    setRunning(true)
    setResult(null)
    try {
      const payload = previewRows
        .filter((r) => r.status === 'ok')
        .map((r) => ({ assetId: r.asset.id, newFileName: r.newFileName }))
      const res = await window.api.assets.batchRename(payload)
      await refreshAll()
      if (res.failed.length === 0) {
        showToast(`成功重命名 ${res.renamed} 个文件`, 'success')
        closeBatchRename()
      } else {
        setResult(res)
        showToast(`重命名完成：成功 ${res.renamed} 个，失败 ${res.failed.length} 个`, 'error')
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '重命名失败，请重试', 'error')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={() => !running && closeBatchRename()}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] rounded-xl border shadow-2xl flex flex-col overflow-hidden"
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
            <Edit3 className="w-4.5 h-4.5" style={{ color: 'var(--accent)' }} />
            <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              {isSingle ? '重命名文件' : '批量重命名'}
            </h3>
            <span
              className="text-xs px-2 py-0.5 rounded-full font-medium"
              style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
            >
              {targetAssets.length} 项
            </span>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={closeBatchRename}
            className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col p-5 gap-4 overflow-hidden">
          {/* Mode Tabs */}
          <div
            className="grid grid-cols-3 p-1 rounded-lg border text-xs font-medium shrink-0"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            {[
              { id: 'template' as const, label: '模板命名' },
              { id: 'replace' as const, label: '查找替换' },
              { id: 'affix' as const, label: '前后缀与大小写' }
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMode(t.id)}
                className="h-8 rounded-md cursor-pointer transition-colors"
                style={{
                  backgroundColor: mode === t.id ? 'var(--accent-solid)' : 'transparent',
                  color: mode === t.id ? '#fff' : 'var(--text-secondary)'
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Rule Controls */}
          <div
            className="rounded-lg border p-3.5 space-y-3 shrink-0"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            {mode === 'template' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      命名模板
                    </span>
                    <label className="flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                      <input
                        type="checkbox"
                        checked={keepExt}
                        onChange={(e) => setKeepExt(e.target.checked)}
                        className="accent-[var(--accent-solid)]"
                      />
                      <span>保留原文件扩展名</span>
                    </label>
                  </div>
                  <input
                    type="text"
                    value={template}
                    onChange={(e) => setTemplate(e.target.value)}
                    placeholder="例如：{name}_{num}"
                    className="w-full h-9 px-3 rounded-md border text-sm font-mono outline-none focus:border-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {TEMPLATE_TOKENS.map((t) => (
                      <button
                        key={t.token}
                        type="button"
                        onClick={() => setTemplate((prev) => prev + t.token)}
                        className="h-6 px-2 rounded border text-[11px] hover:bg-[var(--bg-hover)] cursor-pointer flex items-center gap-1"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        <span className="font-mono" style={{ color: 'var(--accent)' }}>
                          {t.token}
                        </span>
                        <span>{t.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs pt-1">
                  <div className="flex items-center gap-2">
                    <span style={{ color: 'var(--text-secondary)' }}>起始序号</span>
                    <input
                      type="number"
                      min={0}
                      max={99999}
                      value={startNum}
                      onChange={(e) => setStartNum(Math.max(0, Number(e.target.value) || 0))}
                      className="w-20 h-7 px-2 rounded border font-mono outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span style={{ color: 'var(--text-secondary)' }}>序号位数</span>
                    {[1, 2, 3, 4].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setPadDigits(d)}
                        className="h-7 px-2 rounded border font-mono cursor-pointer"
                        style={{
                          backgroundColor: padDigits === d ? 'var(--bg-active)' : 'var(--bg-surface)',
                          borderColor: padDigits === d ? 'var(--accent)' : 'var(--border-subtle)',
                          color: padDigits === d ? 'var(--accent)' : 'var(--text-secondary)'
                        }}
                      >
                        {String(1).padStart(d, '0')}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {mode === 'replace' && (
              <div className="space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <span style={{ color: 'var(--text-secondary)' }}>查找内容</span>
                    <input
                      type="text"
                      value={findText}
                      onChange={(e) => setFindText(e.target.value)}
                      placeholder="输入要替换的文字..."
                      className="w-full h-9 px-3 rounded-md border text-sm outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: regexError ? 'var(--danger)' : 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <span style={{ color: 'var(--text-secondary)' }}>替换为（留空即删除）</span>
                    <input
                      type="text"
                      value={replaceText}
                      onChange={(e) => setReplaceText(e.target.value)}
                      placeholder="新文字..."
                      className="w-full h-9 px-3 rounded-md border text-sm outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={caseSensitive}
                      onChange={(e) => setCaseSensitive(e.target.checked)}
                      className="accent-[var(--accent-solid)]"
                    />
                    <span>区分大小写</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                    <input
                      type="checkbox"
                      checked={useRegex}
                      onChange={(e) => setUseRegex(e.target.checked)}
                      className="accent-[var(--accent-solid)]"
                    />
                    <span>使用正则表达式</span>
                  </label>
                  {regexError && (
                    <span className="text-[11px]" style={{ color: 'var(--danger)' }}>
                      {regexError}
                    </span>
                  )}
                </div>
              </div>
            )}

            {mode === 'affix' && (
              <div className="space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <span style={{ color: 'var(--text-secondary)' }}>添加前缀</span>
                    <input
                      type="text"
                      value={prefix}
                      onChange={(e) => setPrefix(e.target.value)}
                      placeholder="例如：参考_"
                      className="w-full h-9 px-3 rounded-md border text-sm outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <span style={{ color: 'var(--text-secondary)' }}>添加后缀（扩展名前）</span>
                    <input
                      type="text"
                      value={suffix}
                      onChange={(e) => setSuffix(e.target.value)}
                      placeholder="例如：_定稿"
                      className="w-full h-9 px-3 rounded-md border text-sm outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1" style={{ color: 'var(--text-secondary)' }}>大小写转换</span>
                  {[
                    { id: 'keep' as const, label: '保持不变' },
                    { id: 'lower' as const, label: '全部小写' },
                    { id: 'upper' as const, label: '全部大写' },
                    { id: 'title' as const, label: '首字母大写' }
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCaseMode(opt.id)}
                      className="h-7 px-2.5 rounded border cursor-pointer"
                      style={{
                        backgroundColor: caseMode === opt.id ? 'var(--bg-active)' : 'var(--bg-surface)',
                        borderColor: caseMode === opt.id ? 'var(--accent)' : 'var(--border-subtle)',
                        color: caseMode === opt.id ? 'var(--accent)' : 'var(--text-secondary)'
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Live Preview List */}
          <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
            <div className="flex items-center justify-between text-xs shrink-0">
              <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                实时预览（原文件名 → 新文件名）
              </span>
              <div className="flex items-center gap-2 font-mono">
                {stats.ok > 0 && (
                  <span style={{ color: 'var(--success)' }}>将修改 {stats.ok} 项</span>
                )}
                {stats.unchanged > 0 && (
                  <span style={{ color: 'var(--text-muted)' }}>无变化 {stats.unchanged} 项</span>
                )}
                {stats.error > 0 && (
                  <span style={{ color: 'var(--danger)' }}>异常 {stats.error} 项</span>
                )}
              </div>
            </div>

            <div
              className="flex-1 min-h-[140px] overflow-y-auto rounded-lg border divide-y text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              {previewRows.map((row) => (
                <div
                  key={row.asset.id}
                  className="px-3 py-2 flex items-center gap-2 min-w-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {row.status === 'error' ? (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--danger)' }} />
                  ) : row.status === 'ok' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
                  ) : (
                    <span className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span
                    className="flex-1 min-w-0 truncate font-mono"
                    style={{ color: 'var(--text-muted)' }}
                    title={row.asset.fileName}
                  >
                    {row.asset.fileName}
                  </span>
                  <ArrowRight className="w-3 h-3 shrink-0 opacity-50" style={{ color: 'var(--text-muted)' }} />
                  <span
                    className="flex-1 min-w-0 truncate font-mono font-medium"
                    style={{
                      color:
                        row.status === 'error'
                          ? 'var(--danger)'
                          : row.status === 'ok'
                            ? 'var(--text-primary)'
                            : 'var(--text-muted)'
                    }}
                    title={row.error || row.newFileName}
                  >
                    {row.error ? `${row.newFileName}（${row.error}）` : row.newFileName}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {result && result.failed.length > 0 && (
            <div
              className="rounded-lg border p-3 text-xs space-y-1 max-h-24 overflow-y-auto shrink-0"
              style={{
                backgroundColor: 'rgba(239, 68, 68, 0.08)',
                borderColor: 'rgba(239, 68, 68, 0.35)',
                color: 'var(--danger)'
              }}
            >
              {result.failed.map((f) => (
                <div key={f.assetId} className="truncate">
                  • {f.fileName}：{f.error}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="px-5 py-3.5 border-t flex items-center justify-between shrink-0"
          style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            将直接修改硬盘上的原文件名，并自动同步保留分组与备注
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={closeBatchRename}
              className="h-9 px-4 rounded-md border text-sm hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={running || stats.error > 0 || stats.ok === 0}
              onClick={handleConfirm}
              className="h-9 px-4 rounded-md text-sm font-medium text-white flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-solid)' }}
            >
              {running && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              <span>{running ? '正在重命名...' : `确认重命名 (${stats.ok})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
