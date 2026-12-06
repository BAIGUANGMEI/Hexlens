import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { app, shell } from 'electron'
import type { UpdateAssetInfo, UpdateState } from '@shared/types'

const GITHUB_OWNER = 'BAIGUANGMEI'
const GITHUB_REPO = 'Hexlens'
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`

interface GitHubReleaseAsset {
  name?: string
  browser_download_url?: string
  size?: number
}

interface GitHubReleaseResponse {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  published_at?: string
  draft?: boolean
  prerelease?: boolean
  assets?: GitHubReleaseAsset[]
}

function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '').split('-')[0]
}

export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a)
    .split('.')
    .map((x) => Number(x) || 0)
  const pb = normalizeVersion(b)
    .split('.')
    .map((x) => Number(x) || 0)
  const len = Math.max(pa.length, pb.length, 3)
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va > vb) return 1
    if (va < vb) return -1
  }
  return 0
}

function pickBestWindowsAsset(assets: GitHubReleaseAsset[]): UpdateAssetInfo | null {
  const exeAssets = assets.filter(
    (a) => a.name && a.browser_download_url && a.name.toLowerCase().endsWith('.exe')
  )
  if (exeAssets.length === 0) return null

  const isRunningPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE)
  const portableAsset = exeAssets.find((a) => a.name!.toLowerCase().includes('portable'))
  const setupAsset = exeAssets.find((a) => a.name!.toLowerCase().includes('setup'))

  const chosen = isRunningPortable
    ? portableAsset ?? setupAsset ?? exeAssets[0]
    : setupAsset ?? portableAsset ?? exeAssets[0]

  const name = chosen.name!
  const kind: 'setup' | 'portable' = name.toLowerCase().includes('portable')
    ? 'portable'
    : 'setup'

  return {
    name,
    downloadUrl: chosen.browser_download_url!,
    size: Number(chosen.size ?? 0),
    kind
  }
}

export class GitHubUpdater extends EventEmitter {
  private state: UpdateState
  private isDownloading = false

  constructor(private readonly onRequestQuit: () => void) {
    super()
    this.state = {
      phase: 'idle',
      currentVersion: app.getVersion(),
      latestVersion: null,
      releaseName: null,
      releaseNotes: null,
      releaseUrl: RELEASES_PAGE_URL,
      publishedAt: null,
      asset: null,
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      downloadedFilePath: null,
      error: null,
      checkedAt: null
    }
  }

  public getState(): UpdateState {
    return { ...this.state }
  }

  private setState(patch: Partial<UpdateState>): UpdateState {
    this.state = { ...this.state, ...patch }
    this.emit('state-change', this.getState())
    return this.getState()
  }

  public async checkForUpdates(silent = false): Promise<UpdateState> {
    if (this.isDownloading) return this.getState()

    this.setState({
      phase: 'checking',
      error: null
    })

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)

    try {
      const res = await fetch(LATEST_RELEASE_API, {
        signal: controller.signal,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `HexLens/${this.state.currentVersion}`
        }
      })

      if (res.status === 404) {
        return this.setState({
          phase: 'up-to-date',
          latestVersion: this.state.currentVersion,
          releaseUrl: RELEASES_PAGE_URL,
          checkedAt: Date.now(),
          error: null
        })
      }

      if (!res.ok) {
        throw new Error(`GitHub 接口返回 ${res.status}`)
      }

      const data = (await res.json()) as GitHubReleaseResponse
      const tag = data.tag_name ?? ''
      const latestVersion = normalizeVersion(tag)
      const asset = pickBestWindowsAsset(data.assets ?? [])
      const hasNewer = latestVersion ? compareSemver(latestVersion, this.state.currentVersion) > 0 : false

      return this.setState({
        phase: hasNewer ? 'available' : 'up-to-date',
        latestVersion: latestVersion || this.state.currentVersion,
        releaseName: data.name || tag || null,
        releaseNotes: data.body?.trim() || null,
        releaseUrl: data.html_url || RELEASES_PAGE_URL,
        publishedAt: data.published_at || null,
        asset,
        checkedAt: Date.now(),
        error: null
      })
    } catch (err) {
      if (silent) {
        return this.setState({
          phase: 'idle',
          checkedAt: Date.now(),
          error: null
        })
      }
      return this.setState({
        phase: 'error',
        checkedAt: Date.now(),
        error: err instanceof Error ? `检查更新失败：${err.message}` : '检查更新失败，请检查网络'
      })
    } finally {
      clearTimeout(timeout)
    }
  }

  public async downloadAndInstall(): Promise<UpdateState> {
    if (this.isDownloading) return this.getState()

    if (!this.state.asset) {
      const checked = await this.checkForUpdates(false)
      if (!checked.asset) {
        if (checked.releaseUrl) {
          void shell.openExternal(checked.releaseUrl)
        }
        return this.setState({
          phase: 'error',
          error: '该 Release 未包含 Windows .exe 安装包，已为你打开 GitHub 发布页。'
        })
      }
    }

    const asset = this.state.asset!
    this.isDownloading = true

    const updateDir = path.join(os.tmpdir(), 'HexLens-Update')
    fs.mkdirSync(updateDir, { recursive: true })
    const targetFile = path.join(updateDir, asset.name)
    const tmpFile = `${targetFile}.part`

    this.setState({
      phase: 'downloading',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: asset.size,
      downloadedFilePath: null,
      error: null
    })

    try {
      const res = await fetch(asset.downloadUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': `HexLens/${this.state.currentVersion}`
        }
      })

      if (!res.ok || !res.body) {
        throw new Error(`下载失败（HTTP ${res.status}）`)
      }

      const contentLength = Number(res.headers.get('content-length') ?? 0) || asset.size
      const fileStream = fs.createWriteStream(tmpFile)
      const reader = res.body.getReader()

      let downloaded = 0
      let lastEmit = 0

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            downloaded += value.byteLength
            fileStream.write(Buffer.from(value))

            const now = Date.now()
            if (now - lastEmit > 140) {
              lastEmit = now
              const progress =
                contentLength > 0 ? Math.min(99, Math.round((downloaded / contentLength) * 100)) : 0
              this.setState({
                phase: 'downloading',
                downloadedBytes: downloaded,
                totalBytes: contentLength,
                progress
              })
            }
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          fileStream.end(() => resolve())
          fileStream.on('error', reject)
        })
      }

      if (downloaded < 1024 * 100) {
        throw new Error('下载的文件不完整，请稍后重试或前往 GitHub 手动下载')
      }

      if (fs.existsSync(targetFile)) {
        fs.unlinkSync(targetFile)
      }
      fs.renameSync(tmpFile, targetFile)

      this.setState({
        phase: 'installing',
        progress: 100,
        downloadedBytes: downloaded,
        totalBytes: contentLength || downloaded,
        downloadedFilePath: targetFile
      })

      this.launchDownloadedUpdate(targetFile, asset.kind)
      return this.getState()
    } catch (err) {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile)
      } catch {
        // ignore
      }
      return this.setState({
        phase: 'error',
        error: err instanceof Error ? err.message : '下载更新失败'
      })
    } finally {
      this.isDownloading = false
    }
  }

  private launchDownloadedUpdate(filePath: string, kind: 'setup' | 'portable'): void {
    const portableTarget = process.env.PORTABLE_EXECUTABLE_FILE

    if (kind === 'portable' && portableTarget && process.platform === 'win32') {
      // Write a detached helper script that waits for exit, replaces the portable exe, and relaunches
      const scriptPath = path.join(path.dirname(filePath), 'apply-portable-update.cmd')
      const script = [
        '@echo off',
        'ping -n 3 127.0.0.1 >nul',
        ':retry',
        `copy /Y "${filePath}" "${portableTarget}" >nul 2>&1`,
        'if errorlevel 1 (',
        '  ping -n 2 127.0.0.1 >nul',
        '  goto retry',
        ')',
        `start "" "${portableTarget}"`,
        `del /Q "${filePath}" >nul 2>&1`,
        'del /Q "%~f0" >nul 2>&1'
      ].join('\r\n')

      fs.writeFileSync(scriptPath, script, 'utf-8')
      const child = spawn('cmd.exe', ['/c', scriptPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
      child.unref()
      setTimeout(() => this.onRequestQuit(), 350)
      return
    }

    // NSIS setup installer or launching portable exe from unpacked/dev mode
    const child = spawn(filePath, [], {
      detached: true,
      stdio: 'ignore'
    })
    child.unref()
    setTimeout(() => this.onRequestQuit(), 450)
  }

  public openReleasePage(): void {
    void shell.openExternal(this.state.releaseUrl || RELEASES_PAGE_URL)
  }
}
