import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import readline from 'readline'
import { appendOverlayDebugLog, type OcrChunk } from './screenOcr'

export interface BandRectNorm {
  x: number
  y: number
  w: number
  h: number
}

// Fast primary strip: covers strictly the card title row (both ARAM Mayhem & Arena, 3 & 4 cards)
// Cuts out multi-line descriptions so RapidOCR runs ~3-4x faster (~50-65ms)
export const FAST_TITLE_BAND: BandRectNorm = {
  x: 0.04,
  y: 0.36,
  w: 0.92,
  h: 0.17
}

// Wide fallback strip: includes card descriptions for Stage-2 Description Fusion when needed
export const RAPID_CARD_BAND: BandRectNorm = {
  x: 0.04,
  y: 0.28,
  w: 0.92,
  h: 0.44
}

interface RapidOcrRawItem {
  text: string
  score: number
  box: [[number, number], [number, number], [number, number], [number, number]]
}

interface RapidOcrResponse {
  code: number
  data?: RapidOcrRawItem[] | string
}

interface PendingRequest {
  resolve: (res: { ms: number; chunks: OcrChunk[] }) => void
  reject: (err: Error) => void
  startedAt: number
  imgW: number
  imgH: number
  bandRel: BandRectNorm
  timer: NodeJS.Timeout
}

function resolveRapidOcrDir(): string | null {
  const candidates: string[] = []
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'rapidocr'))
  }
  try {
    candidates.push(path.join(app.getAppPath(), 'build', 'rapidocr'))
  } catch {
    // ignore outside electron app lifecycle
  }
  candidates.push(path.resolve(process.cwd(), 'build', 'rapidocr'))

  for (const dir of candidates) {
    const exe = path.join(dir, 'RapidOCR-json.exe')
    const rec = path.join(dir, 'models', 'rec_ch_PP-OCRv4_infer.onnx')
    if (fs.existsSync(exe) && fs.existsSync(rec)) {
      return dir
    }
  }
  return null
}

export class RapidOcrEngine {
  private proc: ChildProcess | null = null
  private ready = false
  private readyPromise: Promise<boolean> | null = null
  private pending: PendingRequest | null = null
  private disposed = false

  public isAvailable(): boolean {
    return resolveRapidOcrDir() !== null
  }

  public isReady(): boolean {
    return this.ready && this.proc !== null && !this.proc.killed
  }

  public isBusy(): boolean {
    return this.pending !== null
  }

