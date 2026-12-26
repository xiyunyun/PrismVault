import fs from 'fs/promises'
import { execFile } from 'child_process'
import os from 'os'
import path from 'path'
import sharp from 'sharp'
import type { ExifMeta } from '@shared/types'

const MAX_EXIF_READ_BYTES = 512 * 1024
const MAX_RAW_PREVIEW_SCAN_BYTES = 16 * 1024 * 1024
const MIN_EMBEDDED_JPEG_BYTES = 12 * 1024

interface TiffParsed {
  exif: ExifMeta
  previewOffset?: number
  previewLength?: number
  orientation?: number
  width?: number
  height?: number
}

function formatShutterSpeed(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return ''
  if (val >= 1) return `${val % 1 === 0 ? val : val.toFixed(1)}s`
  const denom = Math.round(1 / val)
  return denom > 0 ? `1/${denom}s` : `${val.toFixed(4)}s`
}

function readAscii(buf: Buffer, offset: number, count: number): string {
  if (offset < 0 || offset >= buf.length) return ''
  const end = Math.min(buf.length, offset + count)
  return buf.subarray(offset, end).toString('utf8').replace(/\0.*$/s, '').trim()
}

function parseTiffBuffer(tiff: Buffer): TiffParsed {
  const result: TiffParsed = { exif: {} }
  if (tiff.length < 8) return result
  const marker = tiff.toString('ascii', 0, 2)
  const le = marker === 'II'
  if (!le && marker !== 'MM') return result

  const readU16 = (off: number) => (off + 2 <= tiff.length ? (le ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off)) : 0)
  const readU32 = (off: number) => (off + 4 <= tiff.length ? (le ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off)) : 0)
  const readI32 = (off: number) => (off + 4 <= tiff.length ? (le ? tiff.readInt32LE(off) : tiff.readInt32BE(off)) : 0)

  const magic = readU16(2)
  if (magic !== 42 && magic !== 43) return result

  const readRational = (off: number, signed = false): number | null => {
    if (off < 0 || off + 8 > tiff.length) return null
    const num = signed ? readI32(off) : readU32(off)
    const den = signed ? readI32(off + 4) : readU32(off + 4)
    if (den === 0) return null
    return num / den
  }

  let bestJpegLen = 0
  let bestJpegOff = 0
  const visitedIfds = new Set<number>()

  const walkIfd = (ifdOff: number, depth: number): void => {
    if (depth > 4 || ifdOff <= 0 || ifdOff + 2 > tiff.length || visitedIfds.has(ifdOff)) return
    visitedIfds.add(ifdOff)
    const entryCount = readU16(ifdOff)
    if (entryCount > 512) return

    let jpegOff = 0
    let jpegLen = 0
    let localW = 0
    let localH = 0
    let compression = 0

    for (let i = 0; i < entryCount; i++) {
      const entry = ifdOff + 2 + i * 12
      if (entry + 12 > tiff.length) break
      const tag = readU16(entry)
      const type = readU16(entry + 2)
      const count = readU32(entry + 4)
      const valField = entry + 8

      const typeSize = type === 1 || type === 2 || type === 6 || type === 7 ? 1 : type === 3 || type === 8 ? 2 : type === 4 || type === 9 || type === 11 ? 4 : type === 5 || type === 10 || type === 12 ? 8 : 1
      const totalBytes = count * typeSize
      const dataOff = totalBytes <= 4 ? valField : readU32(valField)

      const readNum = (): number => {
        if (type === 3) return readU16(valField)
        if (type === 4) return readU32(valField)
        if (type === 1) return tiff[valField]
        return readU32(valField)
      }

      switch (tag) {
        case 0x0100: // ImageWidth
          localW = readNum()
          if (depth === 0 && (!result.width || localW > result.width)) result.width = localW
          break
        case 0x0101: // ImageLength
          localH = readNum()
          if (depth === 0 && (!result.height || localH > result.height)) result.height = localH
          break
        case 0x0103: // Compression
          compression = readNum()
          break
        case 0x010f: // Make
          if (!result.exif.cameraMake && type === 2) result.exif.cameraMake = readAscii(tiff, dataOff, count)
          break
        case 0x0110: // Model
          if (!result.exif.cameraModel && type === 2) result.exif.cameraModel = readAscii(tiff, dataOff, count)
          break
        case 0x0112: // Orientation
          if (!result.orientation) result.orientation = readU16(valField)
          break
        case 0x0131: // Software
          if (!result.exif.software && type === 2) result.exif.software = readAscii(tiff, dataOff, count)
          break
        case 0x0132: // DateTime
          if (!result.exif.dateTaken && type === 2) result.exif.dateTaken = readAscii(tiff, dataOff, count)
          break
        case 0x014a: // SubIFDs
          if (count === 1) {
            walkIfd(readU32(valField), depth + 1)
          } else if (count > 1 && count <= 16 && dataOff + count * 4 <= tiff.length) {
            for (let s = 0; s < count; s++) walkIfd(readU32(dataOff + s * 4), depth + 1)
          }
          break
        case 0x0201: // JPEGInterchangeFormat
          jpegOff = readNum()
          break
        case 0x0202: // JPEGInterchangeFormatLength
          jpegLen = readNum()
          break
        case 0x0111: // StripOffsets (CR2 often stores full preview as single JPEG strip)
          if (compression === 6 || compression === 7) {
            const firstOff = count === 1 ? readNum() : readU32(dataOff)
            if (firstOff > 0) jpegOff = firstOff
          }
          break
        case 0x0117: // StripByteCounts
          if (compression === 6 || compression === 7) {
            const firstLen = count === 1 ? readNum() : readU32(dataOff)
            if (firstLen > 0) jpegLen = firstLen
          }
          break
        case 0x8769: // ExifIFD
          walkIfd(readU32(valField), depth + 1)
          break
        case 0x829a: { // ExposureTime
          const v = readRational(dataOff, false)
          if (v != null && v > 0) result.exif.shutterSpeed = formatShutterSpeed(v)
          break
        }
        case 0x829d: { // FNumber
          const v = readRational(dataOff, false)
          if (v != null && v > 0) result.exif.aperture = `f/${v % 1 === 0 ? v : Number(v.toFixed(1))}`
          break
        }
        case 0x8827: // ISOSpeedRatings
          if (!result.exif.iso) result.exif.iso = readU16(valField)
          break
        case 0x9003: // DateTimeOriginal
          if (type === 2) {
            const dt = readAscii(tiff, dataOff, count)
            if (dt) result.exif.dateTaken = dt
          }
          break
        case 0x9204: { // ExposureBiasValue
          const v = readRational(dataOff, true)
          if (v != null && Number.isFinite(v)) {
            const rounded = Number(v.toFixed(2))
            result.exif.exposureBias = `${rounded >= 0 ? '+' : ''}${rounded} EV`
          }
          break
        }
        case 0x920a: { // FocalLength
          const v = readRational(dataOff, false)
          if (v != null && v > 0) result.exif.focalLength = `${v % 1 === 0 ? v : Number(v.toFixed(1))}mm`
          break
        }
        case 0xa434: // LensModel
          if (type === 2) result.exif.lensModel = readAscii(tiff, dataOff, count)
          break
      }
    }

    if (jpegOff > 0 && jpegLen >= MIN_EMBEDDED_JPEG_BYTES && jpegLen > bestJpegLen) {
      bestJpegOff = jpegOff
      bestJpegLen = jpegLen
    }

    // Follow chained IFDs (IFD1, IFD2, IFD3 for thumbnails/previews)
    const nextIfdPtrPos = ifdOff + 2 + entryCount * 12
    if (nextIfdPtrPos + 4 <= tiff.length) {
      const nextIfd = readU32(nextIfdPtrPos)
      if (nextIfd > 0) walkIfd(nextIfd, depth + 1)
    }
  }

  walkIfd(readU32(4), 0)

  if (bestJpegLen > 0) {
    result.previewOffset = bestJpegOff
    result.previewLength = bestJpegLen
  }

  return result
}

