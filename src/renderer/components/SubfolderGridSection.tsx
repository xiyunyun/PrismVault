import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderTree,
  HardDrive,
  Layers
} from 'lucide-react'
import type { GroupNode, GroupPreviewThumb } from '@shared/types'
import { getFileMediaUrl, getThumbMediaUrl } from '../utils/mediaUrl'

interface SubfolderGridSectionProps {
  parentGroup: GroupNode
  breadcrumb: GroupNode[]
  cardSize: number
  includeSubgroups: boolean
  hasSearch: boolean
  directAssetCount: number
  refreshToken: number
  internalDragAssetIds: number[]
  onNavigateGroup: (groupId: number) => void
  onToggleIncludeSubgroups: () => void
  onDropAssetsOnSubgroup: (assetIds: number[], targetGroup: GroupNode) => Promise<void>
}

function getPreviewUrl(item: GroupPreviewThumb): string | null {
  const thumb = getThumbMediaUrl(item.thumbPath)
  if (thumb) return thumb
  if (item.mediaType === 'image') return getFileMediaUrl(item.assetId)
  return null
}

export const SubfolderGridSection: React.FC<SubfolderGridSectionProps> = React.memo(({
  parentGroup,
  breadcrumb,
  cardSize,
  includeSubgroups,
  hasSearch,
  directAssetCount,
  refreshToken,
  internalDragAssetIds,
  onNavigateGroup,
  onToggleIncludeSubgroups,
  onDropAssetsOnSubgroup
}) => {
  const children = parentGroup.children
  const childIdsKey = useMemo(() => children.map((c) => `${c.id}:${c.totalCount}`).join(','), [children])
  const [previewsByGroup, setPreviewsByGroup] = useState<Record<number, GroupPreviewThumb[]>>({})
  const [dragOverId, setDragOverId] = useState<number | null>(null)

  useEffect(() => {
    if (children.length === 0) {
      setPreviewsByGroup({})
      return
    }
    let cancelled = false
    const ids = children.map((c) => c.id)
    window.api.groups
      .getPreviewThumbs(ids, 4)
      .then((res) => {
        if (!cancelled) setPreviewsByGroup(res || {})
      })
      .catch(() => {
        if (!cancelled) setPreviewsByGroup({})
      })
    return () => {
      cancelled = true
    }
  }, [childIdsKey, refreshToken])

  const minColWidth = Math.max(175, Math.min(248, Math.round(cardSize * 0.92)))
  const parentOfCurrent = breadcrumb.length >= 2 ? breadcrumb[breadcrumb.length - 2] : null
  const showSubfolderCards = children.length > 0

  const handleCardDragOver = (e: React.DragEvent, childId: number) => {
    const types = Array.from(e.dataTransfer.types || [])
    if (types.includes('application/x-xiyun-assets') || internalDragAssetIds.length > 0) {
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'move'
      if (dragOverId !== childId) setDragOverId(childId)
    }
  }

  const handleCardDrop = async (e: React.DragEvent, child: GroupNode) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOverId(null)
    let assetIds: number[] = []
    const raw = e.dataTransfer.getData('application/x-xiyun-assets')
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) assetIds = parsed
      } catch {
        // ignore
      }
    }
    if (assetIds.length === 0 && internalDragAssetIds.length > 0) {
      assetIds = [...internalDragAssetIds]
    }
    if (assetIds.length > 0) {
      await onDropAssetsOnSubgroup(assetIds, child)
    }
  }

  const renderCollage = (child: GroupNode) => {
    const items = (previewsByGroup[child.id] || [])
      .map((item) => ({ item, url: getPreviewUrl(item) }))
      .filter((x): x is { item: GroupPreviewThumb; url: string } => Boolean(x.url))
      .slice(0, 4)

    if (items.length === 0) {
      return (
        <div
          className="w-full h-full flex flex-col items-center justify-center gap-1.5"
          style={{
            background: `linear-gradient(145deg, ${child.color}24 0%, ${child.color}0a 100%)`
          }}
        >
          <div
            className="w-11 h-11 rounded-2xl flex items-center justify-center"
            style={{
              backgroundColor: `${child.color}22`,
              border: `1px solid ${child.color}40`,
              color: child.color
            }}
          >
            <Folder className="w-6 h-6" />
          </div>
          {child.totalCount === 0 && (
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              空文件夹
            </span>
          )}
        </div>
      )
    }

    if (items.length === 1) {
      return (
        <img
          src={items[0].url}
          alt={items[0].item.fileName}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="w-full h-full object-cover transition-transform duration-300 group-hover/folder:scale-[1.04]"
        />
      )
    }

    if (items.length === 2) {
      return (
        <div className="w-full h-full grid grid-cols-2 gap-[2px] bg-black/15">
          {items.map(({ item, url }) => (
            <img
              key={item.assetId}
              src={url}
              alt={item.fileName}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="w-full h-full object-cover min-h-0"
            />
          ))}
        </div>
      )
    }

    if (items.length === 3) {
      return (
        <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-[2px] bg-black/15">
          <img
            src={items[0].url}
            alt={items[0].item.fileName}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="w-full h-full object-cover row-span-2 min-h-0"
          />
          <img
            src={items[1].url}
            alt={items[1].item.fileName}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="w-full h-full object-cover min-h-0"
          />
          <img
            src={items[2].url}
            alt={items[2].item.fileName}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="w-full h-full object-cover min-h-0"
          />
        </div>
      )
    }

    return (
      <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-[2px] bg-black/15">
        {items.map(({ item, url }) => (
          <img
            key={item.assetId}
            src={url}
            alt={item.fileName}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="w-full h-full object-cover min-h-0"
          />
        ))}
      </div>
    )
  }

  // If no children AND at root depth (no breadcrumb parent to navigate back to), nothing extra needed
  if (!showSubfolderCards && breadcrumb.length <= 1) return null

  return (
    <div className="px-[18px] pt-3.5 pb-1 space-y-3">
      {/* Breadcrumb & Direct/Subtree Toggle Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 min-w-0 flex-wrap text-xs">
          {parentOfCurrent && (
            <button
              type="button"
              onClick={() => onNavigateGroup(parentOfCurrent.id)}
              className="h-7 px-2 mr-1 rounded-md border flex items-center gap-1 hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)'
              }}
              title={`返回上级「${parentOfCurrent.name}」`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>返回上级</span>
            </button>
          )}

          {breadcrumb.map((node, idx) => {
            const isLast = idx === breadcrumb.length - 1
            return (
              <React.Fragment key={node.id}>
                {idx > 0 && <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />}
                <button
                  type="button"
                  disabled={isLast}
                  onClick={() => onNavigateGroup(node.id)}
                  className={`h-7 px-2 rounded-md flex items-center gap-1.5 transition-colors ${
                    isLast ? 'font-semibold cursor-default' : 'hover:bg-[var(--bg-hover)] cursor-pointer'
                  }`}
                  style={{
                    color: isLast ? 'var(--text-primary)' : 'var(--text-secondary)',
                    backgroundColor: isLast ? 'var(--bg-active)' : 'transparent'
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: node.color }}
                  />
                  <span className="truncate max-w-[180px]">{node.name}</span>
                </button>
              </React.Fragment>
            )
          })}
        </div>

        {showSubfolderCards && !hasSearch && (
          <button
            type="button"
            onClick={onToggleIncludeSubgroups}
            className="h-7 px-2.5 rounded-full border text-[11px] font-medium flex items-center gap-1.5 hover:bg-[var(--bg-hover)] cursor-pointer transition-colors shrink-0"
            style={{
              backgroundColor: includeSubgroups ? 'var(--bg-active)' : 'var(--bg-surface)',
              borderColor: includeSubgroups ? 'var(--accent)' : 'var(--border-subtle)',
              color: includeSubgroups ? 'var(--accent)' : 'var(--text-secondary)'
            }}
            title={
              includeSubgroups
                ? '当前显示本文件夹及所有子文件夹的素材；点击切换为仅看当前层'
                : '当前仅显示本文件夹内的素材；点击可展开查看所有子文件夹的素材'
            }
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {includeSubgroups
                ? `含子文件夹 (${parentGroup.totalCount})`
                : `仅看当前层 · 展开全部 (${parentGroup.totalCount})`}
            </span>
          </button>
        )}
      </div>

      {/* Subfolder Thumbnail Collage Cards Grid */}
      {showSubfolderCards && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <FolderTree className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>子文件夹 ({children.length})</span>
            </span>
            <span className="h-[1px] flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              点击进入 · 可拖入素材归类
            </span>
          </div>

          <div
            className="grid gap-3.5"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${minColWidth}px, 1fr))`
            }}
          >
            {children.map((child) => {
              const isDragOver = dragOverId === child.id
              return (
                <div
                  key={child.id}
                  onClick={() => onNavigateGroup(child.id)}
                  onDragOver={(e) => handleCardDragOver(e, child.id)}
                  onDragLeave={() => {
                    if (dragOverId === child.id) setDragOverId(null)
                  }}
                  onDrop={(e) => handleCardDrop(e, child)}
                  className="group/folder rounded-xl border overflow-hidden cursor-pointer transition-all duration-150 hover:-translate-y-0.5 hover:shadow-lg select-none"
                  style={{
                    backgroundColor: isDragOver ? 'var(--bg-active)' : 'var(--bg-surface)',
                    borderColor: isDragOver ? 'var(--accent)' : 'var(--border-subtle)',
                    outline: isDragOver ? '2px dashed var(--accent)' : 'none',
                    outlineOffset: '1px'
                  }}
                  title={`${child.name}（共 ${child.totalCount} 项${child.children.length > 0 ? ` · 含 ${child.children.length} 个子文件夹` : ''}）· 点击进入`}
                >
                  {/* 2x2 / 3 / 2 / 1 Thumbnail Collage Cover */}
                  <div className="relative aspect-[16/10] w-full overflow-hidden bg-black/10">
                    {renderCollage(child)}

                    {/* Top-left subfolder badge */}
                    {child.children.length > 0 && (
                      <div className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-black/60 backdrop-blur-sm text-[10px] font-medium text-white flex items-center gap-1">
                        <FolderTree className="w-2.5 h-2.5" />
                        <span>{child.children.length} 个子文件夹</span>
                      </div>
                    )}

                    {/* Top-right total count pill */}
                    <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-sm text-[11px] font-medium tabular-nums text-white">
                      {child.totalCount}
                    </div>
                  </div>

                  {/* Folder Card Footer */}
                  <div
                    className="px-3 py-2.5 flex items-center gap-2 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <span
                      className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: `${child.color}20`,
                        border: `1px solid ${child.color}42`,
                        color: child.color
                      }}
                    >
                      <Folder className="w-3.5 h-3.5" />
                    </span>

                    <div className="flex-1 min-w-0">
                      <div
                        className="text-xs font-semibold truncate leading-tight"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {child.name}
                      </div>
                      <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {child.children.length > 0
                          ? `本层 ${child.assetCount} · 共 ${child.totalCount} 项`
                          : `${child.totalCount} 项素材`}
                      </div>
                    </div>

                    {child.groupKind === 'custom_physical' && (
                      <span
                        className="shrink-0 group-hover/folder:hidden"
                        style={{ color: '#10b981', opacity: 0.85 }}
                        title="本地实体文件夹"
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                      </span>
                    )}

                    {child.linkedDirPath && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          window.api.system.openExternal(child.linkedDirPath!)
                        }}
                        className="hidden group-hover/folder:flex p-1.5 rounded-md hover:bg-[var(--bg-hover)] shrink-0 cursor-pointer"
                        style={{ color: 'var(--text-secondary)' }}
                        title="在资源管理器中打开"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Divider between Subfolder Cards and Direct Assets */}
      {showSubfolderCards && (
        <div className="pt-1">
          {directAssetCount > 0 ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                {hasSearch
                  ? `搜索结果 (${directAssetCount})`
                  : includeSubgroups
                    ? `含子文件夹全部素材 (${directAssetCount})`
                    : `当前文件夹素材 (${directAssetCount})`}
              </span>
              <span className="h-[1px] flex-1" style={{ backgroundColor: 'var(--border-subtle)' }} />
            </div>
          ) : (
            <div
              className="mt-1 px-4 py-4 rounded-xl border border-dashed text-center text-xs leading-relaxed"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
                backgroundColor: 'var(--bg-surface)'
              }}
            >
              {hasSearch
                ? '当前分组及其子文件夹下没有匹配结果。'
                : '当前层暂无未分类到子文件夹的素材，点击上方子文件夹可继续浏览，或直接拖入 / Ctrl + V 导入。'}
            </div>
          )}
        </div>
      )}
    </div>
  )
})

SubfolderGridSection.displayName = 'SubfolderGridSection'
