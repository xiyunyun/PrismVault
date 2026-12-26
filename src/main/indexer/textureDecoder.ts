import fs from 'fs/promises'
import sharp from 'sharp'

const MAX_TEXTURE_DIM = 8192
const MAX_TEXTURE_PIXELS = 48_000_000

export interface DecodedRgba {
  width: number
  height: number
  data: Buffer
}

export async function getTextureDims(filePath: string, ext: string): Promise<{ width: number; height: number } | null> {
  const lower = ext.toLowerCase()
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    if (lower === '.tga') {
      const hdr = Buffer.alloc(18)
      const { bytesRead } = await handle.read(hdr, 0, 18, 0)
      if (bytesRead < 18) return null
      const width = hdr.readUInt16LE(12)
      const height = hdr.readUInt16LE(14)
      if (width > 0 && height > 0 && width <= 32768 && height <= 32768) return { width, height }
      return null
    }
    if (lower === '.hdr') {
      const buf = Buffer.alloc(4096)
      const { bytesRead } = await handle.read(buf, 0, 4096, 0)
      const text = buf.subarray(0, bytesRead).toString('latin1')
      const m = /(?:^|\r?\n)([+-])Y\s+(\d+)\s+([+-])X\s+(\d+)/.exec(text)
      if (m) {
        const height = Number(m[2])
        const width = Number(m[4])
        if (width > 0 && height > 0) return { width, height }
      }
      return null
    }
    return null
  } catch {
    return null
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
}

export function decodeTgaToRgba(buf: Buffer): DecodedRgba | null {
  if (buf.length < 18) return null
  const idLength = buf[0]
  const colorMapType = buf[1]
  const imageType = buf[2]
  const colorMapLength = buf.readUInt16LE(5)
  const colorMapEntrySize = buf[7]
  const width = buf.readUInt16LE(12)
  const height = buf.readUInt16LE(14)
  const pixelDepth = buf[16]
  const descriptor = buf[17]

  if (width <= 0 || height <= 0 || width > MAX_TEXTURE_DIM || height > MAX_TEXTURE_DIM) return null
  if (width * height > MAX_TEXTURE_PIXELS) return null
  if (imageType !== 2 && imageType !== 3 && imageType !== 10 && imageType !== 11) return null

  const bytesPerPixel = pixelDepth >> 3
  if (bytesPerPixel < 1 || bytesPerPixel > 4) return null

  const colorMapBytes = colorMapType === 1 ? Math.ceil((colorMapLength * colorMapEntrySize) / 8) : 0
  let ptr = 18 + idLength + colorMapBytes
  if (ptr >= buf.length) return null

  const pixelCount = width * height
  const raw = Buffer.alloc(pixelCount * bytesPerPixel)

  if (imageType === 2 || imageType === 3) {
    const needed = pixelCount * bytesPerPixel
    if (ptr + needed > buf.length) return null
    buf.copy(raw, 0, ptr, ptr + needed)
  } else {
    // RLE compressed (10 = true-color, 11 = grayscale)
    let outIdx = 0
    while (outIdx < pixelCount && ptr < buf.length) {
      const packet = buf[ptr++]
      const count = (packet & 0x7f) + 1
      if (packet & 0x80) {
        if (ptr + bytesPerPixel > buf.length) break
        for (let i = 0; i < count && outIdx < pixelCount; i++) {
          buf.copy(raw, outIdx * bytesPerPixel, ptr, ptr + bytesPerPixel)
          outIdx++
        }
        ptr += bytesPerPixel
      } else {
        const bytesToCopy = Math.min(count, pixelCount - outIdx) * bytesPerPixel
        if (ptr + bytesToCopy > buf.length) break
        buf.copy(raw, outIdx * bytesPerPixel, ptr, ptr + bytesToCopy)
        ptr += count * bytesPerPixel
        outIdx += count
      }
    }
  }

  const out = Buffer.allocUnsafe(pixelCount * 4)
  const topToBottom = Boolean(descriptor & 0x20)
  const rightToLeft = Boolean(descriptor & 0x10)

  for (let y = 0; y < height; y++) {
    const dstY = topToBottom ? y : height - 1 - y
    for (let x = 0; x < width; x++) {
      const dstX = rightToLeft ? width - 1 - x : x
      const srcOff = (y * width + x) * bytesPerPixel
      const dstOff = (dstY * width + dstX) * 4

      if (bytesPerPixel === 1) {
        const g = raw[srcOff]
        out[dstOff] = g
        out[dstOff + 1] = g
        out[dstOff + 2] = g
        out[dstOff + 3] = 255
      } else if (bytesPerPixel === 2) {
        const p = raw.readUInt16LE(srcOff)
        const r = ((p >> 10) & 0x1f) * 255 / 31
        const g = ((p >> 5) & 0x1f) * 255 / 31
        const b = (p & 0x1f) * 255 / 31
        out[dstOff] = r
        out[dstOff + 1] = g
        out[dstOff + 2] = b
        out[dstOff + 3] = 255
      } else if (bytesPerPixel === 3) {
        out[dstOff] = raw[srcOff + 2]
        out[dstOff + 1] = raw[srcOff + 1]
        out[dstOff + 2] = raw[srcOff]
        out[dstOff + 3] = 255
      } else {
        out[dstOff] = raw[srcOff + 2]
        out[dstOff + 1] = raw[srcOff + 1]
        out[dstOff + 2] = raw[srcOff]
        out[dstOff + 3] = raw[srcOff + 3]
      }
    }
  }

  return { width, height, data: out }
}

