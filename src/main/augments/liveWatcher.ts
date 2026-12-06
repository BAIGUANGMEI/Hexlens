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
import {
  appendOverlayDebugLog,
  matchChunksToCardBadges,
  PersistentOcrWatcher,
  type WorkerFrameEvent
} from './screenOcr'

export class LiveAugmentOverlayController extends EventEmitter {
  private ocrWatcher = new PersistentOcrWatcher()
  private champPollTimer: NodeJS.Timeout | null = null
  private liveDetectHeartbeat: NodeJS.Timeout | null = null
  private activeGuide: ChampionAugmentGuide | null = null
  private activeMode: AugmentAdvisorMode = 'hex-aram'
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

    this.ocrWatcher.on('frame', (frame: WorkerFrameEvent) => {
      this.handleOcrFrame(frame)
    })

    this.ocrWatcher.on('stopped', () => {
      this.overlay.hide()
      this.detectedCount = 0
      this.emitStatus()
    })

    // Safety heartbeat: detect active game via Riot Live Client Data API (127.0.0.1:2999)
    // even if LCU misses a phase transition or HexLens is launched mid-game
    this.liveDetectHeartbeat = setInterval(() => {
      if (!this.enabled || this.ocrWatcher.isRunning()) return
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
      running: this.ocrWatcher.isRunning(),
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

  public async start(overrideChampionId?: number | null, overrideMode?: AugmentAdvisorMode): Promise<void> {
    if (overrideChampionId) {
      const mode = overrideMode ?? this.activeMode
      await this.loadChampionGuide(overrideChampionId, mode)
    } else {
      await this.resolveAndLoadActiveChampion()
    }

    if (!this.ocrWatcher.isRunning()) {
      this.ocrWatcher.start()
    }

    if (!this.champPollTimer) {
      this.champPollTimer = setInterval(() => {
        if (!this.activeGuide) {
          void this.resolveAndLoadActiveChampion()
        }
      }, 2500)
    }

    this.emitStatus()
  }

  public async forceScanNow(
    overrideChampionId?: number | null,
    overrideMode?: AugmentAdvisorMode
  ): Promise<OverlayWatcherStatus> {
    if (!this.ocrWatcher.isRunning()) {
      await this.start(overrideChampionId, overrideMode)
    } else if (overrideChampionId) {
      await this.loadChampionGuide(overrideChampionId, overrideMode ?? this.activeMode)
    } else if (!this.activeGuide) {
      await this.resolveAndLoadActiveChampion()
    }

    this.lastBadgesSignature = ''
    this.ocrWatcher.forceScan()
    return this.getStatus()
  }

  public stop(): void {
    if (this.champPollTimer) {
      clearInterval(this.champPollTimer)
      this.champPollTimer = null
    }
    this.ocrWatcher.stop()
    this.overlay.hide()
    this.activeGuide = null
    this.emptyStreak = 0
    this.detectedCount = 0
    this.lastBadgesSignature = ''
    this.emitStatus()
  }

  private async resolveAndLoadActiveChampion(): Promise<void> {
    const metadata = this.metadataManager.getBundle()
    const detected = await detectActiveChampion(this.connector, metadata, this.getTrackedPuuid())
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

  private handleOcrFrame(frame: WorkerFrameEvent): void {
    // Game window is minimized, closed, or covered by HexLens / another window:
    // immediately hide overlay so badges never float over HexLens or other apps.
    if (frame.inactive) {
      this.emptyStreak = 0
      if (this.lastBadgesSignature !== '' || this.detectedCount > 0) {
        this.lastBadgesSignature = ''
        this.detectedCount = 0
        this.overlay.hide(`inactive:${frame.inactiveReason ?? 'unknown'}`)
        this.emitStatus()
      }
      return
    }

    // Transient pure-black DirectX capture frame: ignore briefly instead of flickering badges
    if (frame.blackFrame) {
      if (frame.gameRect) {
        this.overlay.syncBounds(frame.gameRect)
      }
      return
    }

    this.lastScanMs = frame.ms
    if (!this.activeGuide || this.activeGuide.augments.length === 0) return

    const badges = matchChunksToCardBadges(frame.chunks, this.activeGuide.augments)

    if (badges.length >= 2) {
      this.emptyStreak = 0
      this.detectedCount = badges.length

      const rectSig = frame.gameRect
        ? `${frame.gameRect.x},${frame.gameRect.y},${frame.gameRect.w},${frame.gameRect.h}`
        : ''
      // Build lightweight signature to avoid redundant IPC paints when cards haven't moved/changed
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
          frame.gameRect
        )
        this.emitStatus()
      }
      return
    }

    // Wait 4 consecutive empty frames (~800ms) before hiding so hover glow / reroll animations don't flicker
    this.emptyStreak += 1
    if (this.emptyStreak >= 4 && this.lastBadgesSignature !== '') {
      appendOverlayDebugLog(
        `OCR_EMPTY_STREAK chunks=${frame.chunks.length} matched=${badges.length} sample="${frame.chunks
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
