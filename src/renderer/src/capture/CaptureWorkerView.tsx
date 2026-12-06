import React, { useEffect } from 'react'

interface CaptureStartConfig {
  sourceId: string
  sourceKind: 'wgc-window' | 'dxgi-screen'
  subRectNorm: { x: number; y: number; w: number; h: number }
  bandRel: { x: number; y: number; w: number; h: number }
  intervalMs: number
}

export const CaptureWorkerView: React.FC = () => {
  useEffect(() => {
    let stream: MediaStream | null = null
    let video: HTMLVideoElement | null = null
    let canvas: HTMLCanvasElement | null = null
    let ctx: CanvasRenderingContext2D | null = null
    let timer: number | null = null
    let activeConfig: CaptureStartConfig | null = null
    let paused = false
    let forceNext = false
    let lastFp = ''
    let ticksSinceEmit = 0
    let blankStreak = 0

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

      const sx = Math.max(0, Math.round(baseX + baseW * activeConfig.bandRel.x))
      const sy = Math.max(0, Math.round(baseY + baseH * activeConfig.bandRel.y))
      const sw = Math.max(64, Math.min(vw - sx, Math.round(baseW * activeConfig.bandRel.w)))
      const sh = Math.max(48, Math.min(vh - sy, Math.round(baseH * activeConfig.bandRel.h)))

      // Keep width <= 1400px so RapidOCR runs in ~50-80ms while preserving crisp Chinese glyphs
      const scale = sw > 1400 ? 1400 / sw : 1
      const dw = Math.max(64, Math.round(sw * scale))
      const dh = Math.max(48, Math.round(sh * scale))

      if (!canvas || !ctx) {
        canvas = document.createElement('canvas')
        ctx = canvas.getContext('2d', { willReadFrequently: true })
      }
      if (!ctx) return

      if (canvas.width !== dw || canvas.height !== dh) {
        canvas.width = dw
        canvas.height = dh
      }

      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh)
      const imgData = ctx.getImageData(0, 0, dw, dh).data

      let maxCh = 0
      let minCh = 255
      const chars: string[] = []
      for (let gy = 1; gy <= 6; gy++) {
        const py = Math.min(dh - 1, Math.floor((dh * gy) / 7))
        for (let gx = 1; gx <= 10; gx++) {
          const px = Math.min(dw - 1, Math.floor((dw * gx) / 11))
          const idx = (py * dw + px) * 4
          const r = imgData[idx]
          const g = imgData[idx + 1]
          const b = imgData[idx + 2]
          if (r > maxCh) maxCh = r
          if (g > maxCh) maxCh = g
          if (b > maxCh) maxCh = b
          if (r < minCh) minCh = r
          if (g < minCh) minCh = g
          if (b < minCh) minCh = b
          chars.push(String.fromCharCode(48 + (r >> 5)))
          chars.push(String.fromCharCode(48 + (g >> 5)))
          chars.push(String.fromCharCode(48 + (b >> 5)))
        }
      }

      if (maxCh <= 14 || maxCh - minCh <= 6) {
        blankStreak += 1
        if (blankStreak === 12) {
          window.hexlens.capture.sendStatus({
            kind: 'blank',
            sourceKind: activeConfig.sourceKind,
            detail: `maxCh=${maxCh} minCh=${minCh}`
          })
        }
        return
      }
      blankStreak = 0

      const fp = chars.join('')
      ticksSinceEmit += 1

      if (forceNext || fp !== lastFp || ticksSinceEmit >= 10) {
        forceNext = false
        lastFp = fp
        ticksSinceEmit = 0
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
        const captureMs = Math.round(performance.now() - t0)
        window.hexlens.capture.sendFrame({
          base64,
          width: dw,
          height: dh,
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
      forceNext = true

      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: cfg.sourceId,
              maxWidth: 1920,
              maxHeight: 1080,
              maxFrameRate: 8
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

        timer = window.setInterval(sampleTick, Math.max(100, cfg.intervalMs || 160))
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
        forceNext = true
        lastFp = ''
      }
    })
    const offForce = window.hexlens.capture.onForce(() => {
      forceNext = true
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
