import { EventEmitter } from 'events'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import readline from 'readline'
import type { CardBadgeItem, ChampionAugmentRating } from '@shared/types'

export interface OcrChunk {
  text: string
  xCenterRatio: number
  yRatio: number
  wRatio: number
  hRatio: number
}

interface WorkerFrameEvent {
  ms: number
  chunks: OcrChunk[]
}

const WATCHER_POWERSHELL_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class HexDpiNative {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
}
"@
[void][HexDpiNative]::SetProcessDPIAware()

Add-Type -AssemblyName System.Drawing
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

$engine = $null
try {
  $lang = [Windows.Globalization.Language]::new('zh-Hans-CN')
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
} catch {}
if ($null -eq $engine) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if ($null -eq $engine) {
  Write-Output '{"error":"NO_OCR_ENGINE"}'
  exit 1
}

$screenW = [Math]::Max(800, [HexDpiNative]::GetSystemMetrics(0))
$screenH = [Math]::Max(600, [HexDpiNative]::GetSystemMetrics(1))

# Wide central band covering 3-card and 4-card (城邦) Hextech Augment layouts
$cropX = [int]($screenW * 0.04)
$cropY = [int]($screenH * 0.16)
$cropW = [int]($screenW * 0.92)
$cropH = [int]($screenH * 0.62)
$gapThreshold = [double]([Math]::Max(24, $screenW * 0.024))

$bmp = New-Object System.Drawing.Bitmap($cropW, $cropH, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$sizeObj = New-Object System.Drawing.Size($cropW, $cropH)

function Get-Fingerprint($bitmap) {
  $sb = New-Object System.Text.StringBuilder(160)
  for ($gy = 1; $gy -le 6; $gy++) {
    $py = [int]($cropH * $gy / 7.0)
    for ($gx = 1; $gx -le 10; $gx++) {
      $px = [int]($cropW * $gx / 11.0)
      $c = $bitmap.GetPixel($px, $py)
      [void]$sb.Append([char](48 + ($c.R -shr 5)))
      [void]$sb.Append([char](48 + ($c.G -shr 5)))
      [void]$sb.Append([char](48 + ($c.B -shr 5)))
    }
  }
  return $sb.ToString()
}

function Run-OcrFrame($bitmap) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $ms = New-Object System.IO.MemoryStream
  $bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $ms.Position = 0
  $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
  $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $sbm = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res = AwaitOp ($engine.RecognizeAsync($sbm)) ([Windows.Media.Ocr.OcrResult])
  $ras.Dispose()
  $ms.Dispose()
  $sw.Stop()

  $chunks = @()
  foreach ($line in $res.Lines) {
    $words = @($line.Words)
    if ($words.Count -eq 0) { continue }
    $curText = $words[0].Text
    $curX1 = [double]$words[0].BoundingRect.X
    $curY1 = [double]$words[0].BoundingRect.Y
    $curX2 = $curX1 + [double]$words[0].BoundingRect.Width
    $curY2 = $curY1 + [double]$words[0].BoundingRect.Height

    for ($i = 1; $i -lt $words.Count; $i++) {
      $w = $words[$i]
      $wx1 = [double]$w.BoundingRect.X
      $wy1 = [double]$w.BoundingRect.Y
      $wx2 = $wx1 + [double]$w.BoundingRect.Width
      $wy2 = $wy1 + [double]$w.BoundingRect.Height
      $gap = $wx1 - $curX2

      if ($gap -gt $gapThreshold) {
        $chunks += [PSCustomObject]@{
          text = $curText
          xCenterRatio = [Math]::Round(($cropX + ($curX1 + $curX2) / 2.0) / $screenW, 4)
          yRatio = [Math]::Round(($cropY + $curY1) / $screenH, 4)
          wRatio = [Math]::Round(($curX2 - $curX1) / $screenW, 4)
          hRatio = [Math]::Round(($curY2 - $curY1) / $screenH, 4)
        }
        $curText = $w.Text
        $curX1 = $wx1; $curY1 = $wy1; $curX2 = $wx2; $curY2 = $wy2
      } else {
        $curText += $w.Text
        if ($wx2 -gt $curX2) { $curX2 = $wx2 }
        if ($wy1 -lt $curY1) { $curY1 = $wy1 }
        if ($wy2 -gt $curY2) { $curY2 = $wy2 }
      }
    }

    $chunks += [PSCustomObject]@{
      text = $curText
      xCenterRatio = [Math]::Round(($cropX + ($curX1 + $curX2) / 2.0) / $screenW, 4)
      yRatio = [Math]::Round(($cropY + $curY1) / $screenH, 4)
      wRatio = [Math]::Round(($curX2 - $curX1) / $screenW, 4)
      hRatio = [Math]::Round(($curY2 - $curY1) / $screenH, 4)
    }
  }

  $payload = [PSCustomObject]@{
    ms = $sw.ElapsedMilliseconds
    chunks = @($chunks)
  }
  Write-Output (ConvertTo-Json -InputObject $payload -Depth 4 -Compress)
}