function cleanExif(exif: ExifMeta): ExifMeta | null {
  const hasAny = Object.values(exif).some((v) => v !== undefined && v !== null && v !== '')
  return hasAny ? exif : null
}

function findTiffOffsetInContainer(buf: Buffer, ext: string): number {
  const lower = ext.toLowerCase()
  if (lower === '.jpg' || lower === '.jpeg' || lower === '.jfif') {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return -1
    let off = 2
    while (off + 4 <= buf.length && buf[off] === 0xff) {
      const marker = buf[off + 1]
      if (marker === 0xda || marker === 0xd9) break
      const segLen = buf.readUInt16BE(off + 2)
      if (segLen < 2 || off + 2 + segLen > buf.length) break
      if (marker === 0xe1 && buf.subarray(off + 4, off + 10).toString('ascii') === 'Exif\0\0') {
        return off + 10
      }
      off += 2 + segLen
    }
    return -1
  }

  if (lower === '.webp') {
    if (buf.length < 16 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
      return -1
    }
    let off = 12
    while (off + 8 <= buf.length) {
      const id = buf.toString('ascii', off, off + 4)
      const len = buf.readUInt32LE(off + 4)
      if (id === 'EXIF') {
        const start = off + 8
        if (buf.subarray(start, start + 6).toString('ascii') === 'Exif\0\0') return start + 6
        return start
      }
      off += 8 + len + (len & 1)
    }
    return -1
  }

  if (lower === '.raf') {
    if (buf.length >= 108 && buf.toString('ascii', 0, 15) === 'FUJIFILMCCD-RAW') {
      const cfaHeaderOff = buf.readUInt32BE(100)
      if (cfaHeaderOff > 0 && cfaHeaderOff + 8 < buf.length) {
        const m = buf.toString('ascii', cfaHeaderOff, cfaHeaderOff + 2)
        if (m === 'II' || m === 'MM') return cfaHeaderOff
      }
    }
    return -1
  }

  if (lower === '.heic' || lower === '.heif' || lower === '.cr3') {
    const marker = Buffer.from('Exif\0\0', 'ascii')
    let idx = buf.indexOf(marker)
    while (idx >= 0 && idx + 14 <= buf.length) {
      const cand = idx + 6
      const m = buf.toString('ascii', cand, cand + 2)
      if (m === 'II' || m === 'MM') return cand
      idx = buf.indexOf(marker, idx + 6)
    }
    // CR3 CMT1/CMT2 boxes contain raw TIFF headers directly
    if (lower === '.cr3') {
      const cmt1 = Buffer.from('CMT1', 'ascii')
      const cIdx = buf.indexOf(cmt1)
      if (cIdx >= 0 && cIdx + 12 <= buf.length) {
        const cand = cIdx + 4
        const m = buf.toString('ascii', cand, cand + 2)
        if (m === 'II' || m === 'MM') return cand
      }
    }
    return -1
  }

  // TIFF-based RAWs (.cr2, .nef, .arw, .dng, .tif, .tiff)
  if (buf.length >= 8) {
    const m = buf.toString('ascii', 0, 2)
    if (m === 'II' || m === 'MM') return 0
  }
  return -1
}

