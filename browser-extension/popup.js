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
  const toggleAutoDomainGroup = document.getElementById('toggle-auto-domain-group')
  const selectGroup = document.getElementById('select-group')
  const btnRefreshGroups = document.getElementById('btn-refresh-groups')
  const btnCaptureVisible = document.getElementById('btn-capture-visible')
  const btnCaptureRegion = document.getElementById('btn-capture-region')
  const btnClipArticle = document.getElementById('btn-clip-article')
  const btnRescan = document.getElementById('btn-rescan')
  const toggleHideSmall = document.getElementById('toggle-hide-small')
  const hideSmallLabel = toggleHideSmall.closest('label')
  const btnSelectAll = document.getElementById('btn-select-all')
  const mediaGrid = document.getElementById('media-grid')
  const statusMsg = document.getElementById('status-msg')
  const btnRetryFailed = document.getElementById('btn-retry-failed')
  const btnCancelImport = document.getElementById('btn-cancel-import')
  const btnImport = document.getElementById('btn-import')

  let isOnline = false
  let minSizeFilter = 120
  let allItems = []
  let filteredItems = []
  let renderedCount = 0
  let selectedUrls = new Set()
  let failedMap = new Map()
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

  function syncRetryAndCancelButtons() {
    btnCancelImport.classList.toggle('hidden', !importing)
    const failCount = failedMap.size
    btnRetryFailed.classList.toggle('hidden', importing || failCount === 0)
    btnRetryFailed.textContent = `重试失败 (${failCount})`
  }

  function syncSelectAllLabel() {
    const allSelected = filteredItems.length > 0 && filteredItems.every((it) => selectedUrls.has(it.url))
    btnSelectAll.textContent = allSelected ? '取消全选' : '全选'
  }

  function passesSizeFilter(it) {
    if (!toggleHideSmall.checked) return true
    if (it.mediaKind === 'video') return true
    if (it.width > 0 && it.height > 0 && it.width < minSizeFilter && it.height < minSizeFilter) {
      return false
    }
    return true
  }

  // Listen to live batch progress pushed from background Service Worker
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'PV_BATCH_PROGRESS') {
      if (msg.running) {
        importing = true
        importProgressText = `${msg.done}/${msg.total}`
        setStatus(`正在导入 ${msg.done} / ${msg.total}（成功 ${msg.imported + msg.duplicates}）...`)
      } else if (importing) {
        importing = false
        importProgressText = ''
        if (Array.isArray(msg.failed) && msg.failed.length > 0) {
          failedMap = new Map(msg.failed.map((f) => [f.url, f.error || '导入失败']))
        }
      }
      updateImportButton()
      syncRetryAndCancelButtons()
    }
  })

  async function refreshConnectionAndGroups() {
    connBadge.className = 'conn-badge'
    connText.textContent = '正在连接...'

    const ping = await sendMsg({ type: 'PV_PING' })
    isOnline = Boolean(ping && ping.ok)
    if (!isOnline) {
      connBadge.className = 'conn-badge offline'
      connText.textContent = '未连接（请先启动棱镜匣）'
      selectGroup.innerHTML = '<option value="">默认位置（未分类 / 默认导入目录）</option>'
      updateImportButton()
      return
    }

    connBadge.className = 'conn-badge online'
    connText.textContent = `已连接 v${ping.version || ''}`

    const [groupsRes, settings] = await Promise.all([
      sendMsg({ type: 'PV_GET_GROUPS' }),
      sendMsg({ type: 'PV_GET_SETTINGS' })
    ])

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
    return allItems.filter((it) => {
      if (activeFilter !== 'all' && it.mediaKind !== activeFilter) return false
      return passesSizeFilter(it)
    })
  }

  function updateCounts() {
    const visibleAll = allItems.filter((it) => passesSizeFilter(it))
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

  function applyCardFailedHighlights() {
    mediaGrid.querySelectorAll('.media-card[data-idx]').forEach((cardEl) => {
      const idx = Number(cardEl.getAttribute('data-idx'))
      const it = filteredItems[idx]
      if (!it) return
      const errText = failedMap.get(it.url)
      cardEl.classList.toggle('failed', Boolean(errText))
      const badges = cardEl.querySelector('.card-badges')
      const existingErrBadge = badges?.querySelector('.badge.error')
      if (errText) {
        cardEl.title = `导入失败：${errText}`
        if (badges && !existingErrBadge) {
          const eb = document.createElement('span')
          eb.className = 'badge error'
          eb.textContent = '失败'
          badges.appendChild(eb)
        }
      } else if (existingErrBadge) {
        existingErrBadge.remove()
      }
    })
  }

  function buildCardElement(item, filteredIdx) {
    const card = document.createElement('div')
    const isSelected = selectedUrls.has(item.url)
    const failError = failedMap.get(item.url)
    card.className = `media-card${isSelected ? ' selected' : ''}${failError ? ' failed' : ''}`
    card.setAttribute('data-idx', String(filteredIdx))
    card.title = failError
      ? `导入失败：${failError}`
      : item.isDash
        ? `${item.qualityLabel || 'DASH 视频'} · 音画无损合并`
        : item.isCanvas || item.url.startsWith('data:')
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
    if (failError) {
      const b = document.createElement('span')
      b.className = 'badge error'
      b.textContent = '失败'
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
          rawUrl: item.rawUrl,
          fallbackUrls: item.fallbackUrls,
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
        failedMap.delete(item.url)
        card.classList.remove('failed')
        card.querySelector('.badge.error')?.remove()
        saveBtn.textContent = '已存'
        setStatus(res.duplicate ? '素材已存在，已同步归组' : `已保存：${res.fileName || '网页素材'}`, 'success')
        syncRetryAndCancelButtons()
      } else {
        failedMap.set(item.url, res?.error || '保存失败')
        card.classList.add('failed')
        saveBtn.textContent = '重试'
        saveBtn.disabled = false
        setStatus(res?.error || '保存失败', 'error')
        syncRetryAndCancelButtons()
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
      syncSelectAllLabel()
      updateImportButton()
    })

    return card
  }

  function appendNextBatch() {
    if (renderedCount >= filteredItems.length) return
    const nextEnd = Math.min(filteredItems.length, renderedCount + PAGE_BATCH)
    const frag = document.createDocumentFragment()
    for (let i = renderedCount; i < nextEnd; i++) {
      frag.appendChild(buildCardElement(filteredItems[i], i))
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
      syncSelectAllLabel()
      updateImportButton()
      return
    }

    appendNextBatch()
    syncSelectAllLabel()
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
    failedMap.clear()
    syncRetryAndCancelButtons()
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

  toggleAutoDomainGroup.addEventListener('change', async () => {
    await sendMsg({ type: 'PV_SAVE_SETTINGS', patch: { autoDomainGroup: toggleAutoDomainGroup.checked } })
    setStatus(toggleAutoDomainGroup.checked ? '已开启按网站域名自动归组' : '已关闭按网站域名自动归组')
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

  btnClipArticle.addEventListener('click', async () => {
    if (!isOnline) {
      setStatus('请先启动 PrismVault 软件', 'error')
      return
    }
    btnClipArticle.disabled = true
    setStatus('正在提取正文并下载配图...')
    const res = await sendMsg({ type: 'PV_CLIP_ARTICLE', groupId: getSelectedGroupId() })
    btnClipArticle.disabled = false
    if (res && res.ok) {
      const imgInfo = res.downloadedImages > 0 ? `（含 ${res.downloadedImages} 张本地配图）` : ''
      setStatus(`已保存文章：${res.fileName || '网页文章'}${imgInfo}`, 'success')
    } else {
      setStatus(res?.error || '采集文章失败', 'error')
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
    syncSelectAllLabel()
    // Update already-rendered DOM cards in-place (instant without re-fetching thumbnails!)
    mediaGrid.querySelectorAll('.media-card[data-idx]').forEach((cardEl) => {
      const idx = Number(cardEl.getAttribute('data-idx'))
      const it = filteredItems[idx]
      if (!it) return
      const sel = selectedUrls.has(it.url)
      cardEl.classList.toggle('selected', sel)
      const chk = cardEl.querySelector('.card-check')
      if (chk) chk.textContent = sel ? '✓' : ''
    })
    updateImportButton()
  })

  async function runBatchImportForItems(chosen) {
    if (importing || !isOnline || chosen.length === 0) return

    importing = true
    importProgressText = `0/${chosen.length}`
    updateImportButton()
    syncRetryAndCancelButtons()
    setStatus(`正在批量导入 0 / ${chosen.length}...`)

    const res = await sendMsg({
      type: 'PV_IMPORT_BATCH',
      items: chosen.map((it) => ({
        url: it.url,
        rawUrl: it.rawUrl,
        fallbackUrls: it.fallbackUrls,
        audioUrl: it.audioUrl,
        isDash: Boolean(it.isDash),
        mediaKind: it.mediaKind,
        fileName: it.fileName
      })),
      groupId: getSelectedGroupId(),
      pageTitle: currentPageTitle,
      sourceUrl: currentPageUrl,
      tabId: activeTabId
    })

    importing = false
    importProgressText = ''

    const failedList = Array.isArray(res?.failed) ? res.failed : []
    failedMap = new Map(failedList.map((f) => [f.url, f.error || '导入失败']))

    if (res && (res.ok || res.cancelled)) {
      const parts = []
      if (res.imported > 0) parts.push(`新增 ${res.imported} 项`)
      if (res.duplicates > 0) parts.push(`去重同步 ${res.duplicates} 项`)
      if (failedList.length > 0) parts.push(`失败 ${failedList.length} 项（已保留勾选）`)
      const prefix = res.cancelled ? '已取消：' : '采集完成：'
      setStatus(`${prefix}${parts.join('，') || '无新增项'}`, failedList.length > 0 ? 'error' : 'success')
    } else {
      setStatus(failedList[0]?.error || res?.error || '批量导入失败', 'error')
    }

    // Keep only failed items selected for instant review & one-click retry
    selectedUrls = new Set(failedList.map((f) => f.url))
    mediaGrid.querySelectorAll('.media-card[data-idx]').forEach((c) => {
      const idx = Number(c.getAttribute('data-idx'))
      const it = filteredItems[idx]
      if (!it) return
      const sel = selectedUrls.has(it.url)
      c.classList.toggle('selected', sel)
      const chk = c.querySelector('.card-check')
      if (chk) chk.textContent = sel ? '✓' : ''
    })
    applyCardFailedHighlights()
    syncSelectAllLabel()
    syncRetryAndCancelButtons()
    updateImportButton()
  }

  btnImport.addEventListener('click', () => {
    const chosen = allItems.filter((it) => selectedUrls.has(it.url))
    runBatchImportForItems(chosen)
  })

  btnRetryFailed.addEventListener('click', () => {
    const retryItems = allItems.filter((it) => failedMap.has(it.url))
    if (retryItems.length > 0) {
      selectedUrls = new Set(retryItems.map((it) => it.url))
      runBatchImportForItems(retryItems)
    }
  })

  btnCancelImport.addEventListener('click', async () => {
    btnCancelImport.disabled = true
    await sendMsg({ type: 'PV_CANCEL_BATCH' })
    setStatus('正在取消剩余导入任务...')
    btnCancelImport.disabled = false
  })

  // ===================== Init =====================

  ;(async () => {
    const [settings, batchState] = await Promise.all([
      sendMsg({ type: 'PV_GET_SETTINGS' }),
      sendMsg({ type: 'PV_GET_BATCH_STATE' })
    ])
    if (settings) {
      inputPort.value = String(settings.port || 39876)
      toggleDragDock.checked = settings.dragDockEnabled !== false
      toggleAutoDomainGroup.checked = Boolean(settings.autoDomainGroup)
      const parsedMin = Number(settings.minSizeFilter)
      if (Number.isFinite(parsedMin) && parsedMin > 0) {
        minSizeFilter = Math.round(parsedMin)
      }
      if (hideSmallLabel) {
        hideSmallLabel.title = `自动过滤掉宽和高都小于 ${minSizeFilter}px 的小图标或按钮`
      }
    }
    if (batchState && batchState.running) {
      importing = true
      importProgressText = `${batchState.done}/${batchState.total}`
      setStatus(`正在导入 ${batchState.done} / ${batchState.total}（成功 ${(batchState.imported || 0) + (batchState.duplicates || 0)}）...`)
    } else if (batchState && Array.isArray(batchState.failed) && batchState.failed.length > 0) {
      failedMap = new Map(batchState.failed.map((f) => [f.url, f.error || '导入失败']))
    }
    syncRetryAndCancelButtons()
    await Promise.all([refreshConnectionAndGroups(), scanCurrentTab()])
    if (failedMap.size > 0) {
      applyCardFailedHighlights()
      syncRetryAndCancelButtons()
    }
  })()
})()
