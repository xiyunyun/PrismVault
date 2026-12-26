import fs from 'fs/promises'
import path from 'path'
import zlib from 'zlib'
import { decodeTextBuffer } from '@shared/mediaTypes'
import type { ArchiveEntryInfo, ArchiveListResult, OfficePreviewData, OfficeSheetData, OfficeSlideData } from '@shared/types'

const MAX_ENTRY_BYTES = 32 * 1024 * 1024
const IMAGE_ENTRY_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif', '.jfif'])

interface ZipCdEntry {
  index: number
  path: string
  name: string
  compressedSize: number
  uncompressedSize: number
  compressionMethod: number
  localHeaderOffset: number
}

const NATURAL_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

async function parseCentralDirectory(filePath: string): Promise<ZipCdEntry[]> {
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const st = await handle.stat()
    if (st.size < 22) return []

    const tailLen = Math.min(st.size, 65557)
    const tail = Buffer.alloc(tailLen)
    await handle.read(tail, 0, tailLen, st.size - tailLen)

    // Find End of Central Directory record (0x06054b50) from end
    let eocdPos = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (
        tail[i] === 0x50 &&
        tail[i + 1] === 0x4b &&
        tail[i + 2] === 0x05 &&
        tail[i + 3] === 0x06
      ) {
        eocdPos = i
        break
      }
    }
    if (eocdPos < 0) return []

    let cdCount = tail.readUInt16LE(eocdPos + 10)
    let cdSize = tail.readUInt32LE(eocdPos + 12)
    let cdOffset = tail.readUInt32LE(eocdPos + 16)

    // Handle ZIP64 EOCD if standard fields are saturated
    if ((cdOffset === 0xffffffff || cdSize === 0xffffffff || cdCount === 0xffff) && eocdPos >= 20) {
      const locOff = eocdPos - 20
      if (tail.readUInt32LE(locOff) === 0x07064b50) {
        const zip64EocdAbs = Number(tail.readBigUInt64LE(locOff + 8))
        if (zip64EocdAbs >= 0 && zip64EocdAbs + 56 <= st.size) {
          const z64 = Buffer.alloc(56)
          await handle.read(z64, 0, 56, zip64EocdAbs)
          if (z64.readUInt32LE(0) === 0x06064b50) {
            cdCount = Number(z64.readBigUInt64LE(32))
            cdSize = Number(z64.readBigUInt64LE(40))
            cdOffset = Number(z64.readBigUInt64LE(48))
          }
        }
      }
    }

    if (cdSize <= 0 || cdSize > 64 * 1024 * 1024 || cdOffset < 0 || cdOffset + cdSize > st.size) {
      return []
    }

    const cdBuf = Buffer.alloc(cdSize)
    await handle.read(cdBuf, 0, cdSize, cdOffset)

    const entries: ZipCdEntry[] = []
    let ptr = 0
    let count = 0
    while (ptr + 46 <= cdBuf.length && count < cdCount && entries.length < 50000) {
      if (cdBuf.readUInt32LE(ptr) !== 0x02014b50) break
      count++
      const gpFlags = cdBuf.readUInt16LE(ptr + 8)
      const compressionMethod = cdBuf.readUInt16LE(ptr + 10)
      let compressedSize = cdBuf.readUInt32LE(ptr + 20)
      let uncompressedSize = cdBuf.readUInt32LE(ptr + 24)
      const fileNameLen = cdBuf.readUInt16LE(ptr + 28)
      const extraLen = cdBuf.readUInt16LE(ptr + 30)
      const commentLen = cdBuf.readUInt16LE(ptr + 32)
      let localHeaderOffset = cdBuf.readUInt32LE(ptr + 42)

      const nameStart = ptr + 46
      const extraStart = nameStart + fileNameLen
      const nextPtr = extraStart + extraLen + commentLen
      if (nextPtr > cdBuf.length) break

      // Parse ZIP64 extra field if needed
      if (extraLen >= 4 && (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff)) {
        let ep = extraStart
        while (ep + 4 <= extraStart + extraLen) {
          const eid = cdBuf.readUInt16LE(ep)
          const esize = cdBuf.readUInt16LE(ep + 2)
          ep += 4
          if (eid === 0x0001 && ep + esize <= extraStart + extraLen) {
            let z = ep
            if (uncompressedSize === 0xffffffff && z + 8 <= ep + esize) {
              uncompressedSize = Number(cdBuf.readBigUInt64LE(z))
              z += 8
            }
            if (compressedSize === 0xffffffff && z + 8 <= ep + esize) {
              compressedSize = Number(cdBuf.readBigUInt64LE(z))
              z += 8
            }
            if (localHeaderOffset === 0xffffffff && z + 8 <= ep + esize) {
              localHeaderOffset = Number(cdBuf.readBigUInt64LE(z))
            }
            break
          }
          ep += esize
        }
      }

      const nameBuf = cdBuf.subarray(nameStart, extraStart)
      const rawName = gpFlags & 0x0800 ? nameBuf.toString('utf8') : decodeTextBuffer(nameBuf, false)
      const normPath = rawName.replace(/\\/g, '/')

      ptr = nextPtr

      // Skip macOS metadata and directory entries
      if (!normPath || normPath.endsWith('/') || normPath.startsWith('__MACOSX/') || normPath.includes('/__MACOSX/')) {
        continue
      }
      const baseName = path.posix.basename(normPath)
      if (!baseName || baseName === '.DS_Store') continue

      entries.push({
        index: entries.length,
        path: normPath,
        name: baseName,
        compressedSize,
        uncompressedSize,
        compressionMethod,
        localHeaderOffset
      })
    }

    return entries
  } catch {
    return []
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
}

