import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { getDb, isShuttingDown } from '../db'
import {
  getAllSettings,
  getSourceRootById,
  listSourceRoots,
  updateSourceRoot
} from '../db/repositories'
import { classifyExtension, getMimeType, isCadExt, normalizeExt } from '@shared/mediaTypes'
import type { ScanProgress, SourceRoot } from '@shared/types'
import { computeFingerprint } from './fingerprint'
import { extractAssetMetadata } from './metadata'
import { thumbnailQueue } from './thumbnailer'

type ProgressListener = (progress: ScanProgress) => void
type ChangedListener = () => void

class IndexScanner {
  private isRunning = false
  private pendingScanAll = false
  private pendingRootIds = new Set<number>()
  private progressListeners = new Set<ProgressListener>()
  private changedListeners = new Set<ChangedListener>()
  private lastProgress: ScanProgress = {
    running: false,
    scanned: 0,
    added: 0,
    updated: 0,
    relinked: 0,
    missing: 0
  }

  onProgress(cb: ProgressListener): () => void {
    this.progressListeners.add(cb)
    return () => this.progressListeners.delete(cb)
  }

  onAssetsChanged(cb: ChangedListener): () => void {
    this.changedListeners.add(cb)
    return () => this.changedListeners.delete(cb)
  }

  getProgress(): ScanProgress {
    return this.lastProgress
  }

  private emitProgress(progress: ScanProgress): void {
    this.lastProgress = progress
    for (const cb of this.progressListeners) cb(progress)
  }

  private emitChanged(): void {
    for (const cb of this.changedListeners) cb()
  }

  notifyChanged(): void {
    if (!isShuttingDown()) {
      this.emitChanged()
    }
  }

  private matchesIgnore(name: string, patterns: string[]): boolean {
    const lower = name.toLowerCase()
    for (const raw of patterns) {
      const p = raw.trim().toLowerCase()
      if (!p) continue
      if (p.startsWith('*.')) {
        if (lower.endsWith(p.slice(1))) return true
      } else if (lower === p) {
        return true
      }
    }
    return false
  }

  async scanSource(rootId?: number): Promise<void> {
    if (this.isRunning) {
      if (rootId == null) {
        this.pendingScanAll = true
      } else {
        this.pendingRootIds.add(rootId)
      }
      return
    }
    this.isRunning = true

    if (rootId == null) {
      this.pendingScanAll = true
    } else {
      this.pendingRootIds.add(rootId)
    }

    const progress: ScanProgress = {
      running: true,
      scanned: 0,
      added: 0,
      updated: 0,
      relinked: 0,
      missing: 0
    }
    this.emitProgress({ ...progress })

    let anyChanges = false

    try {
      while (this.pendingScanAll || this.pendingRootIds.size > 0) {
        let roots: SourceRoot[]
        if (this.pendingScanAll) {
          this.pendingScanAll = false
          this.pendingRootIds.clear()
          roots = listSourceRoots()
        } else {
          const queuedIds = Array.from(this.pendingRootIds)
          this.pendingRootIds.clear()
          roots = queuedIds.map((id) => getSourceRootById(id)).filter((r): r is SourceRoot => Boolean(r))
        }

        const settings = getAllSettings()
        for (const root of roots) {
          progress.rootId = root.id
          progress.rootName = root.alias
          this.emitProgress({ ...progress })

          const changed = await this.scanSingleRoot(root, settings.includeOtherFiles, progress)
          if (changed) anyChanges = true
        }
      }
    } finally {
      this.isRunning = false
      progress.running = false
      progress.currentFile = undefined
      this.emitProgress({ ...progress })
      if (anyChanges) this.emitChanged()
    }
  }

