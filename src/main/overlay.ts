import { BrowserWindow, screen } from 'electron'
import fs from 'fs'
import path from 'path'
import type { OverlayHudPayload } from '@shared/types'
import { getOverlayStateFilePath, type GameScreenRect } from './augments/screenOcr'

export class OverlayWindowManager {
  private win: BrowserWindow | null = null
  private keepAliveTimer: NodeJS.Timeout | null = null
  private lastBoundsKey = ''
  private overlayStateFile = getOverlayStateFilePath()
  private lastPayload: OverlayHudPayload = {
    visible: false,
    championId: null,
    championName: '',
    mode: 'hex-aram',
    badges: [],
    updatedAt: 0
  }

  private getNativeHwndString(): string {
    if (!this.win || this.win.isDestroyed()) return '0'
    try {
      const buf = this.win.getNativeWindowHandle()
      if (buf.length >= 8) return buf.readBigInt64LE(0).toString()
      if (buf.length >= 4) return String(buf.readInt32LE(0))
    } catch {
      // ignore
    }
    return '0'
  }

  private writeOverlayHwndState(active: boolean): void {
    try {
      const value = active ? this.getNativeHwndString() : '0'
      fs.writeFileSync(this.overlayStateFile, value, 'utf-8')
    } catch {
      // ignore
    }
  }

  private startKeepAlive(): void {
    if (this.keepAliveTimer) return
    this.keepAliveTimer = setInterval(() => {
      if (!this.win || this.win.isDestroyed() || !this.lastPayload.visible) {
        this.stopKeepAlive()
        return
      }
      try {
        this.win.setAlwaysOnTop(true, 'screen-saver', 1)
        this.win.moveTop()
      } catch {
        // ignore
      }
    }, 400)
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer)
      this.keepAliveTimer = null
    }
  }

  private ensureWindow(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win
    }

    const display = screen.getPrimaryDisplay()
    const { x, y, width, height } = display.bounds

    // Keep height at height - 1 so Windows DWM never classifies this transparent
    // overlay as a competing exact-fullscreen surface behind DirectX games.
    this.win = new BrowserWindow({
      x,
      y,
      width,
      height: Math.max(100, height - 1),
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      focusable: false,
      fullscreenable: false,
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

    this.win.setAlwaysOnTop(true, 'screen-saver', 1)
    this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    // Pure native WS_EX_TRANSPARENT click-through (zero mouse hook / focus interference)
    this.win.setIgnoreMouseEvents(true)

    if (process.env.ELECTRON_RENDERER_URL) {
      void this.win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#/overlay`)
    } else {
      void this.win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: '/overlay' })
    }

    this.win.on('closed', () => {
      this.stopKeepAlive()
      this.writeOverlayHwndState(false)
      this.lastBoundsKey = ''
      this.win = null
    })

    return this.win
  }

  public syncBounds(gameRect?: GameScreenRect | null): void {
    if (!this.win || this.win.isDestroyed()) return

    let target: { x: number; y: number; width: number; height: number }
    if (gameRect && gameRect.w >= 640 && gameRect.h >= 400) {
      const dip = screen.screenToDipRect(this.win, {
        x: Math.round(gameRect.x),
        y: Math.round(gameRect.y),
        width: Math.round(gameRect.w),
        height: Math.round(gameRect.h)
      })
      target = {
        x: Math.round(dip.x),
        y: Math.round(dip.y),
        width: Math.max(200, Math.round(dip.width)),
        height: Math.max(100, Math.round(dip.height) - 1)
      }
    } else {
      const { x, y, width, height } = screen.getPrimaryDisplay().bounds
      target = { x, y, width, height: Math.max(100, height - 1) }
    }

    const key = `${target.x},${target.y},${target.width},${target.height}`
    if (key === this.lastBoundsKey) return
    this.lastBoundsKey = key
    this.win.setBounds(target)
  }

  public getLastPayload(): OverlayHudPayload {
    return this.lastPayload
  }

  public updateHud(payload: OverlayHudPayload, gameRect?: GameScreenRect | null): void {
    this.lastPayload = payload

    if (!payload.visible || payload.badges.length === 0) {
      this.hide()
      return
    }

    const win = this.ensureWindow()
    this.syncBounds(gameRect)
    win.setAlwaysOnTop(true, 'screen-saver', 1)
    win.setIgnoreMouseEvents(true)

    const reveal = (): void => {
      if (win.isDestroyed()) return
      win.webContents.send('event:overlay-hud', this.lastPayload)
      if (this.lastPayload.visible && this.lastPayload.badges.length > 0) {
        if (!win.isVisible()) {
          win.showInactive()
        }
        win.setAlwaysOnTop(true, 'screen-saver', 1)
        win.moveTop()
        this.writeOverlayHwndState(true)
        this.startKeepAlive()
      }
    }

    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', reveal)
    } else {
      reveal()
    }
  }

  public hide(): void {
    this.stopKeepAlive()
    this.writeOverlayHwndState(false)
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
    this.stopKeepAlive()
    this.writeOverlayHwndState(false)
    try {
      if (fs.existsSync(this.overlayStateFile)) fs.unlinkSync(this.overlayStateFile)
    } catch {
      // ignore
    }
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy()
      this.win = null
    }
  }
}
