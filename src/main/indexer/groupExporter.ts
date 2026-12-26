import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import zlib from 'zlib'
import { getAssetsDirectlyInGroup, listGroupTree } from '../db/repositories'
import type { Asset, GroupExportOptions, GroupExportProgress, GroupExportResult, GroupNode } from '@shared/types'

const COMPRESSIBLE_EXTS = new Set([
  '.md', '.txt', '.log', '.json', '.csv', '.tsv', '.xml', '.yaml', '.yml',
  '.html', '.htm', '.css', '.js', '.ts', '.tsx', '.jsx', '.py', '.sql',
  '.svg', '.dxf', '.bmp', '.wav', '.obj', '.stl', '.ply', '.srt', '.ass', '.vtt'
])

const MAX_DEFLATE_BYTES = 16 * 1024 * 1024
const UINT32_MAX = 0xffffffff
const UINT16_MAX = 0xffff

// Standard IEEE 802.3 CRC-32 table
const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let j = 0; j < 8; j++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  }
  CRC32_TABLE[i] = c >>> 0
}

function crc32Update(crc: number, buf: Buffer): number {
  let c = crc >>> 0
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return c >>> 0
}

function crc32Buffer(buf: Buffer): number {
  return (crc32Update(0xffffffff, buf) ^ 0xffffffff) >>> 0
}

function dateToDos(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  return {
    dosTime: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    dosDate: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f)
  }
}

interface ZipCdRecord {
  nameBuf: Buffer
  method: number
  crc: number
  compressedSize: bigint
  uncompressedSize: bigint
  localHeaderOffset: bigint
  dosTime: number
  dosDate: number
}

/**
 * Zero-dependency streaming ZIP / ZIP64 writer.
 * Uses STORE (0) for media/binary/large files and streams chunks with backpressure so
 * multi-gigabyte video exports never exhaust Node heap memory.
 */
export class StreamingZipWriter {
  private stream: fs.WriteStream
  private offset = 0n
  private records: ZipCdRecord[] = []
  private closed = false

  constructor(outputPath: string) {
    this.stream = fs.createWriteStream(outputPath)
  }