  private async scanSingleRoot(
    root: SourceRoot,
    includeOtherFiles: boolean,
    progress: ScanProgress
  ): Promise<boolean> {
    const db = getDb()
    let changed = false

    // If drive or root folder is currently offline (e.g. external USB unplugged), mark its active assets missing
    if (!fs.existsSync(root.path)) {
      const res = db
        .prepare(`UPDATE assets SET status = 'missing' WHERE root_id = ? AND status = 'active'`)
        .run(root.id)
      const count = Number(res.changes)
      if (count > 0) {
        progress.missing += count
        changed = true
      }
      return changed
    }

    // Load existing assets in this root for O(1) incremental diff
    const existingRows = db
      .prepare(
        `SELECT id, file_path, file_size, modified_at, fingerprint, status, thumb_path, media_type, ext, duration, extra_meta
         FROM assets WHERE root_id = ?`
      )
      .all(root.id) as Array<{
      id: number
      file_path: string
      file_size: number
      modified_at: number
      fingerprint: string | null
      status: string
      thumb_path: string | null
      media_type: string
      ext: string
      duration: number | null
      extra_meta: string | null
    }>

    const allRoots = listSourceRoots()
    const currentRootNorm = path.resolve(root.path).toLowerCase()
    const otherRootDirs = new Set<string>()
    const onlineRootIds = new Set<number>([root.id])
    for (const sr of allRoots) {
      const srNorm = path.resolve(sr.path).toLowerCase()
      if (sr.id !== root.id && srNorm !== currentRootNorm) {
        otherRootDirs.add(srNorm)
      }
      if (sr.id === root.id || fs.existsSync(sr.path)) {
        onlineRootIds.add(sr.id)
      }
    }

    // Prevent overlapping source roots from re-scanning files already owned by another source root
    const currentPrefix = currentRootNorm.endsWith(path.sep) ? currentRootNorm : currentRootNorm + path.sep
    let hasOverlappingRoots = false
    for (const srDir of otherRootDirs) {
      const srPrefix = srDir.endsWith(path.sep) ? srDir : srDir + path.sep
      if (srDir.startsWith(currentPrefix) || currentRootNorm.startsWith(srPrefix)) {
        hasOverlappingRoots = true
        break
      }
    }
    const claimedByOtherRoots = hasOverlappingRoots
      ? new Set<string>(
          (
            db
              .prepare(`SELECT LOWER(file_path) AS p FROM assets WHERE root_id != ?`)
              .all(root.id) as Array<{ p: string }>
          ).map((r) => r.p)
        )
      : new Set<string>()

    const byPath = new Map(existingRows.map((r) => [r.file_path.toLowerCase(), r]))
    const seenPaths = new Set<string>()
    const restoredIds: number[] = []
    const modifiedFiles: Array<{
      id: number
      filePath: string
      ext: string
      mediaType: ReturnType<typeof classifyExtension>
      stat: fs.Stats
    }> = []
    const newFiles: Array<{
      filePath: string
      fileName: string
      ext: string
      stat: fs.Stats
    }> = []

    // Walk directory tree recursively
    const walk = async (dir: string): Promise<void> => {
      if (isShuttingDown()) return
      let entries: fs.Dirent[]
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }

      for (const entry of entries) {
        if (isShuttingDown()) return
        if (this.matchesIgnore(entry.name, root.ignorePatterns)) continue
        const fullPath = path.join(dir, entry.name)

        if (entry.isDirectory()) {
          if (otherRootDirs.has(path.resolve(fullPath).toLowerCase())) continue
          await walk(fullPath)
        } else if (entry.isFile()) {
          const ext = normalizeExt(path.extname(entry.name))
          const mediaType = classifyExtension(ext)
          if (mediaType === 'other' && !includeOtherFiles) continue

          let stat: fs.Stats
          try {
            stat = await fsp.stat(fullPath)
          } catch {
            continue
          }

          progress.scanned++
          if (progress.scanned % 25 === 0) {
            progress.currentFile = entry.name
            this.emitProgress({ ...progress })
          }

          const key = fullPath.toLowerCase()
          seenPaths.add(key)

          const existing = byPath.get(key)
          if (existing) {
            const mtimeMs = Math.floor(stat.mtimeMs)
            const size = stat.size
            // Queue restore if previously missing
            if (existing.status === 'missing') {
              restoredIds.push(Number(existing.id))
            }
            // Fast-skip unchanged files
            if (Number(existing.file_size) === size && Math.abs(Number(existing.modified_at) - mtimeMs) <= 1000) {
              if (!existing.thumb_path) {
                const audioConfirmedNoCover =
                  mediaType === 'audio' && Boolean(existing.extra_meta?.includes('"noEmbeddedCover":true'))
                const canEnqueueThumb =
                  mediaType === 'image' ||
                  mediaType === 'video' ||
                  (mediaType === 'audio' && !audioConfirmedNoCover) ||
                  (mediaType === 'model' && isCadExt(ext))
                if (canEnqueueThumb) {
                  thumbnailQueue.enqueue({
                    assetId: Number(existing.id),
                    filePath: fullPath,
                    ext,
                    mediaType,
                    duration: existing.duration
                  })
                }
              }
              continue
            }

            // Queue in-place modified file for concurrent extraction + batched transaction commit
            modifiedFiles.push({
              id: Number(existing.id),
              filePath: fullPath,
              ext,
              mediaType,
              stat
            })
          } else if (!claimedByOtherRoots.has(key)) {
            newFiles.push({ filePath: fullPath, fileName: entry.name, ext, stat })
          }
        }
      }
    }

