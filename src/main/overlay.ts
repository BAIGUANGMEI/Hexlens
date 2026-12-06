import { BrowserWindow, screen } from 'electron'
import path from 'path'
import type { OverlayScanResult } from '@shared/types'

export class OverlayWindowManager {
  private win: BrowserWindow | null = null
  private lastResult: OverlayScanResult | null = null

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win
    }

    const display = screen.getPrimaryDisplay()
    const width = Math.min(860, Math.max(720, Math.round(display.workAreaSize.width * 0.52)))
    const height = 310
    const x = Math.round(display.bounds.x + (display.bounds.width - width) / 2)
    const y = Math.round(display.bounds.y + 32)

    this.win = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })

    this.win.setAlwaysOnTop(true, 'screen-saver')
    this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })

    if (process.env.ELECTRON_RENDERER_URL) {
      void this.win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#/overlay`)
    } else {
      void this.win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: '/overlay' })
    }

    this.win.on('closed', () => {
      this.win = null
    })

    return this.win
  }

  public isVisible(): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.isVisible())
  }

  public getLastResult(): OverlayScanResult | null {
    return this.lastResult
  }

  public hide(): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.hide()
    }
  }

  public showScanning(): void {
    const win = this.ensureWindow()
    win.setAlwaysOnTop(true, 'screen-saver')
    win.showInactive()
    win.webContents.send('event:overlay-scanning', true)
  }

  public showResult(result: OverlayScanResult): void {
    this.lastResult = result
    const win = this.ensureWindow()
    win.setAlwaysOnTop(true, 'screen-saver')
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', () => {
        win.webContents.send('event:overlay-scanning', false)
        win.webContents.send('event:overlay-data', result)
        win.show()
      })
    } else {
      win.webContents.send('event:overlay-scanning', false)
      win.webContents.send('event:overlay-data', result)
      win.show()
    }
  }

  public destroy(): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy()
      this.win = null
    }
  }
}