async function readEntryByCdEntry(filePath: string, entry: ZipCdEntry, maxBytes = MAX_ENTRY_BYTES): Promise<Buffer | null> {
  if (entry.uncompressedSize > maxBytes || entry.compressedSize > maxBytes * 2) return null
  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) return null

  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const lfh = Buffer.alloc(30)
    const { bytesRead } = await handle.read(lfh, 0, 30, entry.localHeaderOffset)
    if (bytesRead < 30 || lfh.readUInt32LE(0) !== 0x04034b50) return null

    const fnLen = lfh.readUInt16LE(26)
    const exLen = lfh.readUInt16LE(28)
    const dataOffset = entry.localHeaderOffset + 30 + fnLen + exLen
    const readSize = entry.compressionMethod === 0 ? entry.uncompressedSize : entry.compressedSize
    if (readSize === 0) return Buffer.alloc(0)
    if (readSize < 0 || readSize > maxBytes * 2) return null

    const raw = Buffer.alloc(readSize)
    const res = await handle.read(raw, 0, readSize, dataOffset)
    const slice = raw.subarray(0, res.bytesRead)

    if (entry.compressionMethod === 0) {
      return slice.length <= maxBytes ? slice : null
    }
    return zlib.inflateRawSync(slice, { maxOutputLength: maxBytes })
  } catch {
    return null
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
}

export async function listArchiveEntries(filePath: string): Promise<ArchiveListResult> {
  try {
    const cd = await parseCentralDirectory(filePath)
    const entries: ArchiveEntryInfo[] = cd.map((e) => {
      const ext = path.posix.extname(e.name).toLowerCase()
      return {
        index: e.index,
        path: e.path,
        name: e.name,
        size: e.uncompressedSize,
        compressedSize: e.compressedSize,
        isImage: IMAGE_ENTRY_EXTS.has(ext),
        ext
      }
    })
    entries.sort((a, b) => NATURAL_COLLATOR.compare(a.path, b.path))
    const imageCount = entries.reduce((acc, e) => acc + (e.isImage ? 1 : 0), 0)
    return {
      ok: true,
      entries,
      totalFiles: entries.length,
      imageCount
    }
  } catch (err) {
    return {
      ok: false,
      entries: [],
      totalFiles: 0,
      imageCount: 0,
      error: String(err)
    }
  }
}

export async function readArchiveEntryBuffer(
  filePath: string,
  entryIndex: number,
  maxBytes = MAX_ENTRY_BYTES
): Promise<{ data: Buffer; ext: string; name: string } | null> {
  const cd = await parseCentralDirectory(filePath)
  const entry = cd[entryIndex]
  if (!entry) return null
  const data = await readEntryByCdEntry(filePath, entry, maxBytes)
  if (!data) return null
  return {
    data,
    ext: path.posix.extname(entry.name).toLowerCase(),
    name: entry.name
  }
}