function readHdrHeader(buf: Buffer): { width: number; height: number; dataStart: number; flipY: boolean; flipX: boolean } | null {
  let lineStart = 0
  let headerDone = false
  let resLine = ''

  const maxScan = Math.min(buf.length, 8192)
  while (lineStart < maxScan) {
    let lineEnd = buf.indexOf(0x0a, lineStart)
    if (lineEnd < 0 || lineEnd >= maxScan) break
    const line = buf.subarray(lineStart, lineEnd).toString('latin1').replace(/\r$/, '')
    lineStart = lineEnd + 1
    if (!headerDone) {
      if (line === '') headerDone = true
      continue
    }
    resLine = line
    break
  }

  if (!resLine) return null
  const m = /^([+-])Y\s+(\d+)\s+([+-])X\s+(\d+)$/.exec(resLine.trim())
  if (!m) return null
  const flipY = m[1] === '+'
  const height = Number(m[2])
  const flipX = m[3] === '-'
  const width = Number(m[4])
  if (width <= 0 || height <= 0 || width > MAX_TEXTURE_DIM || height > MAX_TEXTURE_DIM) return null
  if (width * height > MAX_TEXTURE_PIXELS) return null
  return { width, height, dataStart: lineStart, flipY, flipX }
}

function toneMapChannel(linear: number): number {
  const mapped = linear / (1 + linear)
  const gamma = Math.pow(Math.max(0, mapped), 1 / 2.2)
  return Math.max(0, Math.min(255, Math.round(gamma * 255)))
}

export function decodeHdrToRgba(buf: Buffer, exposureEv = 0): DecodedRgba | null {
  const hdr = readHdrHeader(buf)
  if (!hdr) return null
  const { width, height, dataStart, flipY, flipX } = hdr

  const exposureMul = Math.pow(2, exposureEv)
  const rgbeRow = Buffer.alloc(width * 4)
  const out = Buffer.allocUnsafe(width * height * 4)
  let ptr = dataStart

  for (let y = 0; y < height; y++) {
    if (ptr + 4 > buf.length) return null
    const a = buf[ptr]
    const b = buf[ptr + 1]
    const c = buf[ptr + 2]
    const d = buf[ptr + 3]

    const useNewRle = width >= 8 && width <= 0x7fff && a === 2 && b === 2 && (c & 0x80) === 0 && ((c << 8) | d) === width
    if (useNewRle) {
      ptr += 4
      for (let ch = 0; ch < 4; ch++) {
        let x = 0
        while (x < width && ptr < buf.length) {
          const code = buf[ptr++]
          if (code > 128) {
            const count = code - 128
            if (ptr >= buf.length || count === 0) break
            const val = buf[ptr++]
            for (let k = 0; k < count && x < width; k++, x++) {
              rgbeRow[x * 4 + ch] = val
            }
          } else {
            const count = code
            for (let k = 0; k < count && x < width && ptr < buf.length; k++, x++) {
              rgbeRow[x * 4 + ch] = buf[ptr++]
            }
          }
        }
      }
    } else {
      // Uncompressed scanline (handles rare legacy RLE gracefully via bounds check)
      const rowBytes = width * 4
      if (ptr + rowBytes > buf.length) return null
      buf.copy(rgbeRow, 0, ptr, ptr + rowBytes)
      ptr += rowBytes
    }

    const dstY = flipY ? height - 1 - y : y
    for (let x = 0; x < width; x++) {
      const dstX = flipX ? width - 1 - x : x
      const rRaw = rgbeRow[x * 4]
      const gRaw = rgbeRow[x * 4 + 1]
      const bRaw = rgbeRow[x * 4 + 2]
      const eRaw = rgbeRow[x * 4 + 3]
      const dstOff = (dstY * width + dstX) * 4

      if (eRaw === 0) {
        out[dstOff] = 0
        out[dstOff + 1] = 0
        out[dstOff + 2] = 0
        out[dstOff + 3] = 255
      } else {
        const scale = Math.pow(2, eRaw - 128 - 8) * exposureMul
        out[dstOff] = toneMapChannel(rRaw * scale)
        out[dstOff + 1] = toneMapChannel(gRaw * scale)
        out[dstOff + 2] = toneMapChannel(bRaw * scale)
        out[dstOff + 3] = 255
      }
    }
  }

  return { width, height, data: out }
}

export async function renderTextureToWebp(
  filePath: string,
  ext: string,
  outPath: string,
  maxW = 480,
  maxH = 720,
  quality = 82
): Promise<{ ok: boolean; width: number | null; height: number | null }> {
  try {
    const lower = ext.toLowerCase()
    const st = await fs.stat(filePath)
    if (st.size <= 0 || st.size > 160 * 1024 * 1024) {
      return { ok: false, width: null, height: null }
    }
    const buf = await fs.readFile(filePath)
    const decoded = lower === '.tga' ? decodeTgaToRgba(buf) : lower === '.hdr' ? decodeHdrToRgba(buf) : null
    if (!decoded) return { ok: false, width: null, height: null }

    await sharp(decoded.data, { raw: { width: decoded.width, height: decoded.height, channels: 4 } })
      .resize({ width: maxW, height: maxH, fit: 'inside', withoutEnlargement: true })
      .webp({ quality })
      .toFile(outPath)

    return { ok: true, width: decoded.width, height: decoded.height }
  } catch {
    return { ok: false, width: null, height: null }
  }
}
