import fs from 'fs'
import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import { listSourceRoots } from '../db/repositories'
import type { SourceRoot } from '@shared/types'
import { indexScanner } from './scanner'

interface WatcherEventItem {
  rootId: number
  filePath: string
  type: 'upsert' | 'unlink'
}

const MAX_EVENT_CONCURRENCY = 4
const CHANGED_DEBOUNCE_MS = 250
const TEMP_FILE_IGNORE_RE = /^\.pv_resize_|^\.pv_tmp_/i

class SourceWatcherManager {
  private watchers = new Map<number, FSWatcher>()
  private suppressRefCounts = new Map<number, number>()
  private suppressedUntil = new Map<number, number>()
  private pendingEvents = new Map<string, WatcherEventItem>()
  private eventQueueKeys: string[] = []
  private activeEventCount = 0
  private changedTimer: ReturnType<typeof setTimeout> | null = null

  beginSuppress(rootId: number): void {
    this.suppressRefCounts.set(rootId, (this.suppressRefCounts.get(rootId) ?? 0) + 1)
  }

  endSuppress(rootId: number, tailGraceMs = 2000): void {
    const next = Math.max(0, (this.suppressRefCounts.get(rootId) ?? 1) - 1)
    if (next === 0) {
      this.suppressRefCounts.delete(rootId)
    } else {
      this.suppressRefCounts.set(rootId, next)
    }
    if (tailGraceMs > 0) {
      this.suppressRoot(rootId, tailGraceMs)
    }
  }

  async withSuppressedRoots<T>(
    rootIds: Iterable<number>,
    fn: () => Promise<T>,
    tailGraceMs = 2000
  ): Promise<T> {
    const uniqueIds = Array.from(new Set(rootIds))
    for (const rid of uniqueIds) {
      this.beginSuppress(rid)
    }
    try {
      return await fn()
    } finally {
      for (const rid of uniqueIds) {
        this.endSuppress(rid, tailGraceMs)
      }
    }
  }

  suppressRoot(rootId: number, durationMs = 2200): void {
    const target = Date.now() + durationMs
    const prev = this.suppressedUntil.get(rootId) ?? 0
    this.suppressedUntil.set(rootId, Math.max(prev, target))
  }

  private isSuppressed(rootId: number): boolean {
    if ((this.suppressRefCounts.get(rootId) ?? 0) > 0) return true
    const until = this.suppressedUntil.get(rootId)
    if (!until) return false
    if (Date.now() <= until) return true
    this.suppressedUntil.delete(rootId)
    return false
  }

  private scheduleChangedBroadcast(): void {
    if (this.changedTimer) clearTimeout(this.changedTimer)
    this.changedTimer = setTimeout(() => {
      this.changedTimer = null
      indexScanner.notifyChanged()
    }, CHANGED_DEBOUNCE_MS)
  }

  private enqueueEvent(rootId: number, filePath: string, type: 'upsert' | 'unlink'): void {
    const key = `${rootId}:${path.resolve(filePath).toLowerCase()}`
    const existed = this.pendingEvents.has(key)
    this.pendingEvents.set(key, { rootId, filePath, type })
    if (!existed) {
      this.eventQueueKeys.push(key)
    }
    this.pumpEvents()
  }

  private pumpEvents(): void {
    while (this.activeEventCount < MAX_EVENT_CONCURRENCY && this.eventQueueKeys.length > 0) {
      const key = this.eventQueueKeys.shift()!
      const ev = this.pendingEvents.get(key)
      this.pendingEvents.delete(key)
      if (!ev) continue
      if (this.isSuppressed(ev.rootId)) continue

      this.activeEventCount++
      const task =
        ev.type === 'unlink'
          ? Promise.resolve(indexScanner.markFileMissing(ev.filePath, { silentChanged: true }))
          : indexScanner.indexSingleFile(ev.rootId, ev.filePath, undefined, {
              allowRelink: true,
              silentChanged: true
            })

      task
        .then((didChange) => {
          if (didChange) this.scheduleChangedBroadcast()
        })
        .catch(() => undefined)
        .finally(() => {
          this.activeEventCount--
          this.pumpEvents()
        })
    }
  }

  initAll(): void {
    const roots = listSourceRoots()
    for (const root of roots) {
      if (root.watchEnabled) {
        this.startWatcher(root)
      }
    }
  }

  syncSource(root: SourceRoot): void {
    this.stopWatcher(root.id)
    if (root.watchEnabled) {
      this.startWatcher(root)
    }
  }

  startWatcher(root: SourceRoot): void {
    if (this.watchers.has(root.id)) return
    if (!fs.existsSync(root.path)) return

    const resolvedRoot = path.resolve(root.path)
    const exactIgnoreNames = new Set<string>()
    const suffixIgnorePatterns: string[] = []
    for (const raw of root.ignorePatterns) {
      const p = raw.trim().toLowerCase()
      if (!p) continue
      if (p.startsWith('*.')) suffixIgnorePatterns.push(p.slice(1))
      else exactIgnoreNames.add(p)
    }

    const watcher = chokidar.watch(root.path, {
      ignoreInitial: true,
      persistent: true,
      awaitWriteFinish: {
        stabilityThreshold: 800,
        pollInterval: 200
      },
      ignored: (targetPath: string) => {
        const rel = path.relative(resolvedRoot, path.resolve(targetPath))
        if (!rel || rel === '.' || rel.startsWith('..')) return false
        const segments = rel.toLowerCase().split(/[\\/]+/).filter(Boolean)
        if (segments.length === 0) return false
        for (const seg of segments) {
          if (exactIgnoreNames.has(seg)) return true
        }
        const leaf = segments[segments.length - 1]
        if (TEMP_FILE_IGNORE_RE.test(leaf)) return true
        for (const suf of suffixIgnorePatterns) {
          if (leaf.endsWith(suf)) return true
        }
        return false
      }
    })

    watcher
      .on('add', (filePath) => {
        if (this.isSuppressed(root.id)) return
        this.enqueueEvent(root.id, filePath, 'upsert')
      })
      .on('change', (filePath) => {
        if (this.isSuppressed(root.id)) return
        this.enqueueEvent(root.id, filePath, 'upsert')
      })
      .on('unlink', (filePath) => {
        if (this.isSuppressed(root.id)) return
        this.enqueueEvent(root.id, filePath, 'unlink')
      })
      .on('error', () => {
        // Prevent unhandled error crash if external drive disconnects
      })

    this.watchers.set(root.id, watcher)
  }

  stopWatcher(rootId: number): void {
    const w = this.watchers.get(rootId)
    if (w) {
      w.close().catch(() => undefined)
      this.watchers.delete(rootId)
    }
  }

  stopAll(): void {
    if (this.changedTimer) {
      clearTimeout(this.changedTimer)
      this.changedTimer = null
    }
    this.pendingEvents.clear()
    this.eventQueueKeys = []
    for (const [id] of this.watchers) {
      this.stopWatcher(id)
    }
  }
}

export const watcherManager = new SourceWatcherManager()