Write-Output '{"ready":true}'
$lastFp = ''
$ticksSinceOcr = 0
$stdin = [Console]::In
$pendingRead = $stdin.ReadLineAsync()

try {
  while ($true) {
    $forceScan = $false
    if ($pendingRead.IsCompleted) {
      $cmd = $pendingRead.Result
      if ($null -eq $cmd -or $cmd -eq 'EXIT') { break }
      if ($cmd -eq 'SCAN') { $forceScan = $true }
      $pendingRead = $stdin.ReadLineAsync()
    }

    try {
      $gfx.CopyFromScreen($cropX, $cropY, 0, 0, $sizeObj)
      $fp = Get-Fingerprint $bmp
      $ticksSinceOcr++

      # Trigger OCR immediately on any visual change, or force scan, or periodic safety check every ~2.4s
      if ($forceScan -or ($fp -ne $lastFp) -or ($ticksSinceOcr -ge 12)) {
        $lastFp = $fp
        $ticksSinceOcr = 0
        Run-OcrFrame $bmp
      }
    } catch {
      # Skip transient screen lock / UAC frames
    }

    Start-Sleep -Milliseconds 200
  }
} finally {
  $gfx.Dispose()
  $bmp.Dispose()
}
`

function normalizeChinese(text: string): string {
  return text
    .replace(/[\s·•\-_—:：,，.。!！?？()（）【】[\]「」"'`~～0-9a-zA-Z]/g, '')
    .trim()
}

function bigrams(s: string): Set<string> {
  const set = new Set<string>()
  for (let i = 0; i < s.length - 1; i++) {
    set.add(s.slice(i, i + 2))
  }
  return set
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const ba = bigrams(a)
  const bb = bigrams(b)
  let inter = 0
  for (const g of ba) {
    if (bb.has(g)) inter++
  }
  return (2 * inter) / (ba.size + bb.size)
}

