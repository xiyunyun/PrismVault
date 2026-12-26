import path from 'path'
import { getClipboardDir, getDb } from './index'
import type {
  AppSettings,
  Asset,
  AssetExtraMeta,
  AssetQueryFilter,
  AssetQueryResult,
  AssetStatus,
  ConvertSourceToGroupsResult,
  DuplicateGroup,
  GroupFlat,
  GroupKind,
  GroupNode,
  GroupPreviewThumb,
  LibraryStats,
  SourceRoot
} from '@shared/types'
import type { MediaType } from '@shared/mediaTypes'
import { hexColorDistanceSq } from '../indexer/colorExtractor'

export const DEFAULT_IGNORE_PATTERNS = [
  'node_modules',
  '.git',
  '$RECYCLE.BIN',
  'System Volume Information',
  'Thumbs.db',
  '.DS_Store',
  'desktop.ini'
]

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  backdropStyle: 'aurora',
  backdropMotion: true,
  customBgPath: '',
  customBgOpacity: 35,
  customBgBlur: 6,
  fontFamily: 'system',
  fontSize: 15,
  viewMode: 'waterfall',
  gridAspectRatio: '4:3',
  gridFitMode: 'cover',
  cardSize: 230,
  ffmpegPath: '',
  thumbCacheDir: '',
  clipboardDir: '',
  clipboardMaxFiles: 10,
  clipboardMaxSizeMB: 30,
  clipboardRemoveFilePolicy: 'ask',
  previewWheelMode: 'zoom',
  includeOtherFiles: false,
  autoScanOnStartup: false,
  closeToTray: true,
  autoLaunch: true,
  videoHoverPreview: true,
  quickSearchEnabled: false,
  quickSearchShortcut: 'Alt+Space',
  autoCheckUpdates: true,
  updateMirrorUrl: '',
  deleteThumbsOnRemoveSource: true,
  syncStructuredGroupsToDisk: false,
  structuredGroupSyncNoticeSeen: false,
  groupDragDropPolicy: 'ask',
  customGroupCreationMode: 'ask',
  customPhysicalGroupBaseDir: '',
  webClipperEnabled: true,
  webClipperPort: 39876,
  webClipperAutoNote: true,
  webClipperDefaultGroupId: null,
  lastSeenVersion: ''
}

const naturalCollator = new Intl.Collator('zh-CN', {
  numeric: true,
  sensitivity: 'base'
})

function chunkArray<T>(arr: readonly T[], chunkSize = 900): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < arr.length; i += chunkSize) {
    chunks.push(arr.slice(i, i + chunkSize))
  }
  return chunks
}

// ===================== Settings =====================

let settingsCache: AppSettings | null = null
let settingsCacheDb: ReturnType<typeof getDb> | null = null

export function invalidateSettingsCache(): void {
  settingsCache = null
  settingsCacheDb = null
}

function escapeSqlLike(val: string): string {
  return val.replace(/[\\%_]/g, '\\$&')
}

export function getAllSettings(): AppSettings {
  const db = getDb()
  if (settingsCache && settingsCacheDb === db) {
    return { ...settingsCache }
  }
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{ key: string; value: string }>
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const row of rows) {
    try {
      merged[row.key] = JSON.parse(row.value)
    } catch {
      merged[row.key] = row.value
    }
  }
  settingsCache = merged as unknown as AppSettings
  settingsCacheDb = db
  return { ...settingsCache }
}

export function shouldIncludeOtherFiles(): boolean {
  return Boolean(getAllSettings().includeOtherFiles)
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const db = getDb()
  const allowedKeys = new Set(Object.keys(DEFAULT_SETTINGS))
  const stmt = db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
  db.exec('BEGIN')
  try {
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined && allowedKeys.has(k)) {
        stmt.run(k, JSON.stringify(v))
      }
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  invalidateSettingsCache()
  return getAllSettings()
}

// ===================== Source Roots =====================

interface SourceRootRow {
  id: number
  path: string
  alias: string
  watch_enabled: number
  ignore_patterns: string
  last_scanned_at: number | null
  created_at: number
  asset_count?: number
}

function mapSourceRow(row: SourceRootRow): SourceRoot {
  let patterns = DEFAULT_IGNORE_PATTERNS
  try {
    const parsed = JSON.parse(row.ignore_patterns)
    if (Array.isArray(parsed)) patterns = parsed
  } catch {
    // keep default
  }
  const clipDirNorm = path.resolve(getClipboardDir()).toLowerCase()
  const rowPathNorm = path.resolve(row.path).toLowerCase()
  return {
    id: Number(row.id),
    path: row.path,
    alias: row.alias,
    watchEnabled: Boolean(row.watch_enabled),
    ignorePatterns: patterns,
    lastScannedAt: row.last_scanned_at ? Number(row.last_scanned_at) : null,
    createdAt: Number(row.created_at),
    assetCount: Number(row.asset_count ?? 0),
    isClipboardRoot: rowPathNorm === clipDirNorm
  }
}

export function listSourceRootPaths(): Array<{ id: number; path: string }> {
  const db = getDb()
  const rows = db.prepare('SELECT id, path FROM source_roots').all() as Array<{ id: number; path: string }>
  return rows.map((r) => ({ id: Number(r.id), path: r.path }))
}

export function listSourceRoots(): SourceRoot[] {
  const db = getDb()
  const otherGuard = shouldIncludeOtherFiles() ? '' : ` AND a.media_type != 'other'`
  const rows = db
    .prepare(
      `SELECT sr.*,
        (SELECT COUNT(*) FROM assets a WHERE a.root_id = sr.id AND a.status = 'active'${otherGuard}) AS asset_count
       FROM source_roots sr
       ORDER BY sr.created_at ASC`
    )
    .all() as unknown as SourceRootRow[]
  return rows.map(mapSourceRow)
}

export function getSourceRootById(id: number): SourceRoot | null {
  const db = getDb()
  const otherGuard = shouldIncludeOtherFiles() ? '' : ` AND a.media_type != 'other'`
  const row = db
    .prepare(
      `SELECT sr.*,
        (SELECT COUNT(*) FROM assets a WHERE a.root_id = sr.id AND a.status = 'active'${otherGuard}) AS asset_count
       FROM source_roots sr WHERE sr.id = ?`
    )
    .get(id) as unknown as SourceRootRow | undefined
  return row ? mapSourceRow(row) : null
}

export function createSourceRoot(dirPath: string, alias: string): SourceRoot {
  const db = getDb()
  const resolved = path.resolve(dirPath)
  const existing = db.prepare('SELECT id FROM source_roots WHERE lower(path) = lower(?)').get(resolved) as
    | { id: number }
    | undefined
  if (existing) {
    return getSourceRootById(Number(existing.id))!
  }
  const now = Date.now()
  const result = db
    .prepare(
      `INSERT INTO source_roots (path, alias, watch_enabled, ignore_patterns, created_at)
       VALUES (?, ?, 0, ?, ?)`
    )
    .run(resolved, alias, JSON.stringify(DEFAULT_IGNORE_PATTERNS), now)
  return getSourceRootById(Number(result.lastInsertRowid))!
}

export function findOverlappingSourceRoot(
  dirPath: string,
  ignoreDirPath?: string
): { kind: 'exact' | 'inside_existing' | 'contains_existing'; existing: SourceRoot } | null {
  const candidate = path.resolve(dirPath).toLowerCase()
  const candPrefix = candidate.endsWith(path.sep) ? candidate : candidate + path.sep
  const ignoreNorm = ignoreDirPath ? path.resolve(ignoreDirPath).toLowerCase() : null

  for (const sr of listSourceRoots()) {
    const srNorm = path.resolve(sr.path).toLowerCase()
    if (candidate === srNorm) {
      return { kind: 'exact', existing: sr }
    }
    if (ignoreNorm && srNorm === ignoreNorm) {
      continue
    }
    const srPrefix = srNorm.endsWith(path.sep) ? srNorm : srNorm + path.sep
    if (candidate.startsWith(srPrefix)) {
      return { kind: 'inside_existing', existing: sr }
    }
    if (srNorm.startsWith(candPrefix)) {
      return { kind: 'contains_existing', existing: sr }
    }
  }
  return null
}

