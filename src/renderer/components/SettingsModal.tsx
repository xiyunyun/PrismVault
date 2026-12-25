import React, { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertCircle,
  ArrowRightLeft,
  ArrowUpCircle,
  CheckCircle2,
  ClipboardPaste,
  CloudDownload,
  Copy,
  Database,
  Download,
  ExternalLink,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderSync,
  FolderTree,
  Github,
  Globe,
  HardDrive,
  Heart,
  History,
  Image as ImageIcon,
  Info,
  Moon,
  Mouse,
  PackageCheck,
  Palette,
  Power,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Scale,
  Sparkles,
  Sun,
  Trash2,
  Type,
  User,
  Wrench,
  X,
  XCircle
} from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { FONT_PRESETS, FONT_SIZE_PRESETS } from '../utils/fonts'
import { ALL_CHANGELOG_ENTRIES, type ChangelogCategory } from '@shared/changelog'
import { flattenGroupTree, getCustomBgMediaUrl } from '../utils/mediaUrl'
import { formatDateTime, formatFileSize } from '@shared/mediaTypes'
import { AppLogo } from './AppLogo'
import { ChangelogBlocks, ReleaseNotesView } from './ChangelogBlocks'
import { StructuredGroupInfoTooltip } from './StructuredGroupInfoTooltip'
import type {
  BackdropStyle,
  CacheStats,
  ClipboardRemoveAction,
  ClipboardStats,
  CustomGroupCreationMode,
  EagleInspectResult,
  EagleMigrationProgress,
  FfmpegStatus,
  GridAspectRatio,
  GridFitMode,
  GroupDragDropPolicy,
  WebClipperStatus
} from '@shared/types'

const OPEN_SOURCE_DEPS = [
  { name: 'Electron', desc: '跨平台桌面应用内核', license: 'MIT', url: 'https://www.electronjs.org' },
  { name: 'React', desc: '声明式用户界面框架', license: 'MIT', url: 'https://react.dev' },
  { name: 'Tailwind CSS', desc: '现代化原子样式引擎', license: 'MIT', url: 'https://tailwindcss.com' },
  { name: 'Lucide Icons', desc: '简洁一致的开源图标集', license: 'ISC', url: 'https://lucide.dev' },
  { name: 'sharp', desc: '高性能图像处理与缩略图引擎', license: 'Apache-2.0', url: 'https://sharp.pixelplumbing.com' },
  { name: 'ag-psd', desc: 'Photoshop PSD/PSB 图层与图像解析', license: 'MIT', url: 'https://github.com/Agamnentzar/ag-psd' },
  { name: 'music-metadata', desc: '音频流元数据与封面提取', license: 'MIT', url: 'https://github.com/Borewit/music-metadata' },
  { name: 'chokidar', desc: '轻量级跨平台目录文件监听', license: 'MIT', url: 'https://github.com/paulmillr/chokidar' },
  { name: 'react-markdown', desc: 'Markdown 渲染与 GFM 支持', license: 'MIT', url: 'https://github.com/remarkjs/react-markdown' },
  { name: 'Three.js', desc: 'WebGL 3D 模型内嵌渲染与离屏缩略图引擎', license: 'MIT', url: 'https://threejs.org' },
  { name: '@mlightcad/libredwg-web', desc: '基于 GNU LibreDWG 的离线 WASM DWG/DXF 解析引擎', license: 'GPL-3.0', url: 'https://github.com/mlightcad/libredwg-web' },
  { name: 'dxf-parser', desc: '轻量级纯 JS DXF 图纸解析器', license: 'MIT', url: 'https://github.com/gdsestimating/dxf-parser' },
  { name: 'FFmpeg', desc: '视频抽帧与媒体流元信息解析', license: 'LGPL / GPL', url: 'https://ffmpeg.org' }
]

