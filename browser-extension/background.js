/* global importScripts, chrome, PrismVaultSiteRules, createImageBitmap, OffscreenCanvas */
importScripts('siteRules.js')

const DEFAULT_SETTINGS = {
  port: 39876,
  dragDockEnabled: true,
  autoDomainGroup: false,
  selectedGroupId: null,
  minSizeFilter: 120
}

const PORT_FALLBACK_RANGE = [39876, 39877, 39878, 39879, 39880]

// Per-tab sniffed network media (videos, HLS m3u8, GIFs)
const sniffedMediaByTab = new Map()
// Per-tab Bilibili DASH stream collector: { videoUrl, videoTrackId, audioUrl, audioTrackId, updatedAt }
const sniffedBiliDashByTab = new Map()
// Track origin+pathname per tab so SPA pushState transitions clear stale media immediately
const tabPathByTab = new Map()
const MAX_SNIFFED_PER_TAB = 50

// Group tree cache for hierarchical context menus
let cachedGroupTree = []
let cachedFlatGroups = []
let lastBuiltGroupsVersion = ''
let hasBuiltMenus = false

// Active cancellable batch import state (persisted to chrome.storage.session)
let activeBatchJob = null
let sessionHydratePromise = null
let sessionPersistTimer = null

function getOriginAndPath(rawUrl) {
  try {
    const u = new URL(rawUrl)
    return `${u.origin}${u.pathname}`
  } catch {
    return ''
  }
}

function schedulePersistSession() {
  if (!chrome.storage || !chrome.storage.session) return
  if (sessionPersistTimer) clearTimeout(sessionPersistTimer)
  sessionPersistTimer = setTimeout(() => {
    sessionPersistTimer = null
    const sniffedObj = {}
    for (const [tid, list] of sniffedMediaByTab.entries()) {
      if (Array.isArray(list) && list.length > 0) {
        sniffedObj[String(tid)] = list.slice(0, MAX_SNIFFED_PER_TAB)
      }
    }
    const dashObj = {}
    for (const [tid, entry] of sniffedBiliDashByTab.entries()) {
      if (entry && entry.videoUrl) {
        dashObj[String(tid)] = entry
      }
    }
    chrome.storage.session
      .set({
        pv_sniffed: sniffedObj,
        pv_bili_dash: dashObj,
        pv_groups_cache: {
          groups: cachedGroupTree,
          flatGroups: cachedFlatGroups,
          version: lastBuiltGroupsVersion
        }
      })
      .catch(() => undefined)
  }, 300)
}

function persistBatchState(snapshot) {
  if (!chrome.storage || !chrome.storage.session) return
  chrome.storage.session.set({ pv_batch_state: snapshot }).catch(() => undefined)
}

function ensureHydrated() {
  if (sessionHydratePromise) return sessionHydratePromise
  sessionHydratePromise = (async () => {
    if (!chrome.storage || !chrome.storage.session) return
    try {
      const data = await chrome.storage.session.get(['pv_sniffed', 'pv_bili_dash', 'pv_groups_cache'])
      const openTabs = await chrome.tabs.query({}).catch(() => [])
      const aliveIds = new Set(openTabs.map((t) => t.id).filter((id) => typeof id === 'number'))

      if (data.pv_sniffed && typeof data.pv_sniffed === 'object') {
        let pruned = false
        for (const [k, v] of Object.entries(data.pv_sniffed)) {
          const tid = Number(k)
          if (Number.isFinite(tid) && (aliveIds.size === 0 || aliveIds.has(tid)) && Array.isArray(v)) {
            if (!sniffedMediaByTab.has(tid)) sniffedMediaByTab.set(tid, v.slice(0, MAX_SNIFFED_PER_TAB))
          } else {
            pruned = true
          }
        }
        if (pruned) schedulePersistSession()
      }

      if (data.pv_bili_dash && typeof data.pv_bili_dash === 'object') {
        for (const [k, v] of Object.entries(data.pv_bili_dash)) {
          const tid = Number(k)
          if (Number.isFinite(tid) && (aliveIds.size === 0 || aliveIds.has(tid)) && v && v.videoUrl) {
            if (!sniffedBiliDashByTab.has(tid)) sniffedBiliDashByTab.set(tid, v)
          }
        }
      }

      if (data.pv_groups_cache && Array.isArray(data.pv_groups_cache.groups) && cachedGroupTree.length === 0) {
        cachedGroupTree = data.pv_groups_cache.groups
        cachedFlatGroups = Array.isArray(data.pv_groups_cache.flatGroups) ? data.pv_groups_cache.flatGroups : []
        lastBuiltGroupsVersion = data.pv_groups_cache.version || ''
      }
    } catch {
      // ignore session storage errors
    }
  })()
  return sessionHydratePromise
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function getSettings() {
  try {
    const stored = await chrome.storage.local.get(DEFAULT_SETTINGS)
    return { ...DEFAULT_SETTINGS, ...stored }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

async function saveSettings(patch) {
  const cur = await getSettings()
  const next = { ...cur, ...patch }
  await chrome.storage.local.set(next)
  return next
}

function getApiBase(port) {
  const safePort = Number.isInteger(Number(port)) ? Number(port) : DEFAULT_SETTINGS.port
  return `http://127.0.0.1:${safePort}`
}

function encodeMetaHeader(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj))
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

// Collect cookies strictly for the single target download URL (prevents cross-domain cookie leakage)
async function getCookieHeaderForUrl(targetUrl, storeId) {
  if (!chrome.cookies || typeof chrome.cookies.getAll !== 'function') return ''
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return ''
  try {
    const query = storeId ? { url: targetUrl, storeId } : { url: targetUrl }
    const list = await chrome.cookies.getAll(query)
    if (!Array.isArray(list) || list.length === 0) return ''
    const map = new Map()
    for (const c of list) {
      if (c.name && !map.has(c.name)) {
        map.set(c.name, c.value)
      }
    }
    if (map.size === 0) return ''
    return Array.from(map.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  } catch {
    return ''
  }
}

async function probeSinglePort(port, timeoutMs = 1500) {
  const base = getApiBase(port)
  try {
    const resp = await fetchWithTimeout(
      `${base}/api/ping`,
      {
        method: 'GET',
        headers: { 'X-PrismVault-Client': 'browser-extension/1.0.0' }
      },
      timeoutMs
    )
    if (!resp.ok) return { ok: false, port, error: `HTTP ${resp.status}` }
    const data = await resp.json()
    return { ok: Boolean(data.ok), ...data, port: data.port || port }
  } catch {
    return { ok: false, port, error: '未检测到 PrismVault，请确认软件正在运行' }
  }
}

async function pingPrismVault(portOverride) {
  const settings = await getSettings()
  const primaryPort = Number(portOverride || settings.port || DEFAULT_SETTINGS.port)
  const first = await probeSinglePort(primaryPort, 1800)
  if (first.ok || portOverride) {
    return first
  }

  // If using default fallback port pool, quickly probe sibling ports 39876-39880
  if (PORT_FALLBACK_RANGE.includes(primaryPort)) {
    const siblings = PORT_FALLBACK_RANGE.filter((p) => p !== primaryPort)
    const results = await Promise.all(siblings.map((p) => probeSinglePort(p, 1200)))
    const hit = results.find((r) => r.ok)
    if (hit) {
      await saveSettings({ port: hit.port })
      return hit
    }
  }
  return first
}

async function fetchPrismVaultGroups(portOverride) {
  await ensureHydrated()
  const settings = await getSettings()
  const base = getApiBase(portOverride || settings.port)
  try {
    const resp = await fetchWithTimeout(
      `${base}/api/groups`,
      {
        method: 'GET',
        headers: { 'X-PrismVault-Client': 'browser-extension/1.0.0' }
      },
      3000
    )
    if (!resp.ok) return { ok: false, groups: [], flatGroups: [], recentGroupIds: [], defaultGroupId: null }
    const data = await resp.json()
    cachedGroupTree = Array.isArray(data.groups) ? data.groups : []
    cachedFlatGroups = Array.isArray(data.flatGroups) ? data.flatGroups : []
    const nextVersion = typeof data.groupsVersion === 'string' ? data.groupsVersion : JSON.stringify(cachedFlatGroups)
    if (!hasBuiltMenus || nextVersion !== lastBuiltGroupsVersion) {
      lastBuiltGroupsVersion = nextVersion
      rebuildContextMenus().catch(() => undefined)
    }
    schedulePersistSession()
    return data
  } catch {
    return { ok: false, groups: [], flatGroups: [], recentGroupIds: [], defaultGroupId: null }
  }
}

function inferFileNameFromUrl(url, fallbackBase) {
  try {
    const u = new URL(url)
    const raw = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '')
    if (raw && raw.length >= 2 && raw.length <= 120) {
      return raw
    }
  } catch {
    // ignore
  }
  return fallbackBase || `WebClip_${Date.now()}`
}

async function uploadBlobToPrismVault(blob, meta, port) {
  const base = getApiBase(port)
  const resp = await fetchWithTimeout(
    `${base}/api/import/upload`,
    {
      method: 'POST',
      headers: {
        'Content-Type': blob.type || meta.mimeType || 'application/octet-stream',
        'X-PrismVault-Meta': encodeMetaHeader(meta),
        'X-PrismVault-Client': 'browser-extension/1.0.0'
      },
      body: blob
    },
    120_000
  )
  return resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }))
}