export function updateSourceRoot(
  id: number,
  patch: { alias?: string; watchEnabled?: boolean; ignorePatterns?: string[]; lastScannedAt?: number }
): SourceRoot {
  const db = getDb()
  const current = getSourceRootById(id)
  if (!current) throw new Error(`Source root ${id} not found`)

  const alias = patch.alias !== undefined ? patch.alias : current.alias
  const watchEnabled = patch.watchEnabled !== undefined ? (patch.watchEnabled ? 1 : 0) : current.watchEnabled ? 1 : 0
  const ignorePatterns =
    patch.ignorePatterns !== undefined ? JSON.stringify(patch.ignorePatterns) : JSON.stringify(current.ignorePatterns)
  const lastScannedAt = patch.lastScannedAt !== undefined ? patch.lastScannedAt : current.lastScannedAt

  db.prepare(
    `UPDATE source_roots
     SET alias = ?, watch_enabled = ?, ignore_patterns = ?, last_scanned_at = ?
     WHERE id = ?`
  ).run(alias, watchEnabled, ignorePatterns, lastScannedAt, id)

  return getSourceRootById(id)!
}

export function getAssetThumbRefsByRootId(rootId: number): Array<{ id: number; thumbPath: string | null }> {
  const db = getDb()
  const rows = db
    .prepare('SELECT id, thumb_path FROM assets WHERE root_id = ?')
    .all(rootId) as Array<{ id: number; thumb_path: string | null }>
  return rows.map((r) => ({ id: Number(r.id), thumbPath: r.thumb_path }))
}

export function getAssetFilePathsByRootId(rootId: number): string[] {
  const db = getDb()
  const rows = db.prepare('SELECT file_path FROM assets WHERE root_id = ?').all(rootId) as Array<{ file_path: string }>
  return rows.map((r) => r.file_path)
}

export function deleteSourceRoot(id: number): void {
  const db = getDb()
  db.prepare('DELETE FROM source_roots WHERE id = ?').run(id)
}

const AUTO_GROUP_PALETTE = [
  '#3b82f6',
  '#06b6d4',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#6366f1',
  '#f97316'
]

/**
 * Converts an indexed source directory's physical folder tree into an N-level custom group hierarchy:
 * Root folder name -> level-1 group; nested subfolders -> level-2..N subgroups;
 * all active assets under that source root are automatically assigned to their folder's group.
 * Idempotent: reuses existing groups with matching (parent_id, name).
 */
