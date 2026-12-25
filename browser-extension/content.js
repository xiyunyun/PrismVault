/* global chrome, PrismVaultSiteRules */
;(function () {
  if (window.__PRISMVAULT_CONTENT_LOADED__) return
  window.__PRISMVAULT_CONTENT_LOADED__ = true

  const initialPagePathname = location.pathname
  const scannedCanvasRefs = new Map()
  let canvasRefSeq = 0
  let dragDockEnabled = true
  let currentDragMedia = null
  let shadowHost = null
  let shadowRoot = null
  let dockEl = null
  let cascadeLayerEl = null
  let toastEl = null
  let toastTimer = null
  let dockHideTimer = null
  let cascadeCloseTimer = null
  let cachedGroupTree = []
  let lastGroupTreeJson = ''
  let lastGroupsFetchedAt = 0
  let regionOverlayEl = null

  // Currently opened cascading menus: array of { parentNode, parentPath, anchorRect, level }
  let activeCascades = []

  // Sync settings initially (groups are fetched lazily on first dragstart to avoid waking SW on every page load)
  chrome.runtime.sendMessage({ type: 'PV_GET_SETTINGS' }, (res) => {
    if (chrome.runtime.lastError || !res) return
    dragDockEnabled = res.dragDockEnabled !== false
  })

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.dragDockEnabled) {
      dragDockEnabled = changes.dragDockEnabled.newValue !== false
    }
  })

  // ===================== Isolated Shadow DOM Host =====================

  function ensureShadowRoot() {
    if (shadowRoot && shadowHost && document.documentElement.contains(shadowHost)) {
      return shadowRoot
    }
    shadowHost = document.createElement('div')
    shadowHost.id = 'prismvault-clipper-root'
    shadowHost.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:"Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI",sans-serif;'
    shadowRoot = shadowHost.attachShadow({ mode: 'open' })

    const style = document.createElement('style')
    style.textContent = `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      .pv-dock {
        position: fixed;
        left: 50%;
        bottom: 22px;
        transform: translateX(-50%) translateY(130%);
        opacity: 0;
        pointer-events: none;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        border-radius: 16px;
        background: rgba(18, 22, 34, 0.90);
        backdrop-filter: blur(18px) saturate(160%);
        -webkit-backdrop-filter: blur(18px) saturate(160%);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(96, 205, 255, 0.16);
        color: #f4f7fb;
        transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;
        max-width: 92vw;
      }
      .pv-dock.visible {
        transform: translateX(-50%) translateY(0);
        opacity: 1;
        pointer-events: auto;
      }
      .pv-dock-brand {
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 0 10px 0 4px;
        border-right: 1px solid rgba(255, 255, 255, 0.12);
        font-size: 12px;
        font-weight: 600;
        color: #60cdff;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .pv-dock-zones {
        display: flex;
        align-items: center;
        gap: 8px;
        overflow-x: auto;
        max-width: calc(92vw - 170px);
        scrollbar-width: none;
        padding: 2px 0;
      }
      .pv-dock-zones::-webkit-scrollbar {
        display: none;
      }
      .pv-dock-zone {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 40px;
        padding: 0 13px;
        border-radius: 10px;
        border: 1.5px dashed rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.06);
        color: #e2e8f0;
        font-size: 12.5px;
        font-weight: 500;
        white-space: nowrap;
        max-width: 190px;
        flex-shrink: 0;
        transition: all 130ms ease;
      }
      .pv-dock-zone.primary {
        border-color: rgba(96, 205, 255, 0.5);
        background: rgba(0, 120, 212, 0.22);
        color: #ffffff;
      }
      .pv-dock-zone.has-open-menu {
        border-style: solid;
        border-color: rgba(96, 205, 255, 0.72);
        background: rgba(96, 205, 255, 0.18);
        color: #ffffff;
      }
      .pv-dock-zone.drag-over {
        transform: scale(1.04);
        border-style: solid;
        border-color: #60cdff;
        background: rgba(0, 120, 212, 0.58);
        color: #ffffff;
        box-shadow: 0 0 18px rgba(96, 205, 255, 0.45);
      }
      .pv-dock-zone > *,
      .pv-submenu-item > *,
      .pv-submenu-item-left > * {
        pointer-events: none;
      }
      .pv-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        flex-shrink: 0;
      }
      .pv-zone-name {
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pv-zone-arrow {
        font-size: 10px;
        opacity: 0.72;
        margin-left: 2px;
        flex-shrink: 0;
      }

      /* Multi-level Cascading Submenus (rendered above dock / beside parent menu) */
      .pv-cascade-layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
      }
      .pv-submenu {
        position: fixed;
        min-width: 185px;
        max-width: 245px;
        max-height: 320px;
        overflow-y: auto;
        padding: 6px;
        border-radius: 13px;
        background: rgba(20, 24, 38, 0.94);
        backdrop-filter: blur(18px) saturate(160%);
        -webkit-backdrop-filter: blur(18px) saturate(160%);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 16px 42px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(96, 205, 255, 0.14);
        color: #f1f5f9;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        gap: 3px;
        animation: pv-pop-in 120ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .pv-submenu::-webkit-scrollbar {
        width: 5px;
      }
      .pv-submenu::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.18);
        border-radius: 99px;
      }
      @keyframes pv-pop-in {
        from { opacity: 0; transform: translateY(6px) scale(0.97); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .pv-submenu-header {
        padding: 4px 8px 6px;
        margin-bottom: 2px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.09);
        font-size: 11px;
        font-weight: 600;
        color: #94a3b8;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pv-submenu-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-height: 34px;
        padding: 6px 9px;
        border-radius: 8px;
        border: 1.5px solid transparent;
        background: rgba(255, 255, 255, 0.03);
        color: #e2e8f0;
        font-size: 12.5px;
        font-weight: 500;
        transition: all 110ms ease;
      }
      .pv-submenu-item-left {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
      }
      .pv-submenu-item.has-open-menu {
        background: rgba(96, 205, 255, 0.16);
        border-color: rgba(96, 205, 255, 0.55);
        color: #ffffff;
      }
      .pv-submenu-item.drag-over {
        background: rgba(0, 120, 212, 0.62);
        border-color: #60cdff;
        color: #ffffff;
        box-shadow: 0 0 12px rgba(96, 205, 255, 0.35);
      }
      .pv-submenu-chevron {
        font-size: 10px;
        color: #94a3b8;
        flex-shrink: 0;
      }
      .pv-submenu-item.drag-over .pv-submenu-chevron,
      .pv-submenu-item.has-open-menu .pv-submenu-chevron {
        color: #ffffff;
      }

      .pv-toast {
        position: fixed;
        right: 22px;
        bottom: 22px;
        padding: 10px 15px;
        border-radius: 11px;
        background: rgba(18, 22, 34, 0.92);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
        color: #f8fafc;
        font-size: 13px;
        font-weight: 500;
        display: flex;
        align-items: center;
        gap: 8px;
        opacity: 0;
        transform: translateY(14px);
        transition: opacity 180ms ease, transform 180ms ease;
        pointer-events: none;
        max-width: 380px;
      }
      .pv-toast.visible {
        opacity: 1;
        transform: translateY(0);
      }
      .pv-toast.success { border-color: rgba(52, 211, 153, 0.65); }
      .pv-toast.error { border-color: rgba(248, 113, 113, 0.65); }
      .pv-toast-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        flex-shrink: 0;
        background: #60cdff;
      }
      .pv-toast.success .pv-toast-dot { background: #34d399; }
      .pv-toast.error .pv-toast-dot { background: #f87171; }

      .pv-region-overlay {
        position: fixed;
        inset: 0;
        pointer-events: auto;
        cursor: crosshair;
        background: rgba(8, 11, 18, 0.42);
        user-select: none;
      }
      .pv-region-hint {
        position: fixed;
        top: 18px;
        left: 50%;
        transform: translateX(-50%);
        padding: 8px 16px;
        border-radius: 999px;
        background: rgba(18, 22, 34, 0.92);
        border: 1px solid rgba(96, 205, 255, 0.45);
        color: #f8fafc;
        font-size: 12.5px;
        font-weight: 500;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
        pointer-events: none;
      }
      .pv-region-box {
        position: fixed;
        border: 2px solid #60cdff;
        background: rgba(96, 205, 255, 0.08);
        box-shadow: 0 0 0 9999px rgba(8, 11, 18, 0.45);
        pointer-events: none;
        display: none;
      }
      .pv-region-dims {
        position: absolute;
        top: -28px;
        left: 0;
        padding: 3px 8px;
        border-radius: 6px;
        background: rgba(0, 120, 212, 0.92);
        color: #ffffff;
        font-size: 11px;
        font-family: Consolas, monospace;
        white-space: nowrap;
      }
    `
    shadowRoot.appendChild(style)
    document.documentElement.appendChild(shadowHost)
    return shadowRoot
  }

  function showToast(text, tone = 'info') {
    const root = ensureShadowRoot()
    if (!toastEl) {
      toastEl = document.createElement('div')
      toastEl.className = 'pv-toast'
      toastEl.innerHTML = '<span class="pv-toast-dot"></span><span class="pv-toast-text"></span>'
      root.appendChild(toastEl)
    }
    toastEl.className = `pv-toast ${tone}`
    toastEl.querySelector('.pv-toast-text').textContent = text
    void toastEl.offsetWidth
    toastEl.classList.add('visible')
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove('visible')
    }, tone === 'loading' ? 6000 : 2800)
  }

  // ===================== Image / Media Extraction Helper (Overlay-Piercing + Blob/Canvas) =====================

  function readBlobAsDataUrl(blobUrl) {
    return fetch(blobUrl)
      .then((r) => r.blob())
      .then(
        (blob) =>
          new Promise((resolve, reject) => {
            if (!blob || blob.size === 0) {
              reject(new Error('Empty blob'))
              return
            }
            const reader = new FileReader()
            reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '')
            reader.onerror = () => reject(new Error('FileReader error'))
            reader.readAsDataURL(blob)
          })
      )
  }

  function extractCssBgUrl(el) {
    if (!el || !(el instanceof Element)) return ''
    try {
      const bg = getComputedStyle(el).backgroundImage
      if (!bg || bg === 'none' || !bg.includes('url(')) return ''
      const m = /url\(["']?([^"')]+)["']?\)/.exec(bg)
      if (!m || !m[1]) return ''
      const abs = PrismVaultSiteRules.resolveAbsoluteUrl(m[1], location.href)
      if (abs && (/^https?:\/\//i.test(abs) || abs.startsWith('blob:'))) return abs
    } catch {
      // ignore
    }
    return ''
  }

  function extractMediaFromSingleNode(el) {
    if (!el || !(el instanceof Element)) return null
    const img = el.tagName === 'IMG' ? el : el.querySelector?.('img')
    const vid = el.tagName === 'VIDEO' ? el : el.querySelector?.('video')
    const canvas = el.tagName === 'CANVAS' ? el : null

    if (vid) {
      const src = vid.currentSrc || vid.src || vid.querySelector('source')?.src || ''
      if (src && /^https?:\/\//i.test(src)) {
        return { url: src, mediaKind: 'video' }
      }
    }

    if (img) {
      if (img.naturalWidth > 0 && img.naturalHeight > 0 && img.naturalWidth < 48 && img.naturalHeight < 48) {
        return null
      }
      const parentA = img.closest('a[href]')
      if (parentA) {
        const href = PrismVaultSiteRules.resolveAbsoluteUrl(parentA.getAttribute('href'), location.href)
        if (href && /\.(jpg|jpeg|png|webp|gif|avif|bmp)(\?|$)/i.test(href)) {
          return { url: href, mediaKind: PrismVaultSiteRules.classifyMediaKind(href) }
        }
      }

      const dataCandidates = [
        img.getAttribute('data-original'),
        img.getAttribute('data-orig'),
        img.getAttribute('data-hi-res-src'),
        img.getAttribute('data-large-file-url'),
        img.getAttribute('data-src'),
        img.getAttribute('data-lazy-src')
      ]
      for (const cand of dataCandidates) {
        const abs = PrismVaultSiteRules.resolveAbsoluteUrl(cand, location.href)
        if (abs && /^https?:\/\//i.test(abs)) {
          return { url: abs, mediaKind: PrismVaultSiteRules.classifyMediaKind(abs) }
        }
      }

      const bestSrcset = PrismVaultSiteRules.pickBestFromSrcset(img.getAttribute('srcset'), location.href)
      if (bestSrcset) {
        return { url: bestSrcset, mediaKind: PrismVaultSiteRules.classifyMediaKind(bestSrcset) }
      }

      const src = img.currentSrc || img.src || ''
      if (src && (/^https?:\/\//i.test(src) || src.startsWith('data:image/') || src.startsWith('blob:'))) {
        return { url: src, mediaKind: PrismVaultSiteRules.classifyMediaKind(src) }
      }
    }

    if (canvas && canvas.width >= 120 && canvas.height >= 120) {
      try {
        const dataUrl = canvas.toDataURL('image/png')
        if (dataUrl && dataUrl.length > 256) {
          return { url: dataUrl, mediaKind: 'image' }
        }
      } catch {
        // tainted cross-origin canvas
      }
    }

    return null
  }

  function extractBestMediaFromDragEvent(e) {
    const targetTag = e.target && e.target.tagName ? e.target.tagName : ''
    if (targetTag !== 'IMG' && targetTag !== 'VIDEO' && targetTag !== 'CANVAS') {
      const selText = window.getSelection ? String(window.getSelection()).trim() : ''
      if (selText.length > 0) return null
    }

    // 1. Direct target check
    const direct = extractMediaFromSingleNode(e.target)
    if (direct) return direct

    // 2. Pierce transparent click-shield overlays (Pinterest, Huaban, Xiaohongshu, Google Images, ArtStation)
    if (typeof document.elementsFromPoint === 'function' && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      const stack = document.elementsFromPoint(e.clientX, e.clientY)
      for (let i = 0; i < Math.min(stack.length, 10); i++) {
        const node = stack[i]
        if (!node || node === shadowHost) continue
        if (node.tagName === 'IMG' || node.tagName === 'VIDEO' || node.tagName === 'CANVAS') {
          const hit = extractMediaFromSingleNode(node)
          if (hit) return hit
        }
      }
      // Check CSS background-image on hovered layers
      for (let i = 0; i < Math.min(stack.length, 6); i++) {
        const bgUrl = extractCssBgUrl(stack[i])
        if (bgUrl) {
          return { url: bgUrl, mediaKind: PrismVaultSiteRules.classifyMediaKind(bgUrl) }
        }
      }
    }

    // 3. Fallback to dataTransfer HTML snippet (e.g. dragged <img src="..."> inside a link)
    try {
      const html = e.dataTransfer?.getData('text/html') || ''
      const m = /<img[^>]+src=["']([^"']+)["']/i.exec(html)
      if (m && m[1]) {
        const abs = PrismVaultSiteRules.resolveAbsoluteUrl(m[1], location.href)
        if (abs && (/^https?:\/\//i.test(abs) || abs.startsWith('data:image/') || abs.startsWith('blob:'))) {
          return { url: abs, mediaKind: PrismVaultSiteRules.classifyMediaKind(abs) }
        }
      }
    } catch {
      // ignore
    }

    return null
  }

  // ===================== Interaction #2: Multi-Level Cascading Drag-and-Drop Dock =====================

  function cancelCascadeClose() {
    if (cascadeCloseTimer) {
      clearTimeout(cascadeCloseTimer)
      cascadeCloseTimer = null
    }
  }

  function scheduleCascadeClose() {
    cancelCascadeClose()
    cascadeCloseTimer = setTimeout(() => {
      activeCascades = []
      renderCascadeMenus()
      syncDockOpenHighlight()
    }, 260)
  }

  function clearCascadesImmediate() {
    cancelCascadeClose()
    activeCascades = []
    if (cascadeLayerEl) cascadeLayerEl.innerHTML = ''
    syncDockOpenHighlight()
  }

  function syncDockOpenHighlight() {
    if (!dockEl) return
    const activeRootId = activeCascades.length > 0 ? activeCascades[0].parentNode.id : null
    dockEl.querySelectorAll('.pv-dock-zone[data-group-id]').forEach((el) => {
      const gid = Number(el.getAttribute('data-group-id'))
      el.classList.toggle('has-open-menu', activeRootId != null && gid === activeRootId)
    })
  }

  async function commitDropToGroup(groupId, displayPath) {
    hideDockImmediate()
    const media = currentDragMedia
    currentDragMedia = null
    if (!media || !media.url) return

    const label = groupId == null ? 'PrismVault' : `「${displayPath}」`
    showToast(`正在保存到 ${label}...`, 'loading')

    let payloadUrl = media.url
    if (payloadUrl.startsWith('blob:')) {
      try {
        payloadUrl = await readBlobAsDataUrl(payloadUrl)
      } catch {
        showToast('无法读取页面临时 Blob 图片', 'error')
        return
      }
    }

    chrome.runtime.sendMessage(
      {
        type: 'PV_IMPORT_SINGLE',
        payload: {
          url: payloadUrl,
          mediaKind: media.mediaKind,
          sourceUrl: location.href,
          pageTitle: document.title,
          groupId
        }
      },
      (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) {
          showToast(res?.error || '保存失败，请确认 PrismVault 已启动', 'error')
        } else {
          showToast(res.duplicate ? `素材已存在，已同步到 ${label}` : `已保存到 ${label}`, 'success')
        }
      }
    )
  }

  function openCascadeAtLevel(level, parentNode, parentPath, anchorRect) {
    cancelCascadeClose()
    const existing = activeCascades[level]
    if (existing && existing.parentNode.id === parentNode.id) {
      if (activeCascades.length > level + 1) {
        activeCascades = activeCascades.slice(0, level + 1)
        renderCascadeMenus(level + 1)
      }
      return
    }
    activeCascades = [
      ...activeCascades.slice(0, level),
      { level, parentNode, parentPath, anchorRect }
    ]
    renderCascadeMenus(level)
    syncDockOpenHighlight()
  }

  function syncSubmenuOpenHighlights() {
    if (!cascadeLayerEl) return
    const menus = cascadeLayerEl.querySelectorAll('.pv-submenu[data-level]')
    menus.forEach((menuEl) => {
      const lvl = Number(menuEl.getAttribute('data-level'))
      const nextOpenId = activeCascades[lvl + 1]?.parentNode?.id ?? null
      menuEl.querySelectorAll('.pv-submenu-item[data-group-id]').forEach((rowEl) => {
        const gid = Number(rowEl.getAttribute('data-group-id'))
        rowEl.classList.toggle('has-open-menu', nextOpenId != null && gid === nextOpenId)
      })
    })
  }

  function renderCascadeMenus(fromLevel = 0) {
    const root = ensureShadowRoot()
    if (!cascadeLayerEl) {
      cascadeLayerEl = document.createElement('div')
      cascadeLayerEl.className = 'pv-cascade-layer'
      root.appendChild(cascadeLayerEl)
    }

    // Remove only submenu levels >= fromLevel so parent menus keep scrollTop and never flicker!
    cascadeLayerEl.querySelectorAll('.pv-submenu[data-level]').forEach((el) => {
      const lvl = Number(el.getAttribute('data-level'))
      if (lvl >= fromLevel) el.remove()
    })

    if (activeCascades.length === 0) return

    const vw = window.innerWidth
    const vh = window.innerHeight
    const MENU_W = 215
    const GAP = 8

    for (let i = fromLevel; i < activeCascades.length; i++) {
      const entry = activeCascades[i]
      const children = Array.isArray(entry.parentNode.children) ? entry.parentNode.children : []
      if (children.length === 0) continue

      const menu = document.createElement('div')
      menu.className = 'pv-submenu'
      menu.setAttribute('data-level', String(i))

      const header = document.createElement('div')
      header.className = 'pv-submenu-header'
      header.textContent = `${entry.parentPath}（子分组）`
      menu.appendChild(header)

      const nextOpenId = activeCascades[i + 1]?.parentNode?.id ?? null

      menu.addEventListener('dragover', (e) => {
        e.preventDefault()
        cancelCascadeClose()
      })
      menu.addEventListener('dragleave', (e) => {
        if (!menu.contains(e.relatedTarget)) {
          scheduleCascadeClose()
        }
      })

      for (const child of children) {
        const childPath = `${entry.parentPath} / ${child.name}`
        const hasGrandchildren = Array.isArray(child.children) && child.children.length > 0

        const row = document.createElement('div')
        row.className = `pv-submenu-item${nextOpenId === child.id ? ' has-open-menu' : ''}`
        row.setAttribute('data-group-id', String(child.id))
        row.title = `松开鼠标保存到「${childPath}」`

        const left = document.createElement('div')
        left.className = 'pv-submenu-item-left'
        const dot = document.createElement('span')
        dot.className = 'pv-dot'
        dot.style.background = child.color || '#60cdff'
        const nameSpan = document.createElement('span')
        nameSpan.className = 'pv-zone-name'
        nameSpan.textContent = child.name
        left.appendChild(dot)
        left.appendChild(nameSpan)
        row.appendChild(left)

        if (hasGrandchildren) {
          const chevron = document.createElement('span')
          chevron.className = 'pv-submenu-chevron'
          chevron.textContent = '▸'
          row.appendChild(chevron)
        }

        row.addEventListener('dragenter', (e) => {
          e.preventDefault()
          e.stopPropagation()
          cancelCascadeClose()
          row.classList.add('drag-over')
          if (hasGrandchildren) {
            const rect = row.getBoundingClientRect()
            openCascadeAtLevel(i + 1, child, childPath, rect)
          } else if (activeCascades.length > i + 1) {
            activeCascades = activeCascades.slice(0, i + 1)
            renderCascadeMenus(i + 1)
          }
        })

        row.addEventListener('dragover', (e) => {
          e.preventDefault()
          e.stopPropagation()
          cancelCascadeClose()
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
          row.classList.add('drag-over')
        })

        row.addEventListener('dragleave', () => {
          row.classList.remove('drag-over')
        })

        row.addEventListener('drop', (e) => {
          e.preventDefault()
          e.stopPropagation()
          row.classList.remove('drag-over')
          commitDropToGroup(child.id, childPath)
        })

        menu.appendChild(row)
      }

      cascadeLayerEl.appendChild(menu)

      // Compute smart viewport-clamped position after mounting so we know real menu size
      const menuRect = menu.getBoundingClientRect()
      const actualW = Math.max(MENU_W, Math.round(menuRect.width))
      const actualH = Math.round(menuRect.height)

      if (i === 0) {
        // Level 2 menu pops UP directly above the hovered root dock zone
        let left = Math.round(entry.anchorRect.left + entry.anchorRect.width / 2 - actualW / 2)
        left = Math.max(10, Math.min(vw - actualW - 10, left))
        const bottomSpace = Math.max(10, vh - entry.anchorRect.top + GAP)
        menu.style.left = `${left}px`
        menu.style.bottom = `${bottomSpace}px`
      } else {
        // Level 3+ menus pop out cleanly beside the hovered child row (right side, flipping left near edge)
        let left = Math.round(entry.anchorRect.right + GAP)
        if (left + actualW > vw - 10) {
          left = Math.max(10, Math.round(entry.anchorRect.left - actualW - GAP))
        }
        let top = Math.round(entry.anchorRect.top - 28)
        top = Math.max(10, Math.min(vh - actualH - 76, top))
        menu.style.left = `${left}px`
        menu.style.top = `${top}px`
      }
    }

    syncSubmenuOpenHighlights()
  }

  function renderDockZones() {
    const root = ensureShadowRoot()
    if (!dockEl) {
      dockEl = document.createElement('div')
      dockEl.className = 'pv-dock'
      dockEl.addEventListener('dragover', (e) => {
        e.preventDefault()
        cancelCascadeClose()
      })
      dockEl.addEventListener('dragleave', (e) => {
        if (!dockEl.contains(e.relatedTarget)) {
          scheduleCascadeClose()
        }
      })
      root.appendChild(dockEl)
    }

    dockEl.innerHTML = ''
    const brand = document.createElement('div')
    brand.className = 'pv-dock-brand'
    brand.textContent = 'PrismVault 拖拽归组'
    dockEl.appendChild(brand)

    const zonesWrap = document.createElement('div')
    zonesWrap.className = 'pv-dock-zones'

    // 1. Default destination zone
    const defaultZone = document.createElement('div')
    defaultZone.className = 'pv-dock-zone primary'
    defaultZone.innerHTML = `<span class="pv-dot" style="background:#60cdff"></span><span class="pv-zone-name">默认位置</span>`
    defaultZone.title = '松开鼠标保存到默认导入目录'
    defaultZone.addEventListener('dragenter', (e) => {
      e.preventDefault()
      e.stopPropagation()
      cancelCascadeClose()
      if (activeCascades.length > 0) clearCascadesImmediate()
      defaultZone.classList.add('drag-over')
    })
    defaultZone.addEventListener('dragover', (e) => {
      e.preventDefault()
      e.stopPropagation()
      cancelCascadeClose()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      defaultZone.classList.add('drag-over')
    })
    defaultZone.addEventListener('dragleave', () => {
      defaultZone.classList.remove('drag-over')
    })
    defaultZone.addEventListener('drop', (e) => {
      e.preventDefault()
      e.stopPropagation()
      defaultZone.classList.remove('drag-over')
      commitDropToGroup(null, '默认位置')
    })
    zonesWrap.appendChild(defaultZone)

    // 2. Top-level root groups only; hovering any root group with children pops up its multi-level submenu!
    for (const rootGroup of cachedGroupTree) {
      const hasChildren = Array.isArray(rootGroup.children) && rootGroup.children.length > 0
      const zone = document.createElement('div')
      zone.className = 'pv-dock-zone'
      zone.setAttribute('data-group-id', String(rootGroup.id))

      const dot = document.createElement('span')
      dot.className = 'pv-dot'
      dot.style.background = rootGroup.color || '#60cdff'
      const nameSpan = document.createElement('span')
      nameSpan.className = 'pv-zone-name'
      nameSpan.textContent = rootGroup.name
      zone.appendChild(dot)
      zone.appendChild(nameSpan)

      if (hasChildren) {
        const arrow = document.createElement('span')
        arrow.className = 'pv-zone-arrow'
        arrow.textContent = '▴'
        zone.appendChild(arrow)
      }

      zone.title = hasChildren
        ? `松手直接保存到「${rootGroup.name}」，停留可展开 ${rootGroup.children.length} 个子分组`
        : `松开鼠标保存到分组「${rootGroup.name}」`

      zone.addEventListener('dragenter', (e) => {
        e.preventDefault()
        e.stopPropagation()
        cancelCascadeClose()
        zone.classList.add('drag-over')
        if (hasChildren) {
          const rect = zone.getBoundingClientRect()
          openCascadeAtLevel(0, rootGroup, rootGroup.name, rect)
        } else if (activeCascades.length > 0) {
          clearCascadesImmediate()
        }
      })

      zone.addEventListener('dragover', (e) => {
        e.preventDefault()
        e.stopPropagation()
        cancelCascadeClose()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
        zone.classList.add('drag-over')
      })

      zone.addEventListener('dragleave', () => {
        zone.classList.remove('drag-over')
      })

      zone.addEventListener('drop', (e) => {
        e.preventDefault()
        e.stopPropagation()
        zone.classList.remove('drag-over')
        commitDropToGroup(rootGroup.id, rootGroup.name)
      })

      zonesWrap.appendChild(zone)
    }

    dockEl.appendChild(zonesWrap)
    syncDockOpenHighlight()
  }

  function showDock() {
    if (dockHideTimer) {
      clearTimeout(dockHideTimer)
      dockHideTimer = null
    }
    clearCascadesImmediate()
    renderDockZones()
    void dockEl.offsetWidth
    dockEl.classList.add('visible')

    // Refresh groups at most once every 15s (or if cache empty), and never overwrite DOM if cascade is open
    const stale = cachedGroupTree.length === 0 || Date.now() - lastGroupsFetchedAt > 15000
    if (stale) {
      chrome.runtime.sendMessage({ type: 'PV_GET_GROUPS' }, (res) => {
        if (chrome.runtime.lastError || !res || !res.ok || !Array.isArray(res.groups)) return
        lastGroupsFetchedAt = Date.now()
        const nextJson = JSON.stringify(res.groups)
        if (nextJson !== lastGroupTreeJson) {
          cachedGroupTree = res.groups
          lastGroupTreeJson = nextJson
          if (dockEl && dockEl.classList.contains('visible') && activeCascades.length === 0) {
            renderDockZones()
          }
        }
      })
    }
  }

  function hideDockImmediate() {
    if (dockHideTimer) {
      clearTimeout(dockHideTimer)
      dockHideTimer = null
    }
    clearCascadesImmediate()
    if (dockEl) dockEl.classList.remove('visible')
  }

  document.addEventListener(
    'dragstart',
    (e) => {
      if (!dragDockEnabled) return
      const media = extractBestMediaFromDragEvent(e)
      if (!media) return
      currentDragMedia = media
      showDock()
    },
    true
  )

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && dockEl && dockEl.classList.contains('visible')) {
        currentDragMedia = null
        hideDockImmediate()
      }
    },
    true
  )

  document.addEventListener(
    'dragend',
    () => {
      dockHideTimer = setTimeout(() => {
        currentDragMedia = null
        hideDockImmediate()
      }, 160)
    },
    true
  )

  // ===================== Interaction #3: Fast Full-Page DOM Media Scanner (+ Bilibili DASH + Blob/Canvas) =====================

  function extractBilibiliDashFromScripts() {
    if (!location.hostname.toLowerCase().includes('bilibili.com')) return []
    // Skip stale initial SSR __playinfo__ after Bilibili SPA switches to another BV video
    if (location.pathname !== initialPagePathname) return []
    const results = []
    try {
      for (const script of document.scripts) {
        const text = script.textContent || ''
        const marker = 'window.__playinfo__='
        const idx = text.indexOf(marker)
        if (idx === -1) continue
        const jsonStart = text.indexOf('{', idx + marker.length)
        if (jsonStart === -1) continue
        // Parse balanced JSON object safely
        let depth = 0
        let inStr = false
        let escaped = false
        let endIdx = -1
        for (let i = jsonStart; i < text.length; i++) {
          const ch = text[i]
          if (inStr) {
            if (escaped) {
              escaped = false
            } else if (ch === '\\') {
              escaped = true
            } else if (ch === '"') {
              inStr = false
            }
          } else {
            if (ch === '"') inStr = true
            else if (ch === '{') depth++
            else if (ch === '}') {
              depth--
              if (depth === 0) {
                endIdx = i
                break
              }
            }
          }
        }
        if (endIdx <= jsonStart) continue
        const parsed = JSON.parse(text.slice(jsonStart, endIdx + 1))
        const dash = parsed?.data?.dash
        if (dash && Array.isArray(dash.video) && dash.video.length > 0) {
          // Prefer AVC/H.264 (codecid === 7) highest resolution for universal playback, fallback to highest overall
          const videos = dash.video.slice().sort((a, b) => {
            const areaDiff = (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0)
            if (areaDiff !== 0) return areaDiff
            const avcScoreA = a.codecid === 7 ? 1 : 0
            const avcScoreB = b.codecid === 7 ? 1 : 0
            if (avcScoreB !== avcScoreA) return avcScoreB - avcScoreA
            return (b.bandwidth || 0) - (a.bandwidth || 0)
          })
          const bestVideo = videos[0]
          const audios = Array.isArray(dash.audio)
            ? dash.audio.slice().sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0))
            : []
          const bestAudio = audios[0] || null
          const vUrl = bestVideo.baseUrl || bestVideo.base_url || bestVideo.backupUrl?.[0] || ''
          const aUrl = bestAudio ? bestAudio.baseUrl || bestAudio.base_url || bestAudio.backupUrl?.[0] || '' : ''
          if (vUrl && /^https?:\/\//i.test(vUrl)) {
            const h = bestVideo.height || 0
            const qLabel = h >= 2160 ? 'B站 4K' : h >= 1080 ? 'B站 1080P' : h >= 720 ? 'B站 720P' : 'B站 DASH'
            results.push({
              url: vUrl,
              audioUrl: aUrl || undefined,
              isDash: true,
              mediaKind: 'video',
              siteTag: 'B站',
              qualityLabel: qLabel,
              width: bestVideo.width || 0,
              height: bestVideo.height || 0,
              fileName: `${(document.title || 'BiliVideo').replace(/[<>:"/\\|?*]/g, '_').slice(0, 60)}.mp4`
            })
            break
          }
        }
        // Legacy direct MP4/FLV durl fallback
        const durl = parsed?.data?.durl
        if (Array.isArray(durl) && durl[0]?.url) {
          results.push({
            url: durl[0].url,
            mediaKind: 'video',
            siteTag: 'B站',
            qualityLabel: 'B站视频',
            width: 0,
            height: 0,
            fileName: `${(document.title || 'BiliVideo').replace(/[<>:"/\\|?*]/g, '_').slice(0, 60)}.mp4`
          })
          break
        }
      }
    } catch {
      // ignore malformed script blocks
    }
    return results
  }

  function scanDomMedia() {
    const items = []
    const seen = new Set()

    // 0. Bilibili DASH high-definition video+audio stream extraction
    const biliStreams = extractBilibiliDashFromScripts()
    for (const bs of biliStreams) {
      seen.add(bs.url)
      items.push(bs)
    }

    const pushCandidate = (rawUrl, extra = {}) => {
      if (!rawUrl) return
      if (rawUrl.startsWith('data:') && rawUrl.length < 256) return

      if (rawUrl.startsWith('blob:') || rawUrl.startsWith('data:image/')) {
        if (seen.has(rawUrl)) return
        seen.add(rawUrl)
        items.push({
          url: rawUrl,
          previewUrl: rawUrl,
          mediaKind: extra.mediaKind || 'image',
          isHls: false,
          isBlob: rawUrl.startsWith('blob:'),
          upgraded: false,
          siteTag: extra.siteTag || (rawUrl.startsWith('blob:') ? 'Blob' : 'Canvas'),
          width: extra.width || 0,
          height: extra.height || 0,
          alt: (extra.alt || '').slice(0, 60),
          fileName: extra.fileName
        })
        return
      }

      const up = PrismVaultSiteRules.upgradeMediaUrl(rawUrl, location.href)
      if (!up.url) return
      if (seen.has(up.url)) return
      seen.add(up.url)

      const mediaKind = extra.mediaKind || up.mediaKind
      items.push({
        url: up.url,
        rawUrl,
        fallbackUrls: Array.isArray(up.fallbackUrls) ? up.fallbackUrls : [],
        previewUrl: rawUrl,
        mediaKind,
        isHls: Boolean(up.isHls),
        upgraded: up.upgraded,
        siteTag: up.siteTag,
        width: extra.width || 0,
        height: extra.height || 0,
        alt: (extra.alt || '').slice(0, 60)
      })
    }

    // 1. All <img> elements (including blob: images)
    const imgs = document.querySelectorAll('img')
    for (const img of imgs) {
      const w = img.naturalWidth || img.width || 0
      const h = img.naturalHeight || img.height || 0

      let bestUrl = ''
      const parentA = img.closest('a[href]')
      if (parentA) {
        const href = PrismVaultSiteRules.resolveAbsoluteUrl(parentA.getAttribute('href'), location.href)
        if (href && /\.(jpg|jpeg|png|webp|gif|avif|bmp)(\?|$)/i.test(href)) {
          bestUrl = href
        }
      }
      if (!bestUrl) {
        const dataAttrs = ['data-original', 'data-orig', 'data-hi-res-src', 'data-large-file-url', 'data-src', 'data-lazy-src']
        for (const attr of dataAttrs) {
          const val = img.getAttribute(attr)
          if (val) {
            const abs = PrismVaultSiteRules.resolveAbsoluteUrl(val, location.href)
            if (abs && /^https?:\/\//i.test(abs)) {
              bestUrl = abs
              break
            }
          }
        }
      }
      if (!bestUrl) {
        bestUrl = PrismVaultSiteRules.pickBestFromSrcset(img.getAttribute('srcset'), location.href)
      }
      if (!bestUrl) {
        bestUrl = img.currentSrc || img.src || ''
      }
      if (bestUrl) {
        pushCandidate(bestUrl, { width: w, height: h, alt: img.alt || '' })
      }
    }

    // 2. All <video> and <source> elements
    const videos = document.querySelectorAll('video')
    for (const vid of videos) {
      const w = vid.videoWidth || vid.clientWidth || 0
      const h = vid.videoHeight || vid.clientHeight || 0
      const candidates = [vid.currentSrc, vid.src]
      for (const s of vid.querySelectorAll('source')) {
        if (s.src) candidates.push(s.src)
      }
      for (const c of candidates) {
        if (c && /^https?:\/\//i.test(c)) {
          pushCandidate(c, { mediaKind: 'video', width: w, height: h })
        }
      }
      if (vid.poster && /^https?:\/\//i.test(vid.poster)) {
        pushCandidate(vid.poster, { mediaKind: 'image', width: w, height: h })
      }
    }

    // 3. Meaningful <canvas> elements (lightweight <=240px preview + WeakRef on-demand full PNG export)
    scannedCanvasRefs.clear()
    const canvases = document.querySelectorAll('canvas')
    let canvasCount = 0
    let thumbCanvas = null
    for (const c of canvases) {
      if (canvasCount >= 16) break
      if (c.width < 160 || c.height < 160) continue
      try {
        if (!thumbCanvas) thumbCanvas = document.createElement('canvas')
        const scale = Math.min(1, 240 / Math.max(c.width, c.height))
        const tw = Math.max(1, Math.round(c.width * scale))
        const th = Math.max(1, Math.round(c.height * scale))
        thumbCanvas.width = tw
        thumbCanvas.height = th
        const tctx = thumbCanvas.getContext('2d')
        if (!tctx) continue
        tctx.clearRect(0, 0, tw, th)
        tctx.drawImage(c, 0, 0, tw, th)
        const previewDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72)
        if (previewDataUrl && previewDataUrl.length > 128) {
          canvasCount++
          const canvasId = `pv-canvas://${++canvasRefSeq}`
          scannedCanvasRefs.set(canvasId, typeof WeakRef !== 'undefined' ? new WeakRef(c) : { deref: () => c })
          items.push({
            url: canvasId,
            previewUrl: previewDataUrl,
            mediaKind: 'image',
            isHls: false,
            isCanvas: true,
            upgraded: false,
            siteTag: 'Canvas',
            width: c.width,
            height: c.height,
            alt: '',
            fileName: `Canvas_${c.width}x${c.height}_${canvasCount}.png`
          })
        }
      } catch {
        // cross-origin tainted canvas, skip cleanly
      }
    }

    // 4. Fast CSS background-image scan:
    //    Pass A: ALL inline [style*="url("] elements reading style.backgroundImage (ignores cursor/mask URLs!)
    const checkedNodes = new Set()
    const inlineBgNodes = document.querySelectorAll('[style*="url("]')
    for (const node of inlineBgNodes) {
      checkedNodes.add(node)
      const bgStyle = node.style && node.style.backgroundImage ? node.style.backgroundImage : ''
      if (!bgStyle || bgStyle === 'none' || !bgStyle.includes('url(')) continue
      const m = /url\(["']?([^"')]+)["']?\)/.exec(bgStyle)
      if (!m || !m[1]) continue
      const abs = PrismVaultSiteRules.resolveAbsoluteUrl(m[1], location.href)
      if (!abs || !/^https?:\/\//i.test(abs)) continue
      const rect = node.getBoundingClientRect()
      if (rect.width < 60 && rect.height < 60) continue
      pushCandidate(abs, { width: Math.round(rect.width), height: Math.round(rect.height) })
    }

    //    Pass B: Targeted semantic media containers (avoids expensive getComputedStyle on random <div> wrappers)
    const semanticNodes = document.querySelectorAll(
      'figure, picture, [role="img"], [class*="cover"], [class*="thumb"], [class*="poster"], [class*="image"], [class*="photo"], [class*="media"]'
    )
    let semanticChecked = 0
    for (const node of semanticNodes) {
      if (semanticChecked >= 350) break
      if (checkedNodes.has(node)) continue
      semanticChecked++
      const bg = getComputedStyle(node).backgroundImage
      if (!bg || bg === 'none' || !bg.includes('url(')) continue
      const m = /url\(["']?([^"')]+)["']?\)/.exec(bg)
      if (!m || !m[1]) continue
      const abs = PrismVaultSiteRules.resolveAbsoluteUrl(m[1], location.href)
      if (!abs || !/^https?:\/\//i.test(abs)) continue
      const rect = node.getBoundingClientRect()
      if (rect.width < 80 || rect.height < 80) continue
      pushCandidate(abs, { width: Math.round(rect.width), height: Math.round(rect.height) })
    }

    return items
  }

  // ===================== Interaction #4: Region Selection Screenshot Overlay =====================

  function startRegionSelection(groupId) {
    cleanupRegionSelection()
    const root = ensureShadowRoot()

    const overlay = document.createElement('div')
    overlay.className = 'pv-region-overlay'

    const hint = document.createElement('div')
    hint.className = 'pv-region-hint'
    hint.textContent = '按住鼠标左键拖选截图区域，松手即保存到 PrismVault · 按 ESC 取消'
    overlay.appendChild(hint)

    const box = document.createElement('div')
    box.className = 'pv-region-box'
    const dims = document.createElement('div')
    dims.className = 'pv-region-dims'
    box.appendChild(dims)
    overlay.appendChild(box)

    let dragging = false
    let startX = 0
    let startY = 0
    let curRect = { x: 0, y: 0, width: 0, height: 0 }

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        cleanupRegionSelection()
      }
    }

    const onMouseDown = (e) => {
      if (e.button !== 0) return
      dragging = true
      startX = e.clientX
      startY = e.clientY
      curRect = { x: startX, y: startY, width: 0, height: 0 }
      box.style.display = 'block'
      box.style.left = `${startX}px`
      box.style.top = `${startY}px`
      box.style.width = '0px'
      box.style.height = '0px'
      overlay.style.background = 'transparent'
    }

    const onMouseMove = (e) => {
      if (!dragging) return
      const x = Math.min(startX, e.clientX)
      const y = Math.min(startY, e.clientY)
      const w = Math.abs(e.clientX - startX)
      const h = Math.abs(e.clientY - startY)
      curRect = { x, y, width: w, height: h }
      box.style.left = `${x}px`
      box.style.top = `${y}px`
      box.style.width = `${w}px`
      box.style.height = `${h}px`
      const dpr = window.devicePixelRatio || 1
      dims.textContent = `${Math.round(w * dpr)} × ${Math.round(h * dpr)} px`
    }

    const onMouseUp = () => {
      if (!dragging) return
      dragging = false
      const finalRect = { ...curRect, dpr: window.devicePixelRatio || 1 }
      cleanupRegionSelection()
      if (finalRect.width < 8 || finalRect.height < 8) {
        return
      }
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          chrome.runtime.sendMessage({
            type: 'PV_COMPLETE_REGION_CAPTURE',
            rect: finalRect,
            groupId
          })
        })
      })
    }

    overlay.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mousemove', onMouseMove, true)
    window.addEventListener('mouseup', onMouseUp, true)
    window.addEventListener('keydown', onKeyDown, true)

    overlay.__cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove, true)
      window.removeEventListener('mouseup', onMouseUp, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }

    regionOverlayEl = overlay
    root.appendChild(overlay)
  }

  function cleanupRegionSelection() {
    if (regionOverlayEl) {
      if (typeof regionOverlayEl.__cleanup === 'function') {
        regionOverlayEl.__cleanup()
      }
      regionOverlayEl.remove()
      regionOverlayEl = null
    }
  }

  // ===================== Message Listener =====================

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false
    if (msg.type === 'PV_SHOW_TOAST') {
      showToast(msg.text || '', msg.tone || 'info')
      sendResponse({ ok: true })
      return false
    }
    if (msg.type === 'PV_SCAN_DOM_MEDIA') {
      const items = scanDomMedia()
      sendResponse({ ok: true, items, pageTitle: document.title, pageUrl: location.href })
      return false
    }
    if (msg.type === 'PV_BEGIN_REGION_SELECT') {
      startRegionSelection(msg.groupId)
      sendResponse({ ok: true })
      return false
    }
    if (msg.type === 'PV_EXPORT_CANVAS' && msg.canvasId) {
      try {
        const ref = scannedCanvasRefs.get(msg.canvasId)
        const canvas = ref ? ref.deref() : null
        if (!canvas) {
          sendResponse({ ok: false })
          return false
        }
        const dataUrl = canvas.toDataURL('image/png')
        sendResponse({ ok: Boolean(dataUrl && dataUrl.length > 128), dataUrl })
      } catch {
        sendResponse({ ok: false })
      }
      return false
    }
    if (msg.type === 'PV_READ_BLOB_URL' && msg.url) {
      readBlobAsDataUrl(msg.url)
        .then((dataUrl) => sendResponse({ ok: Boolean(dataUrl), dataUrl }))
        .catch(() => sendResponse({ ok: false }))
      return true
    }
    return false
  })
})()
