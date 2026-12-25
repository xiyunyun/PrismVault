const ALPHA_CAPABLE_EXTS = new Set(['.png', '.webp', '.psd', '.psb', '.gif', '.avif', '.ico', '.svg', '.tif', '.tiff'])

let alphaProbeCanvas: HTMLCanvasElement | null = null

export function detectImageTransparency(img: HTMLImageElement, ext: string): boolean {
  if (!ALPHA_CAPABLE_EXTS.has(ext.toLowerCase())) return false
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (!nw || !nh) return false
  try {
    if (!alphaProbeCanvas) {
      alphaProbeCanvas = document.createElement('canvas')
    }
    const maxSample = 96
    const scale = Math.min(1, maxSample / Math.max(nw, nh))
    const sw = Math.max(1, Math.round(nw * scale))
    const sh = Math.max(1, Math.round(nh * scale))
    alphaProbeCanvas.width = sw
    alphaProbeCanvas.height = sh
    const ctx = alphaProbeCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.clearRect(0, 0, sw, sh)
    ctx.drawImage(img, 0, 0, sw, sh)
    const { data } = ctx.getImageData(0, 0, sw, sh)
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 254) return true
    }
    return false
  } catch {
    return false
  }
}
