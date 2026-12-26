import fs from 'fs/promises'

const MAX_NAME_TABLE_BYTES = 2 * 1024 * 1024

interface NameCandidate {
  value: string
  score: number
}

function decodeUtf16Be(buf: Buffer): string {
  const evenLen = buf.length - (buf.length % 2)
  if (evenLen <= 0) return ''
  const swapped = Buffer.allocUnsafe(evenLen)
  for (let i = 0; i < evenLen; i += 2) {
    swapped[i] = buf[i + 1]
    swapped[i + 1] = buf[i]
  }
  return swapped.toString('utf16le').replace(/\0/g, '').trim()
}

function scoreNameRecord(platformId: number, encodingId: number, languageId: number): number {
  let score = 0
  if (platformId === 3 && (encodingId === 1 || encodingId === 10)) {
    score += 100
    if (languageId === 0x0804) score += 30 // zh-CN
    else if (languageId === 0x0404) score += 25 // zh-TW
    else if (languageId === 0x0409) score += 20 // en-US
  } else if (platformId === 0) {
    score += 60
  } else if (platformId === 1 && encodingId === 0) {
    score += 30
    if (languageId === 0) score += 10
  }
  return score
}

/**
 * Extracts OpenType/TrueType `name` table family & subfamily names directly in pure Node.
 * Prefers Typographic Family (16) / Subfamily (17) over legacy Family (1) / Subfamily (2).
 */
export async function extractFontMetadata(
  filePath: string,
  ext: string
): Promise<{ fontFamilyName?: string; fontSubfamilyName?: string }> {
  const lower = ext.toLowerCase()
  if (lower !== '.ttf' && lower !== '.otf') return {}

  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(filePath, 'r')
    const st = await handle.stat()
    if (st.size < 16) return {}

    const header = Buffer.alloc(12)
    await handle.read(header, 0, 12, 0)
    const sfnt = header.readUInt32BE(0)
    const tagAscii = header.toString('ascii', 0, 4)
    if (sfnt !== 0x00010000 && tagAscii !== 'OTTO' && tagAscii !== 'true') {
      return {}
    }

    const numTables = header.readUInt16BE(4)
    if (numTables === 0 || numTables > 512) return {}

    const dirBytes = numTables * 16
    if (12 + dirBytes > st.size) return {}
    const dir = Buffer.alloc(dirBytes)
    await handle.read(dir, 0, dirBytes, 12)

    let nameOffset = 0
    let nameLength = 0
    for (let i = 0; i < numTables; i++) {
      const off = i * 16
      if (dir.toString('ascii', off, off + 4) === 'name') {
        nameOffset = dir.readUInt32BE(off + 8)
        nameLength = dir.readUInt32BE(off + 12)
        break
      }
    }
    if (!nameOffset || nameLength < 6 || nameLength > MAX_NAME_TABLE_BYTES || nameOffset + nameLength > st.size) {
      return {}
    }

    const nameBuf = Buffer.alloc(nameLength)
    await handle.read(nameBuf, 0, nameLength, nameOffset)

    const count = nameBuf.readUInt16BE(2)
    const storageOffset = nameBuf.readUInt16BE(4)
    if (storageOffset >= nameBuf.length || 6 + count * 12 > nameBuf.length) {
      return {}
    }

    const best = new Map<number, NameCandidate>()

    for (let i = 0; i < count; i++) {
      const rec = 6 + i * 12
      const platformId = nameBuf.readUInt16BE(rec)
      const encodingId = nameBuf.readUInt16BE(rec + 2)
      const languageId = nameBuf.readUInt16BE(rec + 4)
      const nameId = nameBuf.readUInt16BE(rec + 6)
      const len = nameBuf.readUInt16BE(rec + 8)
      const strOff = nameBuf.readUInt16BE(rec + 10)

      if (nameId !== 1 && nameId !== 2 && nameId !== 16 && nameId !== 17) continue
      const absStart = storageOffset + strOff
      const absEnd = absStart + len
      if (len === 0 || absEnd > nameBuf.length) continue

      const score = scoreNameRecord(platformId, encodingId, languageId)
      if (score <= 0) continue

      const prev = best.get(nameId)
      if (prev && prev.score >= score) continue

      const slice = nameBuf.subarray(absStart, absEnd)
      const value =
        platformId === 3 || platformId === 0
          ? decodeUtf16Be(slice)
          : slice.toString('latin1').replace(/\0/g, '').trim()

      if (value) {
        best.set(nameId, { value, score })
      }
    }

    const fontFamilyName = best.get(16)?.value || best.get(1)?.value || undefined
    const fontSubfamilyName = best.get(17)?.value || best.get(2)?.value || undefined
    return { fontFamilyName, fontSubfamilyName }
  } catch {
    return {}
  } finally {
    if (handle) await handle.close().catch(() => undefined)
  }
}