  private async writeChunk(buf: Buffer): Promise<void> {
    if (buf.length === 0) return
    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error) => reject(err)
      this.stream.once('error', onErr)
      const ok = this.stream.write(buf, (err) => {
        this.stream.removeListener('error', onErr)
        if (err) reject(err)
      })
      if (ok) {
        this.stream.removeListener('error', onErr)
        resolve()
      } else {
        this.stream.once('drain', () => {
          this.stream.removeListener('error', onErr)
          resolve()
        })
      }
    })
    this.offset += BigInt(buf.length)
  }

  async addBuffer(zipEntryPath: string, data: Buffer, mtime = new Date()): Promise<void> {
    const cleanName = zipEntryPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const nameBuf = Buffer.from(cleanName, 'utf8')
    const crc = crc32Buffer(data)
    const { dosTime, dosDate } = dateToDos(mtime)

    const shouldDeflate = data.length > 64 && data.length <= MAX_DEFLATE_BYTES
    let method = 0
    let payload = data
    if (shouldDeflate) {
      const deflated = zlib.deflateRawSync(data, { level: 6 })
      if (deflated.length < data.length) {
        method = 8
        payload = deflated
      }
    }

    const uncompBig = BigInt(data.length)
    const compBig = BigInt(payload.length)
    const needsZip64Local = uncompBig >= BigInt(UINT32_MAX) || compBig >= BigInt(UINT32_MAX)

    let extra = Buffer.alloc(0)
    if (needsZip64Local) {
      extra = Buffer.alloc(20)
      extra.writeUInt16LE(0x0001, 0)
      extra.writeUInt16LE(16, 2)
      extra.writeBigUInt64LE(uncompBig, 4)
      extra.writeBigUInt64LE(compBig, 12)
    }

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(needsZip64Local ? 45 : 20, 4) // version needed
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(needsZip64Local ? UINT32_MAX : Number(compBig), 18)
    localHeader.writeUInt32LE(needsZip64Local ? UINT32_MAX : Number(uncompBig), 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(extra.length, 28)

    const localHeaderOffset = this.offset
    await this.writeChunk(localHeader)
    await this.writeChunk(nameBuf)
    if (extra.length > 0) await this.writeChunk(extra)
    await this.writeChunk(payload)

    this.records.push({
      nameBuf,
      method,
      crc,
      compressedSize: compBig,
      uncompressedSize: uncompBig,
      localHeaderOffset,
      dosTime,
      dosDate
    })
  }

  async addFile(zipEntryPath: string, filePath: string): Promise<void> {
    const st = await fsp.stat(filePath)
    const ext = path.extname(filePath).toLowerCase()
    if (st.size <= MAX_DEFLATE_BYTES && COMPRESSIBLE_EXTS.has(ext)) {
      const buf = await fsp.readFile(filePath)
      await this.addBuffer(zipEntryPath, buf, st.mtime)
      return
    }

    // Stream with STORE (0) + data descriptor (bit 3 = 0x0008) so CRC/size are computed in one pass
    const cleanName = zipEntryPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const nameBuf = Buffer.from(cleanName, 'utf8')
    const { dosTime, dosDate } = dateToDos(st.mtime)
    const uncompBig = BigInt(st.size)
    const needsZip64 = uncompBig >= BigInt(UINT32_MAX)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(needsZip64 ? 45 : 20, 4)
    localHeader.writeUInt16LE(0x0808, 6) // UTF-8 + Data Descriptor
    localHeader.writeUInt16LE(0, 8) // STORE
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(0, 14)
    localHeader.writeUInt32LE(0, 18)
    localHeader.writeUInt32LE(0, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    const localHeaderOffset = this.offset
    await this.writeChunk(localHeader)
    await this.writeChunk(nameBuf)

    let crc = 0xffffffff
    let written = 0n
    const readStream = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 })
    try {
      for await (const chunk of readStream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        crc = crc32Update(crc, buf)
        await this.writeChunk(buf)
        written += BigInt(buf.length)
      }
    } finally {
      readStream.destroy()
    }
    const finalCrc = (crc ^ 0xffffffff) >>> 0

    if (needsZip64 || written >= BigInt(UINT32_MAX)) {
      const dd = Buffer.alloc(24)
      dd.writeUInt32LE(0x08074b50, 0)
      dd.writeUInt32LE(finalCrc, 4)
      dd.writeBigUInt64LE(written, 8)
      dd.writeBigUInt64LE(written, 16)
      await this.writeChunk(dd)
    } else {
      const dd = Buffer.alloc(16)
      dd.writeUInt32LE(0x08074b50, 0)
      dd.writeUInt32LE(finalCrc, 4)
      dd.writeUInt32LE(Number(written), 8)
      dd.writeUInt32LE(Number(written), 12)
      await this.writeChunk(dd)
    }

    this.records.push({
      nameBuf,
      method: 0,
      crc: finalCrc,
      compressedSize: written,
      uncompressedSize: written,
      localHeaderOffset,
      dosTime,
      dosDate
    })
  }

  async finalize(): Promise<void> {
    if (this.closed) return
    this.closed = true

    const cdStart = this.offset
    for (const rec of this.records) {
      const needUncomp = rec.uncompressedSize >= BigInt(UINT32_MAX)
      const needComp = rec.compressedSize >= BigInt(UINT32_MAX)
      const needOff = rec.localHeaderOffset >= BigInt(UINT32_MAX)

      const extraFields: bigint[] = []
      if (needUncomp) extraFields.push(rec.uncompressedSize)
      if (needComp) extraFields.push(rec.compressedSize)
      if (needOff) extraFields.push(rec.localHeaderOffset)

      let extra = Buffer.alloc(0)
      if (extraFields.length > 0) {
        extra = Buffer.alloc(4 + extraFields.length * 8)
        extra.writeUInt16LE(0x0001, 0)
        extra.writeUInt16LE(extraFields.length * 8, 2)
        extraFields.forEach((v, idx) => extra.writeBigUInt64LE(v, 4 + idx * 8))
      }

      const cd = Buffer.alloc(46)
      cd.writeUInt32LE(0x02014b50, 0)
      cd.writeUInt16LE(45, 4) // version made by
      cd.writeUInt16LE(extraFields.length > 0 ? 45 : 20, 6) // version needed
      cd.writeUInt16LE(0x0800, 8) // UTF-8
      cd.writeUInt16LE(rec.method, 10)
      cd.writeUInt16LE(rec.dosTime, 12)
      cd.writeUInt16LE(rec.dosDate, 14)
      cd.writeUInt32LE(rec.crc, 16)
      cd.writeUInt32LE(needComp ? UINT32_MAX : Number(rec.compressedSize), 20)
      cd.writeUInt32LE(needUncomp ? UINT32_MAX : Number(rec.uncompressedSize), 24)
      cd.writeUInt16LE(rec.nameBuf.length, 28)
      cd.writeUInt16LE(extra.length, 30)
      cd.writeUInt16LE(0, 32) // comment length
      cd.writeUInt16LE(0, 34) // disk number
      cd.writeUInt16LE(0, 36) // internal attr
      cd.writeUInt32LE(0, 38) // external attr
      cd.writeUInt32LE(needOff ? UINT32_MAX : Number(rec.localHeaderOffset), 42)

      await this.writeChunk(cd)
      await this.writeChunk(rec.nameBuf)
      if (extra.length > 0) await this.writeChunk(extra)
    }

    const cdSize = this.offset - cdStart
    const countBig = BigInt(this.records.length)
    const needZip64End =
      countBig >= BigInt(UINT16_MAX) || cdSize >= BigInt(UINT32_MAX) || cdStart >= BigInt(UINT32_MAX)

    if (needZip64End) {
      const z64EocdOffset = this.offset
      const z64Eocd = Buffer.alloc(56)
      z64Eocd.writeUInt32LE(0x06064b50, 0)
      z64Eocd.writeBigUInt64LE(44n, 4)
      z64Eocd.writeUInt16LE(45, 12)
      z64Eocd.writeUInt16LE(45, 14)
      z64Eocd.writeUInt32LE(0, 16)
      z64Eocd.writeUInt32LE(0, 20)
      z64Eocd.writeBigUInt64LE(countBig, 24)
      z64Eocd.writeBigUInt64LE(countBig, 32)
      z64Eocd.writeBigUInt64LE(cdSize, 40)
      z64Eocd.writeBigUInt64LE(cdStart, 48)
      await this.writeChunk(z64Eocd)

      const locator = Buffer.alloc(20)
      locator.writeUInt32LE(0x07064b50, 0)
      locator.writeUInt32LE(0, 4)
      locator.writeBigUInt64LE(z64EocdOffset, 8)
      locator.writeUInt32LE(1, 16)
      await this.writeChunk(locator)
    }

    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(0x06054b50, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(needZip64End ? UINT16_MAX : Number(countBig), 8)
    eocd.writeUInt16LE(needZip64End ? UINT16_MAX : Number(countBig), 10)
    eocd.writeUInt32LE(cdSize >= BigInt(UINT32_MAX) ? UINT32_MAX : Number(cdSize), 12)
    eocd.writeUInt32LE(cdStart >= BigInt(UINT32_MAX) ? UINT32_MAX : Number(cdStart), 16)
    eocd.writeUInt16LE(0, 20)
    await this.writeChunk(eocd)

    await new Promise<void>((resolve, reject) => {
      this.stream.end((err?: Error | null) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  destroy(): void {
    this.closed = true
    this.stream.destroy()
  }
}

export function sanitizeExportSegment(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  return cleaned || '未命名分组'
}

function findGroupNode(nodes: GroupNode[], id: number): GroupNode | null {
  for (const n of nodes) {
    if (n.id === id) return n
    const hit = findGroupNode(n.children, id)
    if (hit) return hit
  }
  return null
}

function allocateUniqueName(usedByFolder: Map<string, Set<string>>, folderKey: string, fileName: string): string {
  let set = usedByFolder.get(folderKey)
  if (!set) {
    set = new Set()
    usedByFolder.set(folderKey, set)
  }
  const safeName = sanitizeExportSegment(fileName)
  if (!set.has(safeName.toLowerCase())) {
    set.add(safeName.toLowerCase())
    return safeName
  }
  const parsed = path.parse(safeName)
  let i = 2
  while (true) {
    const candidate = `${parsed.name} (${i})${parsed.ext}`
    if (!set.has(candidate.toLowerCase())) {
      set.add(candidate.toLowerCase())
      return candidate
    }
    i++
  }
}

interface ExportEntry {
  relFolder: string
  entryName: string
  asset: Asset
}

export async function exportGroupAssets(
  opts: GroupExportOptions,
  onProgress?: (p: GroupExportProgress) => void
): Promise<GroupExportResult> {
  const tree = listGroupTree()
  const rootNode = findGroupNode(tree, opts.groupId)
  if (!rootNode) {
    return { ok: false, exported: 0, skippedMissing: 0, failed: 0, outputPath: opts.targetPath, error: '未找到目标分组' }
  }

  const rootSafeName = sanitizeExportSegment(rootNode.name)
  const usedByFolder = new Map<string, Set<string>>()
  const entries: ExportEntry[] = []
  const notesByFolder = new Map<string, { title: string; items: Array<{ fileName: string; note: string }> }>()
  const seenFlatIds = new Set<number>()

  const collect = (node: GroupNode, relFolder: string, titlePath: string): void => {
    const directAssets = getAssetsDirectlyInGroup(node.id)
    for (const asset of directAssets) {
      if (!opts.preserveTree) {
        if (seenFlatIds.has(asset.id)) continue
        seenFlatIds.add(asset.id)
      }
      const targetFolder = opts.preserveTree ? relFolder : ''
      const entryName = allocateUniqueName(usedByFolder, targetFolder, asset.fileName)
      entries.push({ relFolder: targetFolder, entryName, asset })

      if (opts.includeNotes && asset.note && asset.note.trim().length > 0) {
        let bucket = notesByFolder.get(targetFolder)
        if (!bucket) {
          bucket = { title: opts.preserveTree ? titlePath : rootNode.name, items: [] }
          notesByFolder.set(targetFolder, bucket)
        }
        bucket.items.push({ fileName: entryName, note: asset.note.trim() })
      }
    }

    if (opts.includeSubgroups) {
      for (const child of node.children) {
        const childSeg = sanitizeExportSegment(child.name)
        const childRel = relFolder ? `${relFolder}/${childSeg}` : childSeg
        collect(child, childRel, `${titlePath} / ${child.name}`)
      }
    }
  }

  collect(rootNode, '', rootNode.name)

  const total = entries.length
  if (total === 0) {
    return {
      ok: false,
      exported: 0,
      skippedMissing: 0,
      failed: 0,
      outputPath: opts.targetPath,
      error: '该分组内没有可导出的素材'
    }
  }

  const noteBuffers = new Map<string, Buffer>()
  if (opts.includeNotes) {
    for (const [folder, bucket] of notesByFolder.entries()) {
      const lines = [`# ${bucket.title}`, '']
      for (const item of bucket.items) {
        lines.push(`## ${item.fileName}`, '', item.note, '', '---', '')
      }
      noteBuffers.set(folder, Buffer.from(lines.join('\n'), 'utf8'))
    }
  }

  let exported = 0
  let skippedMissing = 0
  let failed = 0
  let lastEmit = 0

  const emitProgress = (processed: number, currentFile?: string, force = false) => {
    if (!onProgress) return
    const now = Date.now()
    if (!force && now - lastEmit < 80) return
    lastEmit = now
    onProgress({ running: true, processed, total, currentFile })
  }

  emitProgress(0, undefined, true)

  if (opts.format === 'folder') {
    const outRoot = path.join(path.resolve(opts.targetPath), rootSafeName)
    let uniqueRoot = outRoot
    let suffix = 2
    while (fs.existsSync(uniqueRoot)) {
      uniqueRoot = `${outRoot} (${suffix++})`
    }
    await fsp.mkdir(uniqueRoot, { recursive: true })

    try {
      for (let i = 0; i < entries.length; i++) {
        const { relFolder, entryName, asset } = entries[i]
        emitProgress(i, asset.fileName)
        if (!fs.existsSync(asset.filePath)) {
          skippedMissing++
          continue
        }
        try {
          const destDir = relFolder ? path.join(uniqueRoot, ...relFolder.split('/')) : uniqueRoot
          await fsp.mkdir(destDir, { recursive: true })
          await fsp.copyFile(asset.filePath, path.join(destDir, entryName))
          exported++
        } catch {
          failed++
        }
      }

      for (const [relFolder, buf] of noteBuffers.entries()) {
        const destDir = relFolder ? path.join(uniqueRoot, ...relFolder.split('/')) : uniqueRoot
        await fsp.mkdir(destDir, { recursive: true })
        await fsp.writeFile(path.join(destDir, '备注汇总.md'), buf)
      }

      emitProgress(total, undefined, true)
      return { ok: true, exported, skippedMissing, failed, outputPath: uniqueRoot }
    } catch (err) {
      return {
        ok: false,
        exported,
        skippedMissing,
        failed,
        outputPath: uniqueRoot,
        error: err instanceof Error ? err.message : String(err)
      }
    } finally {
      onProgress?.({ running: false, processed: total, total })
    }
  }

  // ZIP export: write to temp file then rename atomically so failed exports never leave corrupt zips
  const finalZipPath = path.resolve(opts.targetPath)
  await fsp.mkdir(path.dirname(finalZipPath), { recursive: true })
  const tmpZipPath = `${finalZipPath}.part`
  await fsp.unlink(tmpZipPath).catch(() => undefined)

  const writer = new StreamingZipWriter(tmpZipPath)
  try {
    for (let i = 0; i < entries.length; i++) {
      const { relFolder, entryName, asset } = entries[i]
      emitProgress(i, asset.fileName)
      if (!fs.existsSync(asset.filePath)) {
        skippedMissing++
        continue
      }
      try {
        const zipPath = relFolder ? `${rootSafeName}/${relFolder}/${entryName}` : `${rootSafeName}/${entryName}`
        await writer.addFile(zipPath, asset.filePath)
        exported++
      } catch {
        failed++
      }
    }

    for (const [relFolder, buf] of noteBuffers.entries()) {
      const zipPath = relFolder ? `${rootSafeName}/${relFolder}/备注汇总.md` : `${rootSafeName}/备注汇总.md`
      await writer.addBuffer(zipPath, buf)
    }

    await writer.finalize()
    await fsp.unlink(finalZipPath).catch(() => undefined)
    await fsp.rename(tmpZipPath, finalZipPath)
    emitProgress(total, undefined, true)
    return { ok: true, exported, skippedMissing, failed, outputPath: finalZipPath }
  } catch (err) {
    writer.destroy()
    await fsp.unlink(tmpZipPath).catch(() => undefined)
    return {
      ok: false,
      exported,
      skippedMissing,
      failed,
      outputPath: finalZipPath,
      error: err instanceof Error ? err.message : String(err)
    }
  } finally {
    onProgress?.({ running: false, processed: total, total })
  }
}
