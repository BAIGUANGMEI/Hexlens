import fs from 'fs'
import path from 'path'
import type { AppSettings, WindowBounds } from '@shared/types'

const DEFAULT_SNIPE = {
  enabled: false,
  championIds: [] as number[],
  autoLock: true,
  benchSnipe: true,
  disableAfterSuccess: true
}

const DEFAULT_SETTINGS: AppSettings = {
  autoAccept: false,
  autoSwitchChampSelect: true,
  minimizeToTray: true,
  globalShortcut: 'Alt+H',
  overlayShortcut: 'Alt+A',
  autoOverlay: true,
  density: 'comfortable',
  champSnipe: { ...DEFAULT_SNIPE }
}

export class SettingsStore {
  private filePath: string
  private settings: AppSettings

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'settings.json')
    this.settings = this.load()
  }

  private load(): AppSettings {
    try {
      if (!fs.existsSync(this.filePath)) return { ...DEFAULT_SETTINGS }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<AppSettings>
      return {
        ...DEFAULT_SETTINGS,
        ...parsed
      }
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      fs.writeFileSync(this.filePath, JSON.stringify(this.settings, null, 2), 'utf-8')
    } catch {
      // non-fatal
    }
  }

  public get(): AppSettings {
    return { ...this.settings }
  }

  public update(patch: Partial<AppSettings>): AppSettings {
    this.settings = {
      ...this.settings,
      ...patch
    }
    this.save()
    return this.get()
  }

  public saveWindowBounds(bounds: WindowBounds): void {
    this.settings = {
      ...this.settings,
      windowBounds: bounds
    }
    this.save()
  }
}
