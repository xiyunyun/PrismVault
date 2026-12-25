import React, { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  ArrowUpCircle,
  Download,
  FolderPlus,
  Moon,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Search,
  Sun,
  X
} from 'lucide-react'
import { useLibraryStore } from '../store/useLibraryStore'
import { AppLogo } from './AppLogo'

const TitleBarUpdateBadge: React.FC = React.memo(() => {
  const { updateState, openUpdateModal } = useLibraryStore(
    useShallow((s) => ({
      updateState: s.updateState,
      openUpdateModal: s.openUpdateModal
    }))
  )

  if (
    !updateState ||
    !updateState.release ||
    (updateState.status !== 'available' &&
      updateState.status !== 'downloading' &&
      updateState.status !== 'downloaded')
  ) {
    return null
  }

  return (
    <button
      type="button"
      onClick={openUpdateModal}
      className="h-6 px-2.5 rounded-full text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer shadow-sm transition-all hover:brightness-110 active:scale-[0.98]"
      style={{
        backgroundColor: updateState.status === 'downloaded' ? '#059669' : '#0078d4',
        boxShadow:
          updateState.status === 'downloaded'
            ? '0 0 10px rgba(16, 185, 129, 0.4)'
            : '0 0 10px rgba(0, 120, 212, 0.45)'
      }}
      title={
        updateState.status === 'downloaded'
          ? `PrismVault v${updateState.release.version} 已下载就绪，点击安装`
          : updateState.status === 'downloading'
            ? `正在下载 PrismVault v${updateState.release.version} (${updateState.download?.percent ?? 0}%)`
            : `发现新版本 PrismVault v${updateState.release.version}，点击查看更新详情`
      }
    >
      {updateState.status === 'downloading' ? (
        <Download className="w-3 h-3 animate-pulse shrink-0" />
      ) : (
        <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
      )}
      <span className="whitespace-nowrap">
        {updateState.status === 'downloading'
          ? `更新中 ${updateState.download?.percent ?? 0}%`
          : updateState.status === 'downloaded'
            ? `安装 v${updateState.release.version}`
            : `有更新 v${updateState.release.version}`}
      </span>
    </button>
  )
})

TitleBarUpdateBadge.displayName = 'TitleBarUpdateBadge'

const TitleBarScanButton: React.FC = React.memo(() => {
  const { scanRunning, showToast } = useLibraryStore(
    useShallow((s) => ({
      scanRunning: s.scanProgress.running,
      showToast: s.showToast
    }))
  )

  const handleScanAll = async () => {
    if (scanRunning) return
    showToast('正在扫描索引文件夹更新...')
    await window.api.sources.scan()
  }

  return (
    <button
      type="button"
      onClick={handleScanAll}
      disabled={scanRunning}
      className="h-8 px-2.5 rounded-md flex items-center gap-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-60 cursor-pointer transition-colors"
      style={{ color: 'var(--text-secondary)' }}
      title="重新扫描全部索引文件夹"
    >
      <RefreshCw className={`w-4 h-4 ${scanRunning ? 'animate-spin text-[var(--accent)]' : ''}`} />
      <span className="hidden xl:inline">{scanRunning ? '扫描中' : '扫描更新'}</span>
    </button>
  )
})

TitleBarScanButton.displayName = 'TitleBarScanButton'