export async function extractArchiveCoverBuffer(filePath: string): Promise<Buffer | null> {
  const cd = await parseCentralDirectory(filePath)
  const images = cd.filter((e) => IMAGE_ENTRY_EXTS.has(path.posix.extname(e.name).toLowerCase()))
  if (images.length === 0) return null

  images.sort((a, b) => {
    const aCover = /^cover\./i.test(a.name) ? 0 : 1
    const bCover = /^cover\./i.test(b.name) ? 0 : 1
    if (aCover !== bCover) return aCover - bCover
    return NATURAL_COLLATOR.compare(a.path, b.path)
  })

  for (const img of images.slice(0, 5)) {
    const buf = await readEntryByCdEntry(filePath, img, 20 * 1024 * 1024)
    if (buf && buf.length >= 64) return buf
  }
  return null
}

// ===================== Office XML Helpers =====================

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function parseDocxParagraphs(xml: string): Array<{ text: string; isHeading?: boolean }> {
  const out: Array<{ text: string; isHeading?: boolean }> = []
  const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g
  let pm: RegExpExecArray | null
  while ((pm = pRe.exec(xml)) !== null) {
    const body = pm[1]
    const styleMatch = /<w:pStyle[^>]*w:val="([^"]+)"/i.exec(body)
    const styleVal = styleMatch ? styleMatch[1] : ''
    const isHeading = /heading|标题|title/i.test(styleVal)

    let text = ''
    const tokRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g
    let tm: RegExpExecArray | null
    while ((tm = tokRe.exec(body)) !== null) {
      if (tm[0].startsWith('<w:tab')) text += '\t'
      else if (tm[0].startsWith('<w:br')) text += '\n'
      else text += decodeXmlEntities(tm[1] || '')
    }
    const cleaned = text.trim()
    if (cleaned) {
      out.push(isHeading ? { text: cleaned, isHeading: true } : { text: cleaned })
    }
  }
  return out
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase()
  let idx = 0
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64)
  }
  return Math.max(0, idx - 1)
}

function parseXlsxSharedStrings(xml: string): string[] {
  const strings: string[] = []
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g
  let sm: RegExpExecArray | null
  while ((sm = siRe.exec(xml)) !== null) {
    const inner = sm[1]
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g
    let tm: RegExpExecArray | null
    let combined = ''
    while ((tm = tRe.exec(inner)) !== null) {
      combined += decodeXmlEntities(tm[1] || '')
    }
    strings.push(combined)
  }
  return strings
}

function parseXlsxSheet(xml: string, sharedStrings: string[], maxRows = 200, maxCols = 40): {
  rows: string[][]
  totalRows: number
  truncated: boolean
} {
  const rows: string[][] = []
  let totalRows = 0
  const rowRe = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g
  let rm: RegExpExecArray | null
  while ((rm = rowRe.exec(xml)) !== null) {
    totalRows++
    if (rows.length >= maxRows) continue
    const rowBody = rm[1]
    const cells: string[] = []
    const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g
    let cm: RegExpExecArray | null
    let colCursor = 0
    while ((cm = cellRe.exec(rowBody)) !== null) {
      const attrs = cm[1]
      const inner = cm[2]
      const rMatch = /\br="([A-Za-z]+\d+)"/.exec(attrs)
      const colIdx = rMatch ? colRefToIndex(rMatch[1]) : colCursor
      colCursor = colIdx + 1
      if (colIdx >= maxCols) continue

      const tMatch = /\bt="([^"]+)"/.exec(attrs)
      const cType = tMatch ? tMatch[1] : ''
      let val = ''
      if (cType === 'inlineStr') {
        const tm = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(inner)
        if (tm) val = decodeXmlEntities(tm[1] || '')
      } else {
        const vm = /<v[^>]*>([\s\S]*?)<\/v>/.exec(inner)
        if (vm) {
          const raw = decodeXmlEntities(vm[1] || '')
          if (cType === 's') {
            val = sharedStrings[Number(raw)] ?? raw
          } else if (cType === 'b') {
            val = raw === '1' ? 'TRUE' : 'FALSE'
          } else {
            val = raw
          }
        }
      }
      while (cells.length <= colIdx) cells.push('')
      cells[colIdx] = val
    }
    if (cells.some((c) => c !== '')) {
      rows.push(cells)
    }
  }
  return { rows, totalRows, truncated: totalRows > maxRows }
}

