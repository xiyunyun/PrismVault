/* global chrome */
;(function () {
  const PAGE_BATCH = 48

  const connBadge = document.getElementById('conn-badge')
  const connText = document.getElementById('conn-text')
  const btnFocus = document.getElementById('btn-focus')
  const btnSettings = document.getElementById('btn-settings')
  const settingsDrawer = document.getElementById('settings-drawer')
  const inputPort = document.getElementById('input-port')
  const btnSavePort = document.getElementById('btn-save-port')
  const toggleDragDock = document.getElementById('toggle-drag-dock')
  const selectGroup = document.getElementById('select-group')
  const btnRefreshGroups = document.getElementById('btn-refresh-groups')
  const btnCaptureVisible = document.getElementById('btn-capture-visible')
  const btnCaptureRegion = document.getElementById('btn-capture-region')
  const btnRescan = document.getElementById('btn-rescan')
  const toggleHideSmall = document.getElementById('toggle-hide-small')
  const btnSelectAll = document.getElementById('btn-select-all')
  const mediaGrid = document.getElementById('media-grid')
  const statusMsg = document.getElementById('status-msg')
  const btnImport = document.getElementById('btn-import')

  let isOnline = false
  let allItems = []
  let filteredItems = []
  let renderedCount = 0
  let selectedUrls = new Set()
  let activeFilter = 'all'
  let activeTabId = null
  let currentPageTitle = ''
  let currentPageUrl = ''
  let importing = false
  let importProgressText = ''

  function sendMsg(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message })
        } else {
          resolve(res)
        }
      })
    })
  }

  function setStatus(text, tone = '') {
    statusMsg.textContent = text
    statusMsg.className = `status-msg${tone ? ' ' + tone : ''}`
  }

  function getSelectedGroupId() {
    const val = selectGroup.value
    return val === '' ? null : Number(val)
  }

  // Listen to live batch progress pushed from background Service Worker
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'PV_BATCH_PROGRESS' && importing) {
      importProgressText = `${msg.done}/${msg.total}`
      setStatus(`正在导入 ${msg.done} / ${msg.total}（成功 ${msg.imported + msg.duplicates}）...`)
      updateImportButton()
    }
  })

  async function refreshConnectionAndGroups() {
    connBadge.className = 'conn-badge'
    connText.textContent = '正在连接...'

    const ping = await sendMsg({ type: 'PV_PING' })
    isOnline = Boolean(ping && ping.ok)
    if (isOnline) {
      connBadge.className = 'conn-badge online'
      connText.textContent = `已连接 v${ping.version || ''}`
    } else {
      connBadge.className = 'conn-badge offline'
      connText.textContent = '未连接（请先启动棱镜匣）'
    }

    const groupsRes = await sendMsg({ type: 'PV_GET_GROUPS' })
    const settings = await sendMsg({ type: 'PV_GET_SETTINGS' })

    const prevValue =
      settings && settings.selectedGroupId != null
        ? String(settings.selectedGroupId)
        : groupsRes && groupsRes.defaultGroupId != null
          ? String(groupsRes.defaultGroupId)
          : ''

    selectGroup.innerHTML = '<option value="">默认位置（未分类 / 默认导入目录）</option>'
    if (groupsRes && Array.isArray(groupsRes.flatGroups)) {
      for (const g of groupsRes.flatGroups) {
        const opt = document.createElement('option')
        opt.value = String(g.id)
        const tag = g.isPhysicalSync ? ' [实体]' : ''
        opt.textContent = `${g.fullPath}${tag}`
        selectGroup.appendChild(opt)
      }
    }
    selectGroup.value = prevValue
    updateImportButton()
  }

  function computeFilteredItems() {
    const hideSmall = toggleHideSmall.checked
    return allItems.filter((it) => {
      if (activeFilter !== 'all' && it.mediaKind !== activeFilter) return false
      if (hideSmall && it.mediaKind !== 'video' && it.width > 0 && it.height > 0 && it.width < 120 && it.height < 120) {
        return false
      }
      return true
    })
  }

  function updateCounts() {
    const hideSmall = toggleHideSmall.checked
    const visibleAll = allItems.filter(
      (it) => !(hideSmall && it.mediaKind !== 'video' && it.width > 0 && it.height > 0 && it.width < 120 && it.height < 120)
    )
    document.getElementById('cnt-all').textContent = String(visibleAll.length)
    document.getElementById('cnt-image').textContent = String(visibleAll.filter((i) => i.mediaKind === 'image').length)
    document.getElementById('cnt-gif').textContent = String(visibleAll.filter((i) => i.mediaKind === 'gif').length)
    document.getElementById('cnt-video').textContent = String(visibleAll.filter((i) => i.mediaKind === 'video').length)
  }

  function updateImportButton() {
    const count = selectedUrls.size
    btnImport.disabled = importing || !isOnline || count === 0
    btnImport.textContent = importing
      ? importProgressText
        ? `导入中 ${importProgressText}`
        : '正在导入...'
      : `导入已选 (${count})`
  }

  function buildCardElement(item) {
    const card = document.createElement('div')
    const isSelected = selectedUrls.has(item.url)
    card.className = `media-card${isSelected ? ' selected' : ''}`
    card.setAttribute('data-url', item.url)
    card.title = item.isDash
      ? `${item.qualityLabel || 'DASH 视频'} · 音画无损合并`
      : item.url.startsWith('data:')
        ? `${item.siteTag || 'Canvas'} (${item.width}×${item.height})`
        : item.url

    if (item.mediaKind === 'video') {
      const ph = document.createElement('div')
      ph.className = 'video-placeholder'
      ph.innerHTML = `<div class="v-icon">🎬</div><div class="v-label"></div>`
      ph.querySelector('.v-label').textContent =
        item.qualityLabel || (item.isHls ? 'HLS 流媒体视频' : item.fileName || '网页视频')
      card.appendChild(ph)
    } else if (item.isBlob) {
      // blob: URLs belong to page origin and cannot be loaded directly inside chrome-extension:// popup
      const ph = document.createElement('div')
      ph.className = 'video-placeholder'
      ph.innerHTML = `<div class="v-icon">🖼️</div><div class="v-label">页面 Blob 图片</div>`
      card.appendChild(ph)
    } else {
      const img = document.createElement('img')
      img.className = 'media-thumb'
      img.loading = 'lazy'
      img.decoding = 'async'
      // Prefer lightweight previewUrl for popup thumbnail grid; download still uses HD item.url!
      img.src = item.previewUrl || item.url
      img.onerror = () => {
        if (img.src !== item.url && !item.url.startsWith('blob:')) img.src = item.url
      }
      card.appendChild(img)
    }

    const check = document.createElement('div')
    check.className = 'card-check'
    check.textContent = isSelected ? '✓' : ''
    card.appendChild(check)

    const badges = document.createElement('div')
    badges.className = 'card-badges'
    if (item.mediaKind === 'video') {
      const b = document.createElement('span')
      b.className = 'badge video'
      b.textContent = item.isDash ? 'DASH' : item.qualityLabel || (item.isHls ? 'M3U8' : 'VIDEO')
      badges.appendChild(b)
    } else if (item.mediaKind === 'gif') {
      const b = document.createElement('span')
      b.className = 'badge gif'
      b.textContent = 'GIF'
      badges.appendChild(b)
    } else if (item.isBlob) {
      const b = document.createElement('span')
      b.className = 'badge'
      b.textContent = 'BLOB'
      badges.appendChild(b)
    }
    if (item.upgraded) {
      const b = document.createElement('span')
      b.className = 'badge hd'
      b.textContent = 'HD'
      badges.appendChild(b)
    }
    card.appendChild(badges)

    const meta = document.createElement('div')
    meta.className = 'card-meta'
    const dimSpan = document.createElement('span')
    dimSpan.textContent =
      item.width > 0 && item.height > 0 ? `${item.width}×${item.height}` : item.siteTag || item.mediaKind.toUpperCase()
    meta.appendChild(dimSpan)

    const saveBtn = document.createElement('button')
    saveBtn.className = 'card-save-one'
    saveBtn.textContent = '保存'
    saveBtn.addEventListener('click', async (e) => {
      e.stopPropagation()
      if (!isOnline) {
        setStatus('请先启动 PrismVault 软件', 'error')
        return
      }
      saveBtn.textContent = '...'
      saveBtn.disabled = true
      const res = await sendMsg({
        type: 'PV_IMPORT_SINGLE',
        payload: {
          url: item.url,
          audioUrl: item.audioUrl,
          isDash: Boolean(item.isDash),
          mediaKind: item.mediaKind,
          fileName: item.fileName,
          sourceUrl: currentPageUrl,
          pageTitle: currentPageTitle,
          groupId: getSelectedGroupId(),
          tabId: activeTabId
        }
      })
      if (res && res.ok) {
        saveBtn.textContent = '已存'
        setStatus(res.duplicate ? '素材已存在，已同步归组' : `已保存：${res.fileName || '网页素材'}`, 'success')
      } else {
        saveBtn.textContent = '重试'
        saveBtn.disabled = false
        setStatus(res?.error || '保存失败', 'error')
      }
    })
    meta.appendChild(saveBtn)
    card.appendChild(meta)

    card.addEventListener('click', () => {
      if (selectedUrls.has(item.url)) {
        selectedUrls.delete(item.url)
        card.classList.remove('selected')
        check.textContent = ''
      } else {
        selectedUrls.add(item.url)
        card.classList.add('selected')
        check.textContent = '✓'
      }
      updateImportButton()
    })

    return card
  }

  function appendNextBatch() {
    if (renderedCount >= filteredItems.length) return
    const nextEnd = Math.min(filteredItems.length, renderedCount + PAGE_BATCH)
    const frag = document.createDocumentFragment()
    for (let i = renderedCount; i < nextEnd; i++) {
      frag.appendChild(buildCardElement(filteredItems[i]))
    }
    mediaGrid.appendChild(frag)
    renderedCount = nextEnd
  }

  function renderGrid() {
    updateCounts()
    filteredItems = computeFilteredItems()
    renderedCount = 0
    mediaGrid.innerHTML = ''
    mediaGrid.scrollTop = 0

    if (filteredItems.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'empty-state'
      empty.textContent =
        allItems.length === 0
          ? '当前页面未嗅探到可采集的图片或视频（也可使用上方「可见区/框选截图」）。'
          : '当前筛选条件下暂无匹配素材，可尝试取消「隐藏小图」或切换分类。'
      mediaGrid.appendChild(empty)
      updateImportButton()
      return
    }

    appendNextBatch()
    updateImportButton()
  }

  // Smooth infinite-scroll incremental rendering for large pages (200–1000+ images)
  mediaGrid.addEventListener('scroll', () => {
    if (renderedCount >= filteredItems.length) return
    if (mediaGrid.scrollTop + mediaGrid.clientHeight >= mediaGrid.scrollHeight - 220) {
      appendNextBatch()
    }
  })

  async function scanCurrentTab() {
    mediaGrid.innerHTML = '<div class="empty-state">正在嗅探当前页面的图片、GIF 与视频...</div>'
    selectedUrls.clear()
    updateImportButton()

    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!activeTab || !activeTab.id) {
      mediaGrid.innerHTML = '<div class="empty-state">无法获取当前活动标签页。</div>'
      return
    }
    activeTabId = activeTab.id
    currentPageTitle = activeTab.title || ''
    currentPageUrl = activeTab.url || ''

    const res = await sendMsg({ type: 'PV_SCAN_TAB_MEDIA', tabId: activeTab.id })
    allItems = res && Array.isArray(res.items) ? res.items : []
    if (res && res.pageTitle) currentPageTitle = res.pageTitle
    if (res && res.pageUrl) currentPageUrl = res.pageUrl
    renderGrid()
  }

  // ===================== Event Bindings =====================

  btnSettings.addEventListener('click', () => {
    settingsDrawer.classList.toggle('hidden')
  })

  btnFocus.addEventListener('click', async () => {
    const res = await sendMsg({ type: 'PV_FOCUS_APP' })
    if (!res || !res.ok) {
      setStatus('未检测到正在运行的 PrismVault', 'error')
    }
  })

  btnSavePort.addEventListener('click', async () => {
    const port = Math.round(Number(inputPort.value))
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      setStatus('端口需在 1024–65535 之间', 'error')
      return
    }
    await sendMsg({ type: 'PV_SAVE_SETTINGS', patch: { port } })
    setStatus(`已切换端口至 ${port}，正在重连...`)
    await refreshConnectionAndGroups()
  })

  toggleDragDock.addEventListener('change', async () => {
    await sendMsg({ type: 'PV_SAVE_SETTINGS', patch: { dragDockEnabled: toggleDragDock.checked } })
    setStatus(toggleDragDock.checked ? '已开启网页拖拽归组条' : '已关闭网页拖拽归组条')
  })

  selectGroup.addEventListener('change', async () => {
    await sendMsg({ type: 'PV_SAVE_SETTINGS', patch: { selectedGroupId: getSelectedGroupId() } })
  })

  btnRefreshGroups.addEventListener('click', () => refreshConnectionAndGroups())
  btnRescan.addEventListener('click', () => scanCurrentTab())

  btnCaptureVisible.addEventListener('click', async () => {
    if (!isOnline) {
      setStatus('请先启动 PrismVault 软件', 'error')
      return
    }
    setStatus('正在截取可见区域...')
    const res = await sendMsg({ type: 'PV_CAPTURE_VISIBLE', groupId: getSelectedGroupId() })
    if (res && res.ok) {
      setStatus('可见区域截图已保存到 PrismVault！', 'success')
    } else {
      setStatus(res?.error || '截图失败', 'error')
    }
  })

  btnCaptureRegion.addEventListener('click', async () => {
    if (!isOnline) {
      setStatus('请先启动 PrismVault 软件', 'error')
      return
    }
    const res = await sendMsg({ type: 'PV_START_REGION_CAPTURE', groupId: getSelectedGroupId() })
    if (res && res.ok) {
      window.close()
    } else {
      setStatus(res?.error || '当前页面不支持框选截图', 'error')
    }
  })

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      activeFilter = btn.getAttribute('data-filter') || 'all'
      renderGrid()
    })
  })

  toggleHideSmall.addEventListener('change', () => renderGrid())

  btnSelectAll.addEventListener('click', () => {
    const allSelected = filteredItems.length > 0 && filteredItems.every((it) => selectedUrls.has(it.url))
    if (allSelected) {
      for (const it of filteredItems) selectedUrls.delete(it.url)
    } else {
      for (const it of filteredItems) selectedUrls.add(it.url)
    }
    btnSelectAll.textContent = allSelected ? '全选' : '取消全选'
    // Update already-rendered DOM cards in-place (instant without re-fetching thumbnails!)
    mediaGrid.querySelectorAll('.media-card[data-url]').forEach((cardEl) => {
      const url = cardEl.getAttribute('data-url')
      const sel = selectedUrls.has(url)
      cardEl.classList.toggle('selected', sel)
      const chk = cardEl.querySelector('.card-check')
      if (chk) chk.textContent = sel ? '✓' : ''
    })
    updateImportButton()
  })

  btnImport.addEventListener('click', async () => {
    if (importing || !isOnline || selectedUrls.size === 0) return
    const chosen = allItems.filter((it) => selectedUrls.has(it.url))
    if (chosen.length === 0) return

    importing = true
    importProgressText = `0/${chosen.length}`
    updateImportButton()
    setStatus(`正在批量导入 0 / ${chosen.length}...`)

    const res = await sendMsg({
      type: 'PV_IMPORT_BATCH',
      items: chosen,
      groupId: getSelectedGroupId(),
      pageTitle: currentPageTitle,
      sourceUrl: currentPageUrl,
      tabId: activeTabId
    })

    importing = false
    importProgressText = ''
    if (res && res.ok) {
      const parts = []
      if (res.imported > 0) parts.push(`新增 ${res.imported} 项`)
      if (res.duplicates > 0) parts.push(`去重同步 ${res.duplicates} 项`)
      if (res.failed && res.failed.length > 0) parts.push(`失败 ${res.failed.length} 项`)
      setStatus(`采集完成：${parts.join('，')}`, res.failed?.length ? '' : 'success')
      selectedUrls.clear()
      mediaGrid.querySelectorAll('.media-card.selected').forEach((c) => {
        c.classList.remove('selected')
        const chk = c.querySelector('.card-check')
        if (chk) chk.textContent = ''
      })
      updateImportButton()
    } else {
      setStatus(res?.failed?.[0]?.error || res?.error || '批量导入失败', 'error')
      updateImportButton()
    }
  })

  // ===================== Init =====================

  ;(async () => {
    const settings = await sendMsg({ type: 'PV_GET_SETTINGS' })
    if (settings) {
      inputPort.value = String(settings.port || 39876)
      toggleDragDock.checked = settings.dragDockEnabled !== false
    }
    await Promise.all([refreshConnectionAndGroups(), scanCurrentTab()])
  })()
})()
