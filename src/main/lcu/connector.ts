import { EventEmitter } from 'events'
import { execFile } from 'child_process'
import { promisify } from 'util'
import https from 'https'
import WebSocket from 'ws'

const execFileAsync = promisify(execFile)

export interface LcuCredentials {
  port: number
  token: string
  protocol: string
}

export interface LcuResponse<T = unknown> {
  status: number
  data: T
}

export class LcuConnector extends EventEmitter {
  private credentials: LcuCredentials | null = null
  private ws: WebSocket | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private gameflowPhase = 'None'
  private lastError: string | null = null
  private lastCheckedAt = 0
  private isPolling = false

  public start(): void {
    if (this.pollTimer) return
    void this.checkConnection()
    this.pollTimer = setInterval(() => {
      void this.checkConnection()
    }, 4000)
  }

  public stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    this.disconnectWs()
  }

  public getStatus(): {
    connected: boolean
    port: number | null
    gameflowPhase: string
    error: string | null
    lastCheckedAt: number
  } {
    return {
      connected: this.credentials !== null,
      port: this.credentials?.port ?? null,
      gameflowPhase: this.gameflowPhase,
      error: this.lastError,
      lastCheckedAt: this.lastCheckedAt
    }
  }

  public async forceReconnect(): Promise<void> {
    this.disconnectWs()
    this.credentials = null
    await this.checkConnection()
  }

  private async checkConnection(): Promise<void> {
    if (this.isPolling) return
    this.isPolling = true
    this.lastCheckedAt = Date.now()

    try {
      if (this.credentials) {
        try {
          const res = await this.request<string>('GET', '/lol-gameflow/v1/gameflow-phase')
          if (res.status >= 200 && res.status < 300) {
            const nextPhase = typeof res.data === 'string' ? res.data : 'None'
            if (nextPhase !== this.gameflowPhase) {
              this.gameflowPhase = nextPhase
              this.emit('gameflow-change', nextPhase)
            }
            if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
              this.connectWs()
            }
            this.lastError = null
            return
          }
        } catch {
          this.handleDisconnect('与英雄联盟客户端断开连接，正在重试...')
        }
      }

      const found = await this.discoverCredentials()
      if (found) {
        this.credentials = found
        this.lastError = null
        try {
          const phaseRes = await this.request<string>('GET', '/lol-gameflow/v1/gameflow-phase')
          this.gameflowPhase = typeof phaseRes.data === 'string' ? phaseRes.data : 'None'
        } catch {
          this.gameflowPhase = 'None'
        }
        this.connectWs()
        this.emit('connection-change', this.getStatus())
      } else {
        this.lastError = '未检测到运行中的英雄联盟客户端（如客户端以管理员身份启动，请以管理员身份运行 HexLens）'
        this.emit('connection-change', this.getStatus())
      }
    } finally {
      this.isPolling = false
    }
  }

  private handleDisconnect(reason: string): void {
    const wasConnected = this.credentials !== null
    this.credentials = null
    this.gameflowPhase = 'None'
    this.lastError = reason
    this.disconnectWs()
    if (wasConnected) {
      this.emit('connection-change', this.getStatus())
    }
  }

  private async discoverCredentials(): Promise<LcuCredentials | null> {
    if (process.platform !== 'win32') return null

    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Get-CimInstance Win32_Process -Filter \"Name='LeagueClientUx.exe'\" | Select-Object -ExpandProperty CommandLine"
        ],
        { timeout: 3500, windowsHide: true }
      )

      const cmd = stdout.trim()
      if (!cmd) return null

      const portMatch = cmd.match(/--app-port=(\d+)/)
      const tokenMatch = cmd.match(/--remoting-auth-token=([\w-]+)/)

      if (!portMatch || !tokenMatch) return null

      return {
        port: Number(portMatch[1]),
        token: tokenMatch[1],
        protocol: 'https'
      }
    } catch {
      return null
    }
  }

  private connectWs(): void {
    if (!this.credentials) return
    this.disconnectWs()

    const { port, token } = this.credentials
    const auth = Buffer.from(`riot:${token}`).toString('base64')

    try {
      const ws = new WebSocket(`wss://127.0.0.1:${port}/`, 'wamp', {
        rejectUnauthorized: false,
        headers: {
          Authorization: `Basic ${auth}`
        }
      })

      ws.on('open', () => {
        ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase']))
        ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-champ-select_v1_session']))
      })

      ws.on('message', (raw) => {
        try {
          const text = raw.toString()
          if (!text) return
          const parsed = JSON.parse(text) as [number, string, { data?: unknown; eventType?: string }]
          if (!Array.isArray(parsed) || parsed[0] !== 8) return
          const eventName = parsed[1]
          const payload = parsed[2]

          if (eventName === 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase') {
            const phase = typeof payload?.data === 'string' ? payload.data : 'None'
            if (phase !== this.gameflowPhase) {
              this.gameflowPhase = phase
              this.emit('gameflow-change', phase)
            }
          } else if (eventName === 'OnJsonApiEvent_lol-champ-select_v1_session') {
            this.emit('champ-select-change', payload)
          }
        } catch {
          // ignore malformed ws frames
        }
      })

      ws.on('close', () => {
        if (this.ws === ws) {
          this.ws = null
        }
      })

      ws.on('error', () => {
        // handled by close/poll heartbeat
      })

      this.ws = ws
    } catch {
      this.ws = null
    }
  }

  private disconnectWs(): void {
    if (this.ws) {
      try {
        this.ws.removeAllListeners()
        this.ws.close()
      } catch {
        // ignore
      }
      this.ws = null
    }
  }

  public request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown
  ): Promise<LcuResponse<T>> {
    return new Promise((resolve, reject) => {
      if (!this.credentials) {
        reject(new Error('未连接到英雄联盟客户端'))
        return
      }

      const { port, token } = this.credentials
      const auth = Buffer.from(`riot:${token}`).toString('base64')
      const payload = body !== undefined ? JSON.stringify(body) : undefined

      const req = https.request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          method,
          rejectUnauthorized: false,
          timeout: 8000,
          headers: {
            Authorization: `Basic ${auth}`,
            Accept: 'application/json',
            ...(payload
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload)
                }
              : {})
          }
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            const rawText = Buffer.concat(chunks).toString('utf-8')
            let data: unknown = rawText
            if (rawText) {
              try {
                data = JSON.parse(rawText)
              } catch {
                data = rawText
              }
            }
            resolve({
              status: res.statusCode ?? 0,
              data: data as T
            })
          })
        }
      )

      req.on('timeout', () => {
        req.destroy(new Error('LCU 请求超时'))
      })

      req.on('error', (err) => {
        reject(err)
      })

      if (payload) {
        req.write(payload)
      }
      req.end()
    })
  }
}