function parsePptxSlideParagraphs(xml: string): string[] {
  const paras: string[] = []
  const pRe = /<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g
  let pm: RegExpExecArray | null
  while ((pm = pRe.exec(xml)) !== null) {
    const body = pm[1]
    const tRe = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g
    let tm: RegExpExecArray | null
    let text = ''
    while ((tm = tRe.exec(body)) !== null) {
      text += decodeXmlEntities(tm[1] || '')
    }
    const trimmed = text.trim()
    if (trimmed) paras.push(trimmed)
  }
  return paras
}

export async function extractOfficeCoverBuffer(filePath: string): Promise<Buffer | null> {
  const cd = await parseCentralDirectory(filePath)
  const thumb = cd.find((e) => /^docProps\/thumbnail\.(jpe?g|png|webp)$/i.test(e.path))
  if (thumb) {
    const buf = await readEntryByCdEntry(filePath, thumb, 12 * 1024 * 1024)
    if (buf && buf.length >= 64) return buf
  }
  // Fallback: first image inside word/media or ppt/media
  const media = cd
    .filter((e) => /^(word|ppt|xl)\/media\/.+\.(jpe?g|png|webp)$/i.test(e.path))
    .sort((a, b) => NATURAL_COLLATOR.compare(a.path, b.path))
  if (media.length > 0) {
    const buf = await readEntryByCdEntry(filePath, media[0], 16 * 1024 * 1024)
    if (buf && buf.length >= 64) return buf
  }
  return null
}

