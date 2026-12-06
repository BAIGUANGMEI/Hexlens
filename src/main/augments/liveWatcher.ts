import { EventEmitter } from 'events'
import type {
  AugmentAdvisorMode,
  ChampionAugmentGuide,
  OverlayWatcherStatus
} from '@shared/types'
import type { LcuConnector } from '../lcu/connector'
import type { MetadataManager } from '../assets/metadata'
import type { AugmentAdvisorService } from './advisor'
import type { OverlayWindowManager } from '../overlay'
import { detectActiveChampion } from '../lcu/liveClient'
import { captureGameCardBand, type CaptureSourceKind } from './dxgiCapturer'
import {
  appendOverlayDebugLog,
  matchChunksToCardBadges,
  PersistentOcrWorker,
  type GameScreenRect,
  type WorkerOcrEvent,
  type WorkerStateEvent
} from './screenOcr'

export class LiveAugmentOverlayController extends EventEmitter {
  private ocrWorker = new PersistentOcrWorker()
  private champPollTimer: NodeJS.Timeout | null = null
  private captureTimer: NodeJS.Timeout | null = null
  private liveDetectHeartbeat: NodeJS.Timeout | null = null
  private activeGuide: ChampionAugmentGuide | null = null
  private activeMode: AugmentAdvisorMode = 'hex-aram'

  private gameActive = false
  private currentGameRect: GameScreenRect | null = null
  private captureInFlight = false
  private forceNextCapture = false
  private lastFingerprint = ''
  private ticksSinceSubmit = 0
  private lastSubmitAt = 0

  private preferWindowCapture = true
  private lastCaptureSource: CaptureSourceKind | null = null
  private lastCaptureMs = 0
  private zeroChunkStreak = 0

  private emptyStreak = 0
  private lastScanMs = 0
  private detectedCount = 0
  private lastBadgesSignature = ''
  private enabled = true

  constructor(
    private readonly connector: LcuConnector,
    private readonly metadataManager: MetadataManager,
    private readonly advisor: AugmentAdvisorService,
    private readonly overlay: OverlayWindowManager,
    private readonly getTrackedPuuid: () => string | null
  ) {
    super()

    this.ocrWorker.on('state', (evt: WorkerStateEvent) => {
      this.handleGameState(evt)
    })

    this.ocrWorker.on('ocr', (evt: WorkerOcrEvent) => {
      this.handleOcrResult(evt)
    })

    this.ocrWorker.on('stopped', () => {
      this.gameActive = false
      this.overlay.hide('worker_stopped')
      this.detectedCount = 0
      this.emitStatus()
    })

    // Safety heartbeat: detect active game via Riot Live Client Data API (127.0.0.1:2999)
    // even if LCU misses a phase transition or HexLens is launched mid-game
    this.liveDetectHeartbeat = setInterval(() => {
      if (!this.enabled || this.ocrWorker.isRunning()) return
      void this.probeLiveClientAndStart()
    }, 4500)
  }

  private async probeLiveClientAndStart(): Promise<void> {
    const detected = await detectActiveChampion(
      this.connector,
      this.metadataManager.getBundle(),
      this.getTrackedPuuid()
    )
    if (detected.source === 'live-client' && detected.championId) {
      await this.start(detected.championId, detected.mode)
    }
  }