export async function extractExifMeta(filePath: string, ext: string): Promise<{
  exif: ExifMeta | null
  width?: number
  height?: number
  orientation?: number
}> {
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const st = await handle.stat()
    const readLen = Math.min(st.size, MAX_EXIF_READ_BYTES)
    const buf = Buffer.alloc(readLen)
    const { bytesRead } = await handle.read(buf, 0, readLen, 0)
    const slice = buf.subarray(0, bytesRead)
    const tiffOff = findTiffOffsetInContainer(slice, ext)
    if (tiffOff < 0) return { exif: null }

    const parsed = parseTiffBuffer(slice.subarray(tiffOff))
    return {
      exif: cleanExif(parsed.exif),
      width: parsed.width,
      height: parsed.height,
      orientation: parsed.orientation
    }
  } catch {
    return { exif: null }
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
}

export function getJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 16 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let off = 2
  while (off + 9 <= buf.length) {
    if (buf[off] !== 0xff) {
      off++
      continue
    }
    const marker = buf[off + 1]
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      off += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) break
    const segLen = buf.readUInt16BE(off + 2)
    if (segLen < 2 || off + 2 + segLen > buf.length) break
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      const height = buf.readUInt16BE(off + 5)
      const width = buf.readUInt16BE(off + 7)
      if (width > 0 && height > 0) return { width, height }
    }
    off += 2 + segLen
  }
  return null
}

