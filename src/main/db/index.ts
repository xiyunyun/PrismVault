import fs from 'fs'
import path from 'path'
import { app } from 'electron'
// eslint-disable-next-line @typescript-eslint/no-require-imports
import { DatabaseSync } from 'node:sqlite'

let dbInstance: DatabaseSync | null = null
let dbFilePath = ''
let defaultCacheDirPath = ''
let activeCacheDirPath = ''
let defaultClipboardDirPath = ''
let activeClipboardDirPath = ''
let shuttingDown = false

export function isShuttingDown(): boolean {
  return shuttingDown
}

export function setShuttingDown(value: boolean): void {
  shuttingDown = value
}

export function getDataRoot(): string {
  if (process.env.XIYUN_DATA_DIR) {
    return process.env.XIYUN_DATA_DIR
  }
  return path.join(app.getPath('userData'), 'xiyun-data')
}

export function getDbPath(): string {
  return dbFilePath
}

export function getDefaultThumbCacheDir(): string {
  return defaultCacheDirPath
}

export const THUMB_SUBDIRS = ['models', 'cad'] as const

export function ensureThumbSubdirs(baseDir: string): void {
  fs.mkdirSync(baseDir, { recursive: true })
  for (const sub of THUMB_SUBDIRS) {
    fs.mkdirSync(path.join(baseDir, sub), { recursive: true })
  }
}

export function getThumbCacheDir(): string {
  return activeCacheDirPath || defaultCacheDirPath
}

