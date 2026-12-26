import type { MissingModelThumbItem } from '@shared/types'
import { getFileMediaUrl } from './mediaUrl'

const MAX_RENDER_DIM = 480

class PdfThumbQueue {
  private queue: MissingModelThumbItem[] = []
  private queuedIds = new Set<number>()
  private running = false
  private pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null

  private async loadPdfjs(): Promise<typeof import('pdfjs-dist')> {
    if (!this.pdfjsPromise) {
      this.pdfjsPromise = (async () => {
        const [pdfjsLib, workerMod] = await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url')
        ])
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default
        return pdfjsLib
      })()
    }
    return this.pdfjsPromise
  }

  enqueueMany(items: MissingModelThumbItem[]): void {
    let added = 0
    for (const item of items) {
      if (this.queuedIds.has(item.id)) continue
      this.queuedIds.add(item.id)
      this.queue.push(item)
      added++
    }
    if (added > 0 && !this.running) {
      this.pump().catch(() => undefined)
    }
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length > 0) {
        const item = this.queue.shift()!
        await this.renderOne(item)
        this.queuedIds.delete(item.id)
        // Yield between renders so scrolling & UI stay responsive
        await new Promise((r) => setTimeout(r, 80))
      }
    } finally {
      this.running = false
    }
  }

  private async renderOne(item: MissingModelThumbItem): Promise<void> {
    let loadingTask: import('pdfjs-dist').PDFDocumentLoadingTask | null = null
    let pdfDoc: import('pdfjs-dist').PDFDocumentProxy | null = null
    try {
      const pdfjsLib = await this.loadPdfjs()
      const resp = await fetch(getFileMediaUrl(item.id))
      if (!resp.ok) {
        await window.api.assets.saveRenderedThumb(item.id, '', { noPdfCover: true })
        return
      }
      const data = await resp.arrayBuffer()
      if (data.byteLength < 64) {
        await window.api.assets.saveRenderedThumb(item.id, '', { noPdfCover: true })
        return
      }

      loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(data),
        useSystemFonts: true
      })
      pdfDoc = await loadingTask.promise
      const page = await pdfDoc.getPage(1)
      const baseViewport = page.getViewport({ scale: 1 })
      const maxSide = Math.max(baseViewport.width, baseViewport.height, 1)
      const scale = Math.min(2, MAX_RENDER_DIM / maxSide)
      const viewport = page.getViewport({ scale })

      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        await window.api.assets.saveRenderedThumb(item.id, '', { noPdfCover: true })
        return
      }
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      await page.render({ canvas, canvasContext: ctx, viewport }).promise
      const dataUrl = canvas.toDataURL('image/png')
      canvas.width = 0
      canvas.height = 0
      await window.api.assets.saveRenderedThumb(item.id, dataUrl, { pageCount: pdfDoc.numPages })
    } catch {
      try {
        await window.api.assets.saveRenderedThumb(item.id, '', { noPdfCover: true })
      } catch {
        // ignore
      }
    } finally {
      if (pdfDoc) {
        try {
          await pdfDoc.cleanup()
        } catch {
          // ignore
        }
      }
      if (loadingTask) {
        try {
          await loadingTask.destroy()
        } catch {
          // ignore
        }
      }
    }
  }
}

export const pdfThumbQueue = new PdfThumbQueue()
