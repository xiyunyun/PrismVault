import crypto from 'crypto'
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { getDb } from '../db'
import { getAssetById } from '../db/repositories'
import { watcherManager } from './watcher'
import { getMimeType, normalizeExt } from '@shared/mediaTypes'
import type { BatchRenameItem, BatchRenameResult } from '@shared/types'

const INVALID_WIN_CHARS = /[<>:"/\\|?*\x00-\x1f]/
const RESERVED_WIN_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i

function validateFileName(rawName: string): string | null {
  const name = rawName.trim()
  if (!name) return '文件名不能为空'
  if (name === '.' || name === '..') return '文件名不合法'
  if (INVALID_WIN_CHARS.test(name)) return '文件名不能包含 < > : " / \\ | ? * 等特殊字符'
  if (/[.\s]$/.test(name)) return '文件名不能以空格或句点结尾'
  if (RESERVED_WIN_NAMES.test(name)) return '不能使用 Windows 系统保留名称'
  if (name.length > 240) return '文件名过长'
  return null
}

export async function batchRenameAssets(items: BatchRenameItem[]): Promise<BatchRenameResult> {
  const result: BatchRenameResult = { renamed: 0, skipped: 0, failed: [] }
  if (!Array.isArray(items) || items.length === 0) return result

  interface PlannedRename {
    assetId: number
    rootId: number
    oldPath: string
    oldFileName: string
    newPath: string
    newFileName: string
    ext: string
    mimeType: string
    oldLower: string
    newLower: string
  }

  const planned: PlannedRename[] = []
  const seenAssetIds = new Set<number>()
  const sourcePathsLower = new Set<string>()
  const targetPathsLower = new Map<string, number>()

  for (const item of items) {
    if (!item || !Number.isFinite(item.assetId) || seenAssetIds.has(item.assetId)) continue
    seenAssetIds.add(item.assetId)

    const asset = getAssetById(item.assetId)
    if (!asset) {
      result.failed.push({ assetId: item.assetId, fileName: item.newFileName || `#${item.assetId}`, error: '素材记录不存在' })
      continue
    }

    const newFileName = String(item.newFileName ?? '').trim()
    const validationErr = validateFileName(newFileName)
    if (validationErr) {
      result.failed.push({ assetId: asset.id, fileName: asset.fileName, error: validationErr })
      continue
    }

    if (newFileName === asset.fileName) {
      result.skipped++
      continue
    }

    if (!fs.existsSync(asset.filePath)) {
      result.failed.push({ assetId: asset.id, fileName: asset.fileName, error: '原文件已离线或不存在' })
      continue
    }

    const dir = path.dirname(asset.filePath)
    const newPath = path.join(dir, newFileName)
    const oldLower = path.resolve(asset.filePath).toLowerCase()
    const newLower = path.resolve(newPath).toLowerCase()

    if (targetPathsLower.has(newLower)) {
      result.failed.push({ assetId: asset.id, fileName: asset.fileName, error: `与批内其他文件重名：${newFileName}` })
      continue
    }
    targetPathsLower.set(newLower, asset.id)
    sourcePathsLower.add(oldLower)

    const ext = normalizeExt(path.extname(newFileName))
    planned.push({
      assetId: asset.id,
      rootId: asset.rootId,
      oldPath: asset.filePath,
      oldFileName: asset.fileName,
      newPath,
      newFileName,
      ext: ext === '.' ? '' : ext,
      mimeType: ext === '.' ? 'application/octet-stream' : getMimeType(ext),
      oldLower,
      newLower
    })
  }

  if (planned.length === 0) return result

  // Reject collisions against existing unrelated files on disk
  const executable: PlannedRename[] = []
  for (const p of planned) {
    if (p.oldLower !== p.newLower && !sourcePathsLower.has(p.newLower) && fs.existsSync(p.newPath)) {
      result.failed.push({ assetId: p.assetId, fileName: p.oldFileName, error: `目标文件名已存在：${p.newFileName}` })
      continue
    }
    executable.push(p)
  }

  if (executable.length === 0) return result

  const rootIds = Array.from(new Set(executable.map((p) => p.rootId)))
  const activeSourceSet = new Set(executable.map((p) => p.oldLower))

  await watcherManager.withSuppressedRoots(rootIds, async () => {
    const succeeded: PlannedRename[] = []
    const twoPhase: Array<PlannedRename & { tempPath: string }> = []
    const direct: PlannedRename[] = []

    for (const p of executable) {
      if (p.oldLower === p.newLower || activeSourceSet.has(p.newLower)) {
        const rand = crypto.randomBytes(4).toString('hex')
        const tempName = `.pv_tmp_ren_${p.assetId}_${rand}${p.ext}`
        twoPhase.push({ ...p, tempPath: path.join(path.dirname(p.oldPath), tempName) })
      } else {
        direct.push(p)
      }
    }

    // Phase 1: move colliding / case-only renames to temp names first
    const movedToTemp: Array<PlannedRename & { tempPath: string }> = []
    for (const p of twoPhase) {
      try {
        await fsp.rename(p.oldPath, p.tempPath)
        movedToTemp.push(p)
      } catch (err) {
        result.failed.push({
          assetId: p.assetId,
          fileName: p.oldFileName,
          error: err instanceof Error ? err.message : '重命名失败'
        })
      }
    }

    // Direct non-colliding renames
    for (const p of direct) {
      try {
        await fsp.rename(p.oldPath, p.newPath)
        succeeded.push(p)
      } catch (err) {
        result.failed.push({
          assetId: p.assetId,
          fileName: p.oldFileName,
          error: err instanceof Error ? err.message : '重命名失败'
        })
      }
    }

    // Phase 2: finalize temp names to targets (with rollback on error)
    for (const p of movedToTemp) {
      try {
        await fsp.rename(p.tempPath, p.newPath)
        succeeded.push(p)
      } catch (err) {
        await fsp.rename(p.tempPath, p.oldPath).catch(() => undefined)
        result.failed.push({
          assetId: p.assetId,
          fileName: p.oldFileName,
          error: err instanceof Error ? err.message : '重命名失败'
        })
      }
    }

    if (succeeded.length > 0) {
      const db = getDb()
      const stmt = db.prepare(`
        UPDATE assets
        SET file_path = ?, file_name = ?, ext = ?, mime_type = ?
        WHERE id = ?
      `)
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const p of succeeded) {
          stmt.run(p.newPath, p.newFileName, p.ext, p.mimeType, p.assetId)
        }
        db.exec('COMMIT')
        result.renamed = succeeded.length
      } catch (err) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw err
      }
    }
  })

  return result
}