    await walk(root.path)
    if (isShuttingDown()) return changed

    const SCAN_BATCH_SIZE = 40
    const SCAN_CONCURRENCY = 4

    // Step 0a: Batch-restore previously missing files that reappeared on disk
    if (restoredIds.length > 0) {
      const restoreStmt = db.prepare(`UPDATE assets SET status = 'active' WHERE id = ?`)
      db.exec('BEGIN')
      try {
        for (const id of restoredIds) restoreStmt.run(id)
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
      changed = true
    }

    // Step 0b: Batch-update modified files with 4x concurrency + single SQLite transaction per 40 items
    if (modifiedFiles.length > 0) {
      const updateStmt = db.prepare(
        `UPDATE assets
         SET file_size = ?, created_at = ?, modified_at = ?, fingerprint = ?,
             width = ?, height = ?, duration = ?, extra_meta = ?, text_snippet = ?,
             thumb_path = NULL, indexed_at = ?
         WHERE id = ?`
      )
      for (let batchStart = 0; batchStart < modifiedFiles.length; batchStart += SCAN_BATCH_SIZE) {
        if (isShuttingDown()) return changed
        const slice = modifiedFiles.slice(batchStart, batchStart + SCAN_BATCH_SIZE)
        const prepared: Array<{
          item: (typeof modifiedFiles)[number]
          fp: string | null
          meta: Awaited<ReturnType<typeof extractAssetMetadata>>
        }> = new Array(slice.length)
        let cursor = 0
        const workers = Array.from({ length: Math.min(SCAN_CONCURRENCY, slice.length) }, async () => {
          while (true) {
            const idx = cursor++
            if (idx >= slice.length) break
            const item = slice[idx]
            const fp = await computeFingerprint(item.filePath, item.stat.size)
            const meta = await extractAssetMetadata(item.filePath, item.ext, item.mediaType)
            prepared[idx] = { item, fp, meta }
          }
        })
        await Promise.all(workers)
        if (isShuttingDown()) return changed

        const modNow = Date.now()
        db.exec('BEGIN')
        try {
          for (const p of prepared) {
            if (!p) continue
            updateStmt.run(
              p.item.stat.size,
              Math.floor(p.item.stat.birthtimeMs || p.item.stat.ctimeMs),
              Math.floor(p.item.stat.mtimeMs),
              p.fp,
              p.meta.width,
              p.meta.height,
              p.meta.duration,
              p.meta.extraMeta ? JSON.stringify(p.meta.extraMeta) : null,
              p.meta.textSnippet,
              modNow,
              p.item.id
            )
            progress.updated++
            changed = true
          }
          db.exec('COMMIT')
        } catch (err) {
          db.exec('ROLLBACK')
          throw err
        }

        for (const p of prepared) {
          if (!p) continue
          thumbnailQueue.enqueue({
            assetId: p.item.id,
            filePath: p.item.filePath,
            ext: p.item.ext,
            mediaType: p.item.mediaType,
            duration: p.meta.duration
          })
        }
      }
    }

    // Step 1: Identify assets in this root that were not seen on disk
    const disappearedIds: number[] = []
    for (const row of existingRows) {
      if (!includeOtherFiles && row.media_type === 'other') continue
      if (row.status === 'active' && !seenPaths.has(row.file_path.toLowerCase())) {
        disappearedIds.push(Number(row.id))
      }
    }

    if (disappearedIds.length > 0) {
      const markStmt = db.prepare(`UPDATE assets SET status = 'missing' WHERE id = ?`)
      db.exec('BEGIN')
      try {
        for (const id of disappearedIds) markStmt.run(id)
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
      changed = true
    }

    const disappearedSet = new Set<number>(disappearedIds)
    let localRelinkedInThisRoot = 0

    // Step 2: Build lookup of missing assets ONLY from currently online roots (never steal records from unplugged external drives!)
    // Prioritize same-root missing records first so in-root moves/renames always match before cross-drive moves.
    const missingCandidates = db
      .prepare(`SELECT id, root_id, fingerprint, file_size FROM assets WHERE status = 'missing' AND fingerprint IS NOT NULL`)
      .all() as Array<{ id: number; root_id: number; fingerprint: string; file_size: number }>

    const sameRootByFp = new Map<string, number[]>()
    const otherOnlineByFp = new Map<string, number[]>()
    for (const m of missingCandidates) {
      const mRootId = Number(m.root_id)
      if (!onlineRootIds.has(mRootId)) continue
      const targetMap = mRootId === root.id ? sameRootByFp : otherOnlineByFp
      const list = targetMap.get(m.fingerprint) ?? []
      list.push(Number(m.id))
      targetMap.set(m.fingerprint, list)
    }

    const missingByFp = new Map<string, number[]>()
    for (const [fp, list] of sameRootByFp.entries()) {
      missingByFp.set(fp, list)
    }
    for (const [fp, list] of otherOnlineByFp.entries()) {
      const cur = missingByFp.get(fp)
      if (cur) cur.push(...list)
      else missingByFp.set(fp, list)
    }

    // Step 3: Process new files with bounded concurrency (4x) + batched SQLite transactions
    const now = Date.now()
    let lastEmitAt = 0

    const relinkStmt = db.prepare(
      `UPDATE assets
       SET root_id = ?, file_path = ?, file_name = ?, ext = ?, media_type = ?, mime_type = ?,
           file_size = ?, created_at = ?, modified_at = ?, status = 'active', indexed_at = ?
       WHERE id = ?`
    )
    const insertStmt = db.prepare(
      `INSERT INTO assets (
        root_id, file_path, file_name, ext, media_type, mime_type,
        file_size, created_at, modified_at, fingerprint,
        width, height, duration, extra_meta, note, thumb_path, text_snippet, status, indexed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', NULL, ?, 'active', ?)`
    )

    for (let batchStart = 0; batchStart < newFiles.length; batchStart += SCAN_BATCH_SIZE) {
      const slice = newFiles.slice(batchStart, batchStart + SCAN_BATCH_SIZE)

      type PreparedNewFile = {
        item: (typeof newFiles)[number]
        mediaType: ReturnType<typeof classifyExtension>
        mimeType: string
        fp: string | null
        relinkId?: number
        meta: Awaited<ReturnType<typeof extractAssetMetadata>> | null
      }

      const prepared: PreparedNewFile[] = new Array(slice.length)
      let cursor = 0

      // Pre-compute fingerprints concurrently (relink candidates skip full metadata re-extraction!)
      const workers = Array.from({ length: Math.min(SCAN_CONCURRENCY, slice.length) }, async () => {
        while (true) {
          const idx = cursor++
          if (idx >= slice.length) break
          const item = slice[idx]
          const size = item.stat.size
          const mediaType = classifyExtension(item.ext)
          const mimeType = getMimeType(item.ext)
          const fp = await computeFingerprint(item.filePath, size)

          // Reserve relink match synchronously on single-threaded JS event loop
          const candidateList = fp ? missingByFp.get(fp) : undefined
          const relinkId = candidateList && candidateList.length > 0 ? candidateList.shift() : undefined

          const meta =
            relinkId == null ? await extractAssetMetadata(item.filePath, item.ext, mediaType) : null

          prepared[idx] = { item, mediaType, mimeType, fp, relinkId, meta }
        }
      })
      await Promise.all(workers)

      const pendingThumbJobs: Array<{
        assetId: number
        filePath: string
        ext: string
        mediaType: ReturnType<typeof classifyExtension>
        duration: number | null
      }> = []

      // Commit the whole batch inside ONE SQLite transaction (10-50x faster than per-row autocommit)
      db.exec('BEGIN')
      try {
        for (const p of prepared) {
          if (!p) continue
          const { item, mediaType, mimeType, fp, relinkId, meta } = p
          const size = item.stat.size
          const mtimeMs = Math.floor(item.stat.mtimeMs)
          const ctimeMs = Math.floor(item.stat.birthtimeMs || item.stat.ctimeMs)

          if (relinkId != null) {
            relinkStmt.run(
              root.id,
              item.filePath,
              item.fileName,
              item.ext,
              mediaType,
              mimeType,
              size,
              ctimeMs,
              mtimeMs,
              now,
              relinkId
            )
            progress.relinked++
            if (disappearedSet.has(relinkId)) {
              localRelinkedInThisRoot++
            }
            changed = true
            continue
          }

          try {
            const res = insertStmt.run(
              root.id,
              item.filePath,
              item.fileName,
              item.ext,
              mediaType,
              mimeType,
              size,
              ctimeMs,
              mtimeMs,
              fp,
              meta?.width ?? null,
              meta?.height ?? null,
              meta?.duration ?? null,
              meta?.extraMeta ? JSON.stringify(meta.extraMeta) : null,
              meta?.textSnippet ?? null,
              now
            )
            const newId = Number(res.lastInsertRowid)
            progress.added++
            changed = true
            pendingThumbJobs.push({
              assetId: newId,
              filePath: item.filePath,
              ext: item.ext,
              mediaType,
              duration: meta?.duration ?? null
            })
          } catch {
            // Ignore unique path race condition
          }
        }
        db.exec('COMMIT')
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }

      for (const job of pendingThumbJobs) {
        thumbnailQueue.enqueue(job)
      }

      const tNow = Date.now()
      if (tNow - lastEmitAt >= 80 || batchStart + SCAN_BATCH_SIZE >= newFiles.length) {
        lastEmitAt = tNow
        const lastItem = slice[slice.length - 1]
        if (lastItem) progress.currentFile = lastItem.fileName
        this.emitProgress({ ...progress })
      }
    }

    // Count remaining newly missing in THIS root only
    const stillMissing = Math.max(0, disappearedIds.length - localRelinkedInThisRoot)
    if (stillMissing > 0) {
      progress.missing += stillMissing
    }

    updateSourceRoot(root.id, { lastScannedAt: Date.now() })
    return changed
  }

  /**
   * Single-file upsert triggered by real-time file watcher or explicit import/conversion.
   */
  async indexSingleFile(
    rootId: number,
    filePath: string,
    precomputedFingerprint?: string | null,
    opts?: { allowRelink?: boolean; silentChanged?: boolean }
  ): Promise<boolean> {
    if (isShuttingDown()) return false
    const root = getSourceRootById(rootId)
    if (!root) return false
    const fileName = path.basename(filePath)
    if (this.matchesIgnore(fileName, root.ignorePatterns)) return false

    const ext = normalizeExt(path.extname(fileName))
    const mediaType = classifyExtension(ext)
    const settings = getAllSettings()
    if (mediaType === 'other' && !settings.includeOtherFiles) return false

    let stat: fs.Stats
    try {
      stat = await fsp.stat(filePath)
      if (!stat.isFile()) return false
    } catch {
      return false
    }

    const size = stat.size
    const mtimeMs = Math.floor(stat.mtimeMs)
    const ctimeMs = Math.floor(stat.birthtimeMs || stat.ctimeMs)
    const fp = precomputedFingerprint !== undefined ? precomputedFingerprint : await computeFingerprint(filePath, size)
    const meta = await extractAssetMetadata(filePath, ext, mediaType)
    if (isShuttingDown()) return false

    const db = getDb()
    const existing =
      (db.prepare('SELECT id, file_size, modified_at FROM assets WHERE file_path = ?').get(filePath) as
        | { id: number; file_size: number; modified_at: number }
        | undefined) ??
      (process.platform === 'win32'
        ? (db
            .prepare('SELECT id, file_size, modified_at FROM assets WHERE LOWER(file_path) = LOWER(?) LIMIT 1')
            .get(filePath) as { id: number; file_size: number; modified_at: number } | undefined)
        : undefined)

    const mimeType = getMimeType(ext)
    const now = Date.now()
    const allowRelink = opts?.allowRelink !== false
    const silentChanged = Boolean(opts?.silentChanged)

    if (existing) {
      db.prepare(
        `UPDATE assets
         SET file_size = ?, modified_at = ?, fingerprint = ?, width = ?, height = ?, duration = ?,
             extra_meta = ?, text_snippet = ?, thumb_path = NULL, status = 'active', indexed_at = ?
         WHERE id = ?`
      ).run(
        size,
        mtimeMs,
        fp,
        meta.width,
        meta.height,
        meta.duration,
        meta.extraMeta ? JSON.stringify(meta.extraMeta) : null,
        meta.textSnippet,
        now,
        existing.id
      )
      thumbnailQueue.enqueue({ assetId: Number(existing.id), filePath, ext, mediaType, duration: meta.duration })
      if (!silentChanged) this.emitChanged()
      return true
    }

    // Check if matches a missing asset (rename/move inside watched dir)
    if (allowRelink && fp) {
      const missingRow = db
        .prepare(`SELECT id FROM assets WHERE status = 'missing' AND fingerprint = ? LIMIT 1`)
        .get(fp) as { id: number } | undefined
      if (missingRow) {
        db.prepare(
          `UPDATE assets
           SET root_id = ?, file_path = ?, file_name = ?, ext = ?, media_type = ?, mime_type = ?,
               file_size = ?, created_at = ?, modified_at = ?, status = 'active', indexed_at = ?
           WHERE id = ?`
        ).run(rootId, filePath, fileName, ext, mediaType, mimeType, size, ctimeMs, mtimeMs, now, missingRow.id)
        if (!silentChanged) this.emitChanged()
        return true
      }
    }

    try {
      const res = db
        .prepare(
          `INSERT INTO assets (
            root_id, file_path, file_name, ext, media_type, mime_type,
            file_size, created_at, modified_at, fingerprint,
            width, height, duration, extra_meta, note, thumb_path, text_snippet, status, indexed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', NULL, ?, 'active', ?)`
        )
        .run(
          rootId,
          filePath,
          fileName,
          ext,
          mediaType,
          mimeType,
          size,
          ctimeMs,
          mtimeMs,
          fp,
          meta.width,
          meta.height,
          meta.duration,
          meta.extraMeta ? JSON.stringify(meta.extraMeta) : null,
          meta.textSnippet,
          now
        )
      thumbnailQueue.enqueue({
        assetId: Number(res.lastInsertRowid),
        filePath,
        ext,
        mediaType,
        duration: meta.duration
      })
      if (!silentChanged) this.emitChanged()
      return true
    } catch {
      return false
    }
  }

  markFileMissing(filePath: string, opts?: { silentChanged?: boolean }): boolean {
    if (isShuttingDown()) return false
    const db = getDb()
    let res = db
      .prepare(`UPDATE assets SET status = 'missing' WHERE file_path = ? AND status = 'active'`)
      .run(filePath)
    if (Number(res.changes) === 0 && process.platform === 'win32') {
      res = db
        .prepare(`UPDATE assets SET status = 'missing' WHERE LOWER(file_path) = LOWER(?) AND status = 'active'`)
        .run(filePath)
    }
    if (Number(res.changes) > 0) {
      if (!opts?.silentChanged) this.emitChanged()
      return true
    }
    return false
  }
}

export const indexScanner = new IndexScanner()