export function matchChunksToCardBadges(
  chunks: OcrChunk[],
  ratings: ChampionAugmentRating[]
): CardBadgeItem[] {
  if (chunks.length === 0 || ratings.length === 0) return []

  const preparedRatings = ratings
    .map((r) => ({ rating: r, cleanName: normalizeChinese(r.name) }))
    .filter((x) => x.cleanName.length >= 2)

  interface Candidate {
    rating: ChampionAugmentRating
    chunk: OcrChunk
    confidence: number
  }

  const candidates: Candidate[] = []

  for (const chunk of chunks) {
    const cleanChunk = normalizeChinese(chunk.text)
    if (cleanChunk.length < 2 || cleanChunk.length > 14) continue

    let best: { rating: ChampionAugmentRating; score: number } | null = null

    for (const entry of preparedRatings) {
      const target = entry.cleanName
      let score = 0

      if (cleanChunk === target) {
        score = 1.0
      } else if (
        cleanChunk.includes(target) &&
        target.length >= 3 &&
        cleanChunk.length <= target.length + 3
      ) {
        score = 0.92
      } else if (
        target.includes(cleanChunk) &&
        cleanChunk.length >= 3 &&
        target.length <= cleanChunk.length + 2
      ) {
        score = 0.84
      } else if (Math.abs(cleanChunk.length - target.length) <= 2) {
        score = diceSimilarity(cleanChunk, target)
      }

      if (score >= 0.72 && (!best || score > best.score)) {
        best = { rating: entry.rating, score }
      }
    }

    if (best) {
      candidates.push({
        rating: best.rating,
        chunk,
        confidence: best.score
      })
    }
  }

  if (candidates.length < 2) return []

  // Find the dominant horizontal row of cards (titles sit within ±0.14 vertical band)
  let bestRow: Candidate[] = []
  for (const anchor of candidates) {
    const row = candidates.filter((c) => Math.abs(c.chunk.yRatio - anchor.chunk.yRatio) <= 0.14)
    if (row.length > bestRow.length) {
      bestRow = row
    }
  }

  if (bestRow.length < 2) return []

  // Deduplicate by augmentId and horizontal proximity (keep highest confidence per card)
  bestRow.sort((a, b) => b.confidence - a.confidence)
  const deduped: Candidate[] = []
  const seenIds = new Set<number>()

  for (const cand of bestRow) {
    if (seenIds.has(cand.rating.augmentId)) continue
    const overlapsX = deduped.some(
      (d) => Math.abs(d.chunk.xCenterRatio - cand.chunk.xCenterRatio) < 0.08
    )
    if (overlapsX) continue
    seenIds.add(cand.rating.augmentId)
    deduped.push(cand)
  }

  if (deduped.length < 2) return []

  // Sort left-to-right (supports 2, 3, 4+ cards seamlessly)
  deduped.sort((a, b) => a.chunk.xCenterRatio - b.chunk.xCenterRatio)

  // Determine best tier among currently visible cards
  const bestTier = Math.min(...deduped.map((d) => d.rating.tierNum))
  const bestTierCandidates = deduped.filter((d) => d.rating.tierNum === bestTier)
  let bestPlacement = Infinity
  for (const c of bestTierCandidates) {
    if (c.rating.avgPlacement !== undefined && c.rating.avgPlacement < bestPlacement) {
      bestPlacement = c.rating.avgPlacement
    }
  }

  return deduped.map(({ rating, chunk }) => {
    const isBest =
      rating.tierNum === bestTier &&
      (bestPlacement === Infinity ||
        rating.avgPlacement === undefined ||
        rating.avgPlacement <= bestPlacement + 0.05)

    return {
      augmentId: rating.augmentId,
      name: rating.name,
      grade: rating.grade,
      gradeLabel: rating.gradeLabel,
      tierNum: rating.tierNum,
      rarity: rating.rarity,
      isBest,
      xCenterRatio: chunk.xCenterRatio,
      yRatio: chunk.yRatio,
      wRatio: chunk.wRatio,
      hRatio: chunk.hRatio,
      avgPlacement: rating.avgPlacement,
      personalGames: rating.personalGames,
      personalWinRate: rating.personalWinRate
    }
  })
}

let cachedWatchScriptPath: string | null = null

function ensureWatchScript(): string {
  if (cachedWatchScriptPath && fs.existsSync(cachedWatchScriptPath)) {
    return cachedWatchScriptPath
  }
  const dir = path.join(os.tmpdir(), 'HexLens-OCR')
  fs.mkdirSync(dir, { recursive: true })
  const scriptFile = path.join(dir, 'watch-ocr-v3.ps1')
  fs.writeFileSync(scriptFile, WATCHER_POWERSHELL_SCRIPT, 'utf-8')
  cachedWatchScriptPath = scriptFile
  return scriptFile
}

export class PersistentOcrWatcher extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null
  private running = false

  public isRunning(): boolean {
    return this.running && this.proc !== null
  }

  public start(): void {
    if (process.platform !== 'win32') return
    if (this.proc) return

    const scriptFile = ensureWatchScript()
    this.running = true

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptFile],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      }
    )

    this.proc = child

    const rl = readline.createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) return
      try {
        const parsed = JSON.parse(trimmed) as Partial<WorkerFrameEvent> & {
          ready?: boolean
          error?: string
        }
        if (parsed.ready) {
          this.emit('ready')
        } else if (parsed.error) {
          this.emit('error', new Error(parsed.error))
        } else if (Array.isArray(parsed.chunks)) {
          this.emit('frame', {
            ms: Number(parsed.ms ?? 0),
            chunks: parsed.chunks
          } as WorkerFrameEvent)
        }
      } catch {
        // ignore non-json line
      }
    })

    child.on('exit', () => {
      rl.close()
      if (this.proc === child) {
        this.proc = null
        this.running = false
        this.emit('stopped')
      }
    })
  }

  public forceScan(): void {
    if (!this.proc || this.proc.killed) {
      this.start()
      return
    }
    try {
      this.proc.stdin.write('SCAN\n')
    } catch {
      // ignore
    }
  }

  public stop(): void {
    this.running = false
    if (!this.proc) return
    const target = this.proc
    this.proc = null
    try {
      target.stdin.write('EXIT\n')
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (!target.killed) {
        try {
          target.kill()
        } catch {
          // ignore
        }
      }
    }, 300)
  }
}