export async function readOfficeDocument(filePath: string, ext: string): Promise<OfficePreviewData> {
  const lower = ext.toLowerCase()
  const kind: 'docx' | 'xlsx' | 'pptx' = lower === '.xlsx' ? 'xlsx' : lower === '.pptx' ? 'pptx' : 'docx'
  try {
    const cd = await parseCentralDirectory(filePath)
    if (cd.length === 0) {
      return { ok: false, kind, error: '无法解析 Office 压缩包结构，文件可能已损坏或受密码保护。' }
    }

    if (kind === 'docx') {
      const docEntry = cd.find((e) => e.path.toLowerCase() === 'word/document.xml')
      if (!docEntry) return { ok: false, kind, error: '未找到 Word 文档正文 (word/document.xml)。' }
      const buf = await readEntryByCdEntry(filePath, docEntry, 16 * 1024 * 1024)
      if (!buf) return { ok: false, kind, error: '读取 Word 正文失败或文档过大。' }
      const paragraphs = parseDocxParagraphs(buf.toString('utf8'))
      const maxParas = 800
      return {
        ok: true,
        kind,
        paragraphs: paragraphs.slice(0, maxParas),
        truncated: paragraphs.length > maxParas
      }
    }

    if (kind === 'xlsx') {
      const ssEntry = cd.find((e) => e.path.toLowerCase() === 'xl/sharedstrings.xml')
      const ssBuf = ssEntry ? await readEntryByCdEntry(filePath, ssEntry, 16 * 1024 * 1024) : null
      const sharedStrings = ssBuf ? parseXlsxSharedStrings(ssBuf.toString('utf8')) : []

      const wbEntry = cd.find((e) => e.path.toLowerCase() === 'xl/workbook.xml')
      const relEntry = cd.find((e) => e.path.toLowerCase() === 'xl/_rels/workbook.xml.rels')
      const wbBuf = wbEntry ? await readEntryByCdEntry(filePath, wbEntry, 2 * 1024 * 1024) : null
      const relBuf = relEntry ? await readEntryByCdEntry(filePath, relEntry, 2 * 1024 * 1024) : null

      const relMap = new Map<string, string>()
      if (relBuf) {
        const relXml = relBuf.toString('utf8')
        const rRe = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g
        let m: RegExpExecArray | null
        while ((m = rRe.exec(relXml)) !== null) {
          const target = m[2].replace(/^\/+/, '')
          relMap.set(m[1], target.startsWith('xl/') ? target : `xl/${target}`)
        }
      }

      const sheetTargets: Array<{ name: string; path: string }> = []
      if (wbBuf) {
        const wbXml = wbBuf.toString('utf8')
        const sRe = /<sheet\b([^>]+)\/?>/g
        let m: RegExpExecArray | null
        while ((m = sRe.exec(wbXml)) !== null) {
          const attrs = m[1]
          const nm = /\bname="([^"]+)"/.exec(attrs)
          const ridm = /\br:id="([^"]+)"/.exec(attrs)
          const targetPath = ridm ? relMap.get(ridm[1]) : undefined
          if (targetPath) {
            sheetTargets.push({ name: nm ? decodeXmlEntities(nm[1]) : `Sheet ${sheetTargets.length + 1}`, path: targetPath })
          }
        }
      }

      if (sheetTargets.length === 0) {
        const fallback = cd
          .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.path))
          .sort((a, b) => NATURAL_COLLATOR.compare(a.path, b.path))
        fallback.forEach((f, idx) => sheetTargets.push({ name: `Sheet ${idx + 1}`, path: f.path }))
      }

      const sheets: OfficeSheetData[] = []
      let anyTruncated = sheetTargets.length > 10
      for (const st of sheetTargets.slice(0, 10)) {
        const entry = cd.find((e) => e.path.toLowerCase() === st.path.toLowerCase())
        if (!entry) continue
        const sBuf = await readEntryByCdEntry(filePath, entry, 16 * 1024 * 1024)
        if (!sBuf) continue
        const parsed = parseXlsxSheet(sBuf.toString('utf8'), sharedStrings, 200, 40)
        if (parsed.truncated) anyTruncated = true
        sheets.push({
          name: st.name,
          rows: parsed.rows,
          totalRows: parsed.totalRows,
          truncated: parsed.truncated
        })
      }

      return { ok: true, kind, sheets, truncated: anyTruncated }
    }

    // PPTX
    const slideEntries = cd
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.path))
      .sort((a, b) => {
        const na = Number(/slide(\d+)\.xml/i.exec(a.path)?.[1] ?? 0)
        const nb = Number(/slide(\d+)\.xml/i.exec(b.path)?.[1] ?? 0)
        return na - nb
      })

    const maxSlides = 120
    const slides: OfficeSlideData[] = []
    for (let i = 0; i < Math.min(slideEntries.length, maxSlides); i++) {
      const sBuf = await readEntryByCdEntry(filePath, slideEntries[i], 4 * 1024 * 1024)
      if (!sBuf) continue
      const paras = parsePptxSlideParagraphs(sBuf.toString('utf8'))
      slides.push({
        index: i + 1,
        title: paras[0] || `第 ${i + 1} 页`,
        paragraphs: paras.slice(1)
      })
    }

    return {
      ok: true,
      kind,
      slides,
      truncated: slideEntries.length > maxSlides
    }
  } catch (err) {
    return { ok: false, kind, error: String(err) }
  }
}

export async function extractOfficeSearchSnippet(
  filePath: string,
  ext: string
): Promise<{ snippet: string | null; slideCount?: number; sheetCount?: number }> {
  try {
    const data = await readOfficeDocument(filePath, ext)
    if (!data.ok) return { snippet: null }
    if (data.kind === 'docx' && data.paragraphs) {
      const text = data.paragraphs
        .slice(0, 12)
        .map((p) => p.text)
        .join('\n')
        .slice(0, 600)
      return { snippet: text || null }
    }
    if (data.kind === 'xlsx' && data.sheets) {
      const firstRows = data.sheets[0]?.rows.slice(0, 8) ?? []
      const text = firstRows
        .map((r) => r.filter(Boolean).join(' · '))
        .filter(Boolean)
        .join('\n')
        .slice(0, 600)
      return { snippet: text || null, sheetCount: data.sheets.length }
    }
    if (data.kind === 'pptx' && data.slides) {
      const text = data.slides
        .slice(0, 8)
        .map((s) => `${s.index}. ${s.title}${s.paragraphs.length ? ` — ${s.paragraphs.slice(0, 2).join(' ')}` : ''}`)
        .join('\n')
        .slice(0, 600)
      return { snippet: text || null, slideCount: data.slides.length }
    }
    return { snippet: null }
  } catch {
    return { snippet: null }
  }
}
