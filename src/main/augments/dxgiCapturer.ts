import { desktopCapturer, screen, type NativeImage } from 'electron'
import type { GameScreenRect } from './screenOcr'

export type CaptureSourceKind = 'dxgi-screen' | 'wgc-window'

export interface CapturedCardFrame {
  pngBuffer: Buffer
  fingerprint: string
  maxCh: number
  isBlank: boolean
  sourceKind: CaptureSourceKind
  cropW: number
  cropH: number
  captureMs: number
}

// Central card band covering both 3-card and 4-card (城邦) Hextech Augment layouts
export const CARD_BAND_REL = {
  x: 0.04,
  y: 0.14,
  w: 0.92,
  h: 0.68
} as const

function analyzeNativeImage(img: NativeImage): {
  fingerprint: string
  maxCh: number
  isBlank: boolean
  width: number
  height: number
} {
  const { width, height } = img.getSize()
  if (width < 64 || height < 64) {
    return { fingerprint: '', maxCh: 0, isBlank: true, width, height }
  }

  const buf = img.toBitmap()
  if (buf.length < width * height * 4) {
    return { fingerprint: '', maxCh: 0, isBlank: true, width, height }
  }

  let maxCh = 0
  let minCh = 255
  const chars: string[] = []

  for (let gy = 1; gy <= 6; gy++) {
    const py = Math.min(height - 1, Math.floor((height * gy) / 7))
    for (let gx = 1; gx <= 10; gx++) {
      const px = Math.min(width - 1, Math.floor((width * gx) / 11))
      const idx = (py * width + px) * 4
      // Electron NativeImage.toBitmap() on Windows is BGRA
      const b = buf[idx]
      const g = buf[idx + 1]
      const r = buf[idx + 2]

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

  const isBlank = maxCh <= 14 || maxCh - minCh <= 6
  return {
    fingerprint: chars.join(''),
    maxCh,
    isBlank,
    width,
    height
  }
}

function cropCardBandFromImage(
  img: NativeImage,
  subRectNorm?: { x: number; y: number; w: number; h: number }
): NativeImage | null {
  const { width, height } = img.getSize()
  if (width < 120 || height < 80) return null

  const baseX = subRectNorm ? subRectNorm.x * width : 0
  const baseY = subRectNorm ? subRectNorm.y * height : 0
  const baseW = subRectNorm ? subRectNorm.w * width : width
  const baseH = subRectNorm ? subRectNorm.h * height : height

  const cropX = Math.max(0, Math.min(width - 2, Math.round(baseX + baseW * CARD_BAND_REL.x)))
  const cropY = Math.max(0, Math.min(height - 2, Math.round(baseY + baseH * CARD_BAND_REL.y)))
  const cropW = Math.max(
    1,
    Math.min(width - cropX, Math.round(baseW * CARD_BAND_REL.w))
  )
  const cropH = Math.max(
    1,
    Math.min(height - cropY, Math.round(baseH * CARD_BAND_REL.h))
  )

  if (cropW < 64 || cropH < 64) return null
  return img.crop({ x: cropX, y: cropY, width: cropW, height: cropH })
}

async function tryCaptureDxgiScreen(gameRect: GameScreenRect): Promise<CapturedCardFrame | null> {
  const started = Date.now()
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1920, height: 1080 },
    fetchWindowIcons: false
  })
  if (sources.length === 0) return null

  const dipGameRect = screen.screenToDipRect(null, {
    x: Math.round(gameRect.x),
    y: Math.round(gameRect.y),
    width: Math.round(gameRect.w),
    height: Math.round(gameRect.h)
  })
  const display = screen.getDisplayMatching(dipGameRect)
  const source =
    sources.find((s) => s.display_id && s.display_id === String(display.id)) ?? sources[0]

  const normX = Math.max(0, Math.min(1, (dipGameRect.x - display.bounds.x) / display.bounds.width))
  const normY = Math.max(0, Math.min(1, (dipGameRect.y - display.bounds.y) / display.bounds.height))
  const normW = Math.max(0.1, Math.min(1 - normX, dipGameRect.width / display.bounds.width))
  const normH = Math.max(0.1, Math.min(1 - normY, dipGameRect.height / display.bounds.height))

  const cropped = cropCardBandFromImage(source.thumbnail, {
    x: normX,
    y: normY,
    w: normW,
    h: normH
  })
  if (!cropped) return null

  const info = analyzeNativeImage(cropped)
  if (info.isBlank) {
    return {
      pngBuffer: Buffer.alloc(0),
      fingerprint: info.fingerprint,
      maxCh: info.maxCh,
      isBlank: true,
      sourceKind: 'dxgi-screen',
      cropW: info.width,
      cropH: info.height,
      captureMs: Date.now() - started
    }
  }

  return {
    pngBuffer: cropped.toPNG(),
    fingerprint: info.fingerprint,
    maxCh: info.maxCh,
    isBlank: false,
    sourceKind: 'dxgi-screen',
    cropW: info.width,
    cropH: info.height,
    captureMs: Date.now() - started
  }
}

async function tryCaptureWgcWindow(): Promise<CapturedCardFrame | null> {
  const started = Date.now()
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 1920, height: 1080 },
    fetchWindowIcons: false
  })
  const lolSource = sources.find((s) => {
    const lower = s.name.trim().toLowerCase()
    return (
      lower === 'league of legends (tm) client' ||
      lower.includes('league of legends (tm)') ||
      (lower.includes('league of legends') && !lower.includes('hexlens'))
    )
  })
  if (!lolSource) return null

  const cropped = cropCardBandFromImage(lolSource.thumbnail)
  if (!cropped) return null

  const info = analyzeNativeImage(cropped)
  if (info.isBlank) {
    return {
      pngBuffer: Buffer.alloc(0),
      fingerprint: info.fingerprint,
      maxCh: info.maxCh,
      isBlank: true,
      sourceKind: 'wgc-window',
      cropW: info.width,
      cropH: info.height,
      captureMs: Date.now() - started
    }
  }

  return {
    pngBuffer: cropped.toPNG(),
    fingerprint: info.fingerprint,
    maxCh: info.maxCh,
    isBlank: false,
    sourceKind: 'wgc-window',
    cropW: info.width,
    cropH: info.height,
    captureMs: Date.now() - started
  }
}

/**
 * Captures ONLY the League of Legends card region via Chromium's native GPU capture
 * (Windows Graphics Capture / DXGI Desktop Duplication) — completely bypassing GDI
 * CopyFromScreen which reads desktop wallpaper behind Windows 11 DX11 MPO games.
 */
export async function captureGameCardBand(
  gameRect: GameScreenRect,
  preferWindow = true
): Promise<CapturedCardFrame | null> {
  try {
    if (preferWindow) {
      const winFrame = await tryCaptureWgcWindow()
      if (winFrame && !winFrame.isBlank) return winFrame
      const scrFrame = await tryCaptureDxgiScreen(gameRect)
      if (scrFrame && !scrFrame.isBlank) return scrFrame
      return winFrame ?? scrFrame
    } else {
      const scrFrame = await tryCaptureDxgiScreen(gameRect)
      if (scrFrame && !scrFrame.isBlank) return scrFrame
      const winFrame = await tryCaptureWgcWindow()
      if (winFrame && !winFrame.isBlank) return winFrame
      return scrFrame ?? winFrame
    }
  } catch {
    return null
  }
}