export const SettingsModal: React.FC = () => {
  const {
    settingsOpen,
    settingsInitialTab,
    closeSettings,
    settings,
    updateSettings,
    updateAppearanceLocal,
    setSettingsBusy,
    sources,
    groups,
    appInfo,
    updateState,
    setUpdateState,
    requestRemoveSource,
    showStructuredGroupNoticeIfNeeded,
    refreshAll,
    showToast,
    confirm
  } = useLibraryStore(
    useShallow((s) => ({
      settingsOpen: s.settingsOpen,
      settingsInitialTab: s.settingsInitialTab,
      closeSettings: s.closeSettings,
      settings: s.settings,
      updateSettings: s.updateSettings,
      updateAppearanceLocal: s.updateAppearanceLocal,
      setSettingsBusy: s.setSettingsBusy,
      sources: s.sources,
      groups: s.groups,
      appInfo: s.appInfo,
      updateState: s.updateState,
      setUpdateState: s.setUpdateState,
      requestRemoveSource: s.requestRemoveSource,
      showStructuredGroupNoticeIfNeeded: s.showStructuredGroupNoticeIfNeeded,
      refreshAll: s.refreshAll,
      showToast: s.showToast,
      confirm: s.confirm
    }))
  )

  const [tab, setTab] = useState<'sources' | 'media' | 'controls' | 'webclipper' | 'appearance' | 'about' | 'changelog'>('sources')
  const [changelogFilter, setChangelogFilter] = useState<ChangelogCategory | 'all'>('all')
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null)
  const [clipboardStats, setClipboardStats] = useState<ClipboardStats | null>(null)
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null)
  const [webClipperStatus, setWebClipperStatus] = useState<WebClipperStatus | null>(null)
  const [clipperPortDraft, setClipperPortDraft] = useState('39876')
  const [editingIgnoreId, setEditingIgnoreId] = useState<number | null>(null)
  const [ignoreDraft, setIgnoreDraft] = useState('')
  const [customFontDraft, setCustomFontDraft] = useState('')
  const [mirrorDraft, setMirrorDraft] = useState('')
  const [movingCache, setMovingCache] = useState(false)
  const [movingClipboard, setMovingClipboard] = useState(false)
  const [shortcutError, setShortcutError] = useState<string | null>(null)

  const displayVersion = appInfo?.version || updateState?.currentVersion || '1.0.0'
  const installTypeLabel =
    (appInfo?.installType || updateState?.installType) === 'installer'
      ? '安装版'
      : (appInfo?.installType || updateState?.installType) === 'portable'
        ? '绿色便携版'
        : '开发模式'
  const hasPendingUpdate = Boolean(
    updateState &&
      updateState.release &&
      (updateState.status === 'available' ||
        updateState.status === 'downloading' ||
        updateState.status === 'downloaded')
  )

  // Eagle migration wizard modal state
  const [eagleWizard, setEagleWizard] = useState<{
    inspect: EagleInspectResult
    targetDir: string
    deleteOriginals: boolean
  } | null>(null)
  const [eagleProgress, setEagleProgress] = useState<EagleMigrationProgress | null>(null)
  const pendingAppearanceRef = useRef<Partial<Pick<typeof settings, 'customBgOpacity' | 'customBgBlur' | 'fontSize'>>>({})
  const appearanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flushPendingAppearance = () => {
    if (appearanceTimerRef.current) {
      clearTimeout(appearanceTimerRef.current)
      appearanceTimerRef.current = null
    }
    const patch = pendingAppearanceRef.current
    if (Object.keys(patch).length === 0) return
    pendingAppearanceRef.current = {}
    updateSettings(patch).catch(() => undefined)
  }

  const scheduleAppearanceSave = (
    patch: Partial<Pick<typeof settings, 'customBgOpacity' | 'customBgBlur' | 'fontSize'>>
  ) => {
    updateAppearanceLocal(patch)
    pendingAppearanceRef.current = { ...pendingAppearanceRef.current, ...patch }
    if (appearanceTimerRef.current) clearTimeout(appearanceTimerRef.current)
    appearanceTimerRef.current = setTimeout(() => {
      appearanceTimerRef.current = null
      const pending = pendingAppearanceRef.current
      if (Object.keys(pending).length === 0) return
      pendingAppearanceRef.current = {}
      updateSettings(pending).catch(() => undefined)
    }, 180)
  }

  const isBusy = Boolean(eagleProgress?.running || movingCache || movingClipboard)

  useEffect(() => {
    setSettingsBusy(isBusy)
    return () => {
      setSettingsBusy(false)
    }
  }, [isBusy, setSettingsBusy])

  useEffect(() => {
    return () => {
      flushPendingAppearance()
    }
  }, [])

  const handleAttemptClose = () => {
    if (isBusy) {
      showToast('正在执行迁移任务，请等待完成后再关闭', 'info')
      return
    }
    flushPendingAppearance()
    closeSettings()
  }

  useEffect(() => {
    const unsub = window.api.events.onEagleProgress((p) => {
      setEagleProgress(p)
    })
    return () => unsub()
  }, [])

  useEffect(() => {
    if (settingsOpen) {
      setTab(settingsInitialTab)
      const isPreset = FONT_PRESETS.some((p) => p.id === settings.fontFamily)
      setCustomFontDraft(isPreset ? '' : settings.fontFamily)
      setMirrorDraft(settings.updateMirrorUrl || '')
      setClipperPortDraft(String(settings.webClipperPort || 39876))
      loadSystemStats()
    }
  }, [settingsOpen, settingsInitialTab])

  const loadSystemStats = async () => {
    const [cs, cbStats, ff, qsStatus, wcStatus] = await Promise.allSettled([
      window.api.settings.getCacheStats(),
      window.api.clipboard.getStats(),
      window.api.system.checkFfmpeg(),
      window.api.quickSearch.getShortcutStatus(),
      window.api.webClipper.getStatus()
    ])
    if (cs.status === 'fulfilled') setCacheStats(cs.value)
    if (cbStats.status === 'fulfilled') setClipboardStats(cbStats.value)
    if (ff.status === 'fulfilled') setFfmpegStatus(ff.value)
    if (qsStatus.status === 'fulfilled') setShortcutError(qsStatus.value.error)
    if (wcStatus.status === 'fulfilled') setWebClipperStatus(wcStatus.value)
  }

  const handleStartEagleWizard = async () => {
    const inspect = await window.api.eagle.pickLibrary()
    if (!inspect) return
    if (!inspect.valid) {
      showToast(inspect.error || '请选择有效的 Eagle 资源库目录（*.library）', 'error')
      return
    }
    const targetDir = await window.api.eagle.pickTargetDir()
    if (!targetDir) return
    if (targetDir.toLowerCase() === inspect.libraryPath.toLowerCase()) {
      showToast('迁移目标目录不能与原 Eagle 库目录相同，请选择新的存放目录', 'error')
      return
    }
    setEagleWizard({
      inspect,
      targetDir,
      deleteOriginals: false
    })
  }

  const handleRunEagleMigration = async () => {
    if (!eagleWizard) return
    setEagleProgress({
      running: true,
      total: eagleWizard.inspect.itemCount,
      processed: 0,
      imported: 0,
      skipped: 0,
      failed: 0
    })
    try {
      const result = await window.api.eagle.migrate({
        eagleDir: eagleWizard.inspect.libraryPath,
        targetDir: eagleWizard.targetDir,
        deleteOriginals: eagleWizard.deleteOriginals
      })
      setEagleWizard(null)
      setEagleProgress(null)
      await loadSystemStats()
      await refreshAll()
      const delMsg = result.deletedOriginals > 0 ? `，已移至回收站 ${result.deletedOriginals} 项原文件` : ''
      showToast(
        `Eagle 迁移完成：导入 ${result.imported} 项，重建 ${result.groupsCreated} 个分组${delMsg}`,
        'success'
      )
    } catch (err) {
      setEagleProgress(null)
      showToast(`Eagle 迁移失败：${String(err)}`, 'error')
    }
  }

    const handleCheckUpdates = async () => {
    const next = await window.api.updater.check({ silent: false })
    setUpdateState(next)
    if (next.status === 'up-to-date') {
      showToast(`当前已是最新版本 v${next.currentVersion}`, 'success')
    } else if (next.status === 'available' && next.release) {
      showToast(`发现新版本 v${next.release.version}`, 'info')
    } else if (next.status === 'downloaded' && next.release) {
      showToast(`新版本 v${next.release.version} 已下载就绪`, 'success')
    } else if (next.status === 'error' && next.error) {
      showToast(next.error, 'error')
    }
  }

  const handleDownloadUpdate = async (kind?: 'installer' | 'portable') => {
    const next = await window.api.updater.download(kind)
    setUpdateState(next)
    if (next.status === 'downloaded' && next.download) {
      showToast(`更新包 ${next.download.fileName} 下载完成`, 'success')
    } else if (next.status === 'error' && next.error) {
      showToast(next.error, 'error')
    }
  }

  const handleInstallUpdate = async () => {
    if (!updateState?.download) return
    const isInstaller = updateState.download.kind === 'installer'
    if (isInstaller) {
      const ok = await confirm({
        title: `安装 PrismVault v${updateState.release?.version || ''}`,
        message: '将关闭当前 PrismVault 并启动新版安装向导，是否立即继续？',
        detail: '你的文件夹列表、分组、备注与原始素材都保存在独立位置，覆盖安装不会丢失任何数据。',
        confirmText: '立即退出并安装',
        variant: 'info'
      })
      if (!ok) return
    }

    const res = await window.api.updater.install()
    if (!res.ok) {
      showToast(res.error || '启动更新失败', 'error')
    } else if (res.action === 'revealed-portable') {
      showToast('已在资源管理器中定位便携版更新包，解压替换目录即可完成升级', 'success')
    }
  }

  const handleSaveMirror = async () => {
    const trimmed = mirrorDraft.trim()
    if (trimmed && !/^https?:\/\//i.test(trimmed)) {
      showToast('加速镜像前缀必须以 https:// 或 http:// 开头', 'error')
      return
    }
    await updateSettings({ updateMirrorUrl: trimmed })
    showToast(trimmed ? '已保存下载加速镜像前缀' : '已切换为直连 GitHub 下载', 'success')
  }

  if (!settingsOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={handleAttemptClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl h-[620px] max-h-[88vh] rounded-xl border shadow-2xl flex overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)'
        }}
      >
        {/* Left Settings Nav */}
        <div
          className="w-48 shrink-0 border-r p-3 flex flex-col gap-1"
          style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="px-3 py-2 text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
            设置
          </div>
          {[
            { id: 'sources' as const, label: '文件夹与分组', icon: HardDrive },
            { id: 'media' as const, label: '媒体与缓存', icon: Database },
            { id: 'controls' as const, label: '操作与交互', icon: Mouse },
            { id: 'webclipper' as const, label: '浏览器插件', icon: Puzzle },
            { id: 'appearance' as const, label: '外观与字体', icon: Palette },
            { id: 'about' as const, label: '关于 PrismVault', icon: Info },
            { id: 'changelog' as const, label: '更新日志', icon: History }
          ].map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="relative h-10 px-3 rounded-md flex items-center gap-2.5 text-sm font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor: active ? 'var(--bg-active)' : undefined,
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                {active && (
                  <span
                    className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
                <Icon className="w-4 h-4 shrink-0" style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }} />
                <span className="flex-1 text-left truncate">{item.label}</span>
                {item.id === 'about' && hasPendingUpdate && (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: updateState?.status === 'downloaded' ? 'var(--success)' : 'var(--accent)'
                    }}
                  />
                )}
              </button>
            )
          })}
        </div>

        {/* Right Settings Content */}
        <div className="flex-1 flex flex-col min-w-0">
          <div
            className="h-14 px-5 border-b flex items-center justify-between shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              {tab === 'sources' && '索引文件夹与分组设置'}
              {tab === 'media' && '媒体解析与缓存存储'}
              {tab === 'controls' && '交互方式与日常操作习惯'}
              {tab === 'webclipper' && '浏览器素材采集插件（Edge / Chrome）'}
              {tab === 'appearance' && '外观主题、字体与高分屏适配'}
              {tab === 'about' && '关于 PrismVault · 棱镜匣'}
              {tab === 'changelog' && '更新日志'}
            </h3>
            <button
              type="button"
              onClick={handleAttemptClose}
              className="p-1.5 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* ==================== TAB 1: Sources ==================== */}
            {tab === 'sources' && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    添加电脑任意盘符中的文件夹，PrismVault 仅读取并整理展示，绝不会复制或改动你的原文件。
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleStartEagleWizard}
                      className="h-9 px-3 rounded-md border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                      title="从 Eagle 素材库 (*.library) 无损导入素材与多级分组"
                    >
                      <FolderInput className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>从 Eagle 导入</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const added = await window.api.sources.pickAndAdd()
                          if (added) {
                            showToast(`已添加文件夹「${added.alias}」`, 'success')
                            await refreshAll()
                          }
                        } catch (err) {
                          const msg =
                            err instanceof Error
                              ? err.message.replace(/^Error invoking remote method '[^']+': Error:\s*/, '')
                              : String(err)
                          showToast(msg || '添加文件夹失败', 'error')
                        }
                      }}
                      className="h-9 px-3.5 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                      style={{ backgroundColor: 'var(--accent-solid)' }}
                    >
                      <FolderPlus className="w-4 h-4" />
                      <span>添加文件夹</span>
                    </button>
                  </div>
                </div>

                {sources.length === 0 ? (
                  <div
                    className="rounded-lg border border-dashed p-8 text-center text-sm"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    尚未添加任何索引文件夹，点击右上角「添加文件夹」开始。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {sources.map((src) => (
                      <div
                        key={src.id}
                        className="rounded-lg border p-4 space-y-3"
                        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                              {src.alias}
                            </div>
                            <div className="text-xs font-mono break-all mt-0.5" style={{ color: 'var(--text-muted)' }}>
                              {src.path}
                            </div>
                            <div className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                              共 {src.assetCount} 项 · 上次扫描：{formatDateTime(src.lastScannedAt)}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  await showStructuredGroupNoticeIfNeeded()
                                  const ok = await confirm({
                                    title: '按目录生成分组',
                                    message: `确定按「${src.alias}」的文件夹层级自动生成分组吗？`,
                                    detail:
                                      '将按原文件夹层级生成对应的多级分组并自动归类素材（不会改动硬盘原文件，已有同名分组会自动复用）。',
                                    confirmText: '立即生成',
                                    variant: 'info'
                                  })
                                  if (!ok) return
                                  const res = await window.api.sources.convertToGroups(src.id)
                                  if (res.ok) {
                                    await refreshAll()
                                    showToast(
                                      res.createdGroups === 0 && res.assignedAssets === 0
                                        ? `「${res.rootGroupName}」的目录分组已是最新`
                                        : `已生成「${res.rootGroupName}」分组：新建 ${res.createdGroups} 个分组，归类 ${res.assignedAssets} 个素材`,
                                      'success'
                                    )
                                  } else {
                                    showToast(res.error || '生成分组失败', 'error')
                                  }
                                }}
                                className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                                style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
                                title="按文件夹层级一键生成多级分组"
                              >
                                <FolderTree className="w-3.5 h-3.5" />
                                生成分组
                              </button>
                              <StructuredGroupInfoTooltip />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                window.api.sources.scan(src.id)
                                showToast(`正在扫描「${src.alias}」...`)
                              }}
                              className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              扫描
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const removed = await requestRemoveSource(src)
                                if (removed) {
                                  await loadSystemStats()
                                }
                              }}
                              className="h-8 w-8 rounded-md border flex items-center justify-center hover:bg-red-500/15 cursor-pointer"
                              style={{ borderColor: 'var(--border-subtle)', color: 'var(--danger)' }}
                              title={src.isClipboardRoot ? '移除剪贴板导入目录...' : '移除索引文件夹（不删原文件）'}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div
                          className="pt-2.5 border-t flex items-center justify-between gap-3 text-xs"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <label className="flex items-center gap-2 cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                            <input
                              type="checkbox"
                              checked={src.watchEnabled}
                              onChange={async (e) => {
                                const nextEnabled = e.target.checked
                                await window.api.sources.update(src.id, { watchEnabled: nextEnabled })
                                showToast(nextEnabled ? '已开启实时文件监听' : '已关闭实时文件监听')
                                await refreshAll()
                              }}
                              className="accent-[var(--accent-solid)] w-4 h-4 cursor-pointer"
                            />
                            <span>实时监听此目录变更</span>
                          </label>

                          <button
                            type="button"
                            onClick={() => {
                              if (editingIgnoreId === src.id) {
                                setEditingIgnoreId(null)
                              } else {
                                setEditingIgnoreId(src.id)
                                setIgnoreDraft(src.ignorePatterns.join(', '))
                              }
                            }}
                            className="text-xs hover:underline cursor-pointer"
                            style={{ color: 'var(--accent)' }}
                          >
                            {editingIgnoreId === src.id ? '取消编辑' : '配置忽略规则'}
                          </button>
                        </div>

                        {editingIgnoreId === src.id && (
                          <div className="space-y-2 pt-1">
                            <input
                              type="text"
                              value={ignoreDraft}
                              onChange={(e) => setIgnoreDraft(e.target.value)}
                              placeholder="用英文逗号分隔，如 node_modules, .git, *.tmp"
                              className="w-full h-9 px-3 rounded-md border text-xs font-mono outline-none focus:border-[var(--accent)]"
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-primary)'
                              }}
                            />
                            <div className="flex justify-end">
                              <button
                                type="button"
                                onClick={async () => {
                                  const list = ignoreDraft
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean)
                                  await window.api.sources.update(src.id, { ignorePatterns: list })
                                  setEditingIgnoreId(null)
                                  showToast('已更新忽略规则', 'success')
                                  await refreshAll()
                                }}
                                className="h-8 px-3.5 rounded-md text-xs text-white cursor-pointer"
                                style={{ backgroundColor: 'var(--accent-solid)' }}
                              >
                                保存规则
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <label className="flex items-center justify-between gap-3 text-sm cursor-pointer">
                    <div>
                      <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                        隐藏无法识别的文件（屏蔽「其他」类型）
                      </div>
                      <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        开启后自动隐藏 .dll、.exe 等无法识别的杂项文件，扫描与导入时也会跳过（与左侧栏开关同步）
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={!settings.includeOtherFiles}
                      onChange={(e) => updateSettings({ includeOtherFiles: !e.target.checked })}
                      className="accent-[var(--accent-solid)] w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>

                  <label
                    className="flex items-center justify-between gap-3 text-sm cursor-pointer pt-3 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div>
                      <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                        启动时自动扫描更新
                      </div>
                      <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        每次打开软件自动检查各索引文件夹的新增、修改与失效文件
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoScanOnStartup}
                      onChange={(e) => updateSettings({ autoScanOnStartup: e.target.checked })}
                      className="accent-[var(--accent-solid)] w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>

                  <label
                    className="flex items-start justify-between gap-3 text-sm cursor-pointer pt-3 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--text-primary)' }}>
                        <span>目录结构分组同步到本地文件夹</span>
                        {settings.syncStructuredGroupsToDisk && (
                          <span
                            className="text-[0.68rem] px-1.5 py-0.2 rounded-full font-medium"
                            style={{ backgroundColor: 'rgba(245, 158, 11, 0.16)', color: 'var(--warning)' }}
                          >
                            已开启
                          </span>
                        )}
                      </div>
                      <div className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        仅对「按目录生成分组」和 Eagle 导入生成的分组生效。开启后，在软件内新建子分组、改名、拖拽调整层级或拖入素材时，会同步修改本地硬盘中的文件夹；删除子分组会将对应子文件夹移至系统回收站。
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.syncStructuredGroupsToDisk)}
                      onChange={async (e) => {
                        const checked = e.target.checked
                        await updateSettings({ syncStructuredGroupsToDisk: checked })
                        showToast(
                          checked
                            ? '已开启：目录结构分组的改动将同步到本地文件夹'
                            : '已关闭：目录结构分组仅保存在软件内，不改动本地文件夹',
                          checked ? 'info' : 'success'
                        )
                      }}
                      className="accent-[var(--accent-solid)] w-4 h-4 mt-1 cursor-pointer shrink-0"
                    />
                  </label>

                  {/* Custom Physical Group Creation Mode & Default Base Dir */}
                  <div
                    className="pt-3 border-t space-y-2.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                        <FolderSync className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                        <span>新建分组默认方式与实体文件夹位置</span>
                      </div>
                      <div className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        新建分组时可选择「仅软件内分组」或「本地实体文件夹」。若选择磁盘根目录（如 E:\），将自动创建专属文件夹{' '}
                        <code className="font-mono">user_costom_PrismVault</code> 存放这些本地实体文件夹。
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'ask', label: '每次新建时自由选择' },
                          { id: 'virtual', label: '默认仅软件内分组' },
                          { id: 'physical', label: '默认本地实体文件夹' }
                        ] as Array<{ id: CustomGroupCreationMode; label: string }>
                      ).map((opt) => {
                        const active = (settings.customGroupCreationMode ?? 'ask') === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={async () => {
                              await updateSettings({ customGroupCreationMode: opt.id })
                              showToast(`新建分组默认方式已设为「${opt.label}」`, 'success')
                            }}
                            className="h-9 px-3 rounded-lg border text-xs font-medium text-left flex items-center gap-2 cursor-pointer transition-colors"
                            style={{
                              backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                              borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                              color: active ? 'var(--accent)' : 'var(--text-secondary)'
                            }}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: active ? 'var(--accent)' : 'var(--border-strong)'
                              }}
                            />
                            <span className="truncate">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <div
                        className="flex-1 min-w-[200px] h-9 px-3 rounded-md border flex items-center text-xs font-mono truncate"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                          color: settings.customPhysicalGroupBaseDir ? 'var(--text-primary)' : 'var(--text-muted)'
                        }}
                        title={settings.customPhysicalGroupBaseDir || '尚未设置默认存放目录'}
                      >
                        {settings.customPhysicalGroupBaseDir || '尚未指定默认存放位置（新建时再选择）'}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const picked = await window.api.groups.pickPhysicalBaseDir()
                          if (picked) {
                            await updateSettings({ customPhysicalGroupBaseDir: picked.resolvedBaseDir })
                            showToast(
                              picked.isDriveRoot
                                ? `已选择磁盘根目录，默认目录自动设为 ${picked.resolvedBaseDir}`
                                : `已设置默认存放目录：${picked.resolvedBaseDir}`,
                              'success'
                            )
                          }
                        }}
                        className="h-9 px-3 rounded-md border text-xs font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }}
                      >
                        <FolderOpen className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                        <span>选择默认目录</span>
                      </button>
                      {settings.customPhysicalGroupBaseDir && (
                        <button
                          type="button"
                          onClick={async () => {
                            await updateSettings({ customPhysicalGroupBaseDir: '' })
                            showToast('已清空默认存放目录', 'info')
                          }}
                          className="h-9 px-2.5 rounded-md border text-xs hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)'
                          }}
                        >
                          清除
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* ==================== TAB 2: Media & Cache ==================== */}
            {tab === 'media' && (
              <>
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Wrench className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>FFmpeg 视频封面与信息解析</span>
                    </div>
                    {ffmpegStatus?.available ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        已就绪
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-amber-400">
                        <XCircle className="w-4 h-4" />
                        未检测到
                      </span>
                    )}
                  </div>

                  <div className="text-xs font-mono break-all" style={{ color: 'var(--text-muted)' }}>
                    当前路径：{ffmpegStatus?.ffmpegPath || '未检测到（视频仍可播放，但无法生成视频封面图）'}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await window.api.settings.pickFfmpegPath()
                        if (picked) {
                          await updateSettings({ ffmpegPath: picked })
                          await loadSystemStats()
                          showToast('已更新 FFmpeg 路径', 'success')
                        }
                      }}
                      className="h-8 px-3 rounded-md border text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      手动指定 ffmpeg.exe
                    </button>
                    {settings.ffmpegPath && (
                      <button
                        type="button"
                        onClick={async () => {
                          await updateSettings({ ffmpegPath: '' })
                          await loadSystemStats()
                        }}
                        className="h-8 px-3 rounded-md text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        恢复自动探测
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold">缩略图缓存目录与索引数据库</div>
                    {settings.thumbCacheDir && (
                      <span
                        className="text-xs px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                      >
                        已自定义路径
                      </span>
                    )}
                  </div>

                  {cacheStats && (
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--text-secondary)' }}>已生成缩略图</span>
                        <span className="font-mono">
                          {cacheStats.thumbCount} 张 ({formatFileSize(cacheStats.thumbBytes)})
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--text-secondary)' }}>数据库大小</span>
                        <span className="font-mono">{formatFileSize(cacheStats.dbBytes)}</span>
                      </div>
                      <div className="pt-1 space-y-1">
                        <div style={{ color: 'var(--text-secondary)' }}>
                          当前缩略图缓存目录：
                        </div>
                        <div
                          className="p-2 rounded-md border font-mono break-all select-text"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        >
                          {cacheStats.cacheDir}
                        </div>
                      </div>
                      <div className="text-xs font-mono break-all pt-0.5" style={{ color: 'var(--text-muted)' }}>
                        索引数据库位置：{cacheStats.dbPath}
                      </div>
                    </div>
                  )}

                  {/* Custom Thumbnail Cache Directory Controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={movingCache}
                      onClick={async () => {
                        setMovingCache(true)
                        try {
                          const res = await window.api.settings.pickAndMoveThumbCacheDir()
                          if (res) {
                            const updatedSettings = await window.api.settings.getAll()
                            useLibraryStore.setState({ settings: updatedSettings })
                            await loadSystemStats()
                            await refreshAll()
                            showToast(
                              `已迁移 ${res.movedCount} 张缩略图至新目录${res.failedCount > 0 ? `（${res.failedCount} 张跳过）` : ''}`,
                              'success'
                            )
                          }
                        } finally {
                          setMovingCache(false)
                        }
                      }}
                      className="h-9 px-3.5 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      style={{ backgroundColor: 'var(--accent-solid)' }}
                    >
                      <FolderOpen className="w-4 h-4" />
                      <span>{movingCache ? '正在迁移缩略图...' : '更改缓存目录（自动迁移）'}</span>
                    </button>

                    {cacheStats && (
                      <button
                        type="button"
                        onClick={() => window.api.system.openExternal(cacheStats.cacheDir)}
                        className="h-9 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>打开目录</span>
                      </button>
                    )}

                    {settings.thumbCacheDir && (
                      <button
                        type="button"
                        disabled={movingCache}
                        onClick={async () => {
                          const ok = await confirm({
                            title: '恢复默认缓存目录',
                            message: '确定将缩略图缓存迁移回系统默认目录吗？',
                            detail: '已有缩略图会自动迁移回去，不会丢失。',
                            confirmText: '恢复默认',
                            variant: 'info'
                          })
                          if (!ok) return
                          setMovingCache(true)
                          try {
                            const res = await window.api.settings.resetThumbCacheDir()
                            const updatedSettings = await window.api.settings.getAll()
                            useLibraryStore.setState({ settings: updatedSettings })
                            await loadSystemStats()
                            await refreshAll()
                            if (res) {
                              showToast(`已恢复默认缓存目录并迁移 ${res.movedCount} 张缩略图`, 'success')
                            }
                          } finally {
                            setMovingCache(false)
                          }
                        }}
                        className="h-9 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>恢复默认</span>
                      </button>
                    )}
                  </div>

                  <div
                    className="pt-3 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                      <div>
                        <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                          移除索引文件夹时同步清理对应缩略图缓存
                        </div>
                        <div className="mt-0.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                          开启后，移除索引文件夹会自动清理其生成的缩略图以节省空间；如计划稍后重新添加该文件夹可临时关闭。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.deleteThumbsOnRemoveSource}
                        onChange={(e) => updateSettings({ deleteThumbsOnRemoveSource: e.target.checked })}
                        className="accent-[var(--accent-solid)] w-4 h-4 cursor-pointer shrink-0"
                      />
                    </label>
                  </div>

                  <div
                    className="flex flex-wrap items-center gap-2 pt-3 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        const count = await window.api.settings.rebuildMissingThumbs()
                        window.api.assets
                          .getMissingModelThumbs()
                          .then(async (missingModels) => {
                            if (missingModels.length === 0) return
                            const { modelThumbQueue } = await import('../utils/model3d')
                            modelThumbQueue.resetFailed()
                            modelThumbQueue.enqueueMany(missingModels)
                          })
                          .catch(() => undefined)
                        showToast(`已将 ${count} 个缺失缩略图的素材加入后台生成队列`, 'success')
                      }}
                      className="h-9 px-3.5 rounded-md border text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      补全缺失缩略图
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirm({
                          title: '清空缩略图缓存',
                          message: '确定要清空当前缓存目录中的所有缩略图吗？',
                          detail: '仅清理软件生成的缩略图缓存，不影响原文件。之后可随时点击「补全缺失缩略图」重新生成。',
                          confirmText: '确认清空',
                          variant: 'warning'
                        })
                        if (!ok) return
                        await window.api.settings.clearThumbCache()
                        await loadSystemStats()
                        await refreshAll()
                        showToast('已清空缩略图缓存')
                      }}
                      className="h-9 px-3.5 rounded-md border text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                    >
                      清空缩略图缓存
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const saved = await window.api.settings.exportDbBackup()
                        if (saved) showToast(`已导出数据库备份至 ${saved}`, 'success')
                      }}
                      className="h-9 px-3.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      <Download className="w-4 h-4" />
                      导出数据库备份
                    </button>
                  </div>
                </div>

                {/* Clipboard Image Import Storage Directory */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <ClipboardPaste className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>剪贴板与拖放导入存放目录</span>
                    </div>
                    {clipboardStats?.isCustom && (
                      <span
                        className="text-xs px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                      >
                        已自定义路径
                      </span>
                    )}
                  </div>

                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    通过 <kbd className="px-1.5 py-0.5 rounded bg-black/20 font-mono">Ctrl + V</kbd> 粘贴或向窗口拖放导入的文件默认存放在此目录（若当前选中了本地实体文件夹则直接存入该文件夹）；更改路径会自动迁移已有文件。
                  </p>

                  {clipboardStats && (
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span style={{ color: 'var(--text-secondary)' }}>当前已导入文件</span>
                        <span className="font-mono">
                          {clipboardStats.fileCount} 个 ({formatFileSize(clipboardStats.totalBytes)})
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div style={{ color: 'var(--text-secondary)' }}>默认导入存放路径：</div>
                        <div
                          className="p-2 rounded-md border font-mono break-all select-text"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        >
                          {clipboardStats.dir}
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={movingClipboard}
                      onClick={async () => {
                        setMovingClipboard(true)
                        try {
                          const res = await window.api.clipboard.pickAndMoveDir()
                          if (res) {
                            const updatedSettings = await window.api.settings.getAll()
                            useLibraryStore.setState({ settings: updatedSettings })
                            await loadSystemStats()
                            await refreshAll()
                            showToast(
                              `已迁移 ${res.movedCount} 个剪贴板文件至新目录${res.failedCount > 0 ? `（${res.failedCount} 个跳过）` : ''}`,
                              'success'
                            )
                          }
                        } finally {
                          setMovingClipboard(false)
                        }
                      }}
                      className="h-9 px-3.5 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                      style={{ backgroundColor: 'var(--accent-solid)' }}
                    >
                      <FolderOpen className="w-4 h-4" />
                      <span>{movingClipboard ? '正在迁移文件...' : '更改存放目录（自动迁移）'}</span>
                    </button>

                    {clipboardStats && (
                      <button
                        type="button"
                        onClick={() => window.api.system.openExternal(clipboardStats.dir)}
                        className="h-9 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>打开目录</span>
                      </button>
                    )}

                    {clipboardStats?.isCustom && (
                      <button
                        type="button"
                        disabled={movingClipboard}
                        onClick={async () => {
                          const ok = await confirm({
                            title: '恢复默认剪贴板目录',
                            message: '确定将剪贴板导入目录迁移回系统默认目录吗？',
                            detail: '所有已导入的文件会自动迁回并保留原有的分组与备注。',
                            confirmText: '恢复默认',
                            variant: 'info'
                          })
                          if (!ok) return
                          setMovingClipboard(true)
                          try {
                            const res = await window.api.clipboard.resetDir()
                            const updatedSettings = await window.api.settings.getAll()
                            useLibraryStore.setState({ settings: updatedSettings })
                            await loadSystemStats()
                            await refreshAll()
                            if (res) {
                              showToast(`已恢复默认剪贴板目录并迁移 ${res.movedCount} 个文件`, 'success')
                            }
                          } finally {
                            setMovingClipboard(false)
                          }
                        }}
                        className="h-9 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>恢复默认</span>
                      </button>
                    )}
                  </div>

                  {/* Clipboard Source Removal Local File Policy */}
                  <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          移除剪贴板导入目录时的文件处理
                        </div>
                        <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
                          仅针对「剪贴板导入」目录生效；其他普通索引文件夹移除时绝不会删除硬盘原文件
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'ask', label: '每次弹窗询问（默认）' },
                          { id: 'keep_files', label: '仅移除索引，保留本地文件' },
                          { id: 'trash_files', label: '同时将本地文件移至回收站' }
                        ] as Array<{ id: ClipboardRemoveAction; label: string }>
                      ).map((opt) => {
                        const active = (settings.clipboardRemoveFilePolicy ?? 'ask') === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={async () => {
                              await updateSettings({ clipboardRemoveFilePolicy: opt.id })
                              showToast(`已切换为「${opt.label}」`, 'success')
                            }}
                            className="h-9 px-3 rounded-lg border text-xs font-medium text-left flex items-center gap-2 cursor-pointer transition-colors"
                            style={{
                              backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                              borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                              color: active ? 'var(--accent)' : 'var(--text-secondary)'
                            }}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: active ? 'var(--accent)' : 'var(--border-strong)'
                              }}
                            />
                            <span className="truncate">{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* ==================== TAB 3: Controls & Interaction ==================== */}
            {tab === 'controls' && (
              <div className="space-y-4">
                {/* Background Tray Residency & Auto-Launch */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Power className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>后台驻留与开机自启</span>
                  </div>

                  <label
                    className="flex items-start justify-between gap-3 p-3 rounded-lg border cursor-pointer hover:border-[var(--border-strong)] transition-colors"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        关闭窗口时隐藏到系统托盘
                      </div>
                      <div className="text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        开启后点击关闭按钮将缩到右下角系统托盘后台运行，点托盘图标可随时呼出，右键图标可退出；关闭此项则直接退出软件。
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.closeToTray !== false}
                      onChange={async (e) => {
                        const checked = e.target.checked
                        await updateSettings({ closeToTray: checked })
                        showToast(
                          checked
                            ? '已开启关闭时隐藏至系统托盘（后台运行）'
                            : '已切换为关闭窗口时直接退出软件',
                          'success'
                        )
                      }}
                      className="w-4 h-4 mt-0.5 accent-[var(--accent-solid)] cursor-pointer shrink-0"
                    />
                  </label>

                  <label
                    className="flex items-start justify-between gap-3 p-3 rounded-lg border cursor-pointer hover:border-[var(--border-strong)] transition-colors"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          开机自动启动
                        </span>
                        {appInfo && !appInfo.isPackaged && (
                          <span
                            className="text-[0.66rem] px-1.5 py-0.2 rounded-full"
                            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                          >
                            打包版生效
                          </span>
                        )}
                      </div>
                      <div className="text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        随 Windows 登录自动启动 PrismVault；若同时开启「关闭窗口时隐藏到系统托盘」，开机将静默驻留后台。
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoLaunch !== false}
                      onChange={async (e) => {
                        const checked = e.target.checked
                        await updateSettings({ autoLaunch: checked })
                        showToast(
                          checked
                            ? appInfo && !appInfo.isPackaged
                              ? '已保存开启开机自启（正式打包安装后自动生效）'
                              : '已开启开机自动启动'
                            : '已关闭开机自动启动',
                          'success'
                        )
                      }}
                      className="w-4 h-4 mt-0.5 accent-[var(--accent-solid)] cursor-pointer shrink-0"
                    />
                  </label>

                  {/* Video Card Hover Instant Preview */}
                  <label
                    className="flex items-start justify-between gap-3 p-3 rounded-lg border cursor-pointer hover:border-[var(--border-strong)] transition-colors"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        视频卡片悬停即时静音预览
                      </div>
                      <div className="text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        鼠标悬停在视频卡片上约 0.3 秒即自动静音循环预览，移开立刻停止。
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.videoHoverPreview !== false}
                      onChange={async (e) => {
                        const checked = e.target.checked
                        await updateSettings({ videoHoverPreview: checked })
                        showToast(
                          checked ? '已开启视频卡片悬停预览' : '已关闭视频卡片悬停预览',
                          'success'
                        )
                      }}
                      className="w-4 h-4 mt-0.5 accent-[var(--accent-solid)] cursor-pointer shrink-0"
                    />
                  </label>

                  {/* Global Quick Search Spotlight Overlay (Default OFF!) */}
                  <div
                    className="p-3 rounded-lg border space-y-2.5"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <label className="flex items-start justify-between gap-3 cursor-pointer">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                            启用全局快捷搜索浮窗
                          </span>
                          <span
                            className="text-[0.66rem] px-1.5 py-0.2 rounded-full"
                            style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                          >
                            默认关闭
                          </span>
                        </div>
                        <div className="text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                          开启后可在任意软件（PS / Blender / AutoCAD / 微信等）中按快捷键呼出搜索浮窗，搜到素材可直接复制或拖出使用。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(settings.quickSearchEnabled)}
                        onChange={async (e) => {
                          const enabled = e.target.checked
                          await updateSettings({ quickSearchEnabled: enabled })
                          const qsStatus = await window.api.quickSearch.getShortcutStatus()
                          setShortcutError(qsStatus.error)
                          if (enabled && qsStatus.error) {
                            showToast(qsStatus.error, 'error')
                          } else {
                            showToast(
                              enabled
                                ? `已开启全局快捷搜索（快捷键：${settings.quickSearchShortcut || 'Alt+Space'}）`
                                : '已关闭全局快捷搜索',
                              'success'
                            )
                          }
                        }}
                        className="w-4 h-4 mt-0.5 accent-[var(--accent-solid)] cursor-pointer shrink-0"
                      />
                    </label>

                    {settings.quickSearchEnabled && (
                      <div
                        className="pt-2 border-t space-y-2 text-xs"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        {shortcutError && (
                          <div
                            className="px-2.5 py-1.5 rounded-md border flex items-center gap-1.5 text-[0.72rem]"
                            style={{
                              backgroundColor: 'rgba(239, 68, 68, 0.10)',
                              borderColor: 'rgba(239, 68, 68, 0.35)',
                              color: 'var(--danger)'
                            }}
                          >
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>{shortcutError}</span>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span style={{ color: 'var(--text-secondary)' }}>呼出快捷键组合：</span>
                          <div className="flex flex-wrap gap-1.5">
                            {['Alt+Space', 'Ctrl+Shift+Space', 'Alt+Q', 'Ctrl+Alt+P'].map((accel) => {
                              const active = (settings.quickSearchShortcut || 'Alt+Space') === accel
                              return (
                                <button
                                  key={accel}
                                  type="button"
                                  onClick={async () => {
                                    await updateSettings({ quickSearchShortcut: accel })
                                    const qsStatus = await window.api.quickSearch.getShortcutStatus()
                                    setShortcutError(qsStatus.error)
                                    if (qsStatus.error) {
                                      showToast(qsStatus.error, 'error')
                                    } else {
                                      showToast(`已将快捷搜索快捷键设为 ${accel}`, 'success')
                                    }
                                  }}
                                  className="px-2.5 h-7 rounded-md border font-mono text-xs cursor-pointer transition-colors"
                                  style={{
                                    backgroundColor: active ? 'var(--accent-solid)' : 'var(--bg-elevated)',
                                    borderColor: active ? 'var(--accent-solid)' : 'var(--border-subtle)',
                                    color: active ? '#fff' : 'var(--text-secondary)'
                                  }}
                                >
                                  {accel}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Drag-and-Drop Assets to Group Policy */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <ArrowRightLeft className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>拖拽素材到分组时的默认操作</span>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    把素材拖进分组或子文件夹卡片时，默认执行「移动」（从原处移出）还是「复制」（保留原处），或每次弹窗选择。
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'ask', label: '每次弹窗询问（默认）' },
                        { id: 'move', label: '默认移动（从原处移出）' },
                        { id: 'copy', label: '默认复制（保留原处）' }
                      ] as Array<{ id: GroupDragDropPolicy; label: string }>
                    ).map((opt) => {
                      const active = (settings.groupDragDropPolicy ?? 'ask') === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={async () => {
                            await updateSettings({ groupDragDropPolicy: opt.id })
                            showToast(`拖拽素材至分组行为已设为「${opt.label}」`, 'success')
                          }}
                          className="h-9 px-3 rounded-lg border text-xs font-medium text-left flex items-center gap-2 cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            color: active ? 'var(--accent)' : 'var(--text-secondary)'
                          }}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: active ? 'var(--accent)' : 'var(--border-strong)'
                            }}
                          />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Preview Mouse Wheel Interaction Mode */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Mouse className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>内嵌预览鼠标滚轮功能</span>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    选择单图/文件内嵌预览时的默认滚轮操作；无论选择哪一种，按住 <kbd className="px-1.5 py-0.5 rounded bg-black/20 font-mono">Ctrl + 滚轮</kbd> 都会自动切换为另一种操作。
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(
                      [
                        {
                          id: 'zoom' as const,
                          title: '滚轮缩放画面（默认）',
                          desc: '按住 Ctrl + 滚轮 → 切换上下文件'
                        },
                        {
                          id: 'navigate' as const,
                          title: '滚轮切换上下文件',
                          desc: '按住 Ctrl + 滚轮 → 缩放图片画面'
                        }
                      ] as const
                    ).map((opt) => {
                      const active = settings.previewWheelMode === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateSettings({ previewWheelMode: opt.id })}
                          className="p-3 rounded-lg border text-left cursor-pointer transition-colors space-y-0.5"
                          style={{
                            backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)'
                          }}
                        >
                          <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                            {opt.title}
                          </div>
                          <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                            {opt.desc}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Batch Import Threshold Controls (Clipboard + Drag-and-Drop) */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <ClipboardPaste className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>批量导入提醒上限（剪贴板与拖放通用）</span>
                  </div>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    粘贴或拖放导入的文件数量或总大小超过以下上限时会弹出确认提醒，设为 <code className="font-mono">0</code> 表示不限制。遇到同名文件会自动弹出对比确认窗。
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label
                      className="space-y-1.5 p-3 rounded-lg border text-xs"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="block font-medium" style={{ color: 'var(--text-primary)' }}>
                        单次导入文件数量上限
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={9999}
                          value={settings.clipboardMaxFiles}
                          onChange={(e) => {
                            const val = Math.max(0, Math.floor(Number(e.target.value) || 0))
                            updateSettings({ clipboardMaxFiles: val })
                          }}
                          className="w-24 h-8 px-2.5 rounded-md border text-xs font-mono outline-none select-text focus:border-[var(--accent)]"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        />
                        <span style={{ color: 'var(--text-muted)' }}>个文件</span>
                      </div>
                    </label>

                    <label
                      className="space-y-1.5 p-3 rounded-lg border text-xs"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="block font-medium" style={{ color: 'var(--text-primary)' }}>
                        单次导入总大小上限
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={102400}
                          value={settings.clipboardMaxSizeMB}
                          onChange={(e) => {
                            const val = Math.max(0, Math.floor(Number(e.target.value) || 0))
                            updateSettings({ clipboardMaxSizeMB: val })
                          }}
                          className="w-24 h-8 px-2.5 rounded-md border text-xs font-mono outline-none select-text focus:border-[var(--accent)]"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        />
                        <span style={{ color: 'var(--text-muted)' }}>MB</span>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Quick Interaction Reference */}
                <div
                  className="rounded-lg border p-4 space-y-2.5"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="text-sm font-semibold">快捷操作一览</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    <div className="flex justify-between p-2 rounded bg-[var(--bg-surface)]">
                      <span>外部文件导入</span>
                      <kbd className="font-mono">拖放至窗口 / Ctrl + V</kbd>
                    </div>
                    <div className="flex justify-between p-2 rounded bg-[var(--bg-surface)]">
                      <span>进入 / 退出内嵌预览</span>
                      <kbd className="font-mono">双击 / Space / Esc</kbd>
                    </div>
                    <div className="flex justify-between p-2 rounded bg-[var(--bg-surface)]">
                      <span>预览局部放大 / 还原</span>
                      <kbd className="font-mono">双击图片 / 0</kbd>
                    </div>
                    <div className="flex justify-between p-2 rounded bg-[var(--bg-surface)]">
                      <span>预览切换上下文件</span>
                      <kbd className="font-mono">← / → / 边缘悬浮键</kbd>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 4: Browser Extension (Web Clipper) ==================== */}
            {tab === 'webclipper' && (
              <div className="space-y-4">
                {/* Bridge service status & toggle */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <Puzzle className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                        <span>本地采集接收服务</span>
                        <span
                          className="text-[0.68rem] px-2 py-0.5 rounded-full font-medium flex items-center gap-1"
                          style={{
                            backgroundColor: webClipperStatus?.running
                              ? 'rgba(16, 185, 129, 0.14)'
                              : 'rgba(239, 68, 68, 0.14)',
                            color: webClipperStatus?.running ? 'var(--success)' : 'var(--danger)'
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{
                              backgroundColor: webClipperStatus?.running ? 'var(--success)' : 'var(--danger)'
                            }}
                          />
                          {webClipperStatus?.running
                            ? `运行中 · 127.0.0.1:${webClipperStatus.port}`
                            : settings.webClipperEnabled === false
                              ? '已停用'
                              : '未运行'}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        仅在本地回环地址 <code className="font-mono">127.0.0.1</code> 监听，仅供 Chrome / Edge 扩展发送网页图片、GIF、视频与截图，局域网和外网均无法访问。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const st = await window.api.webClipper.getStatus()
                        setWebClipperStatus(st)
                      }}
                      className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>刷新状态</span>
                    </button>
                  </div>

                  {webClipperStatus?.error && (
                    <div
                      className="rounded-md border px-3 py-2 text-xs flex items-center gap-2"
                      style={{
                        backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        borderColor: 'rgba(239, 68, 68, 0.35)',
                        color: 'var(--danger)'
                      }}
                    >
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{webClipperStatus.error}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div
                      className="rounded-md border px-3 py-2"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                        扩展连接状态
                      </div>
                      <div className="font-medium mt-0.5" style={{ color: 'var(--text-primary)' }}>
                        {webClipperStatus?.lastPingAt ? '已建立连接' : '等待扩展连接'}
                      </div>
                    </div>
                    <div
                      className="rounded-md border px-3 py-2"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                        本次启动已采集
                      </div>
                      <div className="font-mono font-semibold mt-0.5" style={{ color: 'var(--accent)' }}>
                        {webClipperStatus?.sessionImportedCount ?? 0} 项
                      </div>
                    </div>
                    <div
                      className="rounded-md border px-3 py-2"
                      style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                        最近一次采集
                      </div>
                      <div className="font-medium mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
                        {webClipperStatus?.lastImportAt ? formatDateTime(webClipperStatus.lastImportAt) : '暂无'}
                      </div>
                    </div>
                  </div>

                  {/* Enable toggle */}
                  <label
                    className="flex items-center justify-between gap-3 pt-2.5 border-t cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        启用浏览器插件采集服务
                      </div>
                      <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
                        关闭后浏览器插件将无法向棱镜匣发送文件
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.webClipperEnabled !== false}
                      onChange={async (e) => {
                        const checked = e.target.checked
                        await updateSettings({ webClipperEnabled: checked })
                        const st = await window.api.webClipper.getStatus()
                        setWebClipperStatus(st)
                        showToast(checked ? '已开启浏览器采集服务' : '已停用浏览器采集服务')
                      }}
                      className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
                    />
                  </label>

                  {/* Port config */}
                  <div
                    className="flex items-center justify-between gap-3 pt-2.5 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        本地监听端口（默认 39876）
                      </div>
                      <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
                        修改端口后，请在浏览器插件右上角设置中同步改为同一端口
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min={1024}
                        max={65535}
                        value={clipperPortDraft}
                        onChange={(e) => setClipperPortDraft(e.target.value)}
                        className="w-24 h-8 px-2.5 rounded-md border text-xs font-mono outline-none focus:border-[var(--accent)]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const p = Math.round(Number(clipperPortDraft))
                          if (!Number.isInteger(p) || p < 1024 || p > 65535) {
                            showToast('端口号需在 1024–65535 之间', 'error')
                            return
                          }
                          await updateSettings({ webClipperPort: p })
                          const st = await window.api.webClipper.getStatus()
                          setWebClipperStatus(st)
                          showToast(st.running ? `采集服务已在端口 ${st.port} 启动` : st.error || '端口切换失败', st.running ? 'success' : 'error')
                        }}
                        className="h-8 px-3 rounded-md text-xs font-medium text-white cursor-pointer"
                        style={{ backgroundColor: 'var(--accent-solid)' }}
                      >
                        应用
                      </button>
                    </div>
                  </div>

                  {/* Auto-write source URL note */}
                  <label
                    className="flex items-center justify-between gap-3 pt-2.5 border-t cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        自动将来源网页标题与链接写入素材备注
                      </div>
                      <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
                        后续在棱镜匣查看素材时，点击备注里的链接即可直接跳回原网页
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.webClipperAutoNote !== false}
                      onChange={(e) => updateSettings({ webClipperAutoNote: e.target.checked })}
                      className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer shrink-0"
                    />
                  </label>

                  {/* Default target group */}
                  <div
                    className="flex items-center justify-between gap-3 pt-2.5 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        默认归入的用户分组
                      </div>
                      <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
                        若选择实体文件夹分组，网页采集的文件将直接落盘进该本地目录
                      </div>
                    </div>
                    <select
                      value={settings.webClipperDefaultGroupId == null ? '' : String(settings.webClipperDefaultGroupId)}
                      onChange={(e) => {
                        const raw = e.target.value
                        updateSettings({ webClipperDefaultGroupId: raw ? Number(raw) : null })
                      }}
                      className="h-8 max-w-[220px] px-2.5 rounded-md border text-xs outline-none cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    >
                      <option value="">不指定（放入未分类 / 默认导入目录）</option>
                      {flattenGroupTree(groups).map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.fullPath}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* One-click Extension folder & Chrome / Edge install guide */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Globe className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>安装浏览器扩展（同时兼容 Edge 与 Chrome）</span>
                    </div>
                    <span
                      className="text-[0.68rem] px-2 py-0.5 rounded-full font-medium"
                      style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                    >
                      Manifest V3
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div
                      className="flex-1 h-8 px-2.5 rounded-md border text-xs font-mono flex items-center truncate"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                      title={webClipperStatus?.extensionDir || ''}
                    >
                      {webClipperStatus?.extensionDir || '正在定位插件目录...'}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await window.api.webClipper.openExtensionFolder()
                        if (!res.ok) {
                          showToast(`未找到插件文件夹：${res.path}`, 'error')
                        }
                      }}
                      className="h-8 px-3 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer shrink-0"
                      style={{ backgroundColor: 'var(--accent-solid)' }}
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>打开插件文件夹</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!webClipperStatus?.extensionDir) return
                        await window.api.system.copyPath(webClipperStatus.extensionDir)
                        showToast('已复制插件文件夹路径', 'success')
                      }}
                      className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                      title="复制插件文件夹路径"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制路径</span>
                    </button>
                  </div>

                  <div
                    className="rounded-lg border p-3 space-y-2 text-xs leading-relaxed"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                      3 步极简安装（Edge / Chrome 通用同一份插件目录）：
                    </div>
                    <ol className="list-decimal pl-4 space-y-1">
                      <li>
                        在浏览器地址栏输入 <code className="font-mono px-1 py-0.2 rounded bg-[var(--bg-elevated)]">edge://extensions</code>（Edge）或{' '}
                        <code className="font-mono px-1 py-0.2 rounded bg-[var(--bg-elevated)]">chrome://extensions</code>（Chrome）并回车。
                      </li>
                      <li>
                        打开页面中的 <strong>「开发人员模式」</strong> 开关。
                      </li>
                      <li>
                        点击 <strong>「加载解压缩的扩展 / 加载已解压的扩展程序」</strong>，选择上方打开的 <code className="font-mono">browser-extension</code> 文件夹即可立即使用！
                      </li>
                    </ol>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      { title: '右键一键采集', desc: '在任意图片、GIF、视频上右键保存到默认目录或最近分组' },
                      { title: '拖拽快速归组条', desc: '按住网页图片轻轻一拖，底部浮出分组条松手即入库' },
                      { title: '批量嗅探面板', desc: '点插件图标扫描整页图片/GIF/视频（含 m3u8 流媒体），批量导入' },
                      { title: '网页截图 & 站点优化', desc: '支持可见区/框选截图，内置 Pixiv、X、花瓣、Pinterest、小红书、微博、B站、ArtStation 高清原图解析' }
                    ].map((f) => (
                      <div
                        key={f.title}
                        className="rounded-md border p-2.5 space-y-0.5"
                        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {f.title}
                        </div>
                        <div className="text-[0.7rem] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                          {f.desc}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 5: Appearance & Typography ==================== */}
            {tab === 'appearance' && (
              <div className="space-y-4">
                {/* Theme */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="text-sm font-semibold">界面主题</div>
                  <div className="grid grid-cols-2 gap-3">
                    {[
                      { id: 'dark' as const, label: '深色护眼模式', icon: Moon },
                      { id: 'light' as const, label: '浅色明亮模式', icon: Sun }
                    ].map(({ id, label, icon: Icon }) => {
                      const active = settings.theme === id
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => updateSettings({ theme: id })}
                          className="h-12 px-3.5 rounded-lg border flex items-center gap-2.5 text-sm font-medium cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        >
                          <Icon className="w-4 h-4" style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }} />
                          <span>{label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Backdrop Material & Fluid Ambience */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Sparkles className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>背景材质与流体氛围</span>
                    </div>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      深浅主题均已专属调色
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(
                      [
                        {
                          id: 'aurora' as BackdropStyle,
                          title: '棱镜流光',
                          badge: '默认推荐',
                          desc: '多色流光搭配磨砂玻璃质感，层次通透',
                          swatchDark:
                            'radial-gradient(circle at 20% 25%, #38bdf8 0%, transparent 55%), radial-gradient(circle at 82% 25%, #a855f7 0%, transparent 55%), radial-gradient(circle at 60% 88%, #ec4899 0%, transparent 55%), #121520',
                          swatchLight:
                            'radial-gradient(circle at 20% 25%, #7dd3fc 0%, transparent 58%), radial-gradient(circle at 82% 25%, #c4b5fd 0%, transparent 58%), radial-gradient(circle at 60% 88%, #fbcfe8 0%, transparent 58%), #f1f5fc'
                        },
                        {
                          id: 'mica' as BackdropStyle,
                          title: 'Win11 原生云母',
                          badge: appInfo?.micaSupported ? '跟随壁纸' : '需 Win11 22H2+',
                          disabled: appInfo ? !appInfo.micaSupported : false,
                          desc: appInfo?.micaSupported
                            ? 'Windows 11 原生云母材质，柔和透出桌面壁纸色彩'
                            : '当前系统不支持云母效果，已自动切换为棱镜流光',
                          swatchDark:
                            'linear-gradient(135deg, rgba(96,165,250,0.28) 0%, rgba(45,48,60,0.85) 55%, rgba(167,139,250,0.22) 100%)',
                          swatchLight:
                            'linear-gradient(135deg, rgba(191,219,254,0.8) 0%, rgba(244,246,252,0.92) 55%, rgba(233,213,255,0.75) 100%)'
                        },
                        {
                          id: 'pastel' as BackdropStyle,
                          title: '谷歌柔彩',
                          badge: '静态护眼',
                          desc: '柔和低饱和静态渐变底色，清透轻盈更省电',
                          swatchDark:
                            'linear-gradient(135deg, #161d2f 0%, #1d1a30 50%, #152427 100%)',
                          swatchLight:
                            'linear-gradient(135deg, #e0eeff 0%, #f1eaff 50%, #e1f8f0 100%)'
                        },
                        {
                          id: 'solid' as BackdropStyle,
                          title: '经典纯色',
                          badge: '修图校色',
                          desc: '标准中性纯灰界面，适合修图和对色彩要求高的场景',
                          swatchDark: 'linear-gradient(135deg, #202020 0%, #2b2b2b 100%)',
                          swatchLight: 'linear-gradient(135deg, #f3f3f3 0%, #ffffff 100%)'
                        }
                      ] as const
                    ).map((opt) => {
                      const isDisabled = 'disabled' in opt && Boolean(opt.disabled)
                      const active = !isDisabled && (settings.backdropStyle || 'aurora') === opt.id
                      const swatch = settings.theme === 'dark' ? opt.swatchDark : opt.swatchLight
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isDisabled}
                          onClick={() => {
                            if (!isDisabled) updateSettings({ backdropStyle: opt.id })
                          }}
                          className="p-3 rounded-xl border text-left transition-all flex items-start gap-3 enabled:cursor-pointer enabled:hover:border-[var(--border-strong)] disabled:opacity-55 disabled:cursor-not-allowed"
                          style={{
                            backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            boxShadow: active ? '0 0 0 1px var(--accent)' : undefined
                          }}
                        >
                          <span
                            className="w-10 h-10 rounded-lg shrink-0 border shadow-inner mt-0.5"
                            style={{
                              background: swatch,
                              borderColor: active ? 'var(--accent)' : 'var(--border-strong)'
                            }}
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {opt.title}
                              </span>
                              <span
                                className="text-[0.66rem] px-1.5 py-0.2 rounded-full"
                                style={{
                                  backgroundColor: active ? 'var(--accent-solid)' : 'var(--bg-elevated)',
                                  color: active ? '#ffffff' : 'var(--text-muted)'
                                }}
                              >
                                {opt.badge}
                              </span>
                            </div>
                            <div className="text-[0.72rem] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                              {opt.desc}
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  {/* Motion toggle */}
                  <label
                    className="flex items-center justify-between gap-3 pt-2.5 border-t cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        开启背景呼吸动画（仅棱镜流光生效）
                      </div>
                      <div className="text-[0.72rem]" style={{ color: 'var(--text-muted)' }}>
                        关闭后保持静态流光更省电；打开大图、3D 或 CAD 预览时会自动暂停动画
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.backdropMotion !== false}
                      disabled={(settings.backdropStyle || 'aurora') !== 'aurora'}
                      onChange={(e) => updateSettings({ backdropMotion: e.target.checked })}
                      className="w-4 h-4 accent-[var(--accent-solid)] cursor-pointer disabled:opacity-45 shrink-0"
                    />
                  </label>
                </div>

                {/* Custom Global Canvas Background */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <ImageIcon className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>自定义全局画布背景</span>
                    </div>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      固定位于最底层，不遮挡面板与卡片
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <div
                      className="w-24 h-14 rounded-lg border overflow-hidden shrink-0 flex items-center justify-center relative"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: settings.customBgPath ? 'var(--accent)' : 'var(--border-subtle)'
                      }}
                    >
                      {settings.customBgPath ? (
                        <img
                          src={getCustomBgMediaUrl(settings.customBgPath) ?? undefined}
                          alt="自定义背景预览"
                          className="w-full h-full object-cover"
                          style={{
                            opacity: Math.max(0.15, (settings.customBgOpacity ?? 35) / 100),
                            filter:
                              (settings.customBgBlur ?? 6) > 0
                                ? `blur(${Math.min(8, Math.round((settings.customBgBlur ?? 6) / 3))}px)`
                                : undefined
                          }}
                        />
                      ) : (
                        <ImageIcon className="w-5 h-5 opacity-40" style={{ color: 'var(--text-muted)' }} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div
                        className="text-xs font-mono truncate"
                        style={{ color: settings.customBgPath ? 'var(--text-primary)' : 'var(--text-muted)' }}
                        title={settings.customBgPath || '尚未设置自定义背景图片'}
                      >
                        {settings.customBgPath ? settings.customBgPath : '尚未设置自定义背景图片（支持 PNG / JPG / WebP / GIF）'}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={async () => {
                            const picked = await window.api.settings.pickCustomBgImage()
                            if (picked) {
                              await updateSettings({ customBgPath: picked })
                              showToast('已应用自定义全局背景', 'success')
                            }
                          }}
                          className="h-8 px-3 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer hover:opacity-95"
                          style={{ backgroundColor: 'var(--accent-solid)' }}
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>{settings.customBgPath ? '更换背景图片' : '选择背景图片'}</span>
                        </button>
                        {settings.customBgPath && (
                          <button
                            type="button"
                            onClick={async () => {
                              await updateSettings({ customBgPath: '' })
                              showToast('已清除自定义背景')
                            }}
                            className="h-8 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-secondary)'
                            }}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>清除背景</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Opacity & Blur sliders */}
                  <div
                    className={`grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t ${
                      settings.customBgPath ? '' : 'opacity-50 pointer-events-none'
                    }`}
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                          背景不透明度
                        </span>
                        <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                          {settings.customBgOpacity ?? 35}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={100}
                        step={1}
                        value={settings.customBgOpacity ?? 35}
                        onChange={(e) => scheduleAppearanceSave({ customBgOpacity: Number(e.target.value) })}
                        className="w-full accent-[var(--accent-solid)] cursor-pointer"
                      />
                      <div className="flex justify-between text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                        <span>5%（极淡）</span>
                        <span>50%</span>
                        <span>100%（清晰）</span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                          背景模糊度
                        </span>
                        <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                          {settings.customBgBlur ?? 6} px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={40}
                        step={1}
                        value={settings.customBgBlur ?? 6}
                        onChange={(e) => scheduleAppearanceSave({ customBgBlur: Number(e.target.value) })}
                        className="w-full accent-[var(--accent-solid)] cursor-pointer"
                      />
                      <div className="flex justify-between text-[0.68rem]" style={{ color: 'var(--text-muted)' }}>
                        <span>0px（原图清晰）</span>
                        <span>20px</span>
                        <span>40px（重度柔焦）</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Font Size (4K High-DPI Friendly) */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Type className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>全局字体大小（4K 高分屏适配）</span>
                    </div>
                    <span
                      className="text-xs font-mono px-2 py-0.5 rounded"
                      style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                    >
                      {settings.fontSize} px
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>13px</span>
                    <input
                      type="range"
                      min={13}
                      max={22}
                      step={1}
                      value={settings.fontSize}
                      onChange={(e) => scheduleAppearanceSave({ fontSize: Number(e.target.value) })}
                      className="flex-1 accent-[var(--accent-solid)] cursor-pointer"
                    />
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>22px</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {FONT_SIZE_PRESETS.map((p) => {
                      const active = settings.fontSize === p.size
                      return (
                        <button
                          key={p.size}
                          type="button"
                          onClick={() => {
                            flushPendingAppearance()
                            updateSettings({ fontSize: p.size })
                          }}
                          className="h-8 px-3 rounded-md border text-xs cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--accent-solid)' : 'var(--bg-surface)',
                            borderColor: active ? 'var(--accent-solid)' : 'var(--border-subtle)',
                            color: active ? '#fff' : 'var(--text-secondary)'
                          }}
                        >
                          {p.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Font Family */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="text-sm font-semibold">界面字体</div>
                  <div className="space-y-1.5">
                    {FONT_PRESETS.map((preset) => {
                      const active = settings.fontFamily === preset.id
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setCustomFontDraft('')
                            updateSettings({ fontFamily: preset.id })
                          }}
                          className="w-full px-3.5 py-2.5 rounded-lg border text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--bg-active)' : 'var(--bg-surface)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                            fontFamily: preset.stack
                          }}
                        >
                          <div>
                            <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                              {preset.label}
                            </div>
                            <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                              {preset.preview}
                            </div>
                          </div>
                          {active && (
                            <span className="text-xs font-semibold shrink-0" style={{ color: 'var(--accent)' }}>
                              使用中
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>

                  {/* Custom local font input */}
                  <div className="pt-2 border-t flex items-center gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                    <input
                      type="text"
                      value={customFontDraft}
                      onChange={(e) => setCustomFontDraft(e.target.value)}
                      placeholder="或输入本机已安装的字体名称（如 思源黑体 CN / MiSans）"
                      className="flex-1 h-9 px-3 rounded-md border text-xs outline-none focus:border-[var(--accent)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                    <button
                      type="button"
                      disabled={!customFontDraft.trim()}
                      onClick={() => {
                        updateSettings({ fontFamily: customFontDraft.trim() })
                        showToast(`已切换字体为「${customFontDraft.trim()}」`, 'success')
                      }}
                      className="h-9 px-3.5 rounded-md text-xs font-medium text-white disabled:opacity-45 cursor-pointer shrink-0"
                      style={{ backgroundColor: 'var(--accent-solid)' }}
                    >
                      应用自定义字体
                    </button>
                  </div>
                </div>

                {/* Grid Defaults */}
                <div
                  className="rounded-lg border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="text-sm font-semibold">等比网格默认设置</div>
                  <div className="flex items-center justify-between text-xs">
                    <span style={{ color: 'var(--text-secondary)' }}>等比卡片画布比例</span>
                    <div className="flex gap-1.5">
                      {(['4:3', '1:1', '16:9'] as GridAspectRatio[]).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => updateSettings({ gridAspectRatio: r })}
                          className="h-8 px-3 rounded-md border text-xs cursor-pointer"
                          style={{
                            backgroundColor: settings.gridAspectRatio === r ? 'var(--accent-solid)' : 'var(--bg-surface)',
                            borderColor: settings.gridAspectRatio === r ? 'var(--accent-solid)' : 'var(--border-subtle)',
                            color: settings.gridAspectRatio === r ? '#fff' : 'var(--text-secondary)'
                          }}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-between text-xs pt-2.5 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <span style={{ color: 'var(--text-secondary)' }}>图片/视频填充方式</span>
                    <div className="flex gap-1.5">
                      {(
                        [
                          { id: 'cover', label: '裁剪填满' },
                          { id: 'contain', label: '完整显示' }
                        ] as Array<{ id: GridFitMode; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateSettings({ gridFitMode: opt.id })}
                          className="h-8 px-3 rounded-md border text-xs cursor-pointer"
                          style={{
                            backgroundColor: settings.gridFitMode === opt.id ? 'var(--accent-solid)' : 'var(--bg-surface)',
                            borderColor: settings.gridFitMode === opt.id ? 'var(--accent-solid)' : 'var(--border-subtle)',
                            color: settings.gridFitMode === opt.id ? '#fff' : 'var(--text-secondary)'
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 5: About & Cloud Updates ==================== */}
            {tab === 'about' && (
              <div className="space-y-4">
                {/* Brand Hero */}
                <div
                  className="rounded-xl border p-5 flex items-center gap-4"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <AppLogo size={64} className="drop-shadow-md" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-lg font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                        PrismVault · 棱镜匣
                      </h4>
                      <span
                        className="text-xs font-mono px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                      >
                        v{displayVersion}
                      </span>
                      <span
                        className="text-xs px-2 py-0.5 rounded-full border"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        {installTypeLabel}
                      </span>
                      <span
                        className="text-xs font-mono px-2 py-0.5 rounded-full border"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        MIT License
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                      面向创作者的本地全媒体素材管理工具 —— 不复制原文件，统一整理图片（含 PSD / PSB / TIFF）、视频、音频、文档、3D 模型与 CAD 图纸，支持多级分组与 Markdown 备注。
                    </p>
                  </div>
                </div>

                {/* Cloud Updater (GitHub Releases) */}
                <div
                  className="rounded-xl border p-4 space-y-3.5"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                      <CloudDownload className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>软件云更新（GitHub Releases）</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => window.api.updater.openReleasesPage()}
                        className="h-8 px-2.5 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                        title="在浏览器中打开 GitHub Releases 页面"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Releases 页面</span>
                      </button>
                      <button
                        type="button"
                        disabled={updateState?.status === 'checking' || updateState?.status === 'downloading'}
                        onClick={handleCheckUpdates}
                        className="h-8 px-3.5 rounded-md text-xs font-medium text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent-solid)' }}
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${updateState?.status === 'checking' ? 'animate-spin' : ''}`}
                        />
                        <span>{updateState?.status === 'checking' ? '正在检查...' : '检查更新'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Status Body */}
                  {(!updateState || updateState.status === 'idle') && (
                    <div
                      className="rounded-lg border p-3 text-xs flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <span>当前版本 v{displayVersion}（{installTypeLabel}），点击右上角「检查更新」获取最新版本。</span>
                    </div>
                  )}

                  {updateState?.status === 'checking' && (
                    <div
                      className="rounded-lg border p-3.5 text-xs flex items-center gap-2.5"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <RefreshCw className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                      <span>正在检查新版本...</span>
                    </div>
                  )}

                  {updateState?.status === 'up-to-date' && (
                    <div
                      className="rounded-lg border p-3.5 text-xs flex items-center justify-between gap-2 flex-wrap"
                      style={{
                        backgroundColor: 'rgba(52, 211, 153, 0.08)',
                        borderColor: 'rgba(52, 211, 153, 0.35)',
                        color: 'var(--text-primary)'
                      }}
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--success)' }} />
                        <span>
                          当前已是最新版本 <strong className="font-mono">v{displayVersion}</strong>
                          {updateState.release ? `（云端最新 ${updateState.release.tagName}）` : ''}
                        </span>
                        {updateState.release?.checkSource && (
                          <span
                            className="px-1.5 py-0.5 rounded text-[11px]"
                            style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}
                          >
                            通道：{updateState.release.checkSource}
                          </span>
                        )}
                      </div>
                      {updateState.checkedAt && (
                        <span className="font-mono" style={{ color: 'var(--text-muted)' }}>
                          检查于 {formatDateTime(updateState.checkedAt)}
                        </span>
                      )}
                    </div>
                  )}

                  {updateState?.status === 'error' && (
                    <div
                      className="rounded-lg border p-3.5 text-xs space-y-2"
                      style={{
                        backgroundColor: 'rgba(239, 68, 68, 0.08)',
                        borderColor: 'rgba(239, 68, 68, 0.35)',
                        color: 'var(--text-primary)'
                      }}
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
                        <div className="leading-relaxed">{updateState.error || '检查或下载更新时发生未知错误'}</div>
                      </div>
                      <div className="flex items-center gap-2 pl-6">
                        <button
                          type="button"
                          onClick={handleCheckUpdates}
                          className="h-7 px-3 rounded-md border text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        >
                          重试检查
                        </button>
                        <button
                          type="button"
                          onClick={() => window.api.updater.openReleasesPage()}
                          className="h-7 px-3 rounded-md border text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent)' }}
                        >
                          在浏览器中手动下载
                        </button>
                      </div>
                    </div>
                  )}

                  {updateState?.release &&
                    (updateState.status === 'available' ||
                      updateState.status === 'downloading' ||
                      updateState.status === 'downloaded') && (
                      <div
                        className="rounded-lg border p-3.5 space-y-3"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor:
                            updateState.status === 'downloaded' ? 'var(--success)' : 'var(--accent)'
                        }}
                      >
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <ArrowUpCircle
                                className="w-4 h-4 shrink-0"
                                style={{
                                  color: updateState.status === 'downloaded' ? 'var(--success)' : 'var(--accent)'
                                }}
                              />
                              <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {updateState.release.name || `PrismVault v${updateState.release.version}`}
                              </span>
                              <span
                                className="text-xs font-mono px-2 py-0.5 rounded-full"
                                style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                              >
                                v{displayVersion} → v{updateState.release.version}
                              </span>
                            </div>
                            {updateState.release.publishedAt && (
                              <div className="text-xs pl-6" style={{ color: 'var(--text-muted)' }}>
                                发布于 {formatDateTime(new Date(updateState.release.publishedAt).getTime())}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Changelog Cards */}
                        {updateState.release.notes && (
                          <div className="max-h-56 overflow-y-auto pr-0.5">
                            <ReleaseNotesView
                              version={updateState.release.version}
                              notes={updateState.release.notes}
                              compact
                            />
                          </div>
                        )}

                        {/* State: Available -> Download buttons */}
                        {updateState.status === 'available' && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {updateState.release.recommendedAsset ? (
                              <button
                                type="button"
                                onClick={() => handleDownloadUpdate(updateState.release!.recommendedAsset!.kind)}
                                className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                                style={{ backgroundColor: 'var(--accent-solid)' }}
                              >
                                <Download className="w-4 h-4" />
                                <span>
                                  下载
                                  {updateState.release.recommendedAsset.kind === 'installer' ? '安装版' : '便携版'}
                                  {updateState.release.recommendedAsset.size > 0
                                    ? ` (${formatFileSize(updateState.release.recommendedAsset.size)})`
                                    : ''}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => window.api.updater.openReleasesPage()}
                                className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                                style={{ backgroundColor: 'var(--accent-solid)' }}
                              >
                                <ExternalLink className="w-4 h-4" />
                                <span>前往 GitHub Releases 下载</span>
                              </button>
                            )}

                            {/* Offer alternative package format when both exist */}
                            {updateState.release.installerAsset &&
                              updateState.release.portableAsset &&
                              updateState.release.recommendedAsset && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownloadUpdate(
                                      updateState.release!.recommendedAsset!.kind === 'installer'
                                        ? 'portable'
                                        : 'installer'
                                    )
                                  }
                                  className="h-9 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>
                                    切换下载
                                    {updateState.release.recommendedAsset.kind === 'installer'
                                      ? `便携版 .zip (${formatFileSize(updateState.release.portableAsset.size)})`
                                      : `安装版 .exe (${formatFileSize(updateState.release.installerAsset.size)})`}
                                  </span>
                                </button>
                              )}

                            <button
                              type="button"
                              onClick={() => window.api.updater.openReleasesPage()}
                              className="h-9 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>浏览器下载</span>
                            </button>
                          </div>
                        )}

                        {/* State: Downloading -> Progress bar + Cancel */}
                        {updateState.status === 'downloading' && updateState.download && (
                          <div className="space-y-2 pt-0.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono truncate" style={{ color: 'var(--text-primary)' }}>
                                正在下载 {updateState.download.fileName}
                              </span>
                              <span className="font-mono tabular-nums shrink-0" style={{ color: 'var(--accent)' }}>
                                {updateState.download.percent}%
                              </span>
                            </div>
                            <div
                              className="w-full h-2.5 rounded-full overflow-hidden"
                              style={{ backgroundColor: 'var(--bg-elevated)' }}
                            >
                              <div
                                className="h-full transition-all duration-150 rounded-full"
                                style={{
                                  width: `${Math.max(2, Math.min(100, updateState.download.percent))}%`,
                                  backgroundColor: 'var(--accent-solid)'
                                }}
                              />
                            </div>
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono tabular-nums truncate" style={{ color: 'var(--text-muted)' }}>
                                {formatFileSize(updateState.download.transferredBytes)}
                                {updateState.download.totalBytes > 0
                                  ? ` / ${formatFileSize(updateState.download.totalBytes)}`
                                  : ''}
                                {updateState.download.bytesPerSecond > 0
                                  ? ` · ${formatFileSize(updateState.download.bytesPerSecond)}/s`
                                  : ''}
                                {updateState.download.routeLabel ? ` · ${updateState.download.routeLabel}` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  const next = await window.api.updater.cancelDownload()
                                  setUpdateState(next)
                                  showToast('已取消下载更新')
                                }}
                                className="h-7 px-3 rounded-md border text-xs hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                              >
                                取消下载
                              </button>
                            </div>
                          </div>
                        )}

                        {/* State: Downloaded -> Launch Installer or Reveal Portable Zip */}
                        {updateState.status === 'downloaded' && updateState.download && (
                          <div className="space-y-2.5 pt-0.5">
                            <div
                              className="flex items-center gap-2 text-xs font-medium flex-wrap"
                              style={{ color: 'var(--success)' }}
                            >
                              <PackageCheck className="w-4 h-4 shrink-0" />
                              <span className="truncate">
                                已下载就绪：{updateState.download.fileName}（
                                {formatFileSize(updateState.download.totalBytes)}）
                              </span>
                              {updateState.download.verifiedSha256 && (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[11px] font-mono"
                                  style={{
                                    backgroundColor: 'rgba(52, 211, 153, 0.14)',
                                    color: 'var(--success)'
                                  }}
                                >
                                  文件校验通过
                                </span>
                              )}
                              {updateState.download.routeLabel && (
                                <span
                                  className="px-1.5 py-0.5 rounded text-[11px]"
                                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                                >
                                  {updateState.download.routeLabel}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={handleInstallUpdate}
                                className="h-9 px-4 rounded-md text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                                style={{ backgroundColor: 'var(--accent-solid)' }}
                              >
                                {updateState.download.kind === 'installer' ? (
                                  <>
                                    <ArrowUpCircle className="w-4 h-4" />
                                    <span>立即退出并安装</span>
                                  </>
                                ) : (
                                  <>
                                    <FolderOpen className="w-4 h-4" />
                                    <span>打开更新包目录</span>
                                  </>
                                )}
                              </button>
                              {updateState.download.kind === 'installer' && (
                                <button
                                  type="button"
                                  onClick={() => window.api.system.revealInExplorer(updateState.download!.filePath)}
                                  className="h-9 px-3 rounded-md border text-xs flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer"
                                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                                >
                                  <FolderOpen className="w-3.5 h-3.5" />
                                  <span>打开所在目录</span>
                                </button>
                              )}
                            </div>
                            {updateState.download.kind === 'portable' && (
                              <div className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                                便携版升级：请关闭软件后将压缩包解压覆盖程序目录，分组与备注数据会自动保留。
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                  {/* Update Settings: Auto Check & Optional Mirror */}
                  <div
                    className="pt-3 border-t space-y-3"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                      <div>
                        <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                          启动应用时自动静默检查更新
                        </div>
                        <div className="mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          发现新版本时在窗口顶栏轻提示，无新版本或离线时保持安静
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={settings.autoCheckUpdates}
                        onChange={(e) => updateSettings({ autoCheckUpdates: e.target.checked })}
                        className="accent-[var(--accent-solid)] w-4 h-4 cursor-pointer shrink-0"
                      />
                    </label>

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        <Globe className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                        <span>自定义下载加速地址（可选，默认已内置国内加速）</span>
                      </div>
                      <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        留空时会自动择优加速下载并校验文件完整性，仅在你有专属加速地址时才需填写。
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={mirrorDraft}
                          onChange={(e) => setMirrorDraft(e.target.value)}
                          placeholder="留空即自动加速（无需配置），可填专属地址如 https://your-proxy.example/"
                          className="flex-1 h-8 px-2.5 rounded-md border text-xs font-mono outline-none select-text focus:border-[var(--accent)]"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        />
                        <button
                          type="button"
                          onClick={handleSaveMirror}
                          className="h-8 px-3 rounded-md border text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        >
                          保存
                        </button>
                        {(mirrorDraft || settings.updateMirrorUrl) && (
                          <button
                            type="button"
                            onClick={async () => {
                              setMirrorDraft('')
                              await updateSettings({ updateMirrorUrl: '' })
                              showToast('已恢复自动测速优选模式')
                            }}
                            className="h-8 px-2.5 rounded-md text-xs hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            恢复自动
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Author & Repository Info */}
                <div
                  className="rounded-xl border p-4 space-y-3"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <User className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>作者与项目信息</span>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--text-muted)' }}>开发者 / Author</span>
                      <span className="font-medium select-text" style={{ color: 'var(--text-primary)' }}>
                        熙云 (Xiyun)
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--text-muted)' }}>开源协议 / License</span>
                      <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                        MIT License
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span style={{ color: 'var(--text-muted)' }}>GitHub 项目主页</span>
                      <button
                        type="button"
                        onClick={() => window.api.system.openExternalUrl('https://github.com/xiyunyun/PrismVault')}
                        className="inline-flex items-center gap-1 hover:underline cursor-pointer font-mono"
                        style={{ color: 'var(--accent)' }}
                      >
                        <Github className="w-3.5 h-3.5" />
                        <span>github.com/xiyunyun/PrismVault</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* MIT License Summary */}
                <div
                  className="rounded-xl border p-4 space-y-2.5"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <Scale className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    <span>开源协议（MIT License）</span>
                  </div>
                  <pre
                    className="p-3 rounded-lg border text-xs font-mono leading-relaxed whitespace-pre-wrap select-text m-0 max-h-40 overflow-y-auto"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)'
                    }}
                  >{`MIT License

Copyright (c) 2026 Xiyun (熙云)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.`}</pre>
                  <p className="text-[11px] leading-relaxed pt-0.5" style={{ color: 'var(--text-muted)' }}>
                    协议边界说明：PrismVault 主体代码基于 MIT License 开源；其中用于离线解析 DWG/DXF 图纸的独立工作线程组件{' '}
                    <code className="font-mono">@mlightcad/libredwg-web</code>（基于 GNU LibreDWG）遵循 GPL-3.0 协议，视频流探测与抽帧通过调用系统外部 FFmpeg 执行。
                  </p>
                </div>

                {/* Open Source Acknowledgments */}
                <div
                  className="rounded-xl border p-4 space-y-2.5"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    <Heart className="w-4 h-4 text-rose-400" />
                    <span>开源社区致谢</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {OPEN_SOURCE_DEPS.map((dep) => (
                      <button
                        key={dep.name}
                        type="button"
                        onClick={() => window.api.system.openExternalUrl(dep.url)}
                        className="p-2.5 rounded-lg border text-left hover:bg-[var(--bg-hover)] cursor-pointer transition-colors flex items-start justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)'
                        }}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                            <span>{dep.name}</span>
                            <span
                              className="text-[10px] font-mono px-1.5 py-0.2 rounded"
                              style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                            >
                              {dep.license}
                            </span>
                          </div>
                          <div className="text-xs truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {dep.desc}
                          </div>
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: 'var(--text-muted)' }} />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ==================== TAB 7: Changelog ==================== */}
            {tab === 'changelog' && (() => {
              const currentCleanVer = (appInfo?.version || '').trim().replace(/^[vV]+/, '')
              const filterOptions: Array<{
                id: ChangelogCategory | 'all'
                label: string
                bg?: string
                border?: string
                text?: string
              }> = [
                { id: 'all', label: '全部' },
                {
                  id: 'feature',
                  label: '新增功能',
                  bg: 'var(--tag-feature-bg)',
                  border: 'var(--tag-feature-border)',
                  text: 'var(--tag-feature-text)'
                },
                {
                  id: 'improvement',
                  label: '体验优化',
                  bg: 'var(--tag-improve-bg)',
                  border: 'var(--tag-improve-border)',
                  text: 'var(--tag-improve-text)'
                },
                {
                  id: 'fix',
                  label: '问题修复',
                  bg: 'var(--tag-fix-bg)',
                  border: 'var(--tag-fix-border)',
                  text: 'var(--tag-fix-text)'
                }
              ]
              const visibleEntries = ALL_CHANGELOG_ENTRIES.filter(
                (entry) =>
                  changelogFilter === 'all' ||
                  entry.sections.some((s) => s.category === changelogFilter && s.items.length > 0)
              )
              return (
                <div className="space-y-5">
                  {/* Top Summary & Category Filter Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1">
                    <div className="text-xs flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                      <span>共记录 {ALL_CHANGELOG_ENTRIES.length} 个版本更新</span>
                      {currentCleanVer && (
                        <span
                          className="px-2 py-0.5 rounded-full font-mono text-[11px] font-medium"
                          style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                        >
                          当前 v{currentCleanVer}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {filterOptions.map((opt) => {
                        const active = changelogFilter === opt.id
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setChangelogFilter(opt.id)}
                            className="h-7 px-2.5 rounded-md border text-xs font-medium cursor-pointer transition-colors"
                            style={{
                              backgroundColor: active
                                ? opt.bg || 'var(--bg-active)'
                                : 'var(--bg-elevated)',
                              borderColor: active
                                ? opt.border || 'var(--accent)'
                                : 'var(--border-subtle)',
                              color: active
                                ? opt.text || 'var(--accent)'
                                : 'var(--text-secondary)'
                            }}
                          >
                            {opt.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Version Cards */}
                  <div className="space-y-4">
                    {visibleEntries.map((entry) => {
                      const isCurrent = entry.version === currentCleanVer
                      return (
                        <section
                          key={entry.version}
                          className="rounded-xl border overflow-hidden"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: isCurrent ? 'var(--accent)' : 'var(--border-strong)',
                            boxShadow: 'var(--card-shadow)'
                          }}
                        >
                          <div
                            className="px-4 py-3 border-b space-y-1.5"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              borderColor: 'var(--border-subtle)'
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="px-2 py-0.5 rounded-md font-mono text-xs font-semibold border"
                                  style={{
                                    backgroundColor: isCurrent ? 'var(--accent-solid)' : 'var(--bg-surface)',
                                    borderColor: isCurrent ? 'var(--accent-solid)' : 'var(--border-subtle)',
                                    color: isCurrent ? '#ffffff' : 'var(--text-primary)'
                                  }}
                                >
                                  v{entry.version}
                                </span>
                                {isCurrent && (
                                  <span
                                    className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                                    style={{ backgroundColor: 'var(--bg-active)', color: 'var(--accent)' }}
                                  >
                                    当前版本
                                  </span>
                                )}
                              </div>
                              <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                                {entry.date}
                              </span>
                            </div>
                            <h4 className="text-sm font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                              {entry.title}
                            </h4>
                          </div>

                          <div className="p-3.5">
                            <ChangelogBlocks
                              sections={entry.sections}
                              filterCategory={changelogFilter}
                            />
                          </div>
                        </section>
                      )
                    })}
                  </div>
                </div>
              )
            })()}
          </div>
        </div>
      </div>

      {/* Unified WinUI 3 Eagle Migration Confirmation & Progress Dialog */}
      {eagleWizard && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4"
          onClick={() => {
            if (!eagleProgress?.running) setEagleWizard(null)
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl border shadow-2xl overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)'
            }}
          >
            <div
              className="px-5 py-4 border-b flex items-center justify-between"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2.5">
                <FolderInput className="w-5 h-5" style={{ color: 'var(--accent)' }} />
                <h3 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                  从 Eagle 无损迁移素材
                </h3>
              </div>
              {!eagleProgress?.running && (
                <button
                  type="button"
                  onClick={() => setEagleWizard(null)}
                  className="p-1 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="p-5 space-y-4">
              <div
                className="rounded-lg border p-3.5 space-y-2 text-xs"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex justify-between gap-2">
                  <span style={{ color: 'var(--text-muted)' }}>源 Eagle 库</span>
                  <span className="font-semibold text-right truncate" style={{ color: 'var(--text-primary)' }}>
                    {eagleWizard.inspect.libraryName}
                  </span>
                </div>
                <div className="font-mono break-all" style={{ color: 'var(--text-muted)' }}>
                  {eagleWizard.inspect.libraryPath}
                </div>
                <div className="flex justify-between gap-2 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>检测到内容</span>
                  <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                    {eagleWizard.inspect.folderCount} 个分组 · {eagleWizard.inspect.itemCount} 个素材
                  </span>
                </div>
              </div>

              <div
                className="rounded-lg border p-3.5 space-y-1 text-xs"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div style={{ color: 'var(--text-muted)' }}>导入存放位置（将按原分组整理文件）</div>
                <div className="font-mono break-all" style={{ color: 'var(--text-primary)' }}>
                  {eagleWizard.targetDir}
                </div>
                <div className="pt-1" style={{ color: 'var(--text-muted)' }}>
                  自动跳过 Eagle 自带缩略图与回收站项目，完整保留多级分组、备注与标签。
                </div>
              </div>

              {/* Keep vs Delete Originals Choice */}
              {!eagleProgress?.running ? (
                <div className="space-y-2">
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    迁移完成后，如何处理原 Eagle 库中的文件？
                  </div>

                  <label
                    className="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors"
                    style={{
                      backgroundColor: !eagleWizard.deleteOriginals ? 'var(--bg-active)' : 'var(--bg-elevated)',
                      borderColor: !eagleWizard.deleteOriginals ? 'var(--accent)' : 'var(--border-subtle)'
                    }}
                  >
                    <input
                      type="radio"
                      name="eagle-delete-mode"
                      checked={!eagleWizard.deleteOriginals}
                      onChange={() => setEagleWizard({ ...eagleWizard, deleteOriginals: false })}
                      className="mt-0.5 accent-[var(--accent-solid)] cursor-pointer"
                    />
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        保留原 Eagle 文件夹内容（推荐，仅复制源文件到新目录）
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        安全无风险，原 Eagle 库保持原样不变。
                      </div>
                    </div>
                  </label>

                  <label
                    className="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors"
                    style={{
                      backgroundColor: eagleWizard.deleteOriginals ? 'rgba(239, 68, 68, 0.12)' : 'var(--bg-elevated)',
                      borderColor: eagleWizard.deleteOriginals ? 'var(--danger)' : 'var(--border-subtle)'
                    }}
                  >
                    <input
                      type="radio"
                      name="eagle-delete-mode"
                      checked={eagleWizard.deleteOriginals}
                      onChange={() => setEagleWizard({ ...eagleWizard, deleteOriginals: true })}
                      className="mt-0.5 accent-[var(--danger)] cursor-pointer"
                    />
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold" style={{ color: 'var(--danger)' }}>
                        复制确认无误后，将原 Eagle 素材移至系统回收站
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        仅在确认目标文件完整复制后才会移入回收站，避免占用双份硬盘空间。
                      </div>
                    </div>
                  </label>
                </div>
              ) : (
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium flex items-center gap-1.5" style={{ color: 'var(--accent)' }}>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      正在无损迁移...
                    </span>
                    <span className="font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {eagleProgress.processed} / {eagleProgress.total}
                    </span>
                  </div>
                  <div
                    className="w-full h-2.5 rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <div
                      className="h-full transition-all duration-150 rounded-full"
                      style={{
                        width: `${eagleProgress.total > 0 ? Math.min(100, Math.round((eagleProgress.processed / eagleProgress.total) * 100)) : 0}%`,
                        backgroundColor: 'var(--accent-solid)'
                      }}
                    />
                  </div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                    已导入 {eagleProgress.imported} · 跳过 {eagleProgress.skipped}
                    {eagleProgress.failed > 0 ? ` · 失败 ${eagleProgress.failed}` : ''}
                    {eagleProgress.currentFile ? ` · 当前：${eagleProgress.currentFile}` : ''}
                  </div>
                </div>
              )}
            </div>

            <div
              className="px-5 py-3.5 border-t flex items-center justify-end gap-2.5"
              style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                disabled={Boolean(eagleProgress?.running)}
                onClick={() => setEagleWizard(null)}
                className="h-9 px-4 rounded-md border text-sm font-medium hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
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
                disabled={Boolean(eagleProgress?.running)}
                onClick={handleRunEagleMigration}
                className="h-9 px-4 rounded-md text-sm font-medium text-white disabled:opacity-50 cursor-pointer"
                style={{
                  backgroundColor: eagleWizard.deleteOriginals ? '#d13438' : 'var(--accent-solid)'
                }}
              >
                {eagleProgress?.running ? '迁移中...' : '开始无损迁移'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