async function sendUrlToPrismVault(payload, port) {
  const base = getApiBase(port)
  const resp = await fetchWithTimeout(
    `${base}/api/import/url`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PrismVault-Client': 'browser-extension/1.0.0'
      },
      body: JSON.stringify(payload)
    },
    180_000
  )
  return resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }))
}

async function sendDashToPrismVault(payload, port) {
  const base = getApiBase(port)
  const resp = await fetchWithTimeout(
    `${base}/api/import/dash`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PrismVault-Client': 'browser-extension/1.0.0'
      },
      body: JSON.stringify(payload)
    },
    240_000
  )
  return resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }))
}

async function notifyBatchSummary(count, label, port, duplicate = false) {
  if (!count || count <= 0) return
  const base = getApiBase(port)
  try {
    await fetchWithTimeout(
      `${base}/api/import/notify-batch`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PrismVault-Client': 'browser-extension/1.0.0'
        },
        body: JSON.stringify({ count, label, duplicate })
      },
      5000
    )
  } catch {
    // ignore
  }
}

async function tryBrowserFetchBlob(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25000)
  try {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      redirect: 'follow',
      signal: controller.signal
    })
    if (!resp.ok) return null
    const ct = (resp.headers.get('content-type') || '').toLowerCase()
    if (ct.includes('text/html')) return null
    const blob = await resp.blob()
    if (!blob || blob.size === 0) return null
    return blob
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function resolveBlobUrlViaTab(tabId, blobUrl) {
  if (!tabId || tabId < 0) return null
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PV_READ_BLOB_URL', url: blobUrl })
    if (res && res.ok && res.dataUrl) return res.dataUrl
  } catch {
    // ignore
  }
  return null
}

async function exportCanvasViaTab(tabId, canvasId) {
  if (!tabId || tabId < 0) return null
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PV_EXPORT_CANVAS', canvasId })
    if (res && res.ok && res.dataUrl) return res.dataUrl
  } catch {
    // ignore
  }
  return null
}

async function resolveCookieStoreId(req) {
  if (req.cookieStoreId) return req.cookieStoreId
  if (!req.tabId || req.tabId < 0) return undefined
  try {
    const tab = await chrome.tabs.get(req.tabId)
    return tab?.cookieStoreId
  } catch {
    return undefined
  }
}

