import fs from 'fs/promises'
import zlib from 'zlib'
import { decodeTextBuffer } from '@shared/mediaTypes'
import type { AiGenerationMeta } from '@shared/types'

const MAX_CHUNK_BYTES = 16 * 1024 * 1024
const MAX_SEARCH_SCAN_BYTES = 1024 * 1024

function decodeLatin1(buf: Buffer): string {
  return buf.toString('latin1')
}

function decodeUtf8(buf: Buffer): string {
  return buf.toString('utf8')
}

function unescapeXml(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function isUsefulKey(key: string): boolean {
  const k = key.toLowerCase()
  return (
    k === 'parameters' ||
    k === 'comment' ||
    k === 'description' ||
    k === 'software' ||
    k === 'source' ||
    k === 'generation_data'
  )
}

async function readPngTextChunks(filePath: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const st = await handle.stat()
    if (st.size < 33) return out

    const sig = Buffer.alloc(8)
    await handle.read(sig, 0, 8, 0)
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    if (!sig.equals(pngSig)) return out

    const header = Buffer.alloc(8)
    let offset = 8
    let chunksVisited = 0

    while (offset + 12 <= st.size && chunksVisited < 4096) {
      chunksVisited++
      const { bytesRead } = await handle.read(header, 0, 8, offset)
      if (bytesRead < 8) break
      const len = header.readUInt32BE(0)
      const type = header.toString('ascii', 4, 8)
      const dataStart = offset + 8
      const nextOffset = dataStart + len + 4
      if (nextOffset > st.size || len > 128 * 1024 * 1024) break

      if (type === 'IEND') break
      if ((type === 'tEXt' || type === 'iTXt' || type === 'zTXt') && len > 0 && len <= MAX_CHUNK_BYTES) {
        const data = Buffer.alloc(len)
        await handle.read(data, 0, len, dataStart)
        if (type === 'tEXt') {
          const nullIdx = data.indexOf(0)
          if (nullIdx > 0) {
            const key = decodeLatin1(data.subarray(0, nullIdx))
            if (isUsefulKey(key)) {
              out[key] = decodeTextBuffer(data.subarray(nullIdx + 1), false).replace(/\0+$/g, '')
            }
          }
        } else if (type === 'zTXt') {
          const nullIdx = data.indexOf(0)
          if (nullIdx > 0 && nullIdx + 2 <= data.length) {
            const key = decodeLatin1(data.subarray(0, nullIdx))
            const compMethod = data[nullIdx + 1]
            if (compMethod === 0 && isUsefulKey(key)) {
              try {
                const inflated = zlib.inflateSync(data.subarray(nullIdx + 2), { maxOutputLength: MAX_CHUNK_BYTES })
                out[key] = decodeUtf8(inflated)
              } catch {
                // ignore corrupt compressed chunk
              }
            }
          }
        } else if (type === 'iTXt') {
          const keyEnd = data.indexOf(0)
          if (keyEnd > 0 && keyEnd + 3 <= data.length) {
            const key = decodeLatin1(data.subarray(0, keyEnd))
            if (isUsefulKey(key)) {
              const compFlag = data[keyEnd + 1]
              const langEnd = data.indexOf(0, keyEnd + 3)
              if (langEnd >= 0) {
                const transEnd = data.indexOf(0, langEnd + 1)
                if (transEnd >= 0) {
                  const rawText = data.subarray(transEnd + 1)
                  try {
                    const textBuf =
                      compFlag === 1
                        ? zlib.inflateSync(rawText, { maxOutputLength: MAX_CHUNK_BYTES })
                        : rawText
                    out[key] = decodeUtf8(textBuf)
                  } catch {
                    // ignore
                  }
                }
              }
            }
          }
        }
      }
      offset = nextOffset
    }
  } catch {
    return out
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
  return out
}

function countZeros(buf: Buffer, start: number): number {
  let c = 0
  const max = Math.min(buf.length, 200)
  for (let i = start; i < max; i += 2) {
    if (buf[i] === 0) c++
  }
  return c
}

function assignExifTextToMap(raw: string, out: Record<string, string>): void {
  const text = raw.trim()
  if (!text) return
  if (/^(?:prompt|workflow):\s*/i.test(text)) return
  if (!out.parameters) {
    out.parameters = text
  } else if (!out.comment) {
    out.comment = text
  }
}

function extractExifTextFields(tiff: Buffer): string[] {
  const results: string[] = []
  if (tiff.length < 8) return results
  const marker = tiff.toString('ascii', 0, 2)
  const le = marker === 'II'
  if (!le && marker !== 'MM') return results
  const readU16 = (off: number) => (off + 2 <= tiff.length ? (le ? tiff.readUInt16LE(off) : tiff.readUInt16BE(off)) : 0)
  const readU32 = (off: number) => (off + 4 <= tiff.length ? (le ? tiff.readUInt32LE(off) : tiff.readUInt32BE(off)) : 0)

  if (readU16(2) !== 42) return results
  const ifd0Offset = readU32(4)
  const visited = new Set<number>()

  const readIfd = (ifdOff: number, depth: number): void => {
    if (depth > 3 || ifdOff <= 0 || ifdOff + 2 > tiff.length || visited.has(ifdOff)) return
    visited.add(ifdOff)
    const count = readU16(ifdOff)
    if (count > 512) return
    for (let i = 0; i < count; i++) {
      const entry = ifdOff + 2 + i * 12
      if (entry + 12 > tiff.length) break
      const tag = readU16(entry)
      const valCount = readU32(entry + 4)
      const valFieldOff = entry + 8
      if (tag === 0x8769) {
        readIfd(readU32(valFieldOff), depth + 1)
      } else if ((tag === 0x010e || tag === 0x010f || tag === 0x0110) && valCount > 0) {
        const dataOff = valCount <= 4 ? valFieldOff : readU32(valFieldOff)
        if (dataOff >= 0 && dataOff + valCount <= tiff.length) {
          const text = decodeTextBuffer(tiff.subarray(dataOff, dataOff + valCount), false).replace(/\0+$/g, '').trim()
          if (text) results.push(text)
        }
      } else if (tag === 0x9286 && valCount > 8) {
        const dataOff = valCount <= 4 ? valFieldOff : readU32(valFieldOff)
        if (dataOff >= 0 && dataOff + valCount <= tiff.length) {
          const raw = tiff.subarray(dataOff, dataOff + valCount)
          const prefix = raw.subarray(0, 8).toString('ascii')
          const payload = raw.subarray(8)
          let text = ''
          if (prefix.startsWith('UNICODE')) {
            const evenZeros = countZeros(payload, 0)
            const oddZeros = countZeros(payload, 1)
            text =
              oddZeros > evenZeros
                ? new TextDecoder('utf-16le', { fatal: false }).decode(payload)
                : new TextDecoder('utf-16be', { fatal: false }).decode(payload)
          } else if (prefix.startsWith('ASCII')) {
            text = decodeTextBuffer(payload, false)
          } else {
            text = decodeTextBuffer(raw, false)
          }
          const cleaned = text.replace(/\0+$/g, '').trim()
          if (cleaned) results.push(cleaned)
        }
      }
    }
  }

  readIfd(ifd0Offset, 0)
  return results
}

function extractXmpIntoMap(xmp: string, out: Record<string, string>): void {
  const mDesc = /<dc:description[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i.exec(xmp)
  if (mDesc && mDesc[1]) {
    const val = unescapeXml(mDesc[1]).trim()
    assignExifTextToMap(val, out)
  }
  const mCreator = /<xmp:CreatorTool>([^<]+)<\/xmp:CreatorTool>/i.exec(xmp)
  if (mCreator && mCreator[1] && !out.software) {
    out.software = unescapeXml(mCreator[1]).trim()
  }
}

async function readWebpMetaChunks(filePath: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const st = await handle.stat()
    if (st.size < 16) return out
    const head = Buffer.alloc(12)
    await handle.read(head, 0, 12, 0)
    if (head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WEBP') return out

    let offset = 12
    const ch = Buffer.alloc(8)
    let visited = 0
    while (offset + 8 <= st.size && visited < 512) {
      visited++
      const { bytesRead } = await handle.read(ch, 0, 8, offset)
      if (bytesRead < 8) break
      const fourcc = ch.toString('ascii', 0, 4)
      const len = ch.readUInt32LE(4)
      const dataStart = offset + 8
      const padded = len + (len & 1)
      if (dataStart + len > st.size) break

      if ((fourcc === 'EXIF' || fourcc === 'XMP ') && len > 0 && len <= MAX_CHUNK_BYTES) {
        const buf = Buffer.alloc(len)
        await handle.read(buf, 0, len, dataStart)
        if (fourcc === 'EXIF') {
          const tiffStart = buf.subarray(0, 6).toString('ascii') === 'Exif\0\0' ? 6 : 0
          const fields = extractExifTextFields(buf.subarray(tiffStart))
          for (const f of fields) assignExifTextToMap(f, out)
        } else {
          extractXmpIntoMap(buf.toString('utf8'), out)
        }
      }
      offset = dataStart + padded
    }
  } catch {
    return out
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
  return out
}

async function readJpegMetaChunks(filePath: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const st = await handle.stat()
    const readLen = Math.min(st.size, MAX_SEARCH_SCAN_BYTES)
    const buf = Buffer.alloc(readLen)
    const { bytesRead } = await handle.read(buf, 0, readLen, 0)
    if (bytesRead < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return out

    let offset = 2
    while (offset + 4 <= bytesRead) {
      if (buf[offset] !== 0xff) break
      const marker = buf[offset + 1]
      if (marker === 0xda || marker === 0xd9) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      const segLen = buf.readUInt16BE(offset + 2)
      if (segLen < 2 || offset + 2 + segLen > bytesRead) break
      const payload = buf.subarray(offset + 4, offset + 2 + segLen)
      if (marker === 0xe1) {
        if (payload.length > 6 && payload.subarray(0, 6).toString('ascii') === 'Exif\0\0') {
          const fields = extractExifTextFields(payload.subarray(6))
          for (const f of fields) assignExifTextToMap(f, out)
        } else if (payload.toString('ascii', 0, 29).startsWith('http://ns.adobe.com/xap/1.0/\0')) {
          extractXmpIntoMap(payload.subarray(29).toString('utf8'), out)
        }
      } else if (marker === 0xfe && payload.length > 0) {
        assignExifTextToMap(decodeTextBuffer(payload, false), out)
      }
      offset += 2 + segLen
    }
  } catch {
    return out
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
  return out
}

async function readChunksByExt(filePath: string, ext: string): Promise<Record<string, string>> {
  const lower = ext.toLowerCase()
  if (lower === '.png') return readPngTextChunks(filePath)
  if (lower === '.webp') return readWebpMetaChunks(filePath)
  if (lower === '.jpg' || lower === '.jpeg' || lower === '.jfif') return readJpegMetaChunks(filePath)
  return {}
}

function parseA1111Parameters(raw: string): AiGenerationMeta | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!/(?:^|\n|,)\s*Steps:\s*\d+/i.test(trimmed) && !/\bNegative prompt:/i.test(trimmed)) {
    return null
  }

  let promptPart = trimmed
  let negativePrompt: string | undefined
  let paramsPart = ''

  const negIdx = trimmed.search(/\nNegative prompt:\s*/i)
  const negInlineIdx = negIdx >= 0 ? negIdx : trimmed.search(/^Negative prompt:\s*/i)
  if (negInlineIdx >= 0) {
    promptPart = trimmed.slice(0, negInlineIdx).trim()
    const afterNeg = trimmed.slice(negInlineIdx).replace(/^\n?Negative prompt:\s*/i, '')
    const stepsMatch = /\nSteps:\s*/i.exec(afterNeg)
    if (stepsMatch) {
      negativePrompt = afterNeg.slice(0, stepsMatch.index).trim()
      paramsPart = afterNeg.slice(stepsMatch.index + 1).trim()
    } else {
      negativePrompt = afterNeg.trim()
    }
  } else {
    const stepsMatch = /\nSteps:\s*/i.exec(trimmed)
    if (stepsMatch) {
      promptPart = trimmed.slice(0, stepsMatch.index).trim()
      paramsPart = trimmed.slice(stepsMatch.index + 1).trim()
    }
  }

  const kv: Record<string, string> = {}
  if (paramsPart) {
    const re = /([A-Za-z][A-Za-z0-9 _/-]{0,30}):\s*("(?:\\.|[^"\\])*"|[^,]+)(?:,\s*|$)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(paramsPart)) !== null) {
      const k = m[1].trim().toLowerCase()
      const v = m[2].trim().replace(/^"|"$/g, '')
      if (!(k in kv)) kv[k] = v
    }
  }

  const loraSet = new Set<string>()
  const loraRe = /<lora:([^:>]+)(?::[^>]*)?>/gi
  let lm: RegExpExecArray | null
  while ((lm = loraRe.exec(promptPart)) !== null) {
    loraSet.add(lm[1].trim())
  }
  if (kv['lora hashes']) {
    for (const seg of kv['lora hashes'].split(',')) {
      const name = seg.split(':')[0]?.trim()
      if (name) loraSet.add(name)
    }
  }

  return {
    source: 'a1111',
    prompt: promptPart || undefined,
    negativePrompt: negativePrompt || undefined,
    model: kv['model'] || undefined,
    modelHash: kv['model hash'] || undefined,
    loras: loraSet.size > 0 ? Array.from(loraSet) : undefined,
    steps: kv['steps'] || undefined,
    cfgScale: kv['cfg scale'] || kv['cfg'] || undefined,
    sampler: kv['sampler'] || undefined,
    scheduler: kv['schedule type'] || kv['scheduler'] || undefined,
    seed: kv['seed'] || undefined,
    size: kv['size'] || undefined,
    rawParameters: trimmed.length <= 16000 ? trimmed : trimmed.slice(0, 16000)
  }
}

