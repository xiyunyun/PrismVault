import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { shell } from 'electron'
import { getDb } from '../db'
import {
  assignAssetsToGroups,
  createGroup,
  createSourceRoot,
  deleteAssetsByIds,
  deleteGroup,
  detachGroupLinksForSubtree,
  getAllSettings,
  getAssetById,
  getAssetIdsUnderDir,
  getAssetsDirectlyInGroup,
  getChildGroupsByParentId,
  getGroupById,
  getSourceRootById,
  listSourceRoots,
  moveAssetGroupMembership,
  reorderGroup,
  replaceGroupAssetEdge,
  rewriteAssetPathAfterMove,
  rewritePathsAfterDirMove,
  setAssetsFavorite,
  updateAssetNote,
  updateGroup,
  updateGroupLinkAndKind
} from '../db/repositories'
import { invalidateMediaProtocolCache } from '../protocol'
import { indexScanner } from './scanner'
import { watcherManager } from './watcher'
import type { ConvertGroupToPhysicalResult, GroupFlat, PickedPhysicalBaseDir } from '@shared/types'

export const CUSTOM_PHYSICAL_ROOT_CONTAINER = 'user_costom_PrismVault'

const INVALID_WIN_NAME_RE = /[<>:"/\\|?*\x00-\x1f]/

function validateFolderName(rawName: string): string {
  const clean = rawName.trim()
  if (!clean || clean === '.' || clean === '..' || INVALID_WIN_NAME_RE.test(clean) || clean.endsWith('.')) {
    throw new Error(`文件夹名称「${rawName}」包含 Windows 不允许的字符，无法同步到本地文件夹`)
  }
  return clean
}

function isSamePath(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
}

function isStrictlyInsideDir(childPath: string, rootDir: string): boolean {
  const normRoot = path.resolve(rootDir).toLowerCase()
  const normChild = path.resolve(childPath).toLowerCase()
  const prefix = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep
  return normChild.startsWith(prefix) && normChild !== normRoot
}

/**
 * Resolves the effective base directory for custom physical groups.
 * If user picks a drive root (e.g. `E:\`), enforces creating `E:\user_costom_PrismVault`
 * so custom groups always live at depth >= 2 (`E:\user_costom_PrismVault\<GroupName>\...`).
 * If user picks a non-root folder (e.g. `E:\MyAssets`), creates directly inside it (`E:\MyAssets\<GroupName>\...`).
 */
export function resolveCustomPhysicalBaseDir(rawPickedDir: string): PickedPhysicalBaseDir {
  const resolved = path.resolve(rawPickedDir.trim())
  const parsedRoot = path.parse(resolved).root
  const isDriveRoot = Boolean(parsedRoot && resolved.toLowerCase() === parsedRoot.toLowerCase())
  const resolvedBaseDir = isDriveRoot ? path.join(resolved, CUSTOM_PHYSICAL_ROOT_CONTAINER) : resolved
  return {
    pickedDir: resolved,
    resolvedBaseDir,
    isDriveRoot
  }
}

export function shouldGroupSyncToDisk(group: GroupFlat | null | undefined): boolean {
  if (!group || group.sourceRootId == null || !group.linkedDirPath) return false
  if (group.groupKind === 'custom_physical') return true
  if (group.groupKind === 'structured') {
    return Boolean(getAllSettings().syncStructuredGroupsToDisk)
  }
  return false
}

function isManagedSubfolder(linkedDirPath: string, sourceRootId: number): boolean {
  const root = getSourceRootById(sourceRootId)
  if (!root) return false
  return isStrictlyInsideDir(linkedDirPath, root.path)
}

function ensureSourceRootForPhysicalDir(effectiveBaseDir: string, targetGroupDir: string): number {
  const roots = listSourceRoots()
  const normBase = path.resolve(effectiveBaseDir).toLowerCase()
  const normTarget = path.resolve(targetGroupDir).toLowerCase()

  // 1. Reuse existing root that equals or contains targetGroupDir
  for (const r of roots) {
    const rNorm = path.resolve(r.path).toLowerCase()
    if (normTarget === rNorm || isStrictlyInsideDir(targetGroupDir, r.path)) {
      return r.id
    }
  }

  // 2. Check whether effectiveBaseDir contains any existing root (would overlap if mounted directly)
  const baseContainsExistingRoot = roots.some((r) => isStrictlyInsideDir(r.path, effectiveBaseDir))
  const mountPath = baseContainsExistingRoot ? path.resolve(targetGroupDir) : path.resolve(effectiveBaseDir)
  fs.mkdirSync(mountPath, { recursive: true })
  const alias =
    path.basename(mountPath) === CUSTOM_PHYSICAL_ROOT_CONTAINER
      ? '自定义实体目录'
      : path.basename(mountPath) || (normBase ? '自定义实体目录' : '本地目录')
  const created = createSourceRoot(mountPath, alias)
  return created.id
}

async function movePathSafe(srcPath: string, dstPath: string): Promise<void> {
  try {
    await fsp.rename(srcPath, dstPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'EXDEV') {
      await fsp.cp(srcPath, dstPath, { recursive: true, force: false, errorOnExist: true })
      await fsp.rm(srcPath, { recursive: true, force: true })
      return
    }
    throw err
  }
}

function makeUniqueFilePath(dir: string, fileName: string): string {
  const parsed = path.parse(fileName)
  let candidate = path.join(dir, fileName)
  let counter = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${parsed.name} (${counter})${parsed.ext}`)
    counter++
  }
  return candidate
}

function findAssetIdByPath(filePath: string): number | null {
  const db = getDb()
  const row =
    (db.prepare('SELECT id FROM assets WHERE file_path = ? LIMIT 1').get(filePath) as { id: number } | undefined) ??
    (process.platform === 'win32'
      ? (db
          .prepare('SELECT id FROM assets WHERE LOWER(file_path) = LOWER(?) LIMIT 1')
          .get(filePath) as { id: number } | undefined)
      : undefined)
  return row ? Number(row.id) : null
}

/**
 * Create a group (virtual, custom physical folder, or synced subfolder under a structured/physical group).
 */
export async function createGroupWithDiskSync(data: {
  name: string
  parentId?: number | null
  color?: string
  storageMode?: 'virtual' | 'physical'
  physicalBaseDir?: string
}): Promise<GroupFlat> {
  // Subgroup creation: inherit disk sync if parent syncs to disk
  if (data.parentId != null) {
    const parent = getGroupById(data.parentId)
    if (shouldGroupSyncToDisk(parent)) {
      const root = getSourceRootById(parent!.sourceRootId!)
      if (
        root &&
        (isSamePath(parent!.linkedDirPath!, root.path) || isStrictlyInsideDir(parent!.linkedDirPath!, root.path))
      ) {
        const cleanName = validateFolderName(data.name)
        const targetDir = path.join(path.resolve(parent!.linkedDirPath!), cleanName)
        return watcherManager.withSuppressedRoots([parent!.sourceRootId!], async () => {
          await fsp.mkdir(targetDir, { recursive: true })
          return createGroup({
            name: cleanName,
            parentId: data.parentId,
            color: data.color,
            sourceRootId: parent!.sourceRootId!,
            linkedDirPath: targetDir,
            groupKind: parent!.groupKind === 'custom_physical' ? 'custom_physical' : 'structured'
          })
        })
      }
    }
    return createGroup({
      name: data.name,
      parentId: data.parentId,
      color: data.color,
      groupKind: 'virtual'
    })
  }

  // Top-level custom physical folder group creation
  if (data.storageMode === 'physical') {
    const rawBase = data.physicalBaseDir?.trim() || getAllSettings().customPhysicalGroupBaseDir?.trim() || ''
    if (!rawBase) {
      throw new Error('请先选择实体自定义分组的本地存放目录')
    }
    const { resolvedBaseDir } = resolveCustomPhysicalBaseDir(rawBase)
    const cleanName = validateFolderName(data.name)
    const targetDir = path.join(resolvedBaseDir, cleanName)
    await fsp.mkdir(targetDir, { recursive: true })
    const rootId = ensureSourceRootForPhysicalDir(resolvedBaseDir, targetDir)
    return watcherManager.withSuppressedRoots([rootId], async () => {
      return createGroup({
        name: cleanName,
        parentId: null,
        color: data.color,
        sourceRootId: rootId,
        linkedDirPath: targetDir,
        groupKind: 'custom_physical'
      })
    })
  }

  return createGroup({
    name: data.name,
    parentId: null,
    color: data.color,
    groupKind: 'virtual'
  })
}

/**
 * Update a group (rename / recolor / reparent).
 * Renames the physical folder on disk when this group syncs to disk (never the mounted root itself).
 */
export async function updateGroupWithDiskSync(
  id: number,
  patch: { name?: string; parentId?: number | null; color?: string; sortOrder?: number }
): Promise<GroupFlat> {
  let existing = getGroupById(id)
  if (!existing) throw new Error(`Group ${id} not found`)

  // Handle physical reparent/detach BEFORE rename so simultaneous parentId + name edits never desync DB and disk
  if (
    patch.parentId !== undefined &&
    patch.parentId !== existing.parentId &&
    shouldGroupSyncToDisk(existing) &&
    isManagedSubfolder(existing.linkedDirPath!, existing.sourceRootId!)
  ) {
    await reorderGroupWithDiskSync(id, patch.parentId, [])
    existing = getGroupById(id)
    if (!existing) throw new Error(`Group ${id} not found`)
  }

  if (
    shouldGroupSyncToDisk(existing) &&
    patch.name !== undefined &&
    patch.name.trim() !== existing.name &&
    isManagedSubfolder(existing.linkedDirPath!, existing.sourceRootId!)
  ) {
    const cleanName = validateFolderName(patch.name)
    const oldDir = path.resolve(existing.linkedDirPath!)
    const newDir = path.join(path.dirname(oldDir), cleanName)
    const caseOnlyRename = isSamePath(oldDir, newDir)

    if (fs.existsSync(oldDir)) {
      if (!caseOnlyRename && fs.existsSync(newDir)) {
        throw new Error(`本地目录已存在同名文件夹「${cleanName}」，无法重命名`)
      }
      await watcherManager.withSuppressedRoots([existing.sourceRootId!], async () => {
        await fsp.rename(oldDir, newDir)
        rewritePathsAfterDirMove(oldDir, newDir)
        invalidateMediaProtocolCache()
      })
    }
  }

  return updateGroup(id, patch)
}

/**
 * Reorder or reparent a group via drag-and-drop.
 */
export async function reorderGroupWithDiskSync(
  id: number,
  targetParentId: number | null,
  orderedSiblingIds: number[]
): Promise<void> {
  const existing = getGroupById(id)
  if (!existing) return

  if (
    shouldGroupSyncToDisk(existing) &&
    existing.parentId !== targetParentId &&
    isManagedSubfolder(existing.linkedDirPath!, existing.sourceRootId!)
  ) {
    const oldDir = path.resolve(existing.linkedDirPath!)
    if (targetParentId != null) {
      const targetParent = getGroupById(targetParentId)
      if (shouldGroupSyncToDisk(targetParent)) {
        const targetParentDir = path.resolve(targetParent!.linkedDirPath!)
        const folderName = path.basename(oldDir)
        const newDir = path.join(targetParentDir, folderName)

        if (isSamePath(oldDir, targetParentDir) || isStrictlyInsideDir(targetParentDir, oldDir)) {
          throw new Error('不能将文件夹移动到自身或其子文件夹内部')
        }
        if (!isSamePath(oldDir, newDir) && fs.existsSync(oldDir)) {
          if (fs.existsSync(newDir)) {
            throw new Error(`目标文件夹下已存在同名子目录「${folderName}」`)
          }
          await watcherManager.withSuppressedRoots(
            [existing.sourceRootId!, targetParent!.sourceRootId!],
            async () => {
              await fsp.mkdir(targetParentDir, { recursive: true })
              await movePathSafe(oldDir, newDir)
              rewritePathsAfterDirMove(oldDir, newDir, targetParent!.sourceRootId!)
              invalidateMediaProtocolCache()
            }
          )
        }
      } else {
        detachGroupLinksForSubtree(id)
      }
    } else if (existing.groupKind === 'custom_physical') {
      // Promoted custom_physical subgroup to top-level: move into base dir if inside a parent subfolder
      const root = getSourceRootById(existing.sourceRootId!)
      if (root) {
        const folderName = path.basename(oldDir)
        const newDir = path.join(path.resolve(root.path), folderName)
        if (!isSamePath(oldDir, newDir) && fs.existsSync(oldDir)) {
          if (fs.existsSync(newDir)) {
            throw new Error(`根目录「${root.path}」下已存在同名文件夹「${folderName}」`)
          }
          await watcherManager.withSuppressedRoots([existing.sourceRootId!], async () => {
            await movePathSafe(oldDir, newDir)
            rewritePathsAfterDirMove(oldDir, newDir, existing.sourceRootId!)
            invalidateMediaProtocolCache()
          })
        }
      }
    } else {
      detachGroupLinksForSubtree(id)
    }
  }

  reorderGroup(id, targetParentId, orderedSiblingIds)
}

/**
 * Delete a group. When disk sync applies and this is a managed subfolder (never the mounted root),
 * safely moves the physical folder to Windows System Recycle Bin.
 */
export async function deleteGroupWithDiskSync(
  id: number,
  cleanupThumbsForAssetIds: (ids: number[]) => Promise<number>
): Promise<{ trashedLocalDir: boolean }> {
  const existing = getGroupById(id)
  let trashedLocalDir = false

  if (shouldGroupSyncToDisk(existing) && isManagedSubfolder(existing!.linkedDirPath!, existing!.sourceRootId!)) {
    const dirToTrash = path.resolve(existing!.linkedDirPath!)
    await watcherManager.withSuppressedRoots([existing!.sourceRootId!], async () => {
      const affectedAssetIds = getAssetIdsUnderDir(dirToTrash)
      if (fs.existsSync(dirToTrash)) {
        await shell.trashItem(dirToTrash)
        trashedLocalDir = true
      }
      if (affectedAssetIds.length > 0) {
        await cleanupThumbsForAssetIds(affectedAssetIds)
        deleteAssetsByIds(affectedAssetIds)
        invalidateMediaProtocolCache()
      }
    })
  }

  deleteGroup(id)
  return { trashedLocalDir }
}

/**
 * Assign / move / copy assets to group(s), supporting both virtual groups and physical/synced folder groups.
 */
export async function assignAssetsToGroupsWithDiskSync(
  assetIds: number[],
  groupIds: number[],
  opts?: { mode?: 'move' | 'copy'; sourceGroupId?: number | null }
): Promise<void> {
  if (assetIds.length === 0 || groupIds.length === 0) return
  const mode = opts?.mode ?? 'copy'
  const sourceGroupId = opts?.sourceGroupId ?? null

  if (groupIds.length === 1) {
    const targetGroup = getGroupById(groupIds[0])
    if (targetGroup && shouldGroupSyncToDisk(targetGroup)) {
      const targetDir = path.resolve(targetGroup.linkedDirPath!)
      await fsp.mkdir(targetDir, { recursive: true })
      const suppressedRoots = new Set<number>([targetGroup.sourceRootId!])
      watcherManager.beginSuppress(targetGroup.sourceRootId!)
      const virtualFallbackIds: number[] = []
      let anyDiskChange = false

      try {
        for (const aid of assetIds) {
          const asset = getAssetById(aid)
          if (!asset || asset.status !== 'active' || !fs.existsSync(asset.filePath)) {
            virtualFallbackIds.push(aid)
            continue
          }

          const curDir = path.dirname(path.resolve(asset.filePath))
          const alreadyInTargetDir = isSamePath(curDir, targetDir)

          if (mode === 'copy') {
            if (alreadyInTargetDir) {
              assignAssetsToGroups([aid], [targetGroup.id])
              continue
            }
            // For structured groups from another unrelated drive when copying via right-click, keep virtual unless custom_physical or explicit drag copy
            if (targetGroup.groupKind === 'custom_physical' || asset.rootId === targetGroup.sourceRootId) {
              const destPath = makeUniqueFilePath(targetDir, asset.fileName)
              await fsp.copyFile(asset.filePath, destPath)
              const srcStat = await fsp.stat(asset.filePath).catch(() => null)
              if (srcStat) {
                await fsp.utimes(destPath, srcStat.atime, srcStat.mtime).catch(() => undefined)
              }
              await indexScanner.indexSingleFile(targetGroup.sourceRootId!, destPath, undefined, {
                allowRelink: false
              })
              const newId = findAssetIdByPath(destPath)
              if (newId != null) {
                if (asset.note && asset.note.trim()) updateAssetNote(newId, asset.note)
                if (asset.isFavorite) setAssetsFavorite([newId], true)
                assignAssetsToGroups([newId], [targetGroup.id])
              }
              anyDiskChange = true
              continue
            }
            virtualFallbackIds.push(aid)
            continue
          }

          // mode === 'move'
          if (!alreadyInTargetDir && (targetGroup.groupKind === 'custom_physical' || asset.rootId === targetGroup.sourceRootId)) {
            const destPath = makeUniqueFilePath(targetDir, asset.fileName)
            if (!suppressedRoots.has(asset.rootId)) {
              suppressedRoots.add(asset.rootId)
              watcherManager.beginSuppress(asset.rootId)
            }
            await movePathSafe(asset.filePath, destPath)
            rewriteAssetPathAfterMove(aid, destPath, path.basename(destPath), targetGroup.sourceRootId!, targetGroup.id)
            if (sourceGroupId != null && sourceGroupId !== targetGroup.id) {
              moveAssetGroupMembership([aid], targetGroup.id, [sourceGroupId])
            }
            anyDiskChange = true
            continue
          }

          // Already in target dir or unrelated source root fallback
          virtualFallbackIds.push(aid)
        }
      } finally {
        for (const rid of suppressedRoots) {
          watcherManager.endSuppress(rid, 2200)
        }
      }

      if (anyDiskChange) {
        invalidateMediaProtocolCache()
      }
      if (virtualFallbackIds.length > 0) {
        if (mode === 'move') {
          moveAssetGroupMembership(
            virtualFallbackIds,
            targetGroup.id,
            sourceGroupId != null && sourceGroupId !== targetGroup.id ? [sourceGroupId] : 'all_others'
          )
        } else {
          assignAssetsToGroups(virtualFallbackIds, groupIds)
        }
      }
      return
    }

    // Virtual target group
    if (mode === 'move') {
      const targetId = groupIds[0]
      moveAssetGroupMembership(
        assetIds,
        targetId,
        sourceGroupId != null && sourceGroupId !== targetId ? [sourceGroupId] : 'all_others'
      )
      return
    }
  }

  assignAssetsToGroups(assetIds, groupIds)
}

/**
 * Converts an existing virtual custom group (and all its descendant subgroups) into real local folders.
 */
export async function convertVirtualGroupToPhysical(opts: {
  groupId: number
  baseDir: string
  fileAction: 'copy' | 'move'
}): Promise<ConvertGroupToPhysicalResult> {
  const rootGroup = getGroupById(opts.groupId)
  if (!rootGroup) {
    return { ok: false, rootDir: '', foldersCreated: 0, filesProcessed: 0, error: '未找到目标自定义分组' }
  }
  if (rootGroup.groupKind === 'structured') {
    return {
      ok: false,
      rootDir: '',
      foldersCreated: 0,
      filesProcessed: 0,
      error: '该分组已绑定本地文件夹，无需重复转换'
    }
  }
  if (!opts.baseDir || !opts.baseDir.trim()) {
    return { ok: false, rootDir: '', foldersCreated: 0, filesProcessed: 0, error: '请先选择本地存放目录' }
  }

  const { resolvedBaseDir } = resolveCustomPhysicalBaseDir(opts.baseDir)
  const cleanRootName = validateFolderName(rootGroup.name)
  const rootTargetDir = path.join(resolvedBaseDir, cleanRootName)
  await fsp.mkdir(rootTargetDir, { recursive: true })

  const rootId = ensureSourceRootForPhysicalDir(resolvedBaseDir, rootTargetDir)
  const suppressedRoots = new Set<number>([rootId])
  watcherManager.beginSuppress(rootId)

  let foldersCreated = 0
  let filesProcessed = 0

  try {
    const walkAndMaterialize = async (group: GroupFlat, targetDir: string): Promise<void> => {
      const dirExisted = fs.existsSync(targetDir)
      await fsp.mkdir(targetDir, { recursive: true })
      if (!dirExisted) foldersCreated++

      updateGroupLinkAndKind(group.id, rootId, targetDir, 'custom_physical')

      const directAssets = getAssetsDirectlyInGroup(group.id)
      for (const asset of directAssets) {
        if (!fs.existsSync(asset.filePath)) continue
        const curDir = path.dirname(path.resolve(asset.filePath))
        if (isSamePath(curDir, targetDir)) continue

        const destPath = makeUniqueFilePath(targetDir, asset.fileName)
        if (opts.fileAction === 'move') {
          if (!suppressedRoots.has(asset.rootId)) {
            suppressedRoots.add(asset.rootId)
            watcherManager.beginSuppress(asset.rootId)
          }
          await movePathSafe(asset.filePath, destPath)
          const db = getDb()
          db.prepare('UPDATE assets SET file_path = ?, file_name = ?, root_id = ? WHERE id = ?').run(
            path.resolve(destPath),
            path.basename(destPath),
            rootId,
            asset.id
          )
          filesProcessed++
        } else {
          await fsp.copyFile(asset.filePath, destPath)
          const srcStat = await fsp.stat(asset.filePath).catch(() => null)
          if (srcStat) {
            await fsp.utimes(destPath, srcStat.atime, srcStat.mtime).catch(() => undefined)
          }
          await indexScanner.indexSingleFile(rootId, destPath, undefined, { allowRelink: false })
          const newId = findAssetIdByPath(destPath)
          if (newId != null) {
            if (asset.note && asset.note.trim()) updateAssetNote(newId, asset.note)
            if (asset.isFavorite) setAssetsFavorite([newId], true)
            replaceGroupAssetEdge(group.id, asset.id, newId)
          }
          filesProcessed++
        }
      }

      const children = getChildGroupsByParentId(group.id)
      for (const child of children) {
        const childName = validateFolderName(child.name)
        await walkAndMaterialize(child, path.join(targetDir, childName))
      }
    }

    await walkAndMaterialize(rootGroup, rootTargetDir)
    invalidateMediaProtocolCache()
  } finally {
    for (const rid of suppressedRoots) {
      watcherManager.endSuppress(rid, 3000)
    }
  }

  return {
    ok: true,
    rootDir: rootTargetDir,
    foldersCreated: Math.max(1, foldersCreated),
    filesProcessed
  }
}