async function importSingleMedia(req) {
  const settings = await getSettings()
  const port = settings.port
  const targetGroupId = req.groupId !== undefined ? req.groupId : settings.selectedGroupId
  const silent = Boolean(req.silent)
  const storeId = await resolveCookieStoreId(req)

  // 1. Handle Bilibili / DASH separated video+audio streams -> FFmpeg lossless mux on desktop
  if (req.isDash && req.url) {
    try {
      const cookie = await getCookieHeaderForUrl(req.url, storeId)
      return await sendDashToPrismVault(
        {
          videoUrl: req.url,
          audioUrl: req.audioUrl || undefined,
          referer: req.referer || req.sourceUrl || 'https://www.bilibili.com/',
          userAgent: navigator.userAgent,
          cookie: cookie || undefined,
          fileName: req.fileName || `${(req.pageTitle || 'BiliVideo').slice(0, 60)}.mp4`,
          sourceUrl: req.sourceUrl,
          pageTitle: req.pageTitle,
          groupId: targetGroupId,
          autoDomainGroup: Boolean(settings.autoDomainGroup),
          note: req.note,
          silent
        },
        port
      )
    } catch {
      return { ok: false, error: '无法连接到 PrismVault，请确认软件已启动' }
    }
  }

  // 2. Resolve blob: URLs or on-demand pv-canvas:// refs via originating tab's content script
  let effectiveUrl = req.url || ''
  if (effectiveUrl.startsWith('pv-canvas://') && req.tabId) {
    const dataUrl = await exportCanvasViaTab(req.tabId, effectiveUrl)
    if (!dataUrl) {
      return { ok: false, error: 'Canvas 画布已释放或页面已刷新，请重新嗅探' }
    }
    effectiveUrl = dataUrl
  } else if (effectiveUrl.startsWith('blob:') && req.tabId) {
    const dataUrl = await resolveBlobUrlViaTab(req.tabId, effectiveUrl)
    if (!dataUrl) {
      return { ok: false, error: '无法读取页面内的临时 Blob 资源（可能已过期）' }
    }
    effectiveUrl = dataUrl
  }

  // 3. Handle data: URLs (canvas captures, blob conversions, inline images) directly via upload
  if (effectiveUrl.startsWith('data:')) {
    try {
      const resp = await fetch(effectiveUrl)
      const blob = await resp.blob()
      return await uploadBlobToPrismVault(
        blob,
        {
          fileName: req.fileName || `WebImage_${Date.now()}.png`,
          mimeType: blob.type || 'image/png',
          sourceUrl: req.sourceUrl,
          pageTitle: req.pageTitle,
          groupId: targetGroupId,
          autoDomainGroup: Boolean(settings.autoDomainGroup),
          note: req.note,
          silent
        },
        port
      )
    } catch {
      return { ok: false, error: '解析图片数据失败' }
    }
  }

  // Avoid double-upgrading URLs that were already upgraded during DOM scanning (fixes Pixiv/ArtStation/etc. 404)
  const upgradeInput = req.rawUrl || effectiveUrl
  const upgraded = PrismVaultSiteRules.upgradeMediaUrl(upgradeInput, req.sourceUrl || req.referer)
  const isVideo = req.mediaKind === 'video' || upgraded.mediaKind === 'video' || upgraded.isHls
  const fileName = req.fileName || inferFileNameFromUrl(upgraded.url, req.pageTitle?.slice(0, 40))

  const fallbackUrls = []
  const pushFallback = (u) => {
    if (u && /^https?:\/\//i.test(u) && u !== upgraded.url && !fallbackUrls.includes(u)) {
      fallbackUrls.push(u)
    }
  }
  if (Array.isArray(upgraded.fallbackUrls)) upgraded.fallbackUrls.forEach(pushFallback)
  if (Array.isArray(req.fallbackUrls)) req.fallbackUrls.forEach(pushFallback)
  pushFallback(effectiveUrl)
  pushFallback(req.rawUrl)

  // 4. Videos, HLS streams, or strict-Referer sites (Pixiv / Weibo / Bilibili / Xiaohongshu)
  // go straight through PrismVault's desktop downloader with target-domain Cookie + Referer + multi-fallback chain!
  if (isVideo || upgraded.isHls || upgraded.preferDesktopDownload) {
    try {
      const cookie = await getCookieHeaderForUrl(upgraded.url, storeId)
      const desktopRes = await sendUrlToPrismVault(
        {
          url: upgraded.url,
          fallbackUrl: fallbackUrls[0] || undefined,
          fallbackUrls,
          referer: upgraded.referer || req.sourceUrl,
          userAgent: navigator.userAgent,
          cookie: cookie || undefined,
          fileName,
          sourceUrl: req.sourceUrl,
          pageTitle: req.pageTitle,
          groupId: targetGroupId,
          autoDomainGroup: Boolean(settings.autoDomainGroup),
          isHls: upgraded.isHls,
          note: req.note,
          silent
        },
        port
      )
      if (desktopRes.ok) return desktopRes
      // Fallback to browser fetch for images if desktop fetch failed
      if (!isVideo && !upgraded.isHls) {
        const candidates = [upgraded.url, ...fallbackUrls]
        for (const cand of candidates) {
          const blob = await tryBrowserFetchBlob(cand)
          if (blob) {
            return await uploadBlobToPrismVault(
              blob,
              {
                fileName,
                mimeType: blob.type,
                sourceUrl: req.sourceUrl,
                pageTitle: req.pageTitle,
                groupId: targetGroupId,
                autoDomainGroup: Boolean(settings.autoDomainGroup),
                note: req.note,
                silent
              },
              port
            )
          }
        }
      }
      return desktopRes
    } catch {
      return { ok: false, error: '无法连接到 PrismVault，请确认软件已启动' }
    }
  }

  // 5. Standard images & GIFs: fetch in Service Worker (with browser cookies & multi-fallback chain),
  // then stream binary directly to PrismVault; fall back to desktop downloader with target-domain Cookie if needed.
  try {
    const candidates = [upgraded.url, ...fallbackUrls]
    let blob = null
    for (const cand of candidates) {
      blob = await tryBrowserFetchBlob(cand)
      if (blob) break
    }
    if (blob) {
      return await uploadBlobToPrismVault(
        blob,
        {
          fileName,
          mimeType: blob.type,
          sourceUrl: req.sourceUrl,
          pageTitle: req.pageTitle,
          groupId: targetGroupId,
          autoDomainGroup: Boolean(settings.autoDomainGroup),
          note: req.note,
          silent
        },
        port
      )
    }
    const cookie = await getCookieHeaderForUrl(upgraded.url, storeId)
    return await sendUrlToPrismVault(
      {
        url: upgraded.url,
        fallbackUrl: fallbackUrls[0] || undefined,
        fallbackUrls,
        referer: upgraded.referer || req.sourceUrl,
        userAgent: navigator.userAgent,
        cookie: cookie || undefined,
        fileName,
        sourceUrl: req.sourceUrl,
        pageTitle: req.pageTitle,
        groupId: targetGroupId,
        autoDomainGroup: Boolean(settings.autoDomainGroup),
        note: req.note,
        silent
      },
      port
    )
  } catch {
    return { ok: false, error: '无法连接到 PrismVault，请确认软件已启动' }
  }
}