export const TitleBar: React.FC = React.memo(() => {
  const {
    search,
    setSearch,
    theme,
    updateSettings,
    leftPanelOpen,
    rightPanelOpen,
    toggleLeftPanel,
    toggleRightPanel,
    refreshAll,
    showToast
  } = useLibraryStore(
    useShallow((s) => ({
      search: s.search,
      setSearch: s.setSearch,
      theme: s.settings.theme,
      updateSettings: s.updateSettings,
      leftPanelOpen: s.leftPanelOpen,
      rightPanelOpen: s.rightPanelOpen,
      toggleLeftPanel: s.toggleLeftPanel,
      toggleRightPanel: s.toggleRightPanel,
      refreshAll: s.refreshAll,
      showToast: s.showToast
    }))
  )

  const [localSearch, setLocalSearch] = useState(search)
  const [isMaximized, setIsMaximized] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onFocusSearch = () => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }
    window.addEventListener('pv:focus-search', onFocusSearch)
    return () => window.removeEventListener('pv:focus-search', onFocusSearch)
  }, [])

  useEffect(() => {
    let mounted = true
    window.api.system
      .windowIsMaximized()
      .then((max) => {
        if (mounted) setIsMaximized(Boolean(max))
      })
      .catch(() => undefined)
    const unsub = window.api.events.onWindowMaximized((max) => {
      setIsMaximized(Boolean(max))
    })
    return () => {
      mounted = false
      unsub()
    }
  }, [])

  useEffect(() => {
    setLocalSearch(search)
  }, [search])

  useEffect(() => {
    const t = setTimeout(() => {
      if (localSearch !== search) {
        setSearch(localSearch)
      }
    }, 180)
    return () => clearTimeout(t)
  }, [localSearch, search, setSearch])

  const handleAddSource = async () => {
    const added = await window.api.sources.pickAndAdd()
    if (added) {
      showToast(`已添加文件夹「${added.alias}」，正在扫描素材...`, 'success')
      await refreshAll()
    }
  }

  return (
    <header
      className="prism-glass-titlebar app-drag-region h-[42px] shrink-0 flex items-center justify-between gap-3 pl-3 pr-0 border-b select-none"
      style={{
        borderColor: 'var(--border-subtle)'
      }}
    >
      {/* Left: Brand Identity + Sidebar Toggle */}
      <div className="app-no-drag flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleLeftPanel}
          className="h-8 w-8 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          style={{
            color: leftPanelOpen ? 'var(--accent)' : 'var(--text-secondary)'
          }}
          title={leftPanelOpen ? '收起左侧导航栏' : '展开左侧导航栏'}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 pr-1">
          <AppLogo size={24} />
          <div className="flex items-baseline gap-1.5">
            <span className="text-sm font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              PrismVault
            </span>
            <span className="hidden xl:inline text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              棱镜匣
            </span>
          </div>
        </div>

        {/* Highlighted Blue Update Button beside Brand Name when a new version is detected */}
        <TitleBarUpdateBadge />
      </div>

      {/* Center: Integrated WinUI Search Bar */}
      <div className="app-no-drag flex-1 max-w-xl min-w-[200px] mx-2">
        <div className="prism-search-box flex items-center gap-2 h-8 px-3 rounded-lg border">
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
          <input
            ref={searchInputRef}
            type="text"
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                if (localSearch.length > 0) {
                  setLocalSearch('')
                  setSearch('')
                } else {
                  e.currentTarget.blur()
                }
              }
            }}
            placeholder="搜索文件名、备注或路径 (Ctrl+F)..."
            className="flex-1 bg-transparent outline-none text-sm placeholder:text-[var(--text-muted)]"
            style={{ color: 'var(--text-primary)' }}
          />
          {localSearch && (
            <button
              type="button"
              onClick={() => {
                setLocalSearch('')
                setSearch('')
              }}
              className="p-0.5 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
              title="清除搜索"
            >
              <X className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
            </button>
          )}
        </div>
      </div>

      {/* Right: Quick actions + Right Inspector Toggle + Native-style WinUI 3 Window Controls */}
      <div className="app-no-drag flex items-center h-full shrink-0">
        <div className="flex items-center gap-1 pr-2">
          <button
            type="button"
            onClick={handleAddSource}
            className="h-8 px-2.5 rounded-md flex items-center gap-1.5 text-xs font-medium hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            title="添加本地索引文件夹（不复制原文件）"
          >
            <FolderPlus className="w-4 h-4" />
            <span className="hidden lg:inline">添加文件夹</span>
          </button>

          <TitleBarScanButton />

          <button
            type="button"
            onClick={() => updateSettings({ theme: theme === 'dark' ? 'light' : 'dark' })}
            className="h-8 w-8 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            title={theme === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={toggleRightPanel}
            className="h-8 w-8 rounded-md flex items-center justify-center hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            style={{
              backgroundColor: rightPanelOpen ? 'var(--bg-active)' : 'transparent',
              color: rightPanelOpen ? 'var(--accent)' : 'var(--text-secondary)'
            }}
            title={rightPanelOpen ? '收起右侧信息栏' : '展开右侧信息栏'}
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>

        {/* Custom WinUI 3 Window Caption Controls (consistent crisp hover on Minimize / Maximize / Close) */}
        <div
          className="h-full flex items-stretch border-l"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={() => window.api.system.windowMinimize()}
            className="prism-win-btn w-[46px] h-full flex items-center justify-center cursor-pointer transition-colors"
            title="最小化"
            aria-label="最小化"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="M1 5.5H9" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            onClick={async () => {
              const next = await window.api.system.windowToggleMaximize()
              setIsMaximized(Boolean(next))
            }}
            className="prism-win-btn w-[46px] h-full flex items-center justify-center cursor-pointer transition-colors"
            title={isMaximized ? '向下还原' : '最大化'}
            aria-label={isMaximized ? '向下还原' : '最大化'}
          >
            {isMaximized ? (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path
                  d="M3 2.5V1.5C3 1.22 3.22 1 3.5 1H8.5C8.78 1 9 1.22 9 1.5V6.5C9 6.78 8.78 7 8.5 7H7.5"
                  stroke="currentColor"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                />
                <rect
                  x="1"
                  y="3"
                  width="6"
                  height="6"
                  rx="0.7"
                  stroke="currentColor"
                  strokeWidth="1.1"
                />
              </svg>
            ) : (
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <rect
                  x="1.2"
                  y="1.2"
                  width="7.6"
                  height="7.6"
                  rx="0.8"
                  stroke="currentColor"
                  strokeWidth="1.15"
                />
              </svg>
            )}
          </button>
          <button
            type="button"
            onClick={() => window.api.system.windowClose()}
            className="prism-win-btn prism-win-btn-close w-[46px] h-full flex items-center justify-center cursor-pointer transition-colors"
            title="关闭"
            aria-label="关闭"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path
                d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5"
                stroke="currentColor"
                strokeWidth="1.15"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </header>
  )
})

TitleBar.displayName = 'TitleBar'