  public async start(): Promise<boolean> {
    if (this.ready && this.proc && !this.proc.killed) return true
    if (this.readyPromise) return this.readyPromise

    const dir = resolveRapidOcrDir()
    if (!dir) {
      appendOverlayDebugLog('RAPIDOCR_MISSING: build/rapidocr or resources/rapidocr not found')
      return false
    }

    this.disposed = false
    const exe = path.join(dir, 'RapidOCR-json.exe')

    this.readyPromise = new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (ok: boolean): void => {
        if (settled) return
        settled = true
        this.readyPromise = null
        resolve(ok)
      }

      const initTimer = setTimeout(() => {
        appendOverlayDebugLog('RAPIDOCR_INIT_TIMEOUT')
        finish(false)
      }, 15000)

      const threads = Math.min(6, Math.max(4, Math.floor(os.cpus().length / 2)))
      const child = spawn(
        exe,
        [
          '--models=models',
          '--det=ch_PP-OCRv4_det_infer.onnx',
          '--cls=ch_ppocr_mobile_v2.0_cls_infer.onnx',
          '--rec=rec_ch_PP-OCRv4_infer.onnx',
          '--keys=dict_chinese.txt',
          '--doAngle=0',
          '--mostAngle=0',
          '--ensureAscii=1',
          `--numThread=${threads}`,
          '--padding=30',
          '--maxSideLen=768',
          '--boxScoreThresh=0.45',
          '--boxThresh=0.3'
        ],
        {
          cwd: dir,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true
        }
      )

      this.proc = child

      if (child.stdout) {
        const rl = readline.createInterface({ input: child.stdout })
        rl.on('line', (line) => {
          const trimmed = line.trim()
          if (!trimmed) return

          if (trimmed.includes('OCR init completed')) {
            clearTimeout(initTimer)
            this.ready = true
            appendOverlayDebugLog(`RAPIDOCR_READY dir=${dir}`)
            finish(true)
            return
          }

          if (trimmed.startsWith('{') && this.pending) {
            const req = this.pending
            this.pending = null
            clearTimeout(req.timer)
            const ms = Date.now() - req.startedAt

            try {
              const parsed = JSON.parse(trimmed) as RapidOcrResponse
              const chunks = this.mapResponseToChunks(parsed, req.imgW, req.imgH, req.bandRel)
              req.resolve({ ms, chunks })
            } catch (err) {
              req.reject(err instanceof Error ? err : new Error(String(err)))
            }
          }
        })

        child.on('exit', (code) => {
          clearTimeout(initTimer)
          rl.close()
          if (this.proc === child) {
            this.proc = null
            this.ready = false
          }
          if (this.pending) {
            const req = this.pending
            this.pending = null
            clearTimeout(req.timer)
            req.reject(new Error(`RapidOCR exited (code ${code})`))
          }
          if (!this.disposed) {
            appendOverlayDebugLog(`RAPIDOCR_EXIT code=${code}`)
          }
          finish(false)
        })
      }

      child.on('error', (err) => {
        clearTimeout(initTimer)
        appendOverlayDebugLog(`RAPIDOCR_SPAWN_ERR ${err.message}`)
        finish(false)
      })
    })

    return this.readyPromise
  }

  private mapResponseToChunks(
    parsed: RapidOcrResponse,
    imgW: number,
    imgH: number,
    bandRel: BandRectNorm
  ): OcrChunk[] {
    if (parsed.code !== 100 || !Array.isArray(parsed.data) || imgW < 10 || imgH < 10) {
      return []
    }

    const chunks: OcrChunk[] = []
    for (const item of parsed.data) {
      if (!item || typeof item.text !== 'string' || !Array.isArray(item.box) || item.box.length < 4) {
        continue
      }
      if (typeof item.score === 'number' && item.score < 0.35) continue

      const xs = item.box.map((p) => Number(p[0] ?? 0))
      const ys = item.box.map((p) => Number(p[1] ?? 0))
      const x1 = Math.min(...xs)
      const x2 = Math.max(...xs)
      const y1 = Math.min(...ys)
      const y2 = Math.max(...ys)

      chunks.push({
        text: item.text.trim(),
        xCenterRatio: Number((bandRel.x + (((x1 + x2) / 2) / imgW) * bandRel.w).toFixed(4)),
        yRatio: Number((bandRel.y + (y1 / imgH) * bandRel.h).toFixed(4)),
        wRatio: Number((((x2 - x1) / imgW) * bandRel.w).toFixed(4)),
        hRatio: Number((((y2 - y1) / imgH) * bandRel.h).toFixed(4))
      })
    }

    return chunks
  }

  public async recognizeBase64(
    base64Image: string,
    imgW: number,
    imgH: number,
    bandRel: BandRectNorm = RAPID_CARD_BAND
  ): Promise<{ ms: number; chunks: OcrChunk[] }> {
    if (!this.isReady()) {
      const ok = await this.start()
      if (!ok) {
        return { ms: 0, chunks: [] }
      }
    }
    if (!this.proc || !this.proc.stdin || this.pending) {
      return { ms: 0, chunks: [] }
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending) {
          this.pending = null
          reject(new Error('RapidOCR timeout'))
        }
      }, 4500)

      this.pending = {
        resolve,
        reject,
        startedAt: Date.now(),
        imgW,
        imgH,
        bandRel,
        timer
      }

      try {
        this.proc!.stdin!.write(`${JSON.stringify({ image_base64: base64Image })}\n`)
      } catch (err) {
        clearTimeout(timer)
        this.pending = null
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  public stop(): void {
    this.disposed = true
    this.ready = false
    if (this.pending) {
      clearTimeout(this.pending.timer)
      this.pending.reject(new Error('RapidOCR stopped'))
      this.pending = null
    }
    if (this.proc) {
      const target = this.proc
      this.proc = null
      try {
        target.kill()
      } catch {
        // ignore
      }
    }
  }
}
