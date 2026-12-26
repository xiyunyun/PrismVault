import type { GroupKind, GroupNode } from '@shared/types'

export function getFileMediaUrl(assetId: number, version?: number): string {
  return version != null ? `xiyun-media://file/${assetId}?v=${version}` : `xiyun-media://file/${assetId}`
}

export function getArchiveEntryMediaUrl(assetId: number, entryIndex: number): string {
  return `xiyun-media://archive/${assetId}/${entryIndex}`
}

export function getCustomBgMediaUrl(customBgPath: string | null | undefined): string | null {
  const trimmed = (customBgPath || '').trim()
  if (!trimmed) return null
  return `xiyun-media://custom-bg?p=${encodeURIComponent(trimmed)}`
}

/**
 * Returns a companion-aware URL (`xiyun-media://asset-<id>/<fileName>`) so Three.js
 * loaders (OBJ/MTL/FBX/GLTF) can automatically resolve relative `.mtl` and texture files.
 */
export function getModelFileMediaUrl(assetId: number, fileName: string): string {
  return `xiyun-media://asset-${assetId}/${encodeURIComponent(fileName)}`
}

export function getThumbMediaUrl(thumbPath: string | null | undefined): string | null {
  if (!thumbPath) return null
  const qIdx = thumbPath.indexOf('?')
  const rawRel = qIdx >= 0 ? thumbPath.slice(0, qIdx) : thumbPath
  const query = qIdx >= 0 ? thumbPath.slice(qIdx + 1) : ''
  if (!rawRel) return null
  const encodedPath = rawRel
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return query ? `xiyun-media://thumb/${encodedPath}?${query}` : `xiyun-media://thumb/${encodedPath}`
}

export interface FlatGroupEntry {
  id: number
  parentId: number | null
  name: string
  color: string
  depth: number
  fullPath: string
  assetCount: number
  totalCount: number
  linkedDirPath?: string | null
  groupKind?: GroupKind
}

export function flattenGroupTree(nodes: GroupNode[], depth = 0, prefix = ''): FlatGroupEntry[] {
  const result: FlatGroupEntry[] = []
  for (const n of nodes) {
    const fullPath = prefix ? `${prefix} / ${n.name}` : n.name
    result.push({
      id: n.id,
      parentId: n.parentId,
      name: n.name,
      color: n.color,
      depth,
      fullPath,
      assetCount: n.assetCount,
      totalCount: n.totalCount,
      linkedDirPath: n.linkedDirPath,
      groupKind: n.groupKind
    })
    if (n.children.length > 0) {
      result.push(...flattenGroupTree(n.children, depth + 1, fullPath))
    }
  }
  return result
}

export const GROUP_COLORS = [
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#ef4444',
  '#f97316',
  '#f59e0b',
  '#10b981',
  '#06b6d4',
  '#3b82f6',
  '#64748b'
]