function scanLargestEmbeddedJpeg(buf: Buffer): Buffer | null {
  let bestStart = -1
  let bestEnd = -1
  let pos = 0

  while (pos < buf.length - 4) {
    const start = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), pos)
    if (start < 0) break
    const fourth = buf[start + 3]
    // Valid JPEG starts with APP0..APP15, DQT, SOF0, etc.
    if (fourth !== 0xe0 && fourth !== 0xe1 && fourth !== 0xe2 && fourth !== 0xdb && fourth !== 0xc0 && fourth !== 0xee) {
      pos = start + 2
      continue
    }

    // Walk segments properly to find EOI
    let cur = start + 2
    let foundEnd = -1
    let valid = true
    while (cur + 4 <= buf.length) {
      if (buf[cur] !== 0xff) {
        valid = false
        break
      }
      const marker = buf[cur + 1]
      if (marker === 0xda) {
        const eoi = buf.indexOf(Buffer.from([0xff, 0xd9]), cur + 4)
        if (eoi > start) {
          foundEnd = eoi + 2
        }
        break
      }
      if (marker === 0xd9) {
        foundEnd = cur + 2
        break
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        cur += 2
        continue
      }
      const segLen = buf.readUInt16BE(cur + 2)
      if (segLen < 2 || cur + 2 + segLen > buf.length) {
        valid = false
        break
      }
      cur += 2 + segLen
    }

    if (valid && foundEnd > start) {
      const len = foundEnd - start
      if (len >= MIN_EMBEDDED_JPEG_BYTES && len > bestEnd - bestStart) {
        const dims = getJpegDimensions(buf.subarray(start, Math.min(foundEnd, start + 65536)))
        if (dims && dims.width >= 320 && dims.height >= 240) {
          bestStart = start
          bestEnd = foundEnd
        }
      }
      pos = foundEnd
    } else {
      pos = start + 3
    }
  }

  return bestStart >= 0 && bestEnd > bestStart ? buf.subarray(bestStart, bestEnd) : null
}

async function decodeHeicViaWindowsWic(filePath: string): Promise<Buffer | null> {
  if (process.platform !== 'win32') return null
  const tmpOut = path.join(os.tmpdir(), `pv_heic_${Date.now()}_${Math.random().toString(16).slice(2)}.jpg`)
  const esc = (p: string) => p.replace(/'/g, "''")
  const psScript = [
    'Add-Type -AssemblyName PresentationCore;',
    `$src='${esc(filePath)}';`,
    `$dst='${esc(tmpOut)}';`,
    '$stream=[System.IO.File]::OpenRead($src);',
    'try {',
    '  $dec=[System.Windows.Media.Imaging.BitmapDecoder]::Create($stream,[System.Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat,[System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad);',
    '  $enc=New-Object System.Windows.Media.Imaging.JpegBitmapEncoder;',
    '  $enc.QualityLevel=92;',
    '  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($dec.Frames[0]));',
    '  $out=[System.IO.File]::Create($dst);',
    '  try { $enc.Save($out) } finally { $out.Dispose() }',
    '} finally { $stream.Dispose() }'
  ].join(' ')

  return await new Promise<Buffer | null>((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 10000, windowsHide: true },
      async (err) => {
        if (err) {
          await fs.unlink(tmpOut).catch(() => undefined)
          resolve(null)
          return
        }
        try {
          const data = await fs.readFile(tmpOut)
          resolve(data.length >= 128 ? data : null)
        } catch {
          resolve(null)
        } finally {
          await fs.unlink(tmpOut).catch(() => undefined)
        }
      }
    )
  })
}