  public dispose(): void {
    if (this.liveDetectHeartbeat) {
      clearInterval(this.liveDetectHeartbeat)
      this.liveDetectHeartbeat = null
    }
    this.stop()
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) {
      this.stop()
    } else {
      const phase = this.connector.getStatus().gameflowPhase
      if (phase === 'InProgress' || phase === 'GameStart' || phase === 'Reconnect') {
        void this.start()
      }
    }
    this.emitStatus()
  }

  public getStatus(): OverlayWatcherStatus {
    return {
      running: this.ocrWorker.isRunning(),
      championId: this.activeGuide?.championId ?? null,
      championName: this.activeGuide?.championName ?? '',
      mode: this.activeMode,
      detectedCount: this.detectedCount,
      lastScanMs: this.lastScanMs
    }
  }

  private emitStatus(): void {
    this.emit('status-change', this.getStatus())
  }

  public onGameflowPhaseChange(phase: string): void {
    if (!this.enabled) return
    if (phase === 'InProgress' || phase === 'GameStart' || phase === 'Reconnect') {
      void this.start()
    } else {
      this.stop()
    }
  }

  public async start(
    overrideChampionId?: number | null,
    overrideMode?: AugmentAdvisorMode
  ): Promise<void> {
    if (overrideChampionId) {
      const mode = overrideMode ?? this.activeMode
      await this.loadChampionGuide(overrideChampionId, mode)
    } else {
      await this.resolveAndLoadActiveChampion()
    }

    if (!this.ocrWorker.isRunning()) {
      this.ocrWorker.start()
    }

    if (!this.champPollTimer) {
      this.champPollTimer = setInterval(() => {
        if (!this.activeGuide) {
          void this.resolveAndLoadActiveChampion()
        }
      }, 2500)
    }

    if (!this.captureTimer) {
      this.captureTimer = setInterval(() => {
        void this.captureTick()
      }, 260)
    }

    this.emitStatus()
  }

  public async forceScanNow(
    overrideChampionId?: number | null,
    overrideMode?: AugmentAdvisorMode
  ): Promise<OverlayWatcherStatus> {
    if (!this.ocrWorker.isRunning()) {
      await this.start(overrideChampionId, overrideMode)
    } else if (overrideChampionId) {
      await this.loadChampionGuide(overrideChampionId, overrideMode ?? this.activeMode)
    } else if (!this.activeGuide) {
      await this.resolveAndLoadActiveChampion()
    }

    this.lastBadgesSignature = ''
    this.lastFingerprint = ''
    this.forceNextCapture = true
    void this.captureTick()
    return this.getStatus()
  }

  public stop(): void {
    if (this.champPollTimer) {
      clearInterval(this.champPollTimer)
      this.champPollTimer = null
    }
    if (this.captureTimer) {
      clearInterval(this.captureTimer)
      this.captureTimer = null
    }
    this.ocrWorker.stop()
    this.overlay.hide('controller_stop')
    this.activeGuide = null
    this.gameActive = false
    this.currentGameRect = null
    this.captureInFlight = false
    this.lastFingerprint = ''
    this.emptyStreak = 0
    this.zeroChunkStreak = 0
    this.detectedCount = 0
    this.lastBadgesSignature = ''
    this.emitStatus()
  }

  private async resolveAndLoadActiveChampion(): Promise<void> {
    const metadata = this.metadataManager.getBundle()
    const detected = await detectActiveChampion(
      this.connector,
      metadata,
      this.getTrackedPuuid()
    )
    if (detected.championId) {
      await this.loadChampionGuide(detected.championId, detected.mode)
    }
  }

  private async loadChampionGuide(
    championId: number,
    mode: AugmentAdvisorMode
  ): Promise<void> {
    this.activeMode = mode
    const metadata = this.metadataManager.getBundle()
    this.activeGuide = await this.advisor.getChampionGuide(
      championId,
      mode,
      metadata,
      this.getTrackedPuuid(),
      false
    )
    this.emitStatus()
  }

  private handleGameState(evt: WorkerStateEvent): void {
    if (!evt.active) {
      this.gameActive = false
      this.emptyStreak = 0
      this.lastFingerprint = ''
      if (this.lastBadgesSignature !== '' || this.detectedCount > 0) {
        this.lastBadgesSignature = ''
        this.detectedCount = 0
        this.overlay.hide(`inactive:${evt.inactiveReason ?? 'unknown'}`)
        this.emitStatus()
      }
      return
    }

    const wasInactive = !this.gameActive
    this.gameActive = true
    if (evt.gameRect) {
      this.currentGameRect = evt.gameRect
    }

    if (wasInactive) {
      this.lastFingerprint = ''
      this.forceNextCapture = true
      void this.captureTick()
    }
  }

  private async captureTick(): Promise<void> {
    if (!this.enabled || !this.gameActive || !this.currentGameRect) return
    if (!this.ocrWorker.isRunning() || this.captureInFlight) return
    if (!this.activeGuide || this.activeGuide.augments.length === 0) return

    // Avoid piling up frames while WinRT OCR is still processing the previous one
    if (this.ocrWorker.isBusy() && Date.now() - this.lastSubmitAt < 2500) {
      return
    }

    this.captureInFlight = true
    try {
      const frame = await captureGameCardBand(this.currentGameRect, this.preferWindowCapture)
      if (!frame || frame.isBlank) {
        if (frame?.isBlank) {
          appendOverlayDebugLog(
            `CAPTURE_BLANK src=${frame.sourceKind} maxCh=${frame.maxCh} ms=${frame.captureMs}`
          )
        }
        return
      }

      if (this.lastCaptureSource !== frame.sourceKind) {
        this.lastCaptureSource = frame.sourceKind
        appendOverlayDebugLog(
          `CAPTURE_SRC=${frame.sourceKind} size=${frame.cropW}x${frame.cropH} captureMs=${frame.captureMs} maxCh=${frame.maxCh}`
        )
      }
      this.lastCaptureMs = frame.captureMs
      this.ticksSinceSubmit += 1

      const shouldSubmit =
        this.forceNextCapture ||
        frame.fingerprint !== this.lastFingerprint ||
        this.ticksSinceSubmit >= 8

      if (shouldSubmit) {
        this.forceNextCapture = false
        this.lastFingerprint = frame.fingerprint
        this.ticksSinceSubmit = 0
        this.lastSubmitAt = Date.now()
        this.ocrWorker.submitPngFrame(frame.pngBuffer)
      }
    } finally {
      this.captureInFlight = false
    }
  }

  private handleOcrResult(evt: WorkerOcrEvent): void {
    if (!this.gameActive) return
    this.lastScanMs = evt.ms + this.lastCaptureMs
    if (!this.activeGuide || this.activeGuide.augments.length === 0) return

    // If current capture source yields consecutive 0-chunk frames while overlay is shown,
    // toggle between WGC Window capture and DXGI Screen capture automatically.
    if (evt.chunks.length === 0) {
      this.zeroChunkStreak += 1
      if (this.zeroChunkStreak === 2 && this.lastBadgesSignature !== '') {
        this.preferWindowCapture = !this.preferWindowCapture
        appendOverlayDebugLog(
          `CAPTURE_FAILOVER -> preferWindow=${this.preferWindowCapture} (0 chunks on ${this.lastCaptureSource})`
        )
      }
    } else {
      this.zeroChunkStreak = 0
    }

    const badges = matchChunksToCardBadges(evt.chunks, this.activeGuide.augments)

    if (badges.length >= 2) {
      this.emptyStreak = 0
      this.detectedCount = badges.length

      const rectSig = this.currentGameRect
        ? `${this.currentGameRect.x},${this.currentGameRect.y},${this.currentGameRect.w},${this.currentGameRect.h}`
        : ''
      const sig =
        rectSig +
        '#' +
        badges
          .map(
            (b) =>
              `${b.augmentId}:${Math.round(b.xCenterRatio * 100)}:${Math.round(b.yRatio * 100)}:${b.isBest ? 1 : 0}`
          )
          .join('|')

      if (sig !== this.lastBadgesSignature) {
        this.lastBadgesSignature = sig
        this.overlay.updateHud(
          {
            visible: true,
            championId: this.activeGuide.championId,
            championName: this.activeGuide.championName,
            mode: this.activeMode,
            badges,
            updatedAt: Date.now()
          },
          this.currentGameRect
        )
        this.emitStatus()
      }
      return
    }

    // Wait 4 consecutive empty frames (~1.0s) before hiding so reroll flip animations never flicker
    this.emptyStreak += 1
    if (this.emptyStreak >= 4 && this.lastBadgesSignature !== '') {
      appendOverlayDebugLog(
        `OCR_EMPTY_STREAK src=${this.lastCaptureSource} ocrMs=${evt.ms} chunks=${evt.chunks.length} matched=${badges.length} sample="${evt.chunks
          .slice(0, 6)
          .map((c) => c.text)
          .join('|')}"`
      )
      this.lastBadgesSignature = ''
      this.detectedCount = 0
      this.overlay.hide('ocr_empty_streak')
      this.emitStatus()
    }
  }
}