async function importBatchMedia(items, groupId, pageTitle, sourceUrl, tabId, cookieStoreId) {
  const settings = await getSettings()
  const total = items.length
  const job = {
    running: true,
    cancelled: false,
    done: 0,
    total,
    imported: 0,
    duplicates: 0,
    failed: [],
    startedAt: Date.now()
  }
  activeBatchJob = job

  const buildSnapshot = () => ({
    running: job.running,
    cancelled: job.cancelled,
    done: job.done,
    total: job.total,
    imported: job.imported,
    duplicates: job.duplicates,
    failed: job.failed,
    failedCount: job.failed.length,
    startedAt: job.startedAt
  })

  const emitProgress = () => {
    const snap = buildSnapshot()
    persistBatchState(snap)
    chrome.runtime
      .sendMessage({
        type: 'PV_BATCH_PROGRESS',
        ...snap
      })
      .catch(() => undefined)
  }

  emitProgress()

  const concurrency = Math.min(3, Math.max(1, total))
  let cursor = 0

  const worker = async () => {
    while (cursor < total && !job.cancelled) {
      const idx = cursor++
      const it = items[idx]
      const res = await importSingleMedia({
        url: it.url,
        rawUrl: it.rawUrl,
        fallbackUrls: it.fallbackUrls,
        audioUrl: it.audioUrl,
        isDash: Boolean(it.isDash),
        mediaKind: it.mediaKind,
        fileName: it.fileName,
        groupId,
        pageTitle,
        sourceUrl,
        tabId,
        cookieStoreId,
        silent: true
      })
      if (res && res.ok) {
        if (res.duplicate) job.duplicates++
        else job.imported++
      } else {
        job.failed.push({ url: it.url, error: res?.error || '导入失败' })
      }
      job.done++
      emitProgress()
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))

  job.running = false
  emitProgress()

  // Trigger ONE single refresh + summary Toast inside PrismVault desktop!
  const successTotal = job.imported + job.duplicates
  if (successTotal > 0) {
    const parts = []
    if (job.imported > 0) parts.push(`新增 ${job.imported} 项`)
    if (job.duplicates > 0) parts.push(`去重同步 ${job.duplicates} 项`)
    await notifyBatchSummary(
      successTotal,
      `批量采集 ${parts.join('，')}`,
      settings.port,
      job.imported === 0 && job.duplicates > 0
    )
  }

  const finalRes = {
    ok: successTotal > 0,
    cancelled: job.cancelled,
    imported: job.imported,
    duplicates: job.duplicates,
    failed: job.failed
  }
  if (activeBatchJob === job) {
    activeBatchJob = null
  }
  return finalRes
}

async function notifyTabToast(tabId, text, tone = 'info') {
  if (!tabId || tabId < 0) return
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PV_SHOW_TOAST', text, tone })
  } catch {
    // restricted page
  }
}

