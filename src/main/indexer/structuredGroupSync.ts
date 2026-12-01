import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { shell } from 'electron'
import {
  assignAssetsToGroups,
  createGroup,
  deleteAssetsByIds,
  deleteGroup,
  detachGroupLinksForSubtree,
  getAllSettings,
  getAssetById,
  getAssetIdsUnderDir,
  getGroupById,
  getSourceRootById,
  reorderGroup,
  rewriteAssetPathAfterMove,
  rewritePathsAfterDirMove,
  updateGroup
} from '../db/repositories'
import { invalidateMediaProtocolCache } from '../protocol'
import { watcherManager } from './watcher'
import type { GroupFlat } from '@shared/types'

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

function isManagedSubfolder(linkedDirPath: string, sourceRootId: number): boolean {
  const root = getSourceRootById(sourceRootId)
  if (!root) return false
  return isStrictlyInsideDir(linkedDirPath, root.path)
}

function isSyncEnabled(): boolean {
  return Boolean(getAllSettings().syncStructuredGroupsToDisk)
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

/**
 * Create a group. When disk sync is enabled AND parentId belongs to a structured folder-linked group,
 * also creates the corresponding subfolder on disk and binds the new group to it.
 */
export async function createGroupWithDiskSync(data: {
  name: string
  parentId?: number | null
  color?: string
}): Promise<GroupFlat> {
  if (isSyncEnabled() && data.parentId != null) {
    const parent = getGroupById(data.parentId)
    if (parent?.sourceRootId != null && parent.linkedDirPath) {
      const root = getSourceRootById(parent.sourceRootId)
      if (root && (isSamePath(parent.linkedDirPath, root.path) || isStrictlyInsideDir(parent.linkedDirPath, root.path))) {
        const cleanName = validateFolderName(data.name)
        const targetDir = path.join(path.resolve(parent.linkedDirPath), cleanName)
        watcherManager.suppressRoot(parent.sourceRootId)
        await fsp.mkdir(targetDir, { recursive: true })
        return createGroup({
          name: cleanName,
          parentId: data.parentId,
          color: data.color,
          sourceRootId: parent.sourceRootId,
          linkedDirPath: targetDir
        })
      }
    }
  }
  return createGroup(data)
}

/**
 * Update a group (rename / recolor / reparent).
 * When disk sync is enabled AND this is a structured subfolder (never the mounted root itself),
 * renaming the group also renames the physical folder on disk and updates all DB paths atomically.
 */
export async function updateGroupWithDiskSync(
  id: number,
  patch: { name?: string; parentId?: number | null; color?: string; sortOrder?: number }
): Promise<GroupFlat> {
  const existing = getGroupById(id)
  if (!existing) throw new Error(`Group ${id} not found`)

  if (
    isSyncEnabled() &&
    existing.sourceRootId != null &&
    existing.linkedDirPath &&
    patch.name !== undefined &&
    patch.name.trim() !== existing.name
  ) {
    if (isManagedSubfolder(existing.linkedDirPath, existing.sourceRootId)) {
      const cleanName = validateFolderName(patch.name)
      const oldDir = path.resolve(existing.linkedDirPath)
      const newDir = path.join(path.dirname(oldDir), cleanName)
      const caseOnlyRename = isSamePath(oldDir, newDir)

      if (fs.existsSync(oldDir)) {
        if (!caseOnlyRename && fs.existsSync(newDir)) {
          throw new Error(`本地目录已存在同名文件夹「${cleanName}」，无法重命名`)
        }
        watcherManager.suppressRoot(existing.sourceRootId)
        await fsp.rename(oldDir, newDir)
        rewritePathsAfterDirMove(oldDir, newDir)
        invalidateMediaProtocolCache()
      }
    }
  }

  return updateGroup(id, patch)
}

/**
 * Reorder or reparent a group via drag-and-drop.
 * When disk sync is enabled AND a structured subfolder is moved into another structured group,
 * physically moves the folder on disk and updates all descendant group & asset paths atomically.
 * Moving a structured subfolder out to top-level or under a normal virtual group detaches its disk link safely.
 */
export async function reorderGroupWithDiskSync(
  id: number,
  targetParentId: number | null,
  orderedSiblingIds: number[]
): Promise<void> {
  const existing = getGroupById(id)
  if (!existing) return

  if (
    isSyncEnabled() &&
    existing.sourceRootId != null &&
    existing.linkedDirPath &&
    existing.parentId !== targetParentId &&
    isManagedSubfolder(existing.linkedDirPath, existing.sourceRootId)
  ) {
    const oldDir = path.resolve(existing.linkedDirPath)
    if (targetParentId != null) {
      const targetParent = getGroupById(targetParentId)
      if (targetParent?.sourceRootId != null && targetParent.linkedDirPath) {
        const targetParentDir = path.resolve(targetParent.linkedDirPath)
        const folderName = path.basename(oldDir)
        const newDir = path.join(targetParentDir, folderName)

        if (isSamePath(oldDir, targetParentDir) || isStrictlyInsideDir(targetParentDir, oldDir)) {
          throw new Error('不能将文件夹移动到自身或其子文件夹内部')
        }
        if (!isSamePath(oldDir, newDir)) {
          if (fs.existsSync(oldDir)) {
            if (fs.existsSync(newDir)) {
              throw new Error(`目标文件夹下已存在同名子目录「${folderName}」`)
            }
            watcherManager.suppressRoot(existing.sourceRootId)
            watcherManager.suppressRoot(targetParent.sourceRootId)
            await fsp.mkdir(targetParentDir, { recursive: true })
            await movePathSafe(oldDir, newDir)
            rewritePathsAfterDirMove(oldDir, newDir, targetParent.sourceRootId)
            invalidateMediaProtocolCache()
          }
        }
      } else {
        // Moved into a normal non-structured group -> safely detach disk link without moving files
        detachGroupLinksForSubtree(id)
      }
    } else {
      // Promoted to top-level -> safely detach disk link without moving files
      detachGroupLinksForSubtree(id)
    }
  }

  reorderGroup(id, targetParentId, orderedSiblingIds)
}

/**
 * Delete a group. When disk sync is enabled AND this is a structured subfolder (NEVER the mounted source root),
 * safely moves the physical folder to Windows System Recycle Bin via shell.trashItem and removes its asset rows.
 */
export async function deleteGroupWithDiskSync(
  id: number,
  cleanupThumbsForAssetIds: (ids: number[]) => Promise<number>
): Promise<{ trashedLocalDir: boolean }> {
  const existing = getGroupById(id)
  let trashedLocalDir = false

  if (
    isSyncEnabled() &&
    existing?.sourceRootId != null &&
    existing.linkedDirPath &&
    isManagedSubfolder(existing.linkedDirPath, existing.sourceRootId)
  ) {
    const dirToTrash = path.resolve(existing.linkedDirPath)
    watcherManager.suppressRoot(existing.sourceRootId)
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
  }

  deleteGroup(id)
  return { trashedLocalDir }
}

/**
 * Assign assets to group(s). When disk sync is enabled AND assigning to a single structured group,
 * physically moves assets belonging to the same source root into that group's linked folder and updates DB paths.
 */
export async function assignAssetsToGroupsWithDiskSync(assetIds: number[], groupIds: number[]): Promise<void> {
  if (assetIds.length === 0 || groupIds.length === 0) return

  if (isSyncEnabled() && groupIds.length === 1) {
    const targetGroup = getGroupById(groupIds[0])
    if (targetGroup?.sourceRootId != null && targetGroup.linkedDirPath) {
      const targetDir = path.resolve(targetGroup.linkedDirPath)
      if (fs.existsSync(targetDir)) {
        watcherManager.suppressRoot(targetGroup.sourceRootId)
        const fallbackAssetIds: number[] = []
        let anyMoved = false

        for (const aid of assetIds) {
          const asset = getAssetById(aid)
          if (
            asset &&
            asset.status === 'active' &&
            asset.rootId === targetGroup.sourceRootId &&
            fs.existsSync(asset.filePath)
          ) {
            const curDir = path.dirname(path.resolve(asset.filePath))
            if (!isSamePath(curDir, targetDir)) {
              const destPath = makeUniqueFilePath(targetDir, asset.fileName)
              await movePathSafe(asset.filePath, destPath)
              rewriteAssetPathAfterMove(aid, destPath, path.basename(destPath), targetGroup.sourceRootId, targetGroup.id)
              anyMoved = true
              continue
            }
          }
          fallbackAssetIds.push(aid)
        }

        if (anyMoved) {
          invalidateMediaProtocolCache()
        }
        if (fallbackAssetIds.length > 0) {
          assignAssetsToGroups(fallbackAssetIds, groupIds)
        }
        return
      }
    }
  }

  assignAssetsToGroups(assetIds, groupIds)
}
