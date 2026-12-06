import { Menu, Tray, nativeImage } from 'electron'

/**
 * Create a crisp 32x32 BGRA blue rounded-hexagon icon in-memory for the system tray & window icon.
 */
export function createAppNativeIcon(): Electron.NativeImage {
  const size = 32
  const buf = Buffer.alloc(size * size * 4)
  const cx = (size - 1) / 2
  const cy = (size - 1) / 2

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const dx = Math.abs(x - cx)
      const dy = Math.abs(y - cy)

      // Rounded square outer mask
      const radius = 7
      const half = 14
      const qx = Math.max(dx - (half - radius), 0)
      const qy = Math.max(dy - (half - radius), 0)
      const dist = Math.hypot(qx, qy)

      if (dist <= radius) {
        // Inner white hexagon outline
        const hexDist = Math.max(dx * 0.8660254 + dy * 0.5, dy)
        const isRing = hexDist >= 5.2 && hexDist <= 8.2

        if (isRing) {
          // Pure white BGRA
          buf[idx] = 255
          buf[idx + 1] = 255
          buf[idx + 2] = 255
          buf[idx + 3] = 255
        } else {
          // Royal blue gradient (#2563EB -> #1D4ED8) in BGRA
          const t = y / (size - 1)
          buf[idx] = Math.round(235 - t * 19) // B
          buf[idx + 1] = Math.round(99 - t * 21) // G
          buf[idx + 2] = Math.round(37 - t * 8) // R
          buf[idx + 3] = 255 // A
        }
      } else {
        buf[idx] = 0
        buf[idx + 1] = 0
        buf[idx + 2] = 0
        buf[idx + 3] = 0
      }
    }
  }

  return nativeImage.createFromBitmap(buf, { width: size, height: size })
}

export class TrayManager {
  private tray: Tray | null = null

  constructor(
    private readonly callbacks: {
      onToggleWindow: () => void
      onScanOverlay: () => void
      onToggleAutoAccept: (enabled: boolean) => void
      onQuit: () => void
    }
  ) {}

  public init(autoAccept: boolean, shortcutLabel: string, overlayShortcutLabel = 'Alt+A'): void {
    if (this.tray) return
    const icon = createAppNativeIcon()
    this.tray = new Tray(icon)
    this.tray.setToolTip('HexLens · 英雄联盟战绩查询')
    this.tray.on('click', () => this.callbacks.onToggleWindow())
    this.updateMenu(autoAccept, shortcutLabel, overlayShortcutLabel)
  }

  public updateMenu(
    autoAccept: boolean,
    shortcutLabel: string,
    overlayShortcutLabel = 'Alt+A'
  ): void {
    if (!this.tray) return
    const shortcutHint = shortcutLabel ? ` (${shortcutLabel})` : ''
    const overlayHint = overlayShortcutLabel ? ` (${overlayShortcutLabel})` : ''
    const menu = Menu.buildFromTemplate([
      {
        label: `显示 / 隐藏 HexLens${shortcutHint}`,
        click: () => this.callbacks.onToggleWindow()
      },
      {
        label: `海克斯选卡强度识别${overlayHint}`,
        click: () => this.callbacks.onScanOverlay()
      },
      {
        label: '自动接受对局',
        type: 'checkbox',
        checked: autoAccept,
        click: (item) => this.callbacks.onToggleAutoAccept(item.checked)
      },
      { type: 'separator' },
      {
        label: '退出 HexLens',
        click: () => this.callbacks.onQuit()
      }
    ])
    this.tray.setContextMenu(menu)
  }

  public destroy(): void {
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
    }
  }
}
