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
import { RAPID_CARD_BAND, RapidOcrEngine } from './rapidOcrEngine'
import { PersistentStreamCapturer, type StreamFrameEvent } from './streamCapturer'
import {
  appendOverlayDebugLog,
  matchChunksToCardBadges,
  PersistentOcrWorker,
  type GameScreenRect,
  type OcrChunk,
  type WorkerStateEvent
} from './screenOcr'

export class LiveAugmentOverlayController extends EventEmitter {
  private winStateWorker = new PersistentOcrWorker()
  private streamCapturer = new PersistentStreamCapturer()
  private rapidOcr = new RapidOcrEngine()

  private champPollTimer: NodeJS.Timeout | null = null
  private liveDetectHeartbeat: NodeJS.Timeout | null = null
  private activeGuide: ChampionAugmentGuide | null = null
  private activeMode: AugmentAdvisorMode = 'hex-aram'

  private gameActive = false
  private currentGameRect: GameScreenRect | null = null
  private ocrInFlight = false
  private queuedFrame: StreamFrameEvent | null = null
  private zeroChunkStreak = 0
  private fastMissStreak = 0
  private loggedFirstFrame = false

  private lastSkippedModeKey = ''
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

    this.winStateWorker.on('state', (evt: WorkerStateEvent) => {
      this.handleGameState(evt)
    })

    this.winStateWorker.on('stopped', () => {
      this.gameActive = false
      this.streamCapturer.pause()
      this.overlay.hide('worker_stopped')
      this.detectedCount = 0
      this.emitStatus()
    })

    this.streamCapturer.on('frame', (frame: StreamFrameEvent) => {
      this.handleStreamFrame(frame)
    })

    this.streamCapturer.on('cards-gone', () => {
      this.queuedFrame = null
      this.emptyStreak = 0
      this.fastMissStreak = 0
      if (this.lastBadgesSignature !== '' || this.detectedCount > 0) {
        this.lastBadgesSignature = ''
        this.detectedCount = 0
        this.overlay.hide('cards_gone')
        this.emitStatus()
      }
    })

