type TimeGetter = () => number | null
type SeekHandler = (seconds: number) => void

const activeGetters = new Map<number, TimeGetter>()
const seekListeners = new Map<number, Set<SeekHandler>>()
const pendingSeeks = new Map<number, number>()

export const TIMESTAMP_TOKEN_RE = /(?:^|[^\d:])((?:\d{1,2}:)?[0-5]?\d:[0-5]\d)(?![\d:])/g

export function parseTimestampToSeconds(raw: string): number | null {
  const parts = raw.trim().split(':').map((n) => Number(n))
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null
  if (parts.length === 2) {
    const [m, s] = parts
    if (s >= 60) return null
    return m * 60 + s
  }
  if (parts.length === 3) {
    const [h, m, s] = parts
    if (m >= 60 || s >= 60) return null
    return h * 3600 + m * 60 + s
  }
  return null
}

export function formatTimestampTag(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export interface ParsedTimestampItem {
  label: string
  seconds: number
  snippet: string
}

export function extractTimestampsFromNote(note: string | null | undefined): ParsedTimestampItem[] {
  if (!note) return []
  const seen = new Set<number>()
  const out: ParsedTimestampItem[] = []
  const lines = note.split(/\r?\n/)
  for (const line of lines) {
    const re = /(?:^|[^\d:])((?:\d{1,2}:)?[0-5]?\d:[0-5]\d)(?![\d:])/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const label = m[1]
      const secs = parseTimestampToSeconds(label)
      if (secs == null || seen.has(secs)) continue
      seen.add(secs)
      const cleaned = line
        .replace(label, '')
        .replace(/^\s*[-*•[\]()\s]+/, '')
        .replace(/[\s\]]+$/, '')
        .trim()
      out.push({ label, seconds: secs, snippet: cleaned.slice(0, 42) })
    }
  }
  out.sort((a, b) => a.seconds - b.seconds)
  return out
}

export function registerMediaTimeGetter(assetId: number, getter: TimeGetter): () => void {
  activeGetters.set(assetId, getter)
  return () => {
    if (activeGetters.get(assetId) === getter) {
      activeGetters.delete(assetId)
    }
  }
}

export function getActiveMediaTime(assetId: number): number | null {
  const fn = activeGetters.get(assetId)
  return fn ? fn() : null
}

export function subscribeMediaSeek(assetId: number, handler: SeekHandler): () => void {
  let set = seekListeners.get(assetId)
  if (!set) {
    set = new Set()
    seekListeners.set(assetId, set)
  }
  set.add(handler)
  return () => {
    set?.delete(handler)
    if (set && set.size === 0) seekListeners.delete(assetId)
  }
}

export function requestMediaSeek(assetId: number, seconds: number): void {
  const clamped = Math.max(0, seconds)
  const listeners = seekListeners.get(assetId)
  if (listeners && listeners.size > 0) {
    for (const fn of listeners) fn(clamped)
  } else {
    pendingSeeks.set(assetId, clamped)
  }
}

export function consumePendingMediaSeek(assetId: number): number | null {
  const val = pendingSeeks.get(assetId)
  if (val === undefined) return null
  pendingSeeks.delete(assetId)
  return val
}
