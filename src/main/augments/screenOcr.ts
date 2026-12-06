import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import { desktopCapturer, screen } from 'electron'
import type { ChampionAugmentRating, DetectedAugmentSlot } from '@shared/types'
import { matchAugmentRatingFromLines } from './advisor'

const execFileAsync = promisify(execFile)

interface OcrSlotLine {
  slot: 'left' | 'center' | 'right'
  text: string
  yRatio: number
}

const OCR_POWERSHELL_SCRIPT = `
param([string]$ImagePath)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]

function AwaitOp($winRtOp, $resultType) {
  $method = $asTaskGeneric.MakeGenericMethod($resultType)
  $task = $method.Invoke($null, @($winRtOp))
  $task.Wait()
  return $task.Result
}

$fs = [System.IO.File]::OpenRead($ImagePath)
try {
  $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
  $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

  $engine = $null
  try {
    $lang = [Windows.Globalization.Language]::new('zh-Hans-CN')
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
  } catch {}
  if ($null -eq $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  }
  if ($null -eq $engine) {
    Write-Output '[]'
    exit 0
  }

  $ocrResult = AwaitOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $w = [double][Math]::Max(1, $bitmap.PixelWidth)
  $h = [double][Math]::Max(1, $bitmap.PixelHeight)

  $out = @()
  foreach ($line in $ocrResult.Lines) {
    $buckets = @{ left = @(); center = @(); right = @() }
    $minY = 99999.0
    foreach ($word in $line.Words) {
      $cx = ($word.BoundingRect.X + $word.BoundingRect.Width / 2.0) / $w
      if ($word.BoundingRect.Y -lt $minY) { $minY = $word.BoundingRect.Y }
      if ($cx -lt 0.34) { $buckets.left += $word.Text }
      elseif ($cx -le 0.66) { $buckets.center += $word.Text }
      else { $buckets.right += $word.Text }
    }
    foreach ($k in @('left', 'center', 'right')) {
      if ($buckets[$k].Count -gt 0) {
        $out += [PSCustomObject]@{
          slot = $k
          text = ($buckets[$k] -join '')
          yRatio = [Math]::Round($minY / $h, 4)
        }
      }
    }
  }

  $stream.Dispose()
  ConvertTo-Json -InputObject @($out) -Compress
} finally {
  $fs.Dispose()
}
`

let cachedScriptPath: string | null = null

function ensureOcrScript(): string {
  if (cachedScriptPath && fs.existsSync(cachedScriptPath)) {
    return cachedScriptPath
  }
  const dir = path.join(os.tmpdir(), 'HexLens-OCR')
  fs.mkdirSync(dir, { recursive: true })
  const scriptFile = path.join(dir, 'win-ocr-v2.ps1')
  fs.writeFileSync(scriptFile, OCR_POWERSHELL_SCRIPT, 'utf-8')
  cachedScriptPath = scriptFile
  return scriptFile
}

export async function runWindowsOcr(imagePath: string): Promise<OcrSlotLine[]> {
  if (process.platform !== 'win32') return []
  const scriptFile = ensureOcrScript()
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptFile, imagePath],
    { timeout: 6500, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }
  )

  const trimmed = stdout.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as OcrSlotLine | OcrSlotLine[]
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

export async function scanScreenAugmentCards(
  ratings: ChampionAugmentRating[]
): Promise<{ slots: DetectedAugmentSlot[]; rawLines: string[] }> {
  const primary = screen.getPrimaryDisplay()
  const targetWidth = Math.min(1920, Math.round(primary.size.width * primary.scaleFactor))
  const targetHeight = Math.min(1080, Math.round(primary.size.height * primary.scaleFactor))

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: targetWidth, height: targetHeight }
  })

  const screenSource =
    sources.find((s) => s.display_id === String(primary.id)) ?? sources[0]

  if (!screenSource || screenSource.thumbnail.isEmpty()) {
    throw new Error('无法截取当前屏幕画面（若游戏为独占全屏，请改为无边框窗口模式）')
  }

  const fullImg = screenSource.thumbnail
  const imgSize = fullImg.getSize()

  // Crop the central band where LoL renders the 3 Hextech augment cards
  const cropRect = {
    x: Math.round(imgSize.width * 0.1),
    y: Math.round(imgSize.height * 0.16),
    width: Math.round(imgSize.width * 0.8),
    height: Math.round(imgSize.height * 0.64)
  }
  const cropped = fullImg.crop(cropRect)

  const tempDir = path.join(os.tmpdir(), 'HexLens-OCR')
  fs.mkdirSync(tempDir, { recursive: true })
  const imgPath = path.join(tempDir, `frame-${Date.now()}.png`)

  try {
    fs.writeFileSync(imgPath, cropped.toPNG())
    const boxes = await runWindowsOcr(imgPath)

    const leftLines: string[] = []
    const centerLines: string[] = []
    const rightLines: string[] = []

    for (const box of boxes) {
      const clean = box.text?.trim()
      if (!clean) continue
      if (box.slot === 'left') leftLines.push(clean)
      else if (box.slot === 'center') centerLines.push(clean)
      else rightLines.push(clean)
    }

    const leftMatch = matchAugmentRatingFromLines(leftLines, ratings)
    const centerMatch = matchAugmentRatingFromLines(centerLines, ratings)
    const rightMatch = matchAugmentRatingFromLines(rightLines, ratings)

    const slots: DetectedAugmentSlot[] = [
      {
        slot: 'left',
        slotLabel: '左侧海克斯',
        rawText: leftMatch.matchedLine || leftLines.slice(0, 2).join(' '),
        confidence: leftMatch.confidence,
        rating: leftMatch.rating,
        isBest: false
      },
      {
        slot: 'center',
        slotLabel: '中间海克斯',
        rawText: centerMatch.matchedLine || centerLines.slice(0, 2).join(' '),
        confidence: centerMatch.confidence,
        rating: centerMatch.rating,
        isBest: false
      },
      {
        slot: 'right',
        slotLabel: '右侧海克斯',
        rawText: rightMatch.matchedLine || rightLines.slice(0, 2).join(' '),
        confidence: rightMatch.confidence,
        rating: rightMatch.rating,
        isBest: false
      }
    ]

    const matchedTiers = slots
      .map((s) => s.rating?.tierNum)
      .filter((t): t is 1 | 2 | 3 | 4 | 5 => t !== undefined)

    if (matchedTiers.length > 0) {
      const bestTier = Math.min(...matchedTiers)
      for (const s of slots) {
        if (s.rating?.tierNum === bestTier) {
          s.isBest = true
        }
      }
    }

    return {
      slots,
      rawLines: boxes.map((b) => b.text).filter(Boolean).slice(0, 30)
    }
  } finally {
    try {
      if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath)
    } catch {
      // ignore
    }
  }
}