export function getModelThumbCacheDir(): string {
  const dir = path.join(getThumbCacheDir(), 'models')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function getCadThumbCacheDir(): string {
  const dir = path.join(getThumbCacheDir(), 'cad')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function setThumbCacheDir(dirPath: string): string {
  const target = dirPath && dirPath.trim() ? path.resolve(dirPath.trim()) : defaultCacheDirPath
  ensureThumbSubdirs(target)
  activeCacheDirPath = target
  return activeCacheDirPath
}

export function getDefaultClipboardDir(): string {
  return defaultClipboardDirPath
}

export function getClipboardDir(): string {
  return activeClipboardDirPath || defaultClipboardDirPath
}

export function setClipboardDir(dirPath: string): string {
  const target = dirPath && dirPath.trim() ? path.resolve(dirPath.trim()) : defaultClipboardDirPath
  fs.mkdirSync(target, { recursive: true })
  activeClipboardDirPath = target
  return activeClipboardDirPath
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    throw new Error('Database has not been initialized yet.')
  }
  return dbInstance
}

export function initDatabase(): DatabaseSync {
  if (dbInstance) return dbInstance

  const dataRoot = getDataRoot()
  fs.mkdirSync(dataRoot, { recursive: true })

  defaultCacheDirPath = path.join(dataRoot, 'thumbs')
  ensureThumbSubdirs(defaultCacheDirPath)
  activeCacheDirPath = defaultCacheDirPath

  defaultClipboardDirPath = path.join(dataRoot, 'clipboard')
  fs.mkdirSync(defaultClipboardDirPath, { recursive: true })
  activeClipboardDirPath = defaultClipboardDirPath

  dbFilePath = path.join(dataRoot, 'library.db')
  const db = new DatabaseSync(dbFilePath)

  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec('PRAGMA temp_store = MEMORY;')
  db.exec('PRAGMA cache_size = -16000;')

  db.exec(`
    CREATE TABLE IF NOT EXISTS source_roots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL UNIQUE,
      alias TEXT NOT NULL,
      watch_enabled INTEGER NOT NULL DEFAULT 0,
      ignore_patterns TEXT NOT NULL DEFAULT '["node_modules",".git","$RECYCLE.BIN","System Volume Information","Thumbs.db",".DS_Store"]',
      last_scanned_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      root_id INTEGER NOT NULL REFERENCES source_roots(id) ON DELETE CASCADE,
      file_path TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      ext TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK(media_type IN ('image','video','audio','text','model','other')),
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      file_size INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      modified_at INTEGER NOT NULL,
      fingerprint TEXT,
      width INTEGER,
      height INTEGER,
      duration REAL,
      extra_meta TEXT,
      note TEXT NOT NULL DEFAULT '',
      thumb_path TEXT,
      text_snippet TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','missing','hidden')),
      indexed_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_assets_root_id ON assets(root_id);
    CREATE INDEX IF NOT EXISTS idx_assets_media_type ON assets(media_type);
    CREATE INDEX IF NOT EXISTS idx_assets_fingerprint ON assets(fingerprint);
    CREATE INDEX IF NOT EXISTS idx_assets_created ON assets(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_modified ON assets(modified_at DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_size ON assets(file_size DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_name ON assets(file_name COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_assets_file_path_lower ON assets(LOWER(file_path));
    CREATE INDEX IF NOT EXISTS idx_assets_status_modified ON assets(status, modified_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_status_created ON assets(status, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_status_size ON assets(status, file_size DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_assets_status_type ON assets(status, media_type);
    CREATE INDEX IF NOT EXISTS idx_assets_status_root ON assets(status, root_id);
    CREATE INDEX IF NOT EXISTS idx_assets_status_indexed ON assets(status, indexed_at DESC);

    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parent_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#6366f1',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      source_root_id INTEGER REFERENCES source_roots(id) ON DELETE SET NULL,
      linked_dir_path TEXT,
      group_kind TEXT NOT NULL DEFAULT 'virtual'
    );

    CREATE TABLE IF NOT EXISTS asset_groups (
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (asset_id, group_id)
    );

    CREATE INDEX IF NOT EXISTS idx_asset_groups_group ON asset_groups(group_id);
    CREATE INDEX IF NOT EXISTS idx_groups_parent_sort ON groups(parent_id, sort_order, created_at);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)

  // Drop legacy unused FTS5 shadow table & write-amplifying triggers (all search uses indexed/escaped LIKE including CJK substrings)
  try {
    db.exec(`
      DROP TRIGGER IF EXISTS assets_ai;
      DROP TRIGGER IF EXISTS assets_ad;
      DROP TRIGGER IF EXISTS assets_au;
      DROP TABLE IF EXISTS assets_fts;
    `)
  } catch {
    // ignore
  }

  // Seamless schema migration for v0.1.0/v0.2.0 databases whose assets.media_type CHECK lacked 'model'
  try {
    const tableRow = db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'assets'`)
      .get() as { sql?: string } | undefined
    if (tableRow?.sql && !tableRow.sql.includes("'model'")) {
      db.exec('PRAGMA foreign_keys = OFF;')
      db.exec('BEGIN;')
      try {
        db.exec(`
          DROP TRIGGER IF EXISTS assets_ai;
          DROP TRIGGER IF EXISTS assets_ad;
          DROP TRIGGER IF EXISTS assets_au;

          CREATE TABLE assets_v3_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            root_id INTEGER NOT NULL REFERENCES source_roots(id) ON DELETE CASCADE,
            file_path TEXT NOT NULL UNIQUE,
            file_name TEXT NOT NULL,
            ext TEXT NOT NULL,
            media_type TEXT NOT NULL CHECK(media_type IN ('image','video','audio','text','model','other')),
            mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
            file_size INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            modified_at INTEGER NOT NULL,
            fingerprint TEXT,
            width INTEGER,
            height INTEGER,
            duration REAL,
            extra_meta TEXT,
            note TEXT NOT NULL DEFAULT '',
            thumb_path TEXT,
            text_snippet TEXT,
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','missing','hidden')),
            indexed_at INTEGER NOT NULL
          );

          INSERT INTO assets_v3_migrated SELECT * FROM assets;
          DROP TABLE assets;
          ALTER TABLE assets_v3_migrated RENAME TO assets;

          CREATE INDEX IF NOT EXISTS idx_assets_root_id ON assets(root_id);
          CREATE INDEX IF NOT EXISTS idx_assets_media_type ON assets(media_type);
          CREATE INDEX IF NOT EXISTS idx_assets_fingerprint ON assets(fingerprint);
          CREATE INDEX IF NOT EXISTS idx_assets_created ON assets(created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_assets_modified ON assets(modified_at DESC);
          CREATE INDEX IF NOT EXISTS idx_assets_size ON assets(file_size DESC);
          CREATE INDEX IF NOT EXISTS idx_assets_name ON assets(file_name COLLATE NOCASE);
          CREATE INDEX IF NOT EXISTS idx_assets_file_path_lower ON assets(LOWER(file_path));
          CREATE INDEX IF NOT EXISTS idx_assets_status_modified ON assets(status, modified_at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS idx_assets_status_created ON assets(status, created_at DESC, id DESC);
          CREATE INDEX IF NOT EXISTS idx_assets_status_size ON assets(status, file_size DESC, id DESC);
          CREATE INDEX IF NOT EXISTS idx_assets_status_type ON assets(status, media_type);
          CREATE INDEX IF NOT EXISTS idx_assets_status_root ON assets(status, root_id);
          CREATE INDEX IF NOT EXISTS idx_assets_status_indexed ON assets(status, indexed_at DESC);

          UPDATE assets
          SET media_type = 'model'
          WHERE media_type = 'other'
            AND LOWER(ext) IN ('.obj', '.fbx', '.glb', '.gltf', '.stl', '.ply', '.dwg', '.dxf');
        `)
        db.exec('COMMIT;')
      } catch (err) {
        db.exec('ROLLBACK;')
        throw err
      } finally {
        db.exec('PRAGMA foreign_keys = ON;')
      }
    }
  } catch (err) {
    console.warn('[DB] media_type migration warning:', err)
  }

  // Seamless v0.5.0 column migration: is_favorite + dominant_colors + composite indexes
  try {
    const cols = db.prepare(`PRAGMA table_info(assets)`).all() as Array<{ name: string }>
    const colNames = new Set(cols.map((c) => c.name))
    if (!colNames.has('is_favorite')) {
      db.exec(`ALTER TABLE assets ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0;`)
    }
    if (!colNames.has('dominant_colors')) {
      db.exec(`ALTER TABLE assets ADD COLUMN dominant_colors TEXT;`)
    }
    if (!colNames.has('last_viewed_at')) {
      db.exec(`ALTER TABLE assets ADD COLUMN last_viewed_at INTEGER;`)
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_assets_status_favorite ON assets(status, is_favorite, modified_at DESC);
      CREATE INDEX IF NOT EXISTS idx_assets_status_ext ON assets(status, ext);
      CREATE INDEX IF NOT EXISTS idx_assets_status_last_viewed ON assets(status, last_viewed_at DESC, id DESC);
    `)
  } catch (err) {
    console.warn('[DB] v0.5.0 column migration warning:', err)
  }

  try {
    db.exec('DROP INDEX IF EXISTS idx_assets_status;')
  } catch {
    // ignore
  }

  // Seamless v0.8.0 column migration: structured group folder binding (source_root_id + linked_dir_path)
  try {
    const gCols = db.prepare(`PRAGMA table_info(groups)`).all() as Array<{ name: string }>
    const gColNames = new Set(gCols.map((c) => c.name))
    if (!gColNames.has('source_root_id')) {
      db.exec(`ALTER TABLE groups ADD COLUMN source_root_id INTEGER REFERENCES source_roots(id) ON DELETE SET NULL;`)
    }
    if (!gColNames.has('linked_dir_path')) {
      db.exec(`ALTER TABLE groups ADD COLUMN linked_dir_path TEXT;`)
    }
    if (!gColNames.has('group_kind')) {
      db.exec(`ALTER TABLE groups ADD COLUMN group_kind TEXT NOT NULL DEFAULT 'virtual';`)
      db.exec(`UPDATE groups SET group_kind = 'structured' WHERE linked_dir_path IS NOT NULL;`)
    }

    const uvRow = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined
    const userVersion = Number(uvRow?.user_version ?? 0)

    // Backfill legacy structured & Eagle-migrated groups created before v0.8.0/v0.9.0
    // so they are accurately categorized under 'structured' (索引结构目录) with linked_dir_path restored.
    // Gated by PRAGMA user_version so this runs only once and never mutates later user-created virtual groups.
    if (userVersion < 1) {
      try {
        const roots = db.prepare(`SELECT id, path, alias FROM source_roots`).all() as Array<{
          id: number
          path: string
          alias: string
        }>
        if (roots.length > 0) {
          const rootByNormName = new Map<string, { id: number; path: string; alias: string }>()
          const rootById = new Map<number, { id: number; path: string; alias: string }>()
          for (const r of roots) {
            rootById.set(Number(r.id), { id: Number(r.id), path: r.path, alias: r.alias })
            const strippedAlias = r.alias.replace(/\s*\([A-Za-z]:\)\s*$/, '').trim().toLowerCase()
            const baseName = path.basename(r.path).trim().toLowerCase()
            if (strippedAlias && !rootByNormName.has(strippedAlias)) rootByNormName.set(strippedAlias, r)
            if (baseName && !rootByNormName.has(baseName)) rootByNormName.set(baseName, r)
          }

          const topVirtualGroups = db
            .prepare(
              `SELECT id, name, source_root_id, linked_dir_path
               FROM groups
               WHERE parent_id IS NULL AND group_kind = 'virtual'`
            )
            .all() as Array<{
            id: number
            name: string
            source_root_id: number | null
            linked_dir_path: string | null
          }>

          const sanitizeSeg = (s: string) =>
            s
              .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
              .replace(/[. ]+$/, '')
              .trim() || '未命名'

          const getChildrenStmt = db.prepare(`SELECT id, name, linked_dir_path FROM groups WHERE parent_id = ?`)
          const updateGroupStmt = db.prepare(
            `UPDATE groups SET group_kind = 'structured', source_root_id = ?, linked_dir_path = ? WHERE id = ?`
          )

          const markSubtreeStructured = (groupId: number, rootId: number, dirPath: string) => {
            updateGroupStmt.run(rootId, dirPath, groupId)
            const children = getChildrenStmt.all(groupId) as Array<{
              id: number
              name: string
              linked_dir_path: string | null
            }>
            for (const child of children) {
              const rawCandidate = path.join(dirPath, child.name)
              const sanitizedCandidate = path.join(dirPath, sanitizeSeg(child.name))
              const nextDir =
                child.linked_dir_path ||
                (fs.existsSync(rawCandidate)
                  ? rawCandidate
                  : fs.existsSync(sanitizedCandidate)
                    ? sanitizedCandidate
                    : rawCandidate)
              markSubtreeStructured(Number(child.id), rootId, nextDir)
            }
          }

          for (const g of topVirtualGroups) {
            const gid = Number(g.id)
            let matchedRoot =
              g.source_root_id != null
                ? rootById.get(Number(g.source_root_id))
                : rootByNormName.get(g.name.trim().toLowerCase())

            // Fallback for Eagle libraries whose target folder name differs from library name:
            // if group has children and its subtree's assets belong overwhelmingly to one root that contains matching child dir(s)
            if (!matchedRoot) {
              const directChildren = getChildrenStmt.all(gid) as Array<{ id: number; name: string }>
              if (directChildren.length > 0) {
                const rootHit = db
                  .prepare(
                    `WITH RECURSIVE tree(id) AS (
                       SELECT ?
                       UNION ALL
                       SELECT c.id FROM groups c JOIN tree t ON c.parent_id = t.id
                     )
                     SELECT a.root_id AS root_id, COUNT(*) AS cnt
                     FROM asset_groups ag
                     JOIN assets a ON a.id = ag.asset_id
                     WHERE ag.group_id IN (SELECT id FROM tree)
                     GROUP BY a.root_id
                     ORDER BY cnt DESC
                     LIMIT 2`
                  )
                  .all(gid) as Array<{ root_id: number; cnt: number }>

                if (rootHit.length === 1 && Number(rootHit[0].cnt) > 0) {
                  const candidate = rootById.get(Number(rootHit[0].root_id))
                  if (candidate && fs.existsSync(candidate.path)) {
                    const hasMatchingSubdir = directChildren.some(
                      (c) =>
                        fs.existsSync(path.join(candidate.path, c.name)) ||
                        fs.existsSync(path.join(candidate.path, sanitizeSeg(c.name)))
                    )
                    if (hasMatchingSubdir) {
                      matchedRoot = candidate
                    }
                  }
                }
              }
            }

            if (matchedRoot) {
              markSubtreeStructured(gid, Number(matchedRoot.id), g.linked_dir_path || path.resolve(matchedRoot.path))
            }
          }
        }
        db.exec('PRAGMA user_version = 1;')
      } catch (repairErr) {
        console.warn('[DB] structured groups backfill warning:', repairErr)
      }
    }

    if (userVersion < 2) {
      try {
        db.exec(`UPDATE assets SET ext = LOWER(ext) WHERE ext != LOWER(ext);`)
        db.exec('PRAGMA user_version = 2;')
      } catch (extErr) {
        console.warn('[DB] ext lowercase migration warning:', extErr)
      }
    }

    if (userVersion < 3) {
      try {
        db.exec(`
          UPDATE assets
          SET media_type = 'image'
          WHERE media_type = 'other'
            AND LOWER(ext) IN ('.ai','.heic','.heif','.cr2','.cr3','.nef','.arw','.dng','.raf','.tga','.hdr','.exr','.cbz');
          UPDATE assets
          SET mime_type = 'application/pdf'
          WHERE LOWER(ext) = '.ai' AND mime_type != 'application/pdf';
          UPDATE assets
          SET media_type = 'text'
          WHERE media_type = 'other'
            AND LOWER(ext) IN ('.ttf','.otf','.woff','.woff2','.docx','.xlsx','.pptx','.zip');
          UPDATE assets SET mime_type = 'font/ttf' WHERE LOWER(ext) = '.ttf';
          UPDATE assets SET mime_type = 'font/otf' WHERE LOWER(ext) = '.otf';
          UPDATE assets SET mime_type = 'font/woff' WHERE LOWER(ext) = '.woff';
          UPDATE assets SET mime_type = 'font/woff2' WHERE LOWER(ext) = '.woff2';
        `)
        db.exec('PRAGMA user_version = 3;')
      } catch (v3Err) {
        console.warn('[DB] v1.2.0 format reclassification warning:', v3Err)
      }
    }

    // Clear previously cached ComfyUI metadata (reading temporarily removed pending redesign)
    try {
      const comfyRows = db
        .prepare(`SELECT id, extra_meta, text_snippet FROM assets WHERE extra_meta LIKE '%"source":"comfyui"%'`)
        .all() as Array<{ id: number; extra_meta: string | null; text_snippet: string | null }>
      if (comfyRows.length > 0) {
        const updWithSnippet = db.prepare(`UPDATE assets SET extra_meta = ?, text_snippet = NULL WHERE id = ?`)
        const updMetaOnly = db.prepare(`UPDATE assets SET extra_meta = ? WHERE id = ?`)
        db.exec('BEGIN;')
        try {
          for (const r of comfyRows) {
            if (!r.extra_meta) continue
            try {
              const parsed = JSON.parse(r.extra_meta) as Record<string, unknown>
              const ai = parsed.aiMeta as { source?: string } | undefined
              if (ai?.source === 'comfyui') {
                delete parsed.aiMeta
                const nextMeta = JSON.stringify(parsed)
                if (r.text_snippet && r.text_snippet.startsWith('ComfyUI')) {
                  updWithSnippet.run(nextMeta, r.id)
                } else {
                  updMetaOnly.run(nextMeta, r.id)
                }
              }
            } catch {
              // ignore malformed JSON
            }
          }
          db.exec('COMMIT;')
        } catch (cleanupErr) {
          db.exec('ROLLBACK;')
          throw cleanupErr
        }
      }
    } catch (cleanErr) {
      console.warn('[DB] ComfyUI metadata cleanup warning:', cleanErr)
    }
  } catch (err) {
    console.warn('[DB] v0.8.0 groups column migration warning:', err)
  }

  // Apply custom thumbnail cache directory if user configured one
  try {
    const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'thumbCacheDir'`).get() as
      | { value: string }
      | undefined
    if (row?.value) {
      const parsed = JSON.parse(row.value)
      if (typeof parsed === 'string' && parsed.trim()) {
        const customPath = path.resolve(parsed.trim())
        ensureThumbSubdirs(customPath)
        activeCacheDirPath = customPath
      }
    }
  } catch {
    // Fallback gracefully to default cache dir if custom drive is currently disconnected
    activeCacheDirPath = defaultCacheDirPath
  }

  // Apply custom clipboard import directory if user configured one
  try {
    const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'clipboardDir'`).get() as
      | { value: string }
      | undefined
    if (row?.value) {
      const parsed = JSON.parse(row.value)
      if (typeof parsed === 'string' && parsed.trim()) {
        const customPath = path.resolve(parsed.trim())
        fs.mkdirSync(customPath, { recursive: true })
        activeClipboardDirPath = customPath
      }
    }
  } catch {
    activeClipboardDirPath = defaultClipboardDirPath
  }

  dbInstance = db
  return db
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close()
    dbInstance = null
  }
}
