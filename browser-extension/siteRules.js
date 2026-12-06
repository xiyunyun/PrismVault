/**
 * PrismVault Web Clipper — Site-specific HD image & video URL upgrade rules.
 * Supports multi-candidate fallback chains (e.g. Pixiv img-original .png -> .jpg -> master1200).
 * Shared between MV3 Service Worker (importScripts) and Content Scripts (globalThis).
 */
;(function (global) {
  function resolveAbsoluteUrl(raw, baseUrl) {
    if (!raw || typeof raw !== 'string') return ''
    const trimmed = raw.trim()
    if (!trimmed) return ''
    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed
    try {
      return new URL(trimmed, baseUrl || undefined).href
    } catch {
      return ''
    }
  }

  function pickBestFromSrcset(srcset, baseUrl) {
    if (!srcset || typeof srcset !== 'string') return ''
    const candidates = srcset
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const tokens = part.split(/\s+/)
        const url = resolveAbsoluteUrl(tokens[0], baseUrl)
        const descriptor = tokens[1] || '1x'
        let score = 1
        if (descriptor.endsWith('w')) {
          score = parseFloat(descriptor) || 1
        } else if (descriptor.endsWith('x')) {
          score = (parseFloat(descriptor) || 1) * 1000
        }
        return { url, score }
      })
      .filter((c) => c.url && /^https?:\/\//i.test(c.url))

    if (candidates.length === 0) return ''
    candidates.sort((a, b) => b.score - a.score)
    return candidates[0].url
  }

  function classifyMediaKind(url, tagHint) {
    const lower = (url || '').toLowerCase()
    if (/\.m3u8(\?|$)/i.test(lower)) return 'video'
    if (tagHint === 'video' || /\.(mp4|webm|mov|mkv|m4v|ogv)(\?|$)/i.test(lower)) return 'video'
    if (/\.gif(\?|$)/i.test(lower) || /[?&]format=gif\b/i.test(lower)) return 'gif'
    return 'image'
  }

  function pushUniqueFallback(list, primaryUrl, candidateUrl) {
    if (candidateUrl && candidateUrl !== primaryUrl && !list.includes(candidateUrl)) {
      list.push(candidateUrl)
    }
  }

  function upgradeMediaUrl(rawUrl, pageUrl) {
    const abs = resolveAbsoluteUrl(rawUrl, pageUrl)
    const fallbackUrls = []
    const baseResult = {
      url: abs,
      fallbackUrl: abs,
      fallbackUrls,
      referer: pageUrl || '',
      upgraded: false,
      siteTag: '',
      preferDesktopDownload: false,
      isHls: /\.m3u8(\?|$)/i.test(abs),
      mediaKind: classifyMediaKind(abs)
    }

    if (!abs || !/^https?:\/\//i.test(abs)) {
      return baseResult
    }

    let u
    try {
      u = new URL(abs)
    } catch {
      return baseResult
    }

    const host = u.hostname.toLowerCase()
    const pathname = u.pathname

    // 1. X / Twitter (pbs.twimg.com) -> force name=orig, fallback to name=large -> original
    if (host === 'pbs.twimg.com' || host.endsWith('.twimg.com')) {
      baseResult.siteTag = 'X/Twitter'
      if (host === 'pbs.twimg.com' && pathname.includes('/media/')) {
        const origU = new URL(abs)
        if (origU.searchParams.get('name') !== 'orig') {
          origU.searchParams.set('name', 'orig')
          const largeU = new URL(abs)
          largeU.searchParams.set('name', 'large')
          baseResult.url = origU.href
          pushUniqueFallback(fallbackUrls, baseResult.url, largeU.href)
          pushUniqueFallback(fallbackUrls, baseResult.url, abs)
          baseResult.upgraded = true
        }
      }
      return baseResult
    }

    // 2. Pixiv (i.pximg.net) -> try true lossless img-original (.png -> .jpg), fallback to master1200 -> raw
    if (host === 'i.pximg.net' || host.endsWith('.pximg.net')) {
      baseResult.siteTag = 'Pixiv'
      baseResult.referer = 'https://www.pixiv.net/'
      baseResult.preferDesktopDownload = true

      // Match /img-master/img/.../<id>_p0_master1200.jpg or /c/540x540_70/img-master/img/.../<id>_p0_master1200.jpg
      // or /c/250x250_80_a2/custom-thumb/img/.../<id>_p0_custom1200.jpg
      const masterMatch = /\/(?:c\/[^/]+\/)?(?:img-master|custom-thumb)\/(img\/\d{4}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d+_p\d+)(?:_(?:master|custom|square)\d+)?\.[a-z0-9]+$/i.exec(
        pathname
      )
      if (masterMatch && masterMatch[1]) {
        const stem = masterMatch[1]
        const origPng = `https://${host}/img-original/${stem}.png`
        const origJpg = `https://${host}/img-original/${stem}.jpg`
        const fullMaster = `https://${host}/img-master/${stem}_master1200.jpg`
        baseResult.url = origPng
        pushUniqueFallback(fallbackUrls, baseResult.url, origJpg)
        pushUniqueFallback(fallbackUrls, baseResult.url, fullMaster)
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.fallbackUrl = origJpg
        baseResult.upgraded = true
      }
      return baseResult
    }

    // 3. 花瓣 Huaban (huaban.com / huabanimg.com) -> strip _fw / _sq thumbnail suffixes
    if (host.includes('huaban.com') || host.includes('huabanimg.com')) {
      baseResult.siteTag = '花瓣'
      baseResult.referer = 'https://huaban.com/'
      const stripped = abs
        .replace(/_(fw|sq|fwfh)\d+[a-z0-9_]*(\.[a-z0-9]+)?$/i, '')
        .replace(/\/(fw|sq)\/\d+.*$/i, '')
      if (stripped !== abs && stripped.length > 20) {
        baseResult.url = stripped
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.upgraded = true
      }
      return baseResult
    }

    // 4. Pinterest (i.pinimg.com) -> upgrade /236x/ /474x/ /564x/ /736x/ /1200x/ -> /originals/
    if (host === 'i.pinimg.com') {
      baseResult.siteTag = 'Pinterest'
      if (/\/(236x|474x|564x|736x|1200x)\//i.test(pathname)) {
        baseResult.url = abs.replace(/\/(236x|474x|564x|736x|1200x)\//i, '/originals/')
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.upgraded = true
      }
      return baseResult
    }

    // 5. 微博 Weibo (sinaimg.cn) -> upgrade thumbnail sizes to /large/ + Referer
    if (host.endsWith('.sinaimg.cn') || host === 'sinaimg.cn') {
      baseResult.siteTag = '微博'
      baseResult.referer = 'https://weibo.com/'
      baseResult.preferDesktopDownload = true
      if (/\/(orj360|orj480|mw690|mw1024|bmiddle|thumbnail|thumb150|thumb180|wap360|wap720)\//i.test(pathname)) {
        baseResult.url = abs.replace(
          /\/(orj360|orj480|mw690|mw1024|bmiddle|thumbnail|thumb150|thumb180|wap360|wap720)\//i,
          '/large/'
        )
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.upgraded = true
      }
      return baseResult
    }

    // 6. 小红书 Xiaohongshu (xhscdn.com) -> upgrade preview suffix (!nd_prv_ -> !nd_dft_) & keep valid tokens + Referer
    if (host.includes('xhscdn.com') || host.includes('xiaohongshu.com')) {
      baseResult.siteTag = '小红书'
      baseResult.referer = 'https://www.xiaohongshu.com/'
      baseResult.preferDesktopDownload = true
      if (abs.includes('!nd_prv_')) {
        baseResult.url = abs.replace('!nd_prv_', '!nd_dft_')
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.upgraded = true
      } else if (u.searchParams.has('imageView2') && !u.searchParams.has('sign')) {
        const next = new URL(abs)
        next.searchParams.delete('imageView2')
        baseResult.url = next.href
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.upgraded = true
      }
      return baseResult
    }

    // 7. B站 Bilibili (hdslb.com / bilivideo.com) -> strip @...w_...h resize suffix + Referer
    if (host.endsWith('.hdslb.com') || host.includes('bilivideo.com') || host.includes('bilibili.com')) {
      baseResult.siteTag = 'B站'
      baseResult.referer = 'https://www.bilibili.com/'
      baseResult.preferDesktopDownload = true
      const atIdx = abs.indexOf('@')
      if (atIdx > 0 && /\.(jpg|jpeg|png|webp|gif)@/i.test(abs)) {
        baseResult.url = abs.slice(0, atIdx)
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.upgraded = true
      }
      return baseResult
    }

    // 8. ArtStation (cdna / cdnb.artstation.com) -> try /4k/ -> /large/ -> original
    if (host.endsWith('.artstation.com')) {
      baseResult.siteTag = 'ArtStation'
      if (/\/(smaller_square|micro_square|small|medium|large)\//i.test(pathname)) {
        const fourK = abs.replace(/\/(smaller_square|micro_square|small|medium|large)\//i, '/4k/')
        const large = abs.replace(/\/(smaller_square|micro_square|small|medium)\//i, '/large/')
        baseResult.url = fourK
        pushUniqueFallback(fallbackUrls, baseResult.url, large)
        pushUniqueFallback(fallbackUrls, baseResult.url, abs)
        baseResult.fallbackUrl = large
        baseResult.upgraded = true
      }
      return baseResult
    }

    // 9. Behance -> upgrade disp / 1400 -> fs
    if (host.includes('behance.net') && /\/project_modules\/(disp|1400|max_1200)\//i.test(pathname)) {
      baseResult.siteTag = 'Behance'
      baseResult.url = abs.replace(/\/project_modules\/(disp|1400|max_1200)\//i, '/project_modules/fs/')
      pushUniqueFallback(fallbackUrls, baseResult.url, abs)
      baseResult.upgraded = true
      return baseResult
    }

    // 10. Dribbble -> strip resize query
    if (host === 'cdn.dribbble.com' && u.searchParams.has('resize')) {
      baseResult.siteTag = 'Dribbble'
      const next = new URL(abs)
      next.searchParams.delete('resize')
      baseResult.url = next.href
      pushUniqueFallback(fallbackUrls, baseResult.url, abs)
      baseResult.upgraded = true
      return baseResult
    }

    return baseResult
  }

  global.PrismVaultSiteRules = {
    resolveAbsoluteUrl,
    pickBestFromSrcset,
    classifyMediaKind,
    upgradeMediaUrl
  }
})(typeof globalThis !== 'undefined' ? globalThis : self)
