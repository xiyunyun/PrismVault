import { getFileMediaUrl } from './mediaUrl'

const MAX_LOADED_FONTS = 45

interface CacheEntry {
  family: string
  face: FontFace
}

const loadedCache = new Map<number, CacheEntry>()
const inFlightLoads = new Map<number, Promise<string | null>>()

function evictIfNeeded(): void {
  while (loadedCache.size >= MAX_LOADED_FONTS) {
    const oldestKey = loadedCache.keys().next().value
    if (oldestKey === undefined) break
    const entry = loadedCache.get(oldestKey)
    loadedCache.delete(oldestKey)
    if (entry) {
      try {
        document.fonts.delete(entry.face)
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Dynamically loads a local font asset (.ttf / .otf / .woff / .woff2) via the
 * zero-copy xiyun-media:// protocol and registers it in document.fonts with LRU eviction.
 */
export async function loadAssetFont(assetId: number): Promise<string | null> {
  const cached = loadedCache.get(assetId)
  if (cached) {
    // Refresh LRU position
    loadedCache.delete(assetId)
    loadedCache.set(assetId, cached)
    return cached.family
  }

  const pending = inFlightLoads.get(assetId)
  if (pending) return pending

  const family = `pv-font-${assetId}`
  const task = (async (): Promise<string | null> => {
    try {
      const url = getFileMediaUrl(assetId)
      const face = new FontFace(family, `url("${url}")`)
      const loaded = await face.load()
      evictIfNeeded()
      document.fonts.add(loaded)
      loadedCache.set(assetId, { family, face: loaded })
      return family
    } catch {
      return null
    } finally {
      inFlightLoads.delete(assetId)
    }
  })()

  inFlightLoads.set(assetId, task)
  return task
}