async function captureVisibleTabAndImport(tab, groupId) {
  const settings = await getSettings()
  const targetGroupId = groupId !== undefined ? groupId : settings.selectedGroupId
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
    const resp = await fetch(dataUrl)
    const blob = await resp.blob()
    const cleanTitle = (tab.title || 'WebShot').replace(/[<>:"/\\|?*]/g, '_').slice(0, 42)
    const res = await uploadBlobToPrismVault(
      blob,
      {
        fileName: `截图_${cleanTitle}_${Date.now()}.png`,
        mimeType: 'image/png',
        sourceUrl: tab.url,
        pageTitle: tab.title,
        groupId: targetGroupId,
        autoDomainGroup: Boolean(settings.autoDomainGroup)
      },
      settings.port
    )
    if (res.ok) {
      await notifyTabToast(tab.id, `已将可见区域截图保存到 PrismVault`, 'success')
    } else {
      await notifyTabToast(tab.id, res.error || '截图保存失败，请确认 PrismVault 已启动', 'error')
    }
    return res
  } catch (err) {
    const msg = err instanceof Error ? err.message : '截图失败（系统页面不支持截图）'
    await notifyTabToast(tab.id, msg, 'error')
    return { ok: false, error: msg }
  }
}

async function captureRegionAndImport(tab, rect, groupId) {
  const settings = await getSettings()
  const targetGroupId = groupId !== undefined ? groupId : settings.selectedGroupId
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
    const resp = await fetch(dataUrl)
    const fullBlob = await resp.blob()
    const bitmap = await createImageBitmap(fullBlob)

    const dpr = Math.max(1, Number(rect.dpr) || 1)
    const sx = Math.max(0, Math.min(bitmap.width - 1, Math.round(rect.x * dpr)))
    const sy = Math.max(0, Math.min(bitmap.height - 1, Math.round(rect.y * dpr)))
    const sw = Math.max(2, Math.min(bitmap.width - sx, Math.round(rect.width * dpr)))
    const sh = Math.max(2, Math.min(bitmap.height - sy, Math.round(rect.height * dpr)))

    const canvas = new OffscreenCanvas(sw, sh)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh)
    bitmap.close()

    const croppedBlob = await canvas.convertToBlob({ type: 'image/png' })
    const cleanTitle = (tab.title || 'RegionShot').replace(/[<>:"/\\|?*]/g, '_').slice(0, 42)
    const res = await uploadBlobToPrismVault(
      croppedBlob,
      {
        fileName: `框选截图_${cleanTitle}_${sw}x${sh}.png`,
        mimeType: 'image/png',
        sourceUrl: tab.url,
        pageTitle: tab.title,
        groupId: targetGroupId,
        autoDomainGroup: Boolean(settings.autoDomainGroup)
      },
      settings.port
    )
    if (res.ok) {
      await notifyTabToast(tab.id, `已保存框选截图 (${sw}×${sh}) 到 PrismVault`, 'success')
    } else {
      await notifyTabToast(tab.id, res.error || '框选截图保存失败，请确认 PrismVault 已启动', 'error')
    }
    return res
  } catch (err) {
    const msg = err instanceof Error ? err.message : '框选截图失败'
    await notifyTabToast(tab.id, msg, 'error')
    return { ok: false, error: msg }
  }
}

// ===================== Passive Network Media Sniffer (Videos / HLS / Bilibili DASH / GIFs) =====================

function parseTwitterVideoKey(url) {
  // e.g. https://video.twimg.com/ext_tw_video/123456789/pu/pl/avc1/1280x720/xxx.m3u8
  // or   https://video.twimg.com/amplify_video/123456789/pl/xxx.m3u8
  const idMatch = /video\.twimg\.com\/(?:ext_tw_video|amplify_video|tweet_video)\/(\d+)/i.exec(url)
  if (!idMatch) return null
  const dimMatch = /\/(\d{3,4})x(\d{3,4})\//i.exec(url)
  const w = dimMatch ? Number(dimMatch[1]) : 0
  const h = dimMatch ? Number(dimMatch[2]) : 0
  return {
    videoKey: `tw:${idMatch[1]}`,
    width: w,
    height: h,
    pixels: w * h,
    isMaster: !dimMatch && /\.m3u8/i.test(url)
  }
}

function recordBilibiliDashSegment(tabId, url) {
  // Match Bilibili DASH .m4s tracks (e.g. -1-30080.m4s / -1-100026.m4s = video, -1-30280.m4s = audio)
  if (!/\.m4s(\?|$)/i.test(url)) return false
  if (!/(bilivideo\.com|akamaized\.net|hdslb\.com|biliapi)/i.test(url)) return false

  const trackMatch = /-(\d+)\.m4s(\?|$)/i.exec(url)
  if (!trackMatch) return false
  const trackId = Number(trackMatch[1])
  if (!Number.isFinite(trackId)) return false

  let entry = sniffedBiliDashByTab.get(tabId)
  if (!entry) {
    entry = { videoUrl: '', videoTrackId: 0, audioUrl: '', audioTrackId: 0, updatedAt: Date.now() }
    sniffedBiliDashByTab.set(tabId, entry)
  }

  // Bilibili audio track IDs are 30216 / 30232 / 30280 / 30250 / 30251
  const isAudio = trackId >= 30200 && trackId < 30300
  if (isAudio) {
    if (!entry.audioUrl || trackId >= entry.audioTrackId) {
      entry.audioUrl = url
      entry.audioTrackId = trackId
      entry.updatedAt = Date.now()
    }
  } else {
    // Video track IDs: 30016 (360P), 30032 (480P), 30064 (720P), 30080 (1080P), 30112 (1080P+), 30120 (4K), 1000xx
    if (!entry.videoUrl || trackId >= entry.videoTrackId) {
      entry.videoUrl = url
      entry.videoTrackId = trackId
      entry.updatedAt = Date.now()
    }
  }
  return true
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0 || !details.url || !/^https?:\/\//i.test(details.url)) return
    const url = details.url

    const handleRecord = () => {
      // 1. Bilibili DASH .m4s collector
      if (recordBilibiliDashSegment(details.tabId, url)) {
        schedulePersistSession()
        return
      }

      const isHls = /\.m3u8(\?|$)/i.test(url)
      const isVideo = /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url) || details.type === 'media'
      const isGif = /\.gif(\?|$)/i.test(url)
      if (!isHls && !isVideo && !isGif) return
      if (/\.ts(\?|$)/i.test(url) || /\.m4s(\?|$)/i.test(url)) return

      let list = sniffedMediaByTab.get(details.tabId)
      if (!list) {
        list = []
        sniffedMediaByTab.set(details.tabId, list)
      }

      // 2. Smart X/Twitter multi-variant HLS/MP4 deduplication (keep highest resolution per tweet video ID)
      const tw = parseTwitterVideoKey(url)
      if (tw) {
        const existingIdx = list.findIndex((x) => x.videoKey === tw.videoKey)
        const qualityLabel = tw.height > 0 ? `${Math.min(tw.width, tw.height)}P` : isHls ? 'M3U8' : 'MP4'
        if (existingIdx >= 0) {
          const cur = list[existingIdx]
          const curScore = (cur.isHls ? 0 : 1e9) + (cur.width || 0) * (cur.height || 0)
          const nextScore = (isHls ? 0 : 1e9) + tw.pixels
          if (nextScore > curScore) {
            list[existingIdx] = {
              ...cur,
              url,
              isHls,
              width: tw.width || cur.width,
              height: tw.height || cur.height,
              qualityLabel,
              capturedAt: Date.now()
            }
            schedulePersistSession()
          }
          return
        }
        list.unshift({
          url,
          videoKey: tw.videoKey,
          mediaKind: 'video',
          isHls,
          source: 'network',
          width: tw.width,
          height: tw.height,
          qualityLabel,
          siteTag: 'X/Twitter',
          capturedAt: Date.now()
        })
        if (list.length > MAX_SNIFFED_PER_TAB) list.length = MAX_SNIFFED_PER_TAB
        schedulePersistSession()
        return
      }

      if (list.some((x) => x.url === url)) return

      list.unshift({
        url,
        mediaKind: isHls || isVideo ? 'video' : 'gif',
        isHls,
        source: 'network',
        width: 0,
        height: 0,
        capturedAt: Date.now()
      })
      if (list.length > MAX_SNIFFED_PER_TAB) {
        list.length = MAX_SNIFFED_PER_TAB
      }
      schedulePersistSession()
    }

    if (sessionHydratePromise) {
      sessionHydratePromise.then(handleRecord)
    } else {
      ensureHydrated().then(handleRecord)
    }
  },
  { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other', 'image'] }
)

chrome.tabs.onRemoved.addListener((tabId) => {
  sniffedMediaByTab.delete(tabId)
  sniffedBiliDashByTab.delete(tabId)
  tabPathByTab.delete(tabId)
  schedulePersistSession()
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  let cleared = false
  if (changeInfo.url) {
    const nextPath = getOriginAndPath(changeInfo.url)
    const prevPath = tabPathByTab.get(tabId)
    if (nextPath && nextPath !== prevPath) {
      tabPathByTab.set(tabId, nextPath)
      sniffedMediaByTab.delete(tabId)
      sniffedBiliDashByTab.delete(tabId)
      cleared = true
    }
  }
  if (!cleared && changeInfo.status === 'loading' && changeInfo.url) {
    sniffedMediaByTab.delete(tabId)
    sniffedBiliDashByTab.delete(tabId)
    cleared = true
  }
  if (cleared) schedulePersistSession()
})

// ===================== Hierarchical Multi-Level Context Menus =====================

let rebuildingMenus = false
let pendingMenuRebuild = false
const MAX_MENU_ITEMS_TOTAL = 80