function parseNovelAiMeta(chunks: Record<string, string>): AiGenerationMeta | null {
  const commentRaw = chunks.Comment || chunks.comment
  if (!commentRaw) return null
  const software = (chunks.Software || chunks.software || chunks.Source || chunks.source || '').toLowerCase()
  let obj: Record<string, unknown>
  try {
    const parsed = JSON.parse(commentRaw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    obj = parsed as Record<string, unknown>
  } catch {
    return null
  }

  const looksLikeNai =
    software.includes('novelai') ||
    typeof obj.uc === 'string' ||
    (typeof obj.prompt === 'string' && typeof obj.steps === 'number' && typeof obj.scale === 'number')
  if (!looksLikeNai) return null

  return {
    source: 'novelai',
    prompt:
      typeof obj.prompt === 'string'
        ? obj.prompt.trim()
        : typeof chunks.Description === 'string'
          ? chunks.Description.trim()
          : undefined,
    negativePrompt: typeof obj.uc === 'string' ? obj.uc.trim() : undefined,
    model: chunks.Source || chunks.source || chunks.Software || chunks.software || 'NovelAI',
    steps: obj.steps != null ? String(obj.steps) : undefined,
    cfgScale: obj.scale != null ? String(obj.scale) : undefined,
    sampler: typeof obj.sampler === 'string' ? obj.sampler : undefined,
    scheduler: typeof obj.noise_schedule === 'string' ? obj.noise_schedule : undefined,
    seed: obj.seed != null ? String(obj.seed) : undefined,
    size: obj.width && obj.height ? `${obj.width}x${obj.height}` : undefined,
    rawParameters: commentRaw.length <= 16000 ? commentRaw : commentRaw.slice(0, 16000)
  }
}

export async function extractAiGenerationMeta(filePath: string, ext: string): Promise<AiGenerationMeta | null> {
  const chunks = await readChunksByExt(filePath, ext)
  if (Object.keys(chunks).length === 0) return null

  const paramsText = chunks.parameters || chunks.Parameters || chunks.generation_data
  if (paramsText) {
    const a1111 = parseA1111Parameters(paramsText)
    if (a1111) return a1111
  }

  const nai = parseNovelAiMeta(chunks)
  if (nai) return nai

  if (chunks.comment) {
    const a1111 = parseA1111Parameters(chunks.comment)
    if (a1111) return a1111
  }

  return null
}

export async function readRawAiWorkflowText(filePath: string, ext: string): Promise<string | null> {
  const chunks = await readChunksByExt(filePath, ext)
  return (
    chunks.parameters ||
    chunks.Parameters ||
    chunks.generation_data ||
    chunks.Comment ||
    chunks.comment ||
    null
  )
}

export function buildAiSearchSnippet(meta: AiGenerationMeta | null | undefined): string | null {
  if (!meta) return null
  const parts: string[] = []
  if (meta.model) parts.push(`Model: ${meta.model}`)
  if (meta.loras?.length) parts.push(`LoRA: ${meta.loras.join(', ')}`)
  if (meta.prompt) parts.push(meta.prompt)
  if (meta.negativePrompt) parts.push(`Neg: ${meta.negativePrompt}`)
  if (meta.seed) parts.push(`Seed: ${meta.seed}`)
  const text = parts.join(' | ').trim()
  return text ? text.slice(0, 600) : null
}