export async function extractEmbeddedPreviewJpeg(filePath: string, ext: string): Promise<Buffer | null> {
  const lower = ext.toLowerCase()

  // For HEIC / HEIF try sharp first (succeeds when libheif is available), then embedded JPEG, then WIC
  if (lower === '.heic' || lower === '.heif') {
    try {
      const buf = await sharp(filePath, { failOn: 'none', pages: 1 })
        .rotate()
        .jpeg({ quality: 92 })
        .toBuffer()
      if (buf.length >= 128) return buf
    } catch {
      // fall through
    }
  }

  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const st = await handle.stat()

    // Fuji RAF stores exact JPEG preview pointer in header bytes 84..92
    if (lower === '.raf' && st.size > 100) {
      const hdr = Buffer.alloc(100)
      await handle.read(hdr, 0, 100, 0)
      if (hdr.toString('ascii', 0, 15) === 'FUJIFILMCCD-RAW') {
        const jpgOff = hdr.readUInt32BE(84)
        const jpgLen = hdr.readUInt32BE(88)
        if (jpgOff > 0 && jpgLen >= MIN_EMBEDDED_JPEG_BYTES && jpgOff + jpgLen <= st.size) {
          const jpgBuf = Buffer.alloc(jpgLen)
          await handle.read(jpgBuf, 0, jpgLen, jpgOff)
          if (jpgBuf[0] === 0xff && jpgBuf[1] === 0xd8) return jpgBuf
        }
      }
    }

    // Try exact TIFF IFD pointer for TIFF-based RAW formats
    if (lower === '.cr2' || lower === '.nef' || lower === '.arw' || lower === '.dng' || lower === '.tif' || lower === '.tiff') {
      const headLen = Math.min(st.size, MAX_EXIF_READ_BYTES)
      const head = Buffer.alloc(headLen)
      const { bytesRead } = await handle.read(head, 0, headLen, 0)
      const parsed = parseTiffBuffer(head.subarray(0, bytesRead))
      if (
        parsed.previewOffset &&
        parsed.previewLength &&
        parsed.previewLength >= MIN_EMBEDDED_JPEG_BYTES &&
        parsed.previewOffset + parsed.previewLength <= st.size
      ) {
        const jpgBuf = Buffer.alloc(parsed.previewLength)
        await handle.read(jpgBuf, 0, parsed.previewLength, parsed.previewOffset)
        if (jpgBuf[0] === 0xff && jpgBuf[1] === 0xd8) return jpgBuf
      }
    }

    // Bounded scan for largest embedded JPEG preview
    const scanLen = Math.min(st.size, MAX_RAW_PREVIEW_SCAN_BYTES)
    const buf = Buffer.alloc(scanLen)
    const { bytesRead } = await handle.read(buf, 0, scanLen, 0)
    const scanned = scanLargestEmbeddedJpeg(buf.subarray(0, bytesRead))
    if (scanned) return scanned
  } catch {
    // ignore
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }

  if (lower === '.heic' || lower === '.heif') {
    return decodeHeicViaWindowsWic(filePath)
  }

  return null
}