export function convertSourceRootToGroups(rootId: number): ConvertSourceToGroupsResult {
  const root = getSourceRootById(rootId)
  if (!root) {
    return {
      ok: false,
      rootGroupId: 0,
      rootGroupName: '',
      createdGroups: 0,
      reusedGroups: 0,
      assignedAssets: 0,
      error: '未找到对应的索引文件夹。'
    }
  }

  const db = getDb()
  const resolvedRoot = path.resolve(root.path)
  const rawBase = path.basename(resolvedRoot)
  const rootGroupName = (rawBase && rawBase.trim() ? rawBase.trim() : root.alias.trim()) || '索引目录'

  const otherGuard = shouldIncludeOtherFiles() ? '' : ` AND media_type != 'other'`
  const assets = db
    .prepare(`SELECT id, file_path FROM assets WHERE root_id = ? AND status = 'active'${otherGuard}`)
    .all(rootId) as Array<{ id: number; file_path: string }>

  // Pre-load existing groups into an O(1) lookup map so repeated runs never create duplicates
  const existingGroups = db.prepare('SELECT id, parent_id, name FROM groups').all() as Array<{
    id: number
    parent_id: number | null
    name: string
  }>
  const groupKeyMap = new Map<string, number>()
  const makeKey = (parentId: number | null, name: string) => `${parentId == null ? 'ROOT' : parentId}::${name.trim().toLowerCase()}`
  for (const g of existingGroups) {
    groupKeyMap.set(makeKey(g.parent_id != null ? Number(g.parent_id) : null, g.name), Number(g.id))
  }

  const now = Date.now()
  const insertGroupStmt = db.prepare(
    `INSERT INTO groups (parent_id, name, color, sort_order, created_at, source_root_id, linked_dir_path, group_kind) VALUES (?, ?, ?, 0, ?, ?, ?, 'structured')`
  )
  const bindExistingLinkStmt = db.prepare(
    `UPDATE groups SET source_root_id = ?, linked_dir_path = ?, group_kind = 'structured' WHERE id = ?`
  )
  const assignStmt = db.prepare('INSERT OR IGNORE INTO asset_groups (asset_id, group_id, created_at) VALUES (?, ?, ?)')

  let createdGroups = 0
  let reusedGroups = 0
  let assignedAssets = 0
  let colorIdx = 0
  const touchedGroupIds = new Set<number>()

  const ensureGroupInTx = (parentId: number | null, name: string, linkedDirPath: string): number => {
    const cleanName = name.trim() || '未命名文件夹'
    const key = makeKey(parentId, cleanName)
    const hit = groupKeyMap.get(key)
    if (hit !== undefined) {
      if (!touchedGroupIds.has(hit)) {
        touchedGroupIds.add(hit)
        reusedGroups++
        // Bind structured folder link if reusing a group generated from this source directory
        bindExistingLinkStmt.run(rootId, linkedDirPath, hit)
      }
      return hit
    }
    const color = AUTO_GROUP_PALETTE[colorIdx++ % AUTO_GROUP_PALETTE.length]
    const res = insertGroupStmt.run(parentId, cleanName, color, now, rootId, linkedDirPath)
    const newId = Number(res.lastInsertRowid)
    groupKeyMap.set(key, newId)
    touchedGroupIds.add(newId)
    createdGroups++
    return newId
  }

  let rootGroupId = 0

  db.exec('BEGIN')
  try {
    rootGroupId = ensureGroupInTx(null, rootGroupName, resolvedRoot)

    for (const asset of assets) {
      const fileDir = path.dirname(path.resolve(asset.file_path))
      const relDir = path.relative(resolvedRoot, fileDir)

      let targetGroupId = rootGroupId
      if (relDir && relDir !== '.' && !relDir.startsWith('..') && !path.isAbsolute(relDir)) {
        const segments = relDir.split(/[\\/]+/).filter((s) => s.length > 0 && s !== '.')
        let currentDir = resolvedRoot
        for (const seg of segments) {
          currentDir = path.join(currentDir, seg)
          targetGroupId = ensureGroupInTx(targetGroupId, seg, currentDir)
        }
      }

      const r = assignStmt.run(Number(asset.id), targetGroupId, now)
      if (Number(r.changes) > 0) {
        assignedAssets++
      }
    }

    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  return {
    ok: true,
    rootGroupId,
    rootGroupName,
    createdGroups,
    reusedGroups,
    assignedAssets
  }
}

// ===================== Groups =====================

interface GroupRow {
  id: number
  parent_id: number | null
  name: string
  color: string
  sort_order: number
  created_at: number
  source_root_id?: number | null
  linked_dir_path?: string | null
  group_kind?: string | null
  asset_count?: number
}

function mapGroupRow(row: GroupRow): GroupFlat {
  const rawKind = row.group_kind
  const groupKind: GroupKind =
    rawKind === 'structured' || rawKind === 'custom_physical' || rawKind === 'virtual'
      ? rawKind
      : row.linked_dir_path
        ? 'structured'
        : 'virtual'
  return {
    id: Number(row.id),
    parentId: row.parent_id != null ? Number(row.parent_id) : null,
    name: row.name,
    color: row.color,
    sortOrder: Number(row.sort_order),
    createdAt: Number(row.created_at),
    assetCount: Number(row.asset_count ?? 0),
    sourceRootId: row.source_root_id != null ? Number(row.source_root_id) : null,
    linkedDirPath: row.linked_dir_path ?? null,
    groupKind
  }
}

export function getGroupById(id: number): GroupFlat | null {
  const db = getDb()
  const row = db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as unknown as GroupRow | undefined
  return row ? mapGroupRow(row) : null
}

export function listGroupsFlat(): GroupFlat[] {
  const db = getDb()
  const otherGuard = shouldIncludeOtherFiles() ? '' : ` AND a.media_type != 'other'`
  const rows = db
    .prepare(
      `SELECT g.*,
        (SELECT COUNT(*) FROM asset_groups ag
         JOIN assets a ON a.id = ag.asset_id
         WHERE ag.group_id = g.id AND a.status = 'active'${otherGuard}) AS asset_count
       FROM groups g
       ORDER BY g.sort_order ASC, g.created_at ASC`
    )
    .all() as unknown as GroupRow[]
  return rows.map(mapGroupRow)
}

export function listGroupTree(): GroupNode[] {
  const db = getDb()
  const otherGuard = shouldIncludeOtherFiles() ? '' : ` AND a.media_type != 'other'`
  const rows = db
    .prepare(`SELECT * FROM groups ORDER BY sort_order ASC, created_at ASC`)
    .all() as unknown as GroupRow[]

  // Fetch active asset->group edges once to compute both direct assetCount and descendant totalCount
  const edges = db
    .prepare(
      `SELECT ag.group_id, ag.asset_id
       FROM asset_groups ag
       JOIN assets a ON a.id = ag.asset_id
       WHERE a.status = 'active'${otherGuard}`
    )
    .all() as Array<{ group_id: number; asset_id: number }>

  const directAssetsByGroup = new Map<number, Set<number>>()
  for (const e of edges) {
    const gid = Number(e.group_id)
    let set = directAssetsByGroup.get(gid)
    if (!set) {
      set = new Set<number>()
      directAssetsByGroup.set(gid, set)
    }
    set.add(Number(e.asset_id))
  }

  const nodeMap = new Map<number, GroupNode>()
  for (const row of rows) {
    const g = mapGroupRow(row)
    const directCount = directAssetsByGroup.get(g.id)?.size ?? 0
    nodeMap.set(g.id, { ...g, assetCount: directCount, totalCount: directCount, children: [] })
  }

  const roots: GroupNode[] = []
  for (const node of nodeMap.values()) {
    if (node.parentId != null && nodeMap.has(node.parentId)) {
      nodeMap.get(node.parentId)!.children.push(node)
    } else {
      roots.push(node)
    }
  }

  function computeUniqueAssets(node: GroupNode): Set<number> {
    const union = new Set<number>(directAssetsByGroup.get(node.id) ?? [])
    for (const child of node.children) {
      const childSet = computeUniqueAssets(child)
      for (const aid of childSet) union.add(aid)
    }
    node.totalCount = union.size
    return union
  }

  for (const r of roots) {
    computeUniqueAssets(r)
  }

  return roots
}

export function getDescendantGroupIds(groupId: number): number[] {
  const db = getDb()
  const rows = db.prepare('SELECT id, parent_id FROM groups').all() as Array<{
    id: number
    parent_id: number | null
  }>
  const childrenByParent = new Map<number, number[]>()
  for (const g of rows) {
    if (g.parent_id != null) {
      const pid = Number(g.parent_id)
      const list = childrenByParent.get(pid) ?? []
      list.push(Number(g.id))
      childrenByParent.set(pid, list)
    }
  }
  const result: number[] = []
  const stack = [groupId]
  const visited = new Set<number>()
  while (stack.length > 0) {
    const cur = stack.pop()!
    if (visited.has(cur)) continue
    visited.add(cur)
    result.push(cur)
    const kids = childrenByParent.get(cur)
    if (kids) {
      for (const k of kids) stack.push(k)
    }
  }
  return result
}

export function createGroup(data: {
  name: string
  parentId?: number | null
  color?: string
  sourceRootId?: number | null
  linkedDirPath?: string | null
  groupKind?: GroupKind
}): GroupFlat {
  const db = getDb()
  const now = Date.now()
  const parentId = data.parentId ?? null
  const color = data.color || '#6366f1'
  const sourceRootId = data.sourceRootId ?? null
  const linkedDirPath = data.linkedDirPath ?? null
  const groupKind: GroupKind = data.groupKind ?? (linkedDirPath ? 'custom_physical' : 'virtual')
  const res = db
    .prepare(
      'INSERT INTO groups (parent_id, name, color, sort_order, created_at, source_root_id, linked_dir_path, group_kind) VALUES (?, ?, ?, 0, ?, ?, ?, ?)'
    )
    .run(parentId, data.name.trim(), color, now, sourceRootId, linkedDirPath, groupKind)
  const id = Number(res.lastInsertRowid)
  const row = db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as unknown as GroupRow
  return mapGroupRow({ ...row, asset_count: 0 })
}

export function updateGroupLinkAndKind(
  id: number,
  sourceRootId: number | null,
  linkedDirPath: string | null,
  groupKind: GroupKind
): void {
  const db = getDb()
  db.prepare('UPDATE groups SET source_root_id = ?, linked_dir_path = ?, group_kind = ? WHERE id = ?').run(
    sourceRootId,
    linkedDirPath,
    groupKind,
    id
  )
}

export function detachGroupLinksForSubtree(groupId: number): void {
  const db = getDb()
  const ids = getDescendantGroupIds(groupId)
  if (ids.length === 0) return
  db.exec('BEGIN')
  try {
    for (const idChunk of chunkArray(ids, 900)) {
      const placeholders = idChunk.map(() => '?').join(',')
      db.prepare(
        `UPDATE groups SET source_root_id = NULL, linked_dir_path = NULL, group_kind = 'virtual' WHERE id IN (${placeholders})`
      ).run(...idChunk)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function rewritePathsAfterDirMove(oldDir: string, newDir: string, newRootId?: number): void {
  const db = getDb()
  const resolvedOld = path.resolve(oldDir)
  const resolvedNew = path.resolve(newDir)
  const oldLower = resolvedOld.toLowerCase()
  const oldPrefixLower = oldLower.endsWith(path.sep) ? oldLower : oldLower + path.sep

  const groupRows = db
    .prepare('SELECT id, linked_dir_path FROM groups WHERE linked_dir_path IS NOT NULL')
    .all() as Array<{ id: number; linked_dir_path: string }>

  const assetRows = db
    .prepare(`SELECT id, file_path FROM assets WHERE LOWER(file_path) LIKE ? ESCAPE '\\'`)
    .all(`${escapeSqlLike(oldPrefixLower)}%`) as Array<{ id: number; file_path: string }>

  db.exec('BEGIN')
  try {
    const updateGroupWithRoot = db.prepare('UPDATE groups SET linked_dir_path = ?, source_root_id = ? WHERE id = ?')
    const updateGroupPathOnly = db.prepare('UPDATE groups SET linked_dir_path = ? WHERE id = ?')

    for (const g of groupRows) {
      const norm = path.resolve(g.linked_dir_path)
      const normLower = norm.toLowerCase()
      let nextPath: string | null = null
      if (normLower === oldLower) {
        nextPath = resolvedNew
      } else if (normLower.startsWith(oldPrefixLower)) {
        nextPath = path.join(resolvedNew, norm.slice(resolvedOld.length))
      }
      if (nextPath) {
        if (newRootId !== undefined) {
          updateGroupWithRoot.run(nextPath, newRootId, Number(g.id))
        } else {
          updateGroupPathOnly.run(nextPath, Number(g.id))
        }
      }
    }

    const updateAssetWithRoot = db.prepare('UPDATE assets SET file_path = ?, root_id = ? WHERE id = ?')
    const updateAssetPathOnly = db.prepare('UPDATE assets SET file_path = ? WHERE id = ?')

    for (const a of assetRows) {
      const norm = path.resolve(a.file_path)
      const normLower = norm.toLowerCase()
      if (normLower.startsWith(oldPrefixLower)) {
        const nextPath = path.join(resolvedNew, norm.slice(resolvedOld.length))
        if (newRootId !== undefined) {
          updateAssetWithRoot.run(nextPath, newRootId, Number(a.id))
        } else {
          updateAssetPathOnly.run(nextPath, Number(a.id))
        }
      }
    }

    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function rewriteAssetPathAfterMove(
  assetId: number,
  newFilePath: string,
  newFileName: string,
  newRootId: number,
  targetStructuredGroupId: number
): void {
  const db = getDb()
  const now = Date.now()
  db.exec('BEGIN')
  try {
    db.prepare('UPDATE assets SET file_path = ?, file_name = ?, root_id = ? WHERE id = ?').run(
      path.resolve(newFilePath),
      newFileName,
      newRootId,
      assetId
    )
    // Remove only old structured-folder group bindings; keep user's normal virtual custom groups intact
    db.prepare(
      `DELETE FROM asset_groups
       WHERE asset_id = ?
         AND group_id IN (SELECT id FROM groups WHERE linked_dir_path IS NOT NULL)`
    ).run(assetId)
    db.prepare('INSERT OR IGNORE INTO asset_groups (asset_id, group_id, created_at) VALUES (?, ?, ?)').run(
      assetId,
      targetStructuredGroupId,
      now
    )
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function getAssetIdsUnderDir(dirPath: string): number[] {
  const db = getDb()
  const resolvedDir = path.resolve(dirPath).toLowerCase()
  const prefix = resolvedDir.endsWith(path.sep) ? resolvedDir : resolvedDir + path.sep
  const rows = db
    .prepare(`SELECT id, file_path FROM assets WHERE LOWER(file_path) LIKE ? ESCAPE '\\'`)
    .all(`${escapeSqlLike(prefix)}%`) as Array<{ id: number; file_path: string }>
  const matched: number[] = []
  for (const r of rows) {
    if (path.resolve(r.file_path).toLowerCase().startsWith(prefix)) {
      matched.push(Number(r.id))
    }
  }
  return matched
}

export function updateGroup(
  id: number,
  patch: { name?: string; parentId?: number | null; color?: string; sortOrder?: number }
): GroupFlat {
  const db = getDb()
  const row = db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as unknown as GroupRow | undefined
  if (!row) throw new Error(`Group ${id} not found`)

  // Prevent setting parentId to self or descendant
  let parentId = patch.parentId !== undefined ? patch.parentId : row.parent_id
  if (parentId != null) {
    const descendants = new Set(getDescendantGroupIds(id))
    if (descendants.has(parentId)) {
      parentId = row.parent_id
    }
  }

  const name = patch.name !== undefined ? patch.name.trim() : row.name
  const color = patch.color !== undefined ? patch.color : row.color
  const sortOrder = patch.sortOrder !== undefined ? patch.sortOrder : Number(row.sort_order)

  db.prepare('UPDATE groups SET parent_id = ?, name = ?, color = ?, sort_order = ? WHERE id = ?').run(
    parentId,
    name,
    color,
    sortOrder,
    id
  )
  const otherGuard = shouldIncludeOtherFiles() ? '' : ` AND a.media_type != 'other'`
  const updated = db
    .prepare(
      `SELECT g.*,
        (SELECT COUNT(*) FROM asset_groups ag JOIN assets a ON a.id = ag.asset_id WHERE ag.group_id = g.id AND a.status = 'active'${otherGuard}) AS asset_count
       FROM groups g WHERE g.id = ?`
    )
    .get(id) as unknown as GroupRow
  return mapGroupRow(updated)
}

export function deleteGroup(id: number): void {
  const db = getDb()
  db.prepare('DELETE FROM groups WHERE id = ?').run(id)
}

export function reorderGroup(id: number, targetParentId: number | null, orderedSiblingIds: number[]): void {
  const db = getDb()
  const row = db.prepare('SELECT id, parent_id FROM groups WHERE id = ?').get(id) as
    | { id: number; parent_id: number | null }
    | undefined
  if (!row) return

  // Guard against circular hierarchy: targetParentId cannot be self or any descendant of id
  if (targetParentId != null) {
    const descendants = new Set(getDescendantGroupIds(id))
    if (descendants.has(targetParentId)) return
  }

  db.exec('BEGIN')
  try {
    db.prepare('UPDATE groups SET parent_id = ? WHERE id = ?').run(targetParentId, id)
    const updateOrderStmt = db.prepare('UPDATE groups SET sort_order = ? WHERE id = ?')
    const seen = new Set<number>()
    let orderIdx = 0
    for (const sid of orderedSiblingIds) {
      if (seen.has(sid)) continue
      seen.add(sid)
      updateOrderStmt.run(orderIdx++, sid)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function assignAssetsToGroups(assetIds: number[], groupIds: number[]): void {
  if (assetIds.length === 0 || groupIds.length === 0) return
  const db = getDb()
  const now = Date.now()
  const stmt = db.prepare('INSERT OR IGNORE INTO asset_groups (asset_id, group_id, created_at) VALUES (?, ?, ?)')
  db.exec('BEGIN')
  try {
    for (const aid of assetIds) {
      for (const gid of groupIds) {
        stmt.run(aid, gid, now)
      }
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function moveAssetGroupMembership(
  assetIds: number[],
  targetGroupId: number,
  removeFromGroupIds: number[] | 'all_others'
): void {
  if (assetIds.length === 0) return
  const db = getDb()
  const now = Date.now()
  const delAllOthers = db.prepare('DELETE FROM asset_groups WHERE asset_id = ? AND group_id != ?')
  const delOne = db.prepare('DELETE FROM asset_groups WHERE asset_id = ? AND group_id = ?')
  const ins = db.prepare('INSERT OR IGNORE INTO asset_groups (asset_id, group_id, created_at) VALUES (?, ?, ?)')
  db.exec('BEGIN')
  try {
    for (const aid of assetIds) {
      if (removeFromGroupIds === 'all_others') {
        delAllOthers.run(aid, targetGroupId)
      } else {
        for (const gid of removeFromGroupIds) {
          if (gid !== targetGroupId) delOne.run(aid, gid)
        }
      }
      ins.run(aid, targetGroupId, now)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function getAssetsDirectlyInGroup(groupId: number): Asset[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT a.*,
        (SELECT GROUP_CONCAT(ag2.group_id) FROM asset_groups ag2 WHERE ag2.asset_id = a.id) AS group_ids_csv
       FROM assets a
       JOIN asset_groups ag ON ag.asset_id = a.id
       WHERE ag.group_id = ? AND a.status = 'active'`
    )
    .all(groupId) as unknown as AssetRow[]
  return rows.map(mapAssetRow)
}

export function getChildGroupsByParentId(parentId: number): GroupFlat[] {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM groups WHERE parent_id = ? ORDER BY sort_order ASC, created_at ASC')
    .all(parentId) as unknown as GroupRow[]
  return rows.map(mapGroupRow)
}

export function replaceGroupAssetEdge(groupId: number, oldAssetId: number, newAssetId: number): void {
  const db = getDb()
  const now = Date.now()
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM asset_groups WHERE group_id = ? AND asset_id = ?').run(groupId, oldAssetId)
    db.prepare('INSERT OR IGNORE INTO asset_groups (asset_id, group_id, created_at) VALUES (?, ?, ?)').run(
      newAssetId,
      groupId,
      now
    )
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function getGroupPreviewThumbs(
  groupIds: number[],
  limitPerGroup = 4
): Record<number, GroupPreviewThumb[]> {
  const result: Record<number, GroupPreviewThumb[]> = {}
  if (!Array.isArray(groupIds) || groupIds.length === 0) return result
  const db = getDb()
  const includeOther = shouldIncludeOtherFiles()
  const limit = Math.max(1, Math.min(8, Math.floor(limitPerGroup || 4)))

  const validIds: number[] = []
  const seen = new Set<number>()
  for (const rawId of groupIds) {
    const gid = Number(rawId)
    if (!Number.isFinite(gid) || seen.has(gid)) continue
    seen.add(gid)
    validIds.push(gid)
    result[gid] = []
  }
  if (validIds.length === 0) return result

  for (const idChunk of chunkArray(validIds, 400)) {
    const placeholders = idChunk.map(() => '?').join(',')
    const rows = db
      .prepare(
        `WITH RECURSIVE group_desc(root_gid, gid) AS (
           SELECT id, id FROM groups WHERE id IN (${placeholders})
           UNION ALL
           SELECT gd.root_gid, g.id FROM groups g JOIN group_desc gd ON g.parent_id = gd.gid
         ),
         distinct_pairs AS (
           SELECT DISTINCT gd.root_gid, ag.asset_id
           FROM group_desc gd
           JOIN asset_groups ag ON ag.group_id = gd.gid
         ),
         ranked AS (
           SELECT
             dp.root_gid,
             a.id,
             a.thumb_path,
             a.media_type,
             a.file_name,
             ROW_NUMBER() OVER (
               PARTITION BY dp.root_gid
               ORDER BY
                 CASE WHEN a.thumb_path IS NOT NULL THEN 0 WHEN a.media_type = 'image' THEN 1 ELSE 2 END ASC,
                 a.indexed_at DESC,
                 a.id DESC
             ) AS rn
           FROM distinct_pairs dp
           JOIN assets a ON a.id = dp.asset_id
           WHERE a.status = 'active' ${includeOther ? '' : "AND a.media_type != 'other'"}
         )
         SELECT root_gid, id, thumb_path, media_type, file_name
         FROM ranked
         WHERE rn <= ?
         ORDER BY root_gid, rn`
      )
      .all(...idChunk, limit) as Array<{
      root_gid: number
      id: number
      thumb_path: string | null
      media_type: MediaType
      file_name: string
    }>

    for (const r of rows) {
      const rgid = Number(r.root_gid)
      if (!result[rgid]) result[rgid] = []
      result[rgid].push({
        assetId: Number(r.id),
        thumbPath: r.thumb_path ?? null,
        mediaType: r.media_type,
        fileName: r.file_name
      })
    }
  }

  return result
}

export function unassignAssetsFromGroups(assetIds: number[], groupIds: number[]): void {
  if (assetIds.length === 0 || groupIds.length === 0) return
  const db = getDb()
  const stmt = db.prepare('DELETE FROM asset_groups WHERE asset_id = ? AND group_id = ?')
  db.exec('BEGIN')
  try {
    for (const aid of assetIds) {
      for (const gid of groupIds) {
        stmt.run(aid, gid)
      }
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

// ===================== Assets =====================

interface AssetRow {
  id: number
  root_id: number
  file_path: string
  file_name: string
  ext: string
  media_type: MediaType
  mime_type: string
  file_size: number
  created_at: number
  modified_at: number
  fingerprint: string | null
  width: number | null
  height: number | null
  duration: number | null
  extra_meta: string | null
  note: string
  thumb_path: string | null
  text_snippet: string | null
  status: AssetStatus
  indexed_at: number
  last_viewed_at?: number | null
  is_favorite?: number | null
  dominant_colors?: string | null
  group_ids_csv?: string | null
}

function mapAssetRow(row: AssetRow): Asset {
  let extraMeta: AssetExtraMeta | null = null
  if (row.extra_meta) {
    try {
      extraMeta = JSON.parse(row.extra_meta)
    } catch {
      extraMeta = null
    }
  }
  let dominantColors: string[] = []
  if (row.dominant_colors) {
    try {
      const parsed = JSON.parse(row.dominant_colors)
      if (Array.isArray(parsed)) {
        dominantColors = parsed.filter((c): c is string => typeof c === 'string')
      }
    } catch {
      dominantColors = []
    }
  }
  const groupIds = row.group_ids_csv
    ? row.group_ids_csv
        .split(',')
        .map((v) => Number(v))
        .filter((n) => Number.isFinite(n))
    : []

  return {
    id: Number(row.id),
    rootId: Number(row.root_id),
    filePath: row.file_path,
    fileName: row.file_name,
    ext: row.ext,
    mediaType: row.media_type,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    createdAt: Number(row.created_at),
    modifiedAt: Number(row.modified_at),
    fingerprint: row.fingerprint,
    width: row.width != null ? Number(row.width) : null,
    height: row.height != null ? Number(row.height) : null,
    duration: row.duration != null ? Number(row.duration) : null,
    extraMeta,
    note: row.note ?? '',
    thumbPath: row.thumb_path,
    textSnippet: row.text_snippet,
    status: row.status,
    indexedAt: Number(row.indexed_at),
    lastViewedAt: row.last_viewed_at != null ? Number(row.last_viewed_at) : null,
    isFavorite: Boolean(row.is_favorite),
    dominantColors,
    groupIds
  }
}

export interface AssetRouteInfo {
  id: number
  rootId: number
  filePath: string
  ext: string
  mediaType: MediaType
  mimeType: string
  modifiedAt: number
}

export function getAssetRouteById(id: number): AssetRouteInfo | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT id, root_id, file_path, ext, media_type, mime_type, modified_at
       FROM assets WHERE id = ?`
    )
    .get(id) as
    | {
        id: number
        root_id: number
        file_path: string
        ext: string
        media_type: MediaType
        mime_type: string
        modified_at: number
      }
    | undefined
  if (!row) return null
  return {
    id: Number(row.id),
    rootId: Number(row.root_id),
    filePath: row.file_path,
    ext: row.ext,
    mediaType: row.media_type,
    mimeType: row.mime_type,
    modifiedAt: Number(row.modified_at)
  }
}

export function getAssetById(id: number): Asset | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT a.*,
        (SELECT GROUP_CONCAT(ag.group_id) FROM asset_groups ag WHERE ag.asset_id = a.id) AS group_ids_csv
       FROM assets a WHERE a.id = ?`
    )
    .get(id) as unknown as AssetRow | undefined
  return row ? mapAssetRow(row) : null
}

export function getAssetByPath(filePath: string): Asset | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT a.*,
        (SELECT GROUP_CONCAT(ag.group_id) FROM asset_groups ag WHERE ag.asset_id = a.id) AS group_ids_csv
       FROM assets a WHERE a.file_path = ?`
    )
    .get(filePath) as unknown as AssetRow | undefined
  return row ? mapAssetRow(row) : null
}

export function queryAssets(filter: AssetQueryFilter): AssetQueryResult {
  const db = getDb()
  const where: string[] = []
  const params: Array<string | number> = []

  // Status filter based on smartView
  if (filter.smartView === 'missing') {
    where.push(`a.status = 'missing'`)
  } else if (filter.smartView === 'hidden') {
    where.push(`a.status = 'hidden'`)
  } else {
    where.push(`a.status = 'active'`)
  }

  if (!shouldIncludeOtherFiles()) {
    where.push(`a.media_type != 'other'`)
  }

  if (filter.smartView === 'favorites') {
    where.push(`a.is_favorite = 1`)
  } else if (filter.smartView === 'ungrouped') {
    where.push(`NOT EXISTS (SELECT 1 FROM asset_groups ag WHERE ag.asset_id = a.id)`)
  } else if (filter.smartView === 'recent') {
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
    where.push(`a.indexed_at >= ?`)
    params.push(sevenDaysAgo)
  } else if (filter.smartView === 'recent_viewed') {
    where.push(`a.last_viewed_at IS NOT NULL`)
  }

  if (filter.mediaTypes && filter.mediaTypes.length > 0) {
    const placeholders = filter.mediaTypes.map(() => '?').join(',')
    where.push(`a.media_type IN (${placeholders})`)
    params.push(...filter.mediaTypes)
  }

  if (filter.extensions && filter.extensions.length > 0) {
    const normalizedExts = filter.extensions.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`))
    const placeholders = normalizedExts.map(() => '?').join(',')
    where.push(`a.ext IN (${placeholders})`)
    params.push(...normalizedExts)
  }

  if (filter.aspectFilter && filter.aspectFilter !== 'all') {
    if (filter.aspectFilter === 'landscape') {
      where.push(`a.width IS NOT NULL AND a.height IS NOT NULL AND a.height > 0 AND CAST(a.width AS REAL) / a.height > 1.12`)
    } else if (filter.aspectFilter === 'portrait') {
      where.push(`a.width IS NOT NULL AND a.height IS NOT NULL AND a.height > 0 AND CAST(a.width AS REAL) / a.height < 0.89`)
    } else if (filter.aspectFilter === 'square') {
      where.push(`a.width IS NOT NULL AND a.height IS NOT NULL AND a.height > 0 AND CAST(a.width AS REAL) / a.height >= 0.89 AND CAST(a.width AS REAL) / a.height <= 1.12`)
    }
  }

  if (filter.sizeFilter && filter.sizeFilter !== 'all') {
    const MB = 1024 * 1024
    if (filter.sizeFilter === 'small') {
      where.push(`a.file_size < ?`)
      params.push(MB)
    } else if (filter.sizeFilter === 'medium') {
      where.push(`a.file_size >= ? AND a.file_size <= ?`)
      params.push(MB, 20 * MB)
    } else if (filter.sizeFilter === 'large') {
      where.push(`a.file_size > ?`)
      params.push(20 * MB)
    }
  }

  if (filter.hasNoteOnly) {
    where.push(`TRIM(a.note) != ''`)
  }

  if (filter.colorHex && filter.colorHex.trim()) {
    where.push(`a.dominant_colors IS NOT NULL AND a.dominant_colors != '' AND a.dominant_colors != '[]'`)
  }

  const effectiveRootIds =
    filter.rootIds && filter.rootIds.length > 0
      ? Array.from(new Set(filter.rootIds))
      : filter.rootId != null
        ? [filter.rootId]
        : []
  if (effectiveRootIds.length === 1) {
    where.push(`a.root_id = ?`)
    params.push(effectiveRootIds[0])
  } else if (effectiveRootIds.length > 1) {
    const placeholders = effectiveRootIds.map(() => '?').join(',')
    where.push(`a.root_id IN (${placeholders})`)
    params.push(...effectiveRootIds)
  }

  let cteSql = ''
  const cteParams: Array<string | number> = []
  const effectiveGroupIds =
    filter.groupIds && filter.groupIds.length > 0
      ? Array.from(new Set(filter.groupIds))
      : filter.groupId != null
        ? [filter.groupId]
        : []
  if (effectiveGroupIds.length > 0) {
    const placeholders = effectiveGroupIds.map(() => '?').join(',')
    if (filter.includeSubgroups !== false) {
      cteSql = `WITH RECURSIVE target_groups(id) AS (
        SELECT id FROM groups WHERE id IN (${placeholders})
        UNION ALL
        SELECT g.id FROM groups g JOIN target_groups tg ON g.parent_id = tg.id
      ) `
      cteParams.push(...effectiveGroupIds)
      where.push(`EXISTS (SELECT 1 FROM asset_groups ag WHERE ag.asset_id = a.id AND ag.group_id IN (SELECT id FROM target_groups))`)
    } else {
      where.push(`EXISTS (SELECT 1 FROM asset_groups ag WHERE ag.asset_id = a.id AND ag.group_id IN (${placeholders}))`)
      params.push(...effectiveGroupIds)
    }
  }

  if (filter.search && filter.search.trim().length > 0) {
    const tokens = filter.search
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0)
    for (const token of tokens) {
      const escaped = token.replace(/[\\%_]/g, '\\$&')
      const pattern = `%${escaped}%`
      where.push(
        `(a.file_name LIKE ? ESCAPE '\\' OR a.note LIKE ? ESCAPE '\\' OR a.file_path LIKE ? ESCAPE '\\' OR COALESCE(a.text_snippet, '') LIKE ? ESCAPE '\\')`
      )
      params.push(pattern, pattern, pattern, pattern)
    }
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

  let orderSql = 'ORDER BY a.modified_at DESC'
  const dir = filter.sortOrder === 'asc' ? 'ASC' : 'DESC'
  if (filter.sortField === 'created_at') {
    orderSql = `ORDER BY a.created_at ${dir}, a.id ${dir}`
  } else if (filter.sortField === 'modified_at') {
    orderSql = `ORDER BY a.modified_at ${dir}, a.id ${dir}`
  } else if (filter.sortField === 'indexed_at') {
    orderSql = `ORDER BY a.indexed_at ${dir}, a.id ${dir}`
  } else if (filter.sortField === 'last_viewed_at') {
    orderSql = `ORDER BY COALESCE(a.last_viewed_at, 0) ${dir}, a.id ${dir}`
  } else if (filter.sortField === 'file_size') {
    orderSql = `ORDER BY a.file_size ${dir}, a.id ${dir}`
  } else if (filter.sortField === 'name') {
    orderSql = `ORDER BY a.file_name COLLATE NOCASE ${dir}, a.id ${dir}`
  }

  const targetColor = filter.colorHex?.trim() || null
  const offset = Math.max(0, Math.floor(filter.offset ?? 0))
  const limit = typeof filter.limit === 'number' && filter.limit > 0 ? Math.floor(filter.limit) : 0

  const hydrateOrderedRows = (pageIds: number[]): AssetRow[] => {
    if (pageIds.length === 0) return []
    const rowById = new Map<number, AssetRow>()
    for (const idChunk of chunkArray(pageIds, 900)) {
      const placeholders = idChunk.map(() => '?').join(',')
      const chunkRows = db
        .prepare(`SELECT a.* FROM assets a WHERE a.id IN (${placeholders})`)
        .all(...idChunk) as unknown as AssetRow[]
      for (const r of chunkRows) rowById.set(Number(r.id), r)
    }
    const ordered: AssetRow[] = []
    for (const pid of pageIds) {
      const hit = rowById.get(pid)
      if (hit) ordered.push(hit)
    }
    return ordered
  }

  let total = 0
  let rows: AssetRow[]
  if (targetColor) {
    const colorRows = db
      .prepare(`${cteSql}SELECT a.id, a.dominant_colors FROM assets a ${whereClause}`)
      .all(...cteParams, ...params) as Array<{ id: number; dominant_colors: string | null }>
    const COLOR_THRESHOLD_SQ = 26000
    const scored: Array<{ id: number; dist: number }> = []
    for (const r of colorRows) {
      if (!r.dominant_colors) continue
      let swatches: string[]
      try {
        const parsed = JSON.parse(r.dominant_colors)
        if (!Array.isArray(parsed) || parsed.length === 0) continue
        swatches = parsed.filter((c): c is string => typeof c === 'string')
      } catch {
        continue
      }
      if (swatches.length === 0) continue
      let best = Number.MAX_SAFE_INTEGER
      for (let i = 0; i < swatches.length; i++) {
        const d = hexColorDistanceSq(targetColor, swatches[i]) + i * 900
        if (d < best) best = d
      }
      if (best <= COLOR_THRESHOLD_SQ) {
        scored.push({ id: Number(r.id), dist: best })
      }
    }
    scored.sort((a, b) => a.dist - b.dist)
    total = scored.length
    const pageIds = (limit > 0 ? scored.slice(offset, offset + limit) : scored).map((s) => s.id)
    rows = hydrateOrderedRows(pageIds)
  } else if (filter.sortField === 'name') {
    const nameRows = db
      .prepare(`${cteSql}SELECT a.id, a.file_name FROM assets a ${whereClause}`)
      .all(...cteParams, ...params) as Array<{ id: number; file_name: string }>
    const sign = filter.sortOrder === 'asc' ? 1 : -1
    nameRows.sort((a, b) => naturalCollator.compare(a.file_name, b.file_name) * sign || (Number(a.id) - Number(b.id)) * sign)
    total = nameRows.length
    const pageIds = (limit > 0 ? nameRows.slice(offset, offset + limit) : nameRows).map((r) => Number(r.id))
    rows = hydrateOrderedRows(pageIds)
  } else if (limit > 0) {
    const countRow = db
      .prepare(`${cteSql}SELECT COUNT(*) AS c FROM assets a ${whereClause}`)
      .get(...cteParams, ...params) as { c: number }
    total = Number(countRow?.c ?? 0)
    rows = db
      .prepare(`${cteSql}SELECT a.* FROM assets a ${whereClause} ${orderSql} LIMIT ? OFFSET ?`)
      .all(...cteParams, ...params, limit, offset) as unknown as AssetRow[]
  } else {
    rows = db
      .prepare(`${cteSql}SELECT a.* FROM assets a ${whereClause} ${orderSql}`)
      .all(...cteParams, ...params) as unknown as AssetRow[]
    total = rows.length
  }

  const items = rows.map((row) => mapAssetRow(row))

  // Batch-load asset->group edges ONLY for the final returned page of items (chunked by 900)
  if (items.length > 0) {
    const groupsByAsset = new Map<number, number[]>()
    for (const idChunk of chunkArray(
      items.map((a) => a.id),
      900
    )) {
      const placeholders = idChunk.map(() => '?').join(',')
      const edgeRows = db
        .prepare(`SELECT asset_id, group_id FROM asset_groups WHERE asset_id IN (${placeholders})`)
        .all(...idChunk) as Array<{ asset_id: number; group_id: number }>
      for (const e of edgeRows) {
        const aid = Number(e.asset_id)
        const gid = Number(e.group_id)
        let list = groupsByAsset.get(aid)
        if (!list) {
          list = [gid]
          groupsByAsset.set(aid, list)
        } else {
          list.push(gid)
        }
      }
    }
    if (groupsByAsset.size > 0) {
      for (const asset of items) {
        const gids = groupsByAsset.get(asset.id)
        if (gids) asset.groupIds = gids
      }
    }
  }

  const hasMore = limit > 0 ? offset + items.length < total : false
  return { items, total, hasMore }
}

export function getLibraryStats(): LibraryStats {
  const db = getDb()
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
  const includeOther = shouldIncludeOtherFiles()
  const otherWhere = includeOther ? '' : ` AND media_type != 'other'`
  const otherWhereA = includeOther ? '' : ` AND a.media_type != 'other'`

  // Single aggregated pass for totalActive, favoriteCount, missingCount, hiddenCount, recentCount, and maskedOtherCount
  const summary = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'active'${otherWhere} THEN 1 ELSE 0 END), 0) AS total_active,
         COALESCE(SUM(CASE WHEN status = 'active' AND is_favorite = 1${otherWhere} THEN 1 ELSE 0 END), 0) AS favorite_count,
         COALESCE(SUM(CASE WHEN status = 'missing'${otherWhere} THEN 1 ELSE 0 END), 0) AS missing_count,
         COALESCE(SUM(CASE WHEN status = 'hidden'${otherWhere} THEN 1 ELSE 0 END), 0) AS hidden_count,
         COALESCE(SUM(CASE WHEN status = 'active' AND indexed_at >= ?${otherWhere} THEN 1 ELSE 0 END), 0) AS recent_count,
         COALESCE(SUM(CASE WHEN status = 'active' AND last_viewed_at IS NOT NULL${otherWhere} THEN 1 ELSE 0 END), 0) AS recent_viewed_count,
         COALESCE(SUM(CASE WHEN status = 'active' AND media_type = 'other' THEN 1 ELSE 0 END), 0) AS active_other_count
       FROM assets`
    )
    .get(sevenDaysAgo) as {
    total_active: number
    favorite_count: number
    missing_count: number
    hidden_count: number
    recent_count: number
    recent_viewed_count: number
    active_other_count: number
  }

  const totalActive = Number(summary.total_active ?? 0)
  const favoriteCount = Number(summary.favorite_count ?? 0)
  const missingCount = Number(summary.missing_count ?? 0)
  const hiddenCount = Number(summary.hidden_count ?? 0)
  const recentCount = Number(summary.recent_count ?? 0)
  const recentViewedCount = Number(summary.recent_viewed_count ?? 0)
  const maskedOtherCount = includeOther ? 0 : Number(summary.active_other_count ?? 0)

  const ungroupedCount = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM assets a
           WHERE a.status = 'active'${otherWhereA}
           AND NOT EXISTS (SELECT 1 FROM asset_groups ag WHERE ag.asset_id = a.id)`
        )
        .get() as { c: number }
    ).c
  )

  const byType: Record<MediaType, number> = {
    image: 0,
    video: 0,
    audio: 0,
    text: 0,
    model: 0,
    other: 0
  }

  const byRoot: Record<number, number> = {}
  const rootRows = db
    .prepare(`SELECT root_id, COUNT(*) AS c FROM assets WHERE status = 'active'${otherWhere} GROUP BY root_id`)
    .all() as Array<{ root_id: number; c: number }>
  for (const r of rootRows) {
    byRoot[Number(r.root_id)] = Number(r.c)
  }

  const extensionsByType: Record<MediaType, Array<{ ext: string; count: number }>> = {
    image: [],
    video: [],
    audio: [],
    text: [],
    model: [],
    other: []
  }
  const extByTypeRows = db
    .prepare(
      `SELECT media_type, ext, COUNT(*) AS c
       FROM assets
       WHERE status = 'active'${otherWhere}
       GROUP BY media_type, ext
       ORDER BY c DESC, ext ASC`
    )
    .all() as Array<{ media_type: MediaType; ext: string; c: number }>

  const extTotalMap = new Map<string, number>()
  const extTypeMaps: Record<MediaType, Map<string, number>> = {
    image: new Map(),
    video: new Map(),
    audio: new Map(),
    text: new Map(),
    model: new Map(),
    other: new Map()
  }
  for (const r of extByTypeRows) {
    const count = Number(r.c)
    byType[r.media_type] = (byType[r.media_type] ?? 0) + count
    if (r.ext) {
      const lowerExt = r.ext.toLowerCase()
      const tm = extTypeMaps[r.media_type]
      if (tm) tm.set(lowerExt, (tm.get(lowerExt) ?? 0) + count)
      extTotalMap.set(lowerExt, (extTotalMap.get(lowerExt) ?? 0) + count)
    }
  }
  for (const mt of Object.keys(extTypeMaps) as MediaType[]) {
    extensionsByType[mt] = Array.from(extTypeMaps[mt].entries())
      .map(([ext, count]) => ({ ext, count }))
      .sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext))
  }

  const extensions = Array.from(extTotalMap.entries())
    .map(([ext, count]) => ({ ext, count }))
    .sort((a, b) => b.count - a.count || a.ext.localeCompare(b.ext))
    .slice(0, 36)

  return {
    totalActive,
    favoriteCount,
    ungroupedCount,
    recentCount,
    recentViewedCount,
    missingCount,
    hiddenCount,
    maskedOtherCount,
    byType,
    byRoot,
    extensions,
    extensionsByType
  }
}

export function updateAssetNote(id: number, note: string): void {
  const db = getDb()
  db.prepare('UPDATE assets SET note = ? WHERE id = ?').run(note, id)
}

export function batchAppendNote(ids: number[], text: string): void {
  if (ids.length === 0 || !text.trim()) return
  const db = getDb()
  const getStmt = db.prepare('SELECT note FROM assets WHERE id = ?')
  const setStmt = db.prepare('UPDATE assets SET note = ? WHERE id = ?')
  db.exec('BEGIN')
  try {
    for (const id of ids) {
      const row = getStmt.get(id) as { note: string } | undefined
      if (!row) continue
      const existing = row.note?.trim() ?? ''
      const next = existing ? `${existing}\n\n${text.trim()}` : text.trim()
      setStmt.run(next, id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function batchClearNotes(ids: number[]): number {
  if (ids.length === 0) return 0
  const db = getDb()
  let cleared = 0
  db.exec('BEGIN')
  try {
    for (const idChunk of chunkArray(ids, 900)) {
      const placeholders = idChunk.map(() => '?').join(',')
      const res = db
        .prepare(`UPDATE assets SET note = '' WHERE id IN (${placeholders}) AND TRIM(note) != ''`)
        .run(...idChunk)
      cleared += Number(res.changes)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return cleared
}

export function setAssetsStatus(ids: number[], status: AssetStatus): void {
  if (ids.length === 0) return
  const db = getDb()
  const stmt = db.prepare('UPDATE assets SET status = ? WHERE id = ?')
  db.exec('BEGIN')
  try {
    for (const id of ids) {
      stmt.run(status, id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function setAssetsFavorite(ids: number[], isFavorite: boolean): void {
  if (ids.length === 0) return
  const db = getDb()
  const val = isFavorite ? 1 : 0
  const stmt = db.prepare('UPDATE assets SET is_favorite = ? WHERE id = ?')
  db.exec('BEGIN')
  try {
    for (const id of ids) {
      stmt.run(val, id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function markAssetsViewed(ids: number[]): void {
  if (ids.length === 0) return
  const db = getDb()
  const now = Date.now()
  const stmt = db.prepare('UPDATE assets SET last_viewed_at = ? WHERE id = ?')
  db.exec('BEGIN')
  try {
    for (const id of ids) {
      if (Number.isFinite(id) && id > 0) stmt.run(now, id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function clearRecentlyViewed(): number {
  const db = getDb()
  const res = db.prepare('UPDATE assets SET last_viewed_at = NULL WHERE last_viewed_at IS NOT NULL').run()
  return Number(res.changes)
}

export function updateAssetDominantColors(id: number, colors: string[]): void {
  const db = getDb()
  db.prepare('UPDATE assets SET dominant_colors = ? WHERE id = ?').run(JSON.stringify(colors), id)
}

export function getAssetsMissingColors(
  limit = 400,
  afterId = 0
): Array<{ id: number; thumbPath: string | null; filePath: string; ext: string; mediaType: MediaType }> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT id, thumb_path, file_path, ext, media_type
       FROM assets
       WHERE status = 'active'
         AND media_type IN ('image', 'video')
         AND (dominant_colors IS NULL OR dominant_colors = '')
         AND id > ?
       ORDER BY id ASC
       LIMIT ?`
    )
    .all(afterId, limit) as Array<{
    id: number
    thumb_path: string | null
    file_path: string
    ext: string
    media_type: MediaType
  }>
  return rows.map((r) => ({
    id: Number(r.id),
    thumbPath: r.thumb_path,
    filePath: r.file_path,
    ext: r.ext,
    mediaType: r.media_type
  }))
}

export function findDuplicateAssetGroups(): DuplicateGroup[] {
  const db = getDb()
  const includeOther = shouldIncludeOtherFiles()
  const otherWhere = includeOther ? '' : ` AND media_type != 'other'`
  const otherWhereA = includeOther ? '' : ` AND a.media_type != 'other'`
  const dupFps = db
    .prepare(
      `SELECT fingerprint, COUNT(*) AS c, MAX(file_size) AS fsize
       FROM assets
       WHERE status = 'active'${otherWhere}
         AND fingerprint IS NOT NULL
         AND fingerprint != ''
         AND file_size > 0
       GROUP BY fingerprint
       HAVING COUNT(*) > 1
       ORDER BY (COUNT(*) - 1) * MAX(file_size) DESC
       LIMIT 200`
    )
    .all() as Array<{ fingerprint: string; c: number; fsize: number }>

  if (dupFps.length === 0) return []

  const placeholders = dupFps.map(() => '?').join(',')
  const fpValues = dupFps.map((d) => d.fingerprint)
  const assetRows = db
    .prepare(
      `SELECT a.*,
        (SELECT GROUP_CONCAT(ag.group_id) FROM asset_groups ag WHERE ag.asset_id = a.id) AS group_ids_csv
       FROM assets a
       WHERE a.status = 'active'${otherWhereA} AND a.fingerprint IN (${placeholders})
       ORDER BY a.indexed_at ASC, a.id ASC`
    )
    .all(...fpValues) as unknown as AssetRow[]

  const byFp = new Map<string, Asset[]>()
  for (const row of assetRows) {
    const asset = mapAssetRow(row)
    if (!asset.fingerprint) continue
    let list = byFp.get(asset.fingerprint)
    if (!list) {
      list = []
      byFp.set(asset.fingerprint, list)
    }
    list.push(asset)
  }

  const groups: DuplicateGroup[] = []
  for (const d of dupFps) {
    const items = byFp.get(d.fingerprint) ?? []
    if (items.length > 1) {
      groups.push({
        fingerprint: d.fingerprint,
        fileSize: Number(d.fsize ?? 0),
        count: items.length,
        items
      })
    }
  }
  return groups
}

/**
 * Losslessly merges group memberships, favorite status, and unique Markdown notes
 * from duplicate assets into `keepId` before removing the duplicate records.
 */
export function mergeDuplicateMetadata(keepId: number, removeIds: number[]): void {
  const validRemove = removeIds.filter((id) => id !== keepId)
  if (validRemove.length === 0) return
  const db = getDb()

  const keepAsset = getAssetById(keepId)
  if (!keepAsset) return

  const noteParts: string[] = []
  const seenNotes = new Set<string>()
  const addNote = (n: string) => {
    const trimmed = (n || '').trim()
    if (!trimmed || seenNotes.has(trimmed)) return
    seenNotes.add(trimmed)
    noteParts.push(trimmed)
  }
  addNote(keepAsset.note)

  const mergedGroups = new Set<number>(keepAsset.groupIds)
  let anyFavorite = keepAsset.isFavorite

  for (const rid of validRemove) {
    const dup = getAssetById(rid)
    if (!dup) continue
    addNote(dup.note)
    for (const gid of dup.groupIds) mergedGroups.add(gid)
    if (dup.isFavorite) anyFavorite = true
  }

  db.exec('BEGIN')
  try {
    db.prepare('UPDATE assets SET note = ?, is_favorite = ? WHERE id = ?').run(
      noteParts.join('\n\n---\n\n'),
      anyFavorite ? 1 : 0,
      keepId
    )
    const now = Date.now()
    const insGroup = db.prepare('INSERT OR IGNORE INTO asset_groups (asset_id, group_id, created_at) VALUES (?, ?, ?)')
    for (const gid of mergedGroups) {
      insGroup.run(keepId, gid, now)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export interface AssetBrief {
  id: number
  rootId: number
  filePath: string
  fileName: string
  thumbPath: string | null
}

export function getAssetsBriefByIds(ids: number[]): AssetBrief[] {
  if (ids.length === 0) return []
  const db = getDb()
  const uniqueIds = Array.from(new Set(ids))
  const byId = new Map<number, AssetBrief>()
  for (const idChunk of chunkArray(uniqueIds, 900)) {
    const placeholders = idChunk.map(() => '?').join(',')
    const rows = db
      .prepare(`SELECT id, root_id, file_path, file_name, thumb_path FROM assets WHERE id IN (${placeholders})`)
      .all(...idChunk) as Array<{
      id: number
      root_id: number
      file_path: string
      file_name: string
      thumb_path: string | null
    }>
    for (const r of rows) {
      byId.set(Number(r.id), {
        id: Number(r.id),
        rootId: Number(r.root_id),
        filePath: r.file_path,
        fileName: r.file_name,
        thumbPath: r.thumb_path
      })
    }
  }
  const ordered: AssetBrief[] = []
  for (const id of uniqueIds) {
    const item = byId.get(id)
    if (item) ordered.push(item)
  }
  return ordered
}

export function deleteAssetsByIds(ids: number[]): void {
  if (ids.length === 0) return
  const db = getDb()
  const stmt = db.prepare('DELETE FROM assets WHERE id = ?')
  db.exec('BEGIN')
  try {
    for (const id of ids) {
      stmt.run(id)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function restoreAllHiddenAssets(): number {
  const db = getDb()
  const res = db.prepare(`UPDATE assets SET status = 'active' WHERE status = 'hidden'`).run()
  return Number(res.changes)
}

export function removeMissingAssets(ids?: number[]): number {
  const db = getDb()
  if (ids && ids.length > 0) {
    let removed = 0
    db.exec('BEGIN')
    try {
      for (const idChunk of chunkArray(ids, 900)) {
        const placeholders = idChunk.map(() => '?').join(',')
        const res = db
          .prepare(`DELETE FROM assets WHERE status = 'missing' AND id IN (${placeholders})`)
          .run(...idChunk)
        removed += Number(res.changes)
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    return removed
  }
  const res = db.prepare(`DELETE FROM assets WHERE status = 'missing'`).run()
  return Number(res.changes)
}

export function updateAssetThumbAndDims(
  id: number,
  thumbPath: string | null,
  width?: number | null,
  height?: number | null
): void {
  const db = getDb()
  if (width !== undefined || height !== undefined) {
    db.prepare(
      `UPDATE assets SET thumb_path = ?, width = COALESCE(?, width), height = COALESCE(?, height) WHERE id = ?`
    ).run(thumbPath, width ?? null, height ?? null, id)
  } else {
    db.prepare('UPDATE assets SET thumb_path = ? WHERE id = ?').run(thumbPath, id)
  }
}

export function getMissingAssetIds(ids?: number[]): number[] {
  const db = getDb()
  if (ids && ids.length > 0) {
    const result: number[] = []
    for (let i = 0; i < ids.length; i += 900) {
      const slice = ids.slice(i, i + 900)
      const placeholders = slice.map(() => '?').join(',')
      const rows = db
        .prepare(`SELECT id FROM assets WHERE status = 'missing' AND id IN (${placeholders})`)
        .all(...slice) as Array<{ id: number }>
      for (const r of rows) result.push(Number(r.id))
    }
    return result
  }
  const rows = db.prepare(`SELECT id FROM assets WHERE status = 'missing'`).all() as Array<{ id: number }>
  return rows.map((r) => Number(r.id))
}

export function getAssetsMissingThumbs(): Array<{ id: number; filePath: string; ext: string; mediaType: MediaType }> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT id, file_path, ext, media_type FROM assets
       WHERE status = 'active'
       AND (
         (media_type = 'image' AND LOWER(ext) NOT IN ('.ai', '.exr')
           AND (LOWER(ext) != '.cbz' OR COALESCE(extra_meta, '') NOT LIKE '%"noArchiveCover":true%'))
         OR media_type = 'video'
         OR (media_type = 'audio' AND COALESCE(extra_meta, '') NOT LIKE '%"noEmbeddedCover":true%')
         OR (media_type = 'model' AND LOWER(ext) IN ('.dwg', '.dxf'))
         OR (media_type = 'text' AND LOWER(ext) IN ('.zip', '.docx', '.xlsx', '.pptx')
           AND COALESCE(extra_meta, '') NOT LIKE '%"noArchiveCover":true%')
       )
       AND (thumb_path IS NULL OR thumb_path = '')`
    )
    .all() as Array<{ id: number; file_path: string; ext: string; media_type: MediaType }>
  return rows.map((r) => ({
    id: Number(r.id),
    filePath: r.file_path,
    ext: r.ext,
    mediaType: r.media_type
  }))
}

export function getMissingPdfThumbs(): Array<{ id: number; filePath: string; fileName: string; ext: string }> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT id, file_path, file_name, ext FROM assets
       WHERE status = 'active'
       AND LOWER(ext) IN ('.pdf', '.ai')
       AND (thumb_path IS NULL OR thumb_path = '')
       AND COALESCE(extra_meta, '') NOT LIKE '%"noPdfCover":true%'
       ORDER BY modified_at DESC`
    )
    .all() as Array<{ id: number; file_path: string; file_name: string; ext: string }>
  return rows.map((r) => ({
    id: Number(r.id),
    filePath: r.file_path,
    fileName: r.file_name,
    ext: r.ext
  }))
}

export function getMissing3DModelThumbs(): Array<{ id: number; filePath: string; fileName: string; ext: string }> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT id, file_path, file_name, ext FROM assets
       WHERE status = 'active'
       AND media_type = 'model'
       AND LOWER(ext) IN ('.obj', '.fbx', '.glb', '.gltf', '.stl', '.ply')
       AND (thumb_path IS NULL OR thumb_path = '')
       ORDER BY modified_at DESC`
    )
    .all() as Array<{ id: number; file_path: string; file_name: string; ext: string }>
  return rows.map((r) => ({
    id: Number(r.id),
    filePath: r.file_path,
    fileName: r.file_name,
    ext: r.ext
  }))
}

export function mergeAssetExtraMeta(id: number, patch: Partial<AssetExtraMeta>): void {
  const db = getDb()
  const row = db.prepare('SELECT extra_meta FROM assets WHERE id = ?').get(id) as
    | { extra_meta: string | null }
    | undefined
  if (!row) return
  let existing: AssetExtraMeta = {}
  if (row.extra_meta) {
    try {
      existing = JSON.parse(row.extra_meta)
    } catch {
      existing = {}
    }
  }
  const merged = { ...existing, ...patch }
  db.prepare('UPDATE assets SET extra_meta = ? WHERE id = ?').run(JSON.stringify(merged), id)
}