    // Safety heartbeat: detect active game via Riot Live Client Data API (127.0.0.1:2999)
    // even if LCU misses a phase transition or HexLens is launched mid-game
    this.liveDetectHeartbeat = setInterval(() => {
      if (!this.enabled || this.winStateWorker.isRunning()) return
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
      if (!detected.isAugmentMode) {
        const key = `${detected.rawGameMode}:${detected.queueId}`
        if (this.lastSkippedModeKey !== key) {
          this.lastSkippedModeKey = key
          appendOverlayDebugLog(
            `SKIP_NON_AUGMENT_MODE mode=${detected.rawGameMode || 'unknown'} queue=${detected.queueId}`
          )
        }
        return
      }
      this.lastSkippedModeKey = ''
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
        void this.startIfAugmentMode()
      }
    }
    this.emitStatus()
  }

  public getStatus(): OverlayWatcherStatus {
    return {
      running: this.winStateWorker.isRunning(),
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
      void this.startIfAugmentMode()
    } else {
      this.lastSkippedModeKey = ''
      this.stop()
    }
  }

  /**
   * Auto-start path triggered by gameflow phase transitions:
   * Only spawns GPU capture stream & RapidOCR for Hextech ARAM (KIWI/2400) or Arena (CHERRY/1700),
   * keeping background CPU/RAM at zero during Ranked, Normal, and regular ARAM matches.
   */
  private async startIfAugmentMode(): Promise<void> {
    const detected = await detectActiveChampion(
      this.connector,
      this.metadataManager.getBundle(),
      this.getTrackedPuuid()
    )
    if (detected.source === 'none') {
      // Loading screen may not have exposed mode yet; 4.5s liveDetectHeartbeat will pick it up once loaded
      return
    }
    if (!detected.isAugmentMode) {
      const key = `${detected.rawGameMode}:${detected.queueId}`
      if (this.lastSkippedModeKey !== key) {
        this.lastSkippedModeKey = key
        appendOverlayDebugLog(
          `SKIP_NON_AUGMENT_MODE mode=${detected.rawGameMode || 'unknown'} queue=${detected.queueId}`
        )
      }
      this.stop()
      return
    }
    this.lastSkippedModeKey = ''
    await this.start(detected.championId, detected.mode)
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

    // Warm up resident RapidOCR PP-OCRv4 C++ ONNX process & hidden overlay window in parallel
    // so the very first card popup renders with zero cold-start delay
    void this.rapidOcr.start()
    this.overlay.prewarm()

    if (!this.winStateWorker.isRunning()) {
      this.winStateWorker.start()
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
    if (!this.winStateWorker.isRunning()) {
      await this.start(overrideChampionId, overrideMode)
    } else if (overrideChampionId) {
      await this.loadChampionGuide(overrideChampionId, overrideMode ?? this.activeMode)
    } else if (!this.activeGuide) {
      await this.resolveAndLoadActiveChampion()
    }

    this.lastBadgesSignature = ''
    this.streamCapturer.forceFrame()
    return this.getStatus()
  }

  public stop(): void {
    if (this.champPollTimer) {
      clearInterval(this.champPollTimer)
      this.champPollTimer = null
    }
    this.streamCapturer.stop()
    this.winStateWorker.stop()
    this.rapidOcr.stop()
    this.overlay.hide('controller_stop')
    this.activeGuide = null
    this.gameActive = false
    this.currentGameRect = null
    this.ocrInFlight = false
    this.queuedFrame = null
    this.loggedFirstFrame = false
    this.emptyStreak = 0
    this.zeroChunkStreak = 0
    this.fastMissStreak = 0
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
      this.queuedFrame = null
      this.emptyStreak = 0
      this.streamCapturer.pause()
      if (this.lastBadgesSignature !== '' || this.detectedCount > 0) {
        this.lastBadgesSignature = ''
        this.detectedCount = 0
        this.overlay.hide(`inactive:${evt.inactiveReason ?? 'unknown'}`)
        this.emitStatus()
      }
      return
    }

    const prevRect = this.currentGameRect
    const rectChanged =
      !prevRect ||
      !evt.gameRect ||
      prevRect.x !== evt.gameRect.x ||
      prevRect.y !== evt.gameRect.y ||
      prevRect.w !== evt.gameRect.w ||
      prevRect.h !== evt.gameRect.h

    this.gameActive = true
    if (evt.gameRect) {
      this.currentGameRect = evt.gameRect
      void this.streamCapturer.ensureStream(evt.gameRect, rectChanged && prevRect !== null)
    }
  }

  private handleStreamFrame(frame: StreamFrameEvent): void {
    if (!this.enabled || !this.gameActive) return
    if (!this.activeGuide || this.activeGuide.augments.length === 0) return

    if (this.ocrInFlight) {
      // Always keep only the freshest frame while RapidOCR finishes the current one
      this.queuedFrame = frame
      return
    }

    void this.processFrame(frame)
  }

  private async processFrame(frame: StreamFrameEvent): Promise<void> {
    this.ocrInFlight = true
    try {
      const { ms, chunks } = await this.rapidOcr.recognizeBase64(
        frame.base64,
        frame.width,
        frame.height,
        frame.bandRel ?? RAPID_CARD_BAND
      )

      if (!this.loggedFirstFrame) {
        this.loggedFirstFrame = true
        appendOverlayDebugLog(
          `FIRST_RAPIDOCR src=${frame.sourceKind} band=${frame.bandMode} size=${frame.width}x${frame.height} captureMs=${frame.captureMs} ocrMs=${ms} chunks=${chunks.length}`
        )
      }

      if (this.gameActive) {
        this.applyOcrChunks(ms + frame.captureMs, ms, frame.sourceKind, frame.bandMode, chunks)
      }
    } catch (err) {
      appendOverlayDebugLog(
        `RAPIDOCR_ERR ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      this.ocrInFlight = false
      if (this.queuedFrame && this.gameActive) {
        const next = this.queuedFrame
        this.queuedFrame = null
        void this.processFrame(next)
      }
    }
  }

  private applyOcrChunks(
    totalMs: number,
    ocrMs: number,
    sourceKind: string,
    bandMode: 'fast' | 'wide',
    chunks: OcrChunk[]
  ): void {
    this.lastScanMs = totalMs
    if (!this.activeGuide || this.activeGuide.augments.length === 0) return

    if (chunks.length === 0) {
      this.zeroChunkStreak += 1
      if (this.zeroChunkStreak === 3 && this.lastBadgesSignature !== '') {
        appendOverlayDebugLog(`STREAM_FAILOVER (3 zero-chunk frames on ${sourceKind})`)
        this.streamCapturer.flipSource()
      }
    } else {
      this.zeroChunkStreak = 0
    }

    const badges = matchChunksToCardBadges(chunks, this.activeGuide.augments)

    if (badges.length >= 2) {
      this.emptyStreak = 0
      this.fastMissStreak = 0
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

    // If fast title strip missed while dark card panels were detected, immediately trigger 1 wide-band
    // scan so Stage-2 Description Fusion can recover unusual layouts or clipped titles
    if (bandMode === 'fast') {
      this.fastMissStreak += 1
      if (this.fastMissStreak === 2) {
        this.streamCapturer.forceFrame(true)
      }
    }

    // Wait 4 consecutive empty frames before hiding so reroll flip animations never flicker
    this.emptyStreak += 1
    if (this.emptyStreak >= 4 && this.lastBadgesSignature !== '') {
      appendOverlayDebugLog(
        `OCR_EMPTY_STREAK src=${sourceKind} band=${bandMode} ocrMs=${ocrMs} chunks=${chunks.length} matched=${badges.length} sample="${chunks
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
