import React, { useEffect } from 'react'

interface BandRect {
  x: number
  y: number
  w: number
  h: number
}

interface CaptureStartConfig {
  sourceId: string
  sourceKind: 'wgc-window' | 'dxgi-screen'
  subRectNorm: BandRect
  fastBand: BandRect
  wideBand: BandRect
  intervalMs: number
}

export const CaptureWorkerView: React.FC = () => {
  useEffect(() => {
    let stream: MediaStream | null = null
    let video: HTMLVideoElement | null = null
    let probeCanvas: HTMLCanvasElement | null = null
    let probeCtx: CanvasRenderingContext2D | null = null
    let cropCanvas: HTMLCanvasElement | null = null
    let cropCtx: CanvasRenderingContext2D | null = null
    let timer: number | null = null
    let activeConfig: CaptureStartConfig | null = null
    let paused = false
    let forceNext = false
    let forceWide = false
    let lastFp = ''
    let ticksSinceEmit = 0
    let blankStreak = 0
    let wasCardsPresent = false
    let noCardTicks = 0

    const stopStream = (): void => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
      if (stream) {
        for (const t of stream.getTracks()) {
          t.stop()
        }
        stream = null
      }
      if (video) {
        video.srcObject = null
        video = null
      }
      activeConfig = null
      lastFp = ''
      ticksSinceEmit = 0
      blankStreak = 0
      wasCardsPresent = false
      noCardTicks = 0
    }

    /**
     * Ultra-fast (<0.3ms) visual pre-filter on a tiny 160x44 canvas covering the
     * central card interior band (y=42%..60%, x=10%..90%).
     * Hextech augment cards (Silver/Gold/Prismatic, 3 or 4 cards) consistently exhibit
     * >= 40-75% uniform dark low-chroma card panels + bright white text/borders,
     * while normal Howling Abyss / Arena combat sits well below 15%.
     */
    const probeCardPanels = (
      vid: HTMLVideoElement,
      baseX: number,
      baseY: number,
      baseW: number,
      baseH: number
    ): { isBlank: boolean; cardsLikely: boolean; darkRatio: number; maxCh: number } => {
      if (!probeCanvas || !probeCtx) {
        probeCanvas = document.createElement('canvas')
        probeCanvas.width = 160
        probeCanvas.height = 44
        probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true })
      }
      if (!probeCtx) return { isBlank: true, cardsLikely: false, darkRatio: 0, maxCh: 0 }

      const px = Math.max(0, Math.round(baseX + baseW * 0.1))
      const py = Math.max(0, Math.round(baseY + baseH * 0.42))
      const pw = Math.max(32, Math.min(vid.videoWidth - px, Math.round(baseW * 0.8)))
      const ph = Math.max(16, Math.min(vid.videoHeight - py, Math.round(baseH * 0.18)))

      probeCtx.drawImage(vid, px, py, pw, ph, 0, 0, 160, 44)
      const data = probeCtx.getImageData(0, 0, 160, 44).data

      let darkLowChroma = 0
      let brightPixels = 0
      let samples = 0
      let maxCh = 0
      let minCh = 255

      // Sample 4 rows x 20 cols = 80 points (<0.05ms)
      for (let gy = 0; gy < 4; gy++) {
        const y = 5 + gy * 11
        for (let gx = 0; gx < 20; gx++) {
          const x = 4 + gx * 8
          const idx = (y * 160 + x) * 4
          const r = data[idx]
          const g = data[idx + 1]
          const b = data[idx + 2]
          const mx = r > g ? (r > b ? r : b) : g > b ? g : b
          const mn = r < g ? (r < b ? r : b) : g < b ? g : b

          if (mx > maxCh) maxCh = mx
          if (mn < minCh) minCh = mn
          samples++

          if (mx <= 78 && mx - mn <= 32) {
            darkLowChroma++
          } else if (mx >= 160) {
            brightPixels++
          }
        }
      }

      const isBlank = maxCh <= 14 || maxCh - minCh <= 6
      const darkRatio = samples > 0 ? darkLowChroma / samples : 0
      // Hysteresis: enter at >= 24% dark card panels, exit below 19% to prevent reroll flicker
      const threshold = wasCardsPresent ? 0.19 : 0.24
      const cardsLikely = !isBlank && darkRatio >= threshold && brightPixels >= 2

      return { isBlank, cardsLikely, darkRatio, maxCh }
    }

    const sampleTick = (): void => {
      if (paused || !video || !activeConfig) return
      if (video.readyState < 2 || video.videoWidth < 120 || video.videoHeight < 80) return

      const t0 = performance.now()
      const vw = video.videoWidth
      const vh = video.videoHeight

      const baseX = activeConfig.subRectNorm.x * vw
      const baseY = activeConfig.subRectNorm.y * vh
      const baseW = activeConfig.subRectNorm.w * vw
      const baseH = activeConfig.subRectNorm.h * vh

      const probe = probeCardPanels(video, baseX, baseY, baseW, baseH)

      if (probe.isBlank) {
        blankStreak += 1
        if (blankStreak === 20) {
          window.hexlens.capture.sendStatus({
            kind: 'blank',
            sourceKind: activeConfig.sourceKind,
            detail: `maxCh=${probe.maxCh}`
          })
        }
        return
      }
      blankStreak = 0

      // Gate: During normal combat (no dark augment cards on screen), skip JPEG + IPC + RapidOCR completely!
      if (!probe.cardsLikely && !forceNext) {
        if (wasCardsPresent) {
          noCardTicks += 1
          // Cards vanished (user picked an augment) -> notify Main to hide badges in ~120ms
          if (noCardTicks >= 3) {
            wasCardsPresent = false
            noCardTicks = 0
            lastFp = ''
            ticksSinceEmit = 0
            window.hexlens.capture.sendStatus({
              kind: 'cards-gone',
              sourceKind: activeConfig.sourceKind
            })
          }
        }
        return
      }

      noCardTicks = 0
      const justAppeared = !wasCardsPresent
      wasCardsPresent = true

      const bandMode: 'fast' | 'wide' = forceWide ? 'wide' : 'fast'
      const bandRel = bandMode === 'wide' ? activeConfig.wideBand : activeConfig.fastBand
      const maxWidth = bandMode === 'wide' ? 1280 : 960

      const sx = Math.max(0, Math.round(baseX + baseW * bandRel.x))
      const sy = Math.max(0, Math.round(baseY + baseH * bandRel.y))
      const sw = Math.max(64, Math.min(vw - sx, Math.round(baseW * bandRel.w)))
      const sh = Math.max(40, Math.min(vh - sy, Math.round(baseH * bandRel.h)))

      const scale = sw > maxWidth ? maxWidth / sw : 1
      const dw = Math.max(64, Math.round(sw * scale))
      const dh = Math.max(40, Math.round(sh * scale))

      if (!cropCanvas || !cropCtx) {
        cropCanvas = document.createElement('canvas')
        cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true })
      }
      if (!cropCtx) return

      if (cropCanvas.width !== dw || cropCanvas.height !== dh) {
        cropCanvas.width = dw
        cropCanvas.height = dh
      }

      cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh)
      const imgData = cropCtx.getImageData(0, 0, dw, dh).data

      let maxCh = 0
      const chars: string[] = []
      // 4x15 grid focused across the card title row to catch any single-card reroll immediately
      for (let gy = 1; gy <= 4; gy++) {
        const py = Math.min(dh - 1, Math.floor((dh * gy) / 5))
        for (let gx = 1; gx <= 15; gx++) {
          const px = Math.min(dw - 1, Math.floor((dw * gx) / 16))
          const idx = (py * dw + px) * 4
          const r = imgData[idx]
          const g = imgData[idx + 1]
          const b = imgData[idx + 2]
          if (r > maxCh) maxCh = r
          if (g > maxCh) maxCh = g
          if (b > maxCh) maxCh = b
          chars.push(String.fromCharCode(48 + (r >> 5)))
          chars.push(String.fromCharCode(48 + (g >> 5)))
          chars.push(String.fromCharCode(48 + (b >> 5)))
        }
      }

      const fp = `${bandMode}:${chars.join('')}`
      ticksSinceEmit += 1

      if (forceNext || justAppeared || fp !== lastFp || ticksSinceEmit >= 25) {
        forceNext = false
        forceWide = false
        lastFp = fp
        ticksSinceEmit = 0
        const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.86)
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
        const captureMs = Math.round(performance.now() - t0)
        window.hexlens.capture.sendFrame({
          base64,
          width: dw,
          height: dh,
          bandRel,
          bandMode,
          fp,
          maxCh,
          captureMs,
          sourceKind: activeConfig.sourceKind
        })
      }
    }

    const startStream = async (cfg: CaptureStartConfig): Promise<void> => {
      stopStream()
      activeConfig = cfg
      paused = false

      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: cfg.sourceId,
              maxWidth: 1920,
              maxHeight: 1080,
              maxFrameRate: 25
            }
          } as unknown as MediaTrackConstraints
        })

        stream = mediaStream
        const track = mediaStream.getVideoTracks()[0]
        if (track) {
          track.onended = () => {
            window.hexlens.capture.sendStatus({
              kind: 'ended',
              sourceKind: cfg.sourceKind,
              detail: 'video_track_ended'
            })
          }
        }

        const vid = document.createElement('video')
        vid.muted = true
        vid.playsInline = true
        vid.srcObject = mediaStream
        await vid.play()
        video = vid

        window.hexlens.capture.sendStatus({
          kind: 'started',
          sourceKind: cfg.sourceKind,
          detail: `video=${vid.videoWidth}x${vid.videoHeight}`
        })

        timer = window.setInterval(sampleTick, Math.max(33, cfg.intervalMs || 40))
      } catch (err) {
        window.hexlens.capture.sendStatus({
          kind: 'error',
          sourceKind: cfg.sourceKind,
          detail: err instanceof Error ? err.message : String(err)
        })
      }
    }

    const offStart = window.hexlens.capture.onStart((cfg) => {
      void startStream(cfg)
    })
    const offStop = window.hexlens.capture.onStop(() => {
      stopStream()
    })
    const offPause = window.hexlens.capture.onPause((isPaused) => {
      paused = isPaused
      if (!isPaused) {
        lastFp = ''
        wasCardsPresent = false
        noCardTicks = 0
      }
    })
    const offForce = window.hexlens.capture.onForce((wide) => {
      forceNext = true
      forceWide = Boolean(wide)
      lastFp = ''
    })

    return () => {
      offStart()
      offStop()
      offPause()
      offForce()
      stopStream()
    }
  }, [])

  return null
}
