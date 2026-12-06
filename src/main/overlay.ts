import { BrowserWindow, screen } from 'electron'
import path from 'path'
import type { OverlayHudPayload } from '@shared/types'

export class OverlayWindowManager {
  private win: BrowserWindow | null = null
  private lastPayload: OverlayHudPayload = {
    visible: false,
    championId: null,
    championName: '',
    mode: 'hex-aram',
    badges: [],
    updatedAt: 0
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win
    }

    const display = screen.getPrimaryDisplay()
    const { x, y, width, height } = display.bounds

    this.win = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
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
    this.win.setIgnoreMouseEvents(true, { forward: true })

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

  public syncBounds(): void {
    if (!this.win || this.win.isDestroyed()) return
    const { x, y, width, height } = screen.getPrimaryDisplay().bounds
    this.win.setBounds({ x, y, width, height })
  }

  public getLastPayload(): OverlayHudPayload {
    return this.lastPayload
  }

  public updateHud(payload: OverlayHudPayload): void {
    this.lastPayload = payload

    if (!payload.visible || payload.badges.length === 0) {
      this.hide()
      return
    }

    const win = this.ensureWindow()
    this.syncBounds()
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setIgnoreMouseEvents(true, { forward: true })

    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) {
          win.webContents.send('event:overlay-hud', this.lastPayload)
          if (this.lastPayload.visible && this.lastPayload.badges.length > 0) {
            win.showInactive()
          }
        }
      })
    } else {
      win.webContents.send('event:overlay-hud', payload)
      if (!win.isVisible()) {
        win.showInactive()
      }
    }
  }

  public hide(): void {
    this.lastPayload = {
      ...this.lastPayload,
      visible: false,
      badges: []
    }
    if (this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('event:overlay-hud', this.lastPayload)
      if (this.win.isVisible()) {
        this.win.hide()
      }
    }
  }

  public destroy(): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy()
      this.win = null
    }
  }
}