async function rebuildContextMenus() {
  if (rebuildingMenus) {
    pendingMenuRebuild = true
    return
  }
  rebuildingMenus = true
  try {
    await chrome.contextMenus.removeAll()

    chrome.contextMenus.create({
      id: 'pv-save-media-default',
      title: '保存到 PrismVault 棱镜匣',
      contexts: ['image', 'video']
    })

    if (cachedGroupTree.length > 0) {
      chrome.contextMenus.create({
        id: 'pv-save-media-group-parent',
        title: '保存到 PrismVault 指定分组',
        contexts: ['image', 'video']
      })

      let budget = MAX_MENU_ITEMS_TOTAL
      const addNodes = (nodes, parentMenuId, depth) => {
        for (const node of nodes) {
          if (budget <= 0) return
          const hasChildren = Array.isArray(node.children) && node.children.length > 0 && depth < 3
          if (hasChildren) {
            const branchId = `pv-branch:${node.id}`
            chrome.contextMenus.create({
              id: branchId,
              parentId: parentMenuId,
              title: node.name,
              contexts: ['image', 'video']
            })
            budget--
            if (budget <= 0) return
            // First item inside submenu: save directly to this parent group
            chrome.contextMenus.create({
              id: `pv-save-group:${node.id}`,
              parentId: branchId,
              title: `直接存入「${node.name}」`,
              contexts: ['image', 'video']
            })
            budget--
            chrome.contextMenus.create({
              id: `pv-sep:${node.id}`,
              parentId: branchId,
              type: 'separator',
              contexts: ['image', 'video']
            })
            addNodes(node.children, branchId, depth + 1)
          } else {
            chrome.contextMenus.create({
              id: `pv-save-group:${node.id}`,
              parentId: parentMenuId,
              title: node.name,
              contexts: ['image', 'video']
            })
            budget--
          }
        }
      }

      addNodes(cachedGroupTree, 'pv-save-media-group-parent', 0)
    }

    chrome.contextMenus.create({
      id: 'pv-capture-region',
      title: 'PrismVault：框选区域截图',
      contexts: ['page', 'selection', 'frame', 'image']
    })

    chrome.contextMenus.create({
      id: 'pv-capture-visible',
      title: 'PrismVault：截取当前可见区域',
      contexts: ['page', 'selection', 'frame']
    })

    chrome.contextMenus.create({
      id: 'pv-clip-article',
      title: 'PrismVault：采集整篇图文为 Markdown',
      contexts: ['page', 'selection', 'frame']
    })
  } catch {
    // ignore duplicate creation race
  } finally {
    hasBuiltMenus = true
    rebuildingMenus = false
    if (pendingMenuRebuild) {
      pendingMenuRebuild = false
      rebuildContextMenus().catch(() => undefined)
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  rebuildContextMenus().catch(() => undefined)
  fetchPrismVaultGroups().catch(() => undefined)
})

chrome.runtime.onStartup.addListener(() => {
  rebuildContextMenus().catch(() => undefined)
  fetchPrismVaultGroups().catch(() => undefined)
})

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  await ensureHydrated()
  if (!tab || !tab.id) return

  if (info.menuItemId === 'pv-capture-visible') {
    await captureVisibleTabAndImport(tab, undefined)
    return
  }

  if (info.menuItemId === 'pv-clip-article') {
    await extractAndClipArticle(tab, undefined)
    return
  }

  if (info.menuItemId === 'pv-capture-region') {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'PV_BEGIN_REGION_SELECT', groupId: undefined })
    } catch {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['siteRules.js', 'content.js'] })
        await chrome.tabs.sendMessage(tab.id, { type: 'PV_BEGIN_REGION_SELECT', groupId: undefined })
      } catch {
        // ignore on chrome:// pages
      }
    }
    return
  }

  if (
    info.menuItemId === 'pv-save-media-default' ||
    String(info.menuItemId).startsWith('pv-save-group:')
  ) {
    const mediaUrl = info.srcUrl
    if (!mediaUrl) return
    const explicitGroupId = String(info.menuItemId).startsWith('pv-save-group:')
      ? Number(String(info.menuItemId).slice('pv-save-group:'.length))
      : undefined
    const mediaKind = info.mediaType === 'video' ? 'video' : PrismVaultSiteRules.classifyMediaKind(mediaUrl)

    await notifyTabToast(tab.id, '正在保存到 PrismVault...', 'loading')
    const res = await importSingleMedia({
      url: mediaUrl,
      mediaKind,
      sourceUrl: info.pageUrl || tab.url,
      pageTitle: tab.title,
      groupId: explicitGroupId,
      tabId: tab.id,
      cookieStoreId: tab.cookieStoreId
    })
    if (res.ok) {
      const targetName =
        explicitGroupId != null
          ? cachedFlatGroups.find((g) => g.id === explicitGroupId)?.fullPath
          : null
      const suffix = targetName ? `「${targetName}」` : 'PrismVault'
      await notifyTabToast(
        tab.id,
        res.duplicate ? `素材已存在，已同步到 ${suffix}` : `已保存到 ${suffix}`,
        'success'
      )
      fetchPrismVaultGroups().catch(() => undefined)
    } else {
      await notifyTabToast(tab.id, res.error || '保存失败，请确认 PrismVault 已启动', 'error')
    }
  }
})

