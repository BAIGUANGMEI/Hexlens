import { BrowserWindow, desktopCapturer, ipcMain, screen } from 'electron'
import { EventEmitter } from 'events'
import path from 'path'
import { appendOverlayDebugLog, type GameScreenRect } from './screenOcr'
import { FAST_TITLE_BAND, RAPID_CARD_BAND, type BandRectNorm } from './rapidOcrEngine'

export type StreamSourceKind = 'wgc-window' | 'dxgi-screen'

export interface StreamCaptureConfig {
  sourceId: string
  sourceKind: StreamSourceKind
  subRectNorm: { x: number; y: number; w: number; h: number }
  fastBand: BandRectNorm
  wideBand: BandRectNorm
  intervalMs: number
}

export interface StreamFrameEvent {
  base64: string
  width: number
  height: number
  bandRel: BandRectNorm
  bandMode: 'fast' | 'wide'
  fp: string
  maxCh: number
  captureMs: number
  sourceKind: StreamSourceKind
}

export class PersistentStreamCapturer extends EventEmitter {
  private win: BrowserWindow | null = null
  private activeSourceId: string | null = null
  private activeSourceKind: StreamSourceKind | null = null
  private preferWindow = true
  private paused = true
  private lastGameRect: GameScreenRect | null = null
  private starting = false
  private listenersBound = false

  constructor() {
    super()
    this.bindIpc()
  }

  private bindIpc(): void {
    if (this.listenersBound) return
    this.listenersBound = true

    ipcMain.on('capture:frame', (_event, data: StreamFrameEvent) => {
      if (this.paused) return
      if (!data || !data.base64) return
      this.emit('frame', data)
    })

    ipcMain.on(
      'capture:status',
      (
        _event,
        info: {
          kind: 'started' | 'error' | 'ended' | 'blank' | 'cards-gone'
          sourceKind?: StreamSourceKind
          detail?: string
        }
      ) => {
        if (info.kind === 'cards-gone') {
          this.emit('cards-gone')
          return
        }
        appendOverlayDebugLog(
          `STREAM_${info.kind.toUpperCase()} src=${info.sourceKind ?? this.activeSourceKind ?? 'none'} ${info.detail ?? ''}`.trim()
        )
        if (info.kind === 'error' || info.kind === 'ended' || info.kind === 'blank') {
          this.activeSourceId = null
          this.preferWindow = !this.preferWindow
          if (!this.paused && this.lastGameRect) {
            void this.ensureStream(this.lastGameRect, true)
          }
        }
      }
    )
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win
    }

    this.win = new BrowserWindow({
      width: 2,
      height: 2,
      x: -10000,
      y: -10000,
      show: false,
      frame: false,
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false
      }
    })

    if (process.env.ELECTRON_RENDERER_URL) {
      void this.win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#/capture`)
    } else {
      void this.win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: '/capture' })
    }

    this.win.on('closed', () => {
      this.win = null
      this.activeSourceId = null
      this.activeSourceKind = null
    })

    return this.win
  }

  private async resolveCaptureConfig(
    gameRect: GameScreenRect
  ): Promise<StreamCaptureConfig | null> {
    const dipGameRect = screen.screenToDipRect(null, {
      x: Math.round(gameRect.x),
      y: Math.round(gameRect.y),
      width: Math.round(gameRect.w),
      height: Math.round(gameRect.h)
    })
    const display = screen.getDisplayMatching(dipGameRect)

    const tryWindow = async (): Promise<StreamCaptureConfig | null> => {
      const sources = await desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: { width: 1, height: 1 },
        fetchWindowIcons: false
      })
      const lol = sources.find((s) => {
        const lower = s.name.trim().toLowerCase()
        return (
          lower === 'league of legends (tm) client' ||
          lower.includes('league of legends (tm)') ||
          (lower.includes('league of legends') && !lower.includes('hexlens'))
        )
      })
      if (!lol) return null
      return {
        sourceId: lol.id,
        sourceKind: 'wgc-window',
        subRectNorm: { x: 0, y: 0, w: 1, h: 1 },
        fastBand: FAST_TITLE_BAND,
        wideBand: RAPID_CARD_BAND,
        intervalMs: 40
      }
    }

    const tryScreen = async (): Promise<StreamCaptureConfig | null> => {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1, height: 1 },
        fetchWindowIcons: false
      })
      if (sources.length === 0) return null
      const matched =
        sources.find((s) => s.display_id && s.display_id === String(display.id)) ?? sources[0]

      const normX = Math.max(
        0,
        Math.min(1, (dipGameRect.x - display.bounds.x) / display.bounds.width)
      )
      const normY = Math.max(
        0,
        Math.min(1, (dipGameRect.y - display.bounds.y) / display.bounds.height)
      )
      const normW = Math.max(0.1, Math.min(1 - normX, dipGameRect.width / display.bounds.width))
      const normH = Math.max(0.1, Math.min(1 - normY, dipGameRect.height / display.bounds.height))

      return {
        sourceId: matched.id,
        sourceKind: 'dxgi-screen',
        subRectNorm: { x: normX, y: normY, w: normW, h: normH },
        fastBand: FAST_TITLE_BAND,
        wideBand: RAPID_CARD_BAND,
        intervalMs: 40
      }
    }

    if (this.preferWindow) {
      return (await tryWindow()) ?? (await tryScreen())
    }
    return (await tryScreen()) ?? (await tryWindow())
  }

  public async ensureStream(gameRect: GameScreenRect, forceRestart = false): Promise<void> {
    this.lastGameRect = gameRect
    this.paused = false
    if (this.starting) return
    if (!forceRestart && this.activeSourceId && this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('event:capture-pause', false)
      return
    }

    this.starting = true
    try {
      const win = this.ensureWindow()
      if (win.webContents.isLoading()) {
        await new Promise<void>((resolve) => {
          win.webContents.once('did-finish-load', () => resolve())
        })
      }

      const config = await this.resolveCaptureConfig(gameRect)
      if (!config || win.isDestroyed()) return

      this.activeSourceId = config.sourceId
      this.activeSourceKind = config.sourceKind
      win.webContents.send('event:capture-start', config)
    } catch (err) {
      appendOverlayDebugLog(
        `STREAM_RESOLVE_ERR ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      this.starting = false
    }
  }

  public pause(): void {
    this.paused = true
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('event:capture-pause', true)
    }
  }

  public forceFrame(wide = true): void {
    if (this.win && !this.win.isDestroyed() && !this.paused) {
      this.win.webContents.send('event:capture-force', wide)
    }
  }

  public flipSource(): void {
    this.preferWindow = !this.preferWindow
    this.activeSourceId = null
    if (!this.paused && this.lastGameRect) {
      void this.ensureStream(this.lastGameRect, true)
    }
  }

  public getSourceKind(): StreamSourceKind | null {
    return this.activeSourceKind
  }

  public stop(): void {
    this.paused = true
    this.activeSourceId = null
    this.activeSourceKind = null
    this.lastGameRect = null
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('event:capture-stop')
      this.win.destroy()
      this.win = null
    }
  }
}