async function extractAndClipArticle(tab, groupId) {
  const settings = await getSettings()
  const targetGroupId = groupId !== undefined ? groupId : settings.selectedGroupId
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const selectors = [
          'article',
          '[role="main"]',
          '.post-content',
          '.article-content',
          '.entry-content',
          '.RichContent-inner',
          '#js_content',
          'main'
        ]
        let root = null
        for (const sel of selectors) {
          const el = document.querySelector(sel)
          if (el && (el.innerText || '').trim().length > 120) {
            root = el
            break
          }
        }
        if (!root) {
          let best = document.body
          let bestScore = 0
          document.querySelectorAll('div, section').forEach((el) => {
            const pLen = Array.from(el.querySelectorAll(':scope > p')).reduce(
              (s, p) => s + (p.innerText || '').trim().length,
              0
            )
            if (pLen > bestScore) {
              bestScore = pLen
              best = el
            }
          })
          root = best
        }

        const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'NAV', 'FOOTER', 'ASIDE', 'SVG', 'IFRAME', 'FORM', 'BUTTON'])
        const images = []
        const seenImgs = new Set()

        const absUrl = (raw) => {
          if (!raw) return ''
          try {
            return new URL(raw, location.href).href
          } catch {
            return ''
          }
        }

        const toMd = (node) => {
          if (node.nodeType === Node.TEXT_NODE) {
            return (node.nodeValue || '').replace(/\s+/g, ' ')
          }
          if (node.nodeType !== Node.ELEMENT_NODE) return ''
          const el = node
          if (SKIP_TAGS.has(el.tagName)) return ''
          const tag = el.tagName

          if (tag === 'BR') return '\n'
          if (tag === 'HR') return '\n\n---\n\n'
          if (tag === 'IMG') {
            const rawSrc =
              el.getAttribute('data-original') ||
              el.getAttribute('data-actualsrc') ||
              el.getAttribute('data-src') ||
              el.currentSrc ||
              el.getAttribute('src') ||
              ''
            const src = absUrl(rawSrc)
            if (!src || !/^https?:\/\//i.test(src)) return ''
            const nw = el.naturalWidth || Number(el.getAttribute('width')) || 0
            const nh = el.naturalHeight || Number(el.getAttribute('height')) || 0
            if (nw > 0 && nh > 0 && nw < 80 && nh < 80) return ''
            const alt = (el.getAttribute('alt') || '').replace(/[\[\]\r\n]/g, ' ').trim()
            if (!seenImgs.has(src) && images.length < 60) {
              seenImgs.add(src)
              images.push({ url: src, alt })
            }
            return `\n\n![${alt}](${src})\n\n`
          }

          if (tag === 'PRE') {
            const code = el.textContent || ''
            const langEl = el.querySelector('code')
            const langMatch = langEl ? /language-([a-z0-9_+-]+)/i.exec(langEl.className || '') : null
            const lang = langMatch ? langMatch[1] : ''
            return `\n\n\`\`\`${lang}\n${code.replace(/\n+$/, '')}\n\`\`\`\n\n`
          }

          const inner = Array.from(el.childNodes).map(toMd).join('')
          const trimmed = inner.trim()

          if (/^H[1-6]$/.test(tag)) {
            const lvl = Number(tag[1])
            return trimmed ? `\n\n${'#'.repeat(lvl)} ${trimmed}\n\n` : ''
          }
          if (tag === 'P' || tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'MAIN') {
            return trimmed ? `\n\n${trimmed}\n\n` : ''
          }
          if (tag === 'BLOCKQUOTE') {
            if (!trimmed) return ''
            return `\n\n${trimmed.split('\n').map((l) => `> ${l}`).join('\n')}\n\n`
          }
          if (tag === 'STRONG' || tag === 'B') return trimmed ? `**${trimmed}**` : ''
          if (tag === 'EM' || tag === 'I') return trimmed ? `*${trimmed}*` : ''
          if (tag === 'CODE') return trimmed ? `\`${trimmed}\`` : ''
          if (tag === 'A') {
            const href = absUrl(el.getAttribute('href') || '')
            if (href && /^https?:\/\//i.test(href) && trimmed) return `[${trimmed}](${href})`
            return inner
          }
          if (tag === 'LI') {
            return trimmed ? `- ${trimmed}\n` : ''
          }
          if (tag === 'UL' || tag === 'OL') {
            return trimmed ? `\n\n${trimmed}\n\n` : ''
          }
          return inner
        }

        const rawMd = toMd(root)
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim()

        const h1 = document.querySelector('h1')
        const title = (h1 && h1.innerText.trim()) || document.title || '网页文章'
        return {
          title: title.slice(0, 120),
          url: location.href,
          markdown: rawMd,
          images
        }
      }
    })

    const article = results?.[0]?.result
    if (!article || !article.markdown) {
      await notifyTabToast(tab.id, '未提取到文章正文内容', 'error')
      return { ok: false, error: '未提取到文章正文内容' }
    }

    await notifyTabToast(tab.id, '正在保存文章与配图到 PrismVault...', 'loading')
    const cookie = await getCookieHeaderForUrl(tab.url, tab.cookieStoreId)
    const base = getApiBase(settings.port)
    const resp = await fetchWithTimeout(
      `${base}/api/import/article`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PrismVault-Client': 'browser-extension/1.2.0'
        },
        body: JSON.stringify({
          title: article.title,
          url: article.url,
          markdown: article.markdown,
          images: article.images,
          groupId: targetGroupId,
          autoDomainGroup: Boolean(settings.autoDomainGroup),
          referer: tab.url,
          userAgent: navigator.userAgent,
          cookie: cookie || undefined
        })
      },
      180_000
    )
    const data = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }))
    if (data.ok) {
      const imgTxt = data.downloadedImages > 0 ? `（含 ${data.downloadedImages} 张配图）` : ''
      await notifyTabToast(tab.id, `已保存文章到 PrismVault${imgTxt}`, 'success')
      fetchPrismVaultGroups().catch(() => undefined)
    } else {
      await notifyTabToast(tab.id, data.error || '采集文章失败', 'error')
    }
    return data
  } catch (err) {
    const msg = err instanceof Error ? err.message : '当前页面不支持文章采集'
    await notifyTabToast(tab.id, msg, 'error')
    return { ok: false, error: msg }
  }
}

// ===================== Runtime Message Router =====================

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false

  ;(async () => {
    await ensureHydrated()
    switch (msg.type) {
      case 'PV_GET_SETTINGS': {
        sendResponse(await getSettings())
        return
      }
      case 'PV_SAVE_SETTINGS': {
        const next = await saveSettings(msg.patch || {})
        sendResponse(next)
        return
      }
      case 'PV_PING': {
        sendResponse(await pingPrismVault(msg.port))
        return
      }
      case 'PV_GET_GROUPS': {
        sendResponse(await fetchPrismVaultGroups(msg.port))
        return
      }
      case 'PV_FOCUS_APP': {
        const settings = await getSettings()
        try {
          await fetchWithTimeout(
            `${getApiBase(settings.port)}/api/focus`,
            {
              method: 'POST',
              headers: { 'X-PrismVault-Client': 'browser-extension/1.0.0' }
            },
            3000
          )
          sendResponse({ ok: true })
        } catch {
          sendResponse({ ok: false })
        }
        return
      }
      case 'PV_GET_BATCH_STATE': {
        if (activeBatchJob) {
          sendResponse({
            running: activeBatchJob.running,
            cancelled: activeBatchJob.cancelled,
            done: activeBatchJob.done,
            total: activeBatchJob.total,
            imported: activeBatchJob.imported,
            duplicates: activeBatchJob.duplicates,
            failed: activeBatchJob.failed,
            failedCount: activeBatchJob.failed.length,
            startedAt: activeBatchJob.startedAt
          })
          return
        }
        try {
          const data = await chrome.storage.session?.get('pv_batch_state')
          sendResponse(data?.pv_batch_state || { running: false })
        } catch {
          sendResponse({ running: false })
        }
        return
      }
      case 'PV_CANCEL_BATCH': {
        if (activeBatchJob) {
          activeBatchJob.cancelled = true
          sendResponse({ ok: true })
        } else {
          sendResponse({ ok: false })
        }
        return
      }
      case 'PV_IMPORT_SINGLE': {
        const payload = { ...(msg.payload || {}) }
        if (payload.tabId == null && sender.tab?.id) {
          payload.tabId = sender.tab.id
        }
        if (payload.cookieStoreId == null && sender.tab?.cookieStoreId) {
          payload.cookieStoreId = sender.tab.cookieStoreId
        }
        const res = await importSingleMedia(payload)
        if (res.ok) {
          fetchPrismVaultGroups().catch(() => undefined)
        }
        sendResponse(res)
        return
      }
      case 'PV_IMPORT_BATCH': {
        const res = await importBatchMedia(
          msg.items || [],
          msg.groupId,
          msg.pageTitle,
          msg.sourceUrl,
          msg.tabId,
          msg.cookieStoreId || sender.tab?.cookieStoreId
        )
        if (res.ok) {
          fetchPrismVaultGroups().catch(() => undefined)
        }
        sendResponse(res)
        return
      }
      case 'PV_SCAN_TAB_MEDIA': {
        const tabId = msg.tabId
        if (!tabId) {
          sendResponse({ ok: false, items: [] })
          return
        }
        let domItems = []
        let pageTitle = ''
        let pageUrl = ''
        try {
          const resp = await chrome.tabs.sendMessage(tabId, { type: 'PV_SCAN_DOM_MEDIA' })
          if (resp && Array.isArray(resp.items)) {
            domItems = resp.items
            pageTitle = resp.pageTitle || ''
            pageUrl = resp.pageUrl || ''
          }
        } catch {
          try {
            await chrome.scripting.executeScript({ target: { tabId }, files: ['siteRules.js', 'content.js'] })
            const resp = await chrome.tabs.sendMessage(tabId, { type: 'PV_SCAN_DOM_MEDIA' })
            if (resp && Array.isArray(resp.items)) {
              domItems = resp.items
              pageTitle = resp.pageTitle || ''
              pageUrl = resp.pageUrl || ''
            }
          } catch {
            // restricted page
          }
        }

        const merged = domItems.slice()
        const seen = new Set(merged.map((i) => i.url))

        // Merge network-sniffed Bilibili DASH pair if page DOM didn't already yield one (e.g. SPA switch)
        const dashPair = sniffedBiliDashByTab.get(tabId)
        const hasDomDash = merged.some((i) => i.isDash)
        if (dashPair && dashPair.videoUrl && !hasDomDash && !seen.has(dashPair.videoUrl)) {
          seen.add(dashPair.videoUrl)
          merged.unshift({
            url: dashPair.videoUrl,
            audioUrl: dashPair.audioUrl || undefined,
            isDash: true,
            mediaKind: 'video',
            siteTag: 'B站',
            qualityLabel: dashPair.audioUrl ? 'B站 音画合并' : 'B站 DASH',
            width: 0,
            height: 0,
            fileName: `${(pageTitle || 'BiliVideo').replace(/[<>:"/\\|?*]/g, '_').slice(0, 60)}.mp4`
          })
        }

        // Merge with network-sniffed videos / HLS / GIFs
        const sniffed = sniffedMediaByTab.get(tabId) || []
        for (const s of sniffed) {
          if (!seen.has(s.url)) {
            seen.add(s.url)
            const up = PrismVaultSiteRules.upgradeMediaUrl(s.url, pageUrl)
            merged.unshift({
              url: up.url,
              rawUrl: s.url,
              fallbackUrls: Array.isArray(up.fallbackUrls) ? up.fallbackUrls : [],
              previewUrl: s.url,
              mediaKind: s.mediaKind,
              isHls: Boolean(s.isHls),
              upgraded: up.upgraded,
              siteTag: s.siteTag || up.siteTag,
              qualityLabel: s.qualityLabel || '',
              width: s.width || 0,
              height: s.height || 0,
              fileName: inferFileNameFromUrl(up.url, s.isHls ? 'StreamVideo.mp4' : 'WebVideo.mp4')
            })
          }
        }

        sendResponse({ ok: true, items: merged, pageTitle, pageUrl })
        return
      }
      case 'PV_CAPTURE_VISIBLE': {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
        if (!activeTab) {
          sendResponse({ ok: false, error: '未找到当前标签页' })
          return
        }
        sendResponse(await captureVisibleTabAndImport(activeTab, msg.groupId))
        return
      }
      case 'PV_START_REGION_CAPTURE': {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
        if (!activeTab || !activeTab.id) {
          sendResponse({ ok: false, error: '未找到当前标签页' })
          return
        }
        try {
          await chrome.tabs.sendMessage(activeTab.id, {
            type: 'PV_BEGIN_REGION_SELECT',
            groupId: msg.groupId
          })
          sendResponse({ ok: true })
        } catch {
          try {
            await chrome.scripting.executeScript({
              target: { tabId: activeTab.id },
              files: ['siteRules.js', 'content.js']
            })
            await chrome.tabs.sendMessage(activeTab.id, {
              type: 'PV_BEGIN_REGION_SELECT',
              groupId: msg.groupId
            })
            sendResponse({ ok: true })
          } catch {
            sendResponse({ ok: false, error: '当前页面不支持框选截图（如浏览器内置设置页）' })
          }
        }
        return
      }
      case 'PV_COMPLETE_REGION_CAPTURE': {
        if (!sender.tab) {
          sendResponse({ ok: false, error: '缺少标签页信息' })
          return
        }
        sendResponse(await captureRegionAndImport(sender.tab, msg.rect, msg.groupId))
        return
      }
      case 'PV_CLIP_ARTICLE': {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
        if (!activeTab || !activeTab.id) {
          sendResponse({ ok: false, error: '未找到当前标签页' })
          return
        }
        sendResponse(await extractAndClipArticle(activeTab, msg.groupId))
        return
      }
      default:
        sendResponse({ ok: false, error: 'Unknown message' })
    }
  })()

  return true
})
