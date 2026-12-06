import { EventEmitter } from 'events'
import { spawn, type ChildProcess } from 'child_process'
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

export interface GameScreenRect {
  x: number
  y: number
  w: number
  h: number
}

export interface WorkerFrameEvent {
  ms: number
  chunks: OcrChunk[]
  gameRect?: GameScreenRect
  inactive?: boolean
  inactiveReason?: string
  blackFrame?: boolean
}

const WATCHER_POWERSHELL_SCRIPT = `
param(
  [int]$ParentPid = 0,
  [string]$ForceFile = '',
  [string]$OverlayStateFile = '',
  [string]$DebugLogFile = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-DebugLog([string]$msg) {
  if (-not $DebugLogFile) { return }
  try {
    $ts = [DateTime]::Now.ToString('HH:mm:ss.fff')
    Add-Content -LiteralPath $DebugLogFile -Value "[$ts] $msg" -Encoding UTF8 -ErrorAction SilentlyContinue
  } catch {}
}

if ($DebugLogFile) {
  try { Set-Content -LiteralPath $DebugLogFile -Value "=== HexLens OCR v7 started $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8 -ErrorAction SilentlyContinue } catch {}
}

Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class HexWin32 {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);

  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOACTIVATE = 0x0010;
  public const uint SWP_SHOWWINDOW = 0x0040;

  public static IntPtr FindLeagueWindow() {
    IntPtr h = FindWindow("RiotWindowClass", null);
    if (IsValidGameWindow(h)) return h;

    try {
      Process[] procs = Process.GetProcessesByName("League of Legends");
      foreach (Process p in procs) {
        try {
          if (IsValidGameWindow(p.MainWindowHandle)) return p.MainWindowHandle;
        } catch {}
        finally { p.Dispose(); }
      }
    } catch {}
    return IntPtr.Zero;
  }

  private static bool IsValidGameWindow(IntPtr h) {
    if (h == IntPtr.Zero || !IsWindow(h) || !IsWindowVisible(h) || IsIconic(h)) return false;
    RECT rc;
    if (!GetClientRect(h, out rc)) return false;
    return (rc.Right - rc.Left) >= 640 && (rc.Bottom - rc.Top) >= 400;
  }

  public static int[] GetClientScreenRect(IntPtr h) {
    RECT rc;
    if (!GetClientRect(h, out rc)) return null;
    int w = rc.Right - rc.Left;
    int hgt = rc.Bottom - rc.Top;
    if (w < 640 || hgt < 400) return null;
    POINT pt = new POINT { X = 0, Y = 0 };
    if (!ClientToScreen(h, ref pt)) return null;
    return new int[] { pt.X, pt.Y, w, hgt };
  }

  private static bool IsWindowAbove(IntPtr target, IntPtr other) {
    int tIdx = -1, oIdx = -1, idx = 0;
    EnumWindows((h, lp) => {
      idx++;
      if (h == target && tIdx == -1) tIdx = idx;
      if (h == other && oIdx == -1) oIdx = idx;
      return (tIdx == -1 || oIdx == -1);
    }, IntPtr.Zero);
    return tIdx != -1 && (oIdx == -1 || tIdx < oIdx);
  }

  // Returns:
  //   "ok" or "ok:pinned" when League of Legends is active/unobstructed
  //   "inactive:<reason>" when game is missing, minimized, or covered by HexLens / another app
  public static string CheckGameAndPinOverlay(
    IntPtr lolHwnd,
    IntPtr overlayHwnd,
    int parentPid,
    int gx, int gy, int gw, int gh
  ) {
    if (!IsValidGameWindow(lolHwnd)) return "inactive:no_window";

    IntPtr fg = GetForegroundWindow();
    if (fg != IntPtr.Zero && fg != lolHwnd && fg != overlayHwnd) {
      uint fgPid = 0;
      GetWindowThreadProcessId(fg, out fgPid);

      // Never scan or display overlay while HexLens main window is focused
      if (parentPid > 0 && fgPid == (uint)parentPid) {
        return "inactive:hexlens_focused";
      }

      StringBuilder clsBuf = new StringBuilder(64);
      GetClassName(fg, clsBuf, clsBuf.Capacity);
      string cls = clsBuf.ToString();

      // Ignore desktop/taskbar/IME focus so clicking taskbar doesn't hide badges
      bool isShell = (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd");
      if (!isShell) {
        RECT fgRect;
        if (GetWindowRect(fg, out fgRect)) {
          // Check overlap area with the LoL augment card region
          int cL = gx + (int)(gw * 0.08);
          int cT = gy + (int)(gh * 0.16);
          int cR = gx + (int)(gw * 0.92);
          int cB = gy + (int)(gh * 0.80);

          int oL = Math.Max(fgRect.Left, cL);
          int oT = Math.Max(fgRect.Top, cT);
          int oR = Math.Min(fgRect.Right, cR);
          int oB = Math.Min(fgRect.Bottom, cB);

          if (oR > oL && oB > oT) {
            long interArea = (long)(oR - oL) * (long)(oB - oT);
            long cardArea = (long)(cR - cL) * (long)(cB - cT);
            if (cardArea > 0 && interArea * 4 >= cardArea) {
              string pname = "";
              try { pname = Process.GetProcessById((int)fgPid).ProcessName; } catch {}
              return "inactive:covered_by_" + (string.IsNullOrEmpty(pname) ? cls : pname);
            }
          }
        }
      }
    }

    // League of Legends is active/unobstructed: pin our transparent overlay strictly above LoL
    // using a single clean SetWindowPos(HWND_TOPMOST) — never SetWindowLong on Chromium DWM windows!
    if (overlayHwnd != IntPtr.Zero && IsWindow(overlayHwnd) && IsWindowVisible(overlayHwnd)) {
      if (IsWindowAbove(lolHwnd, overlayHwnd)) {
        SetWindowPos(
          overlayHwnd,
          HWND_TOPMOST,
          0, 0, 0, 0,
          SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW
        );
        return "ok:pinned";
      }
    }

    return "ok";
  }
}
"@
[void][HexWin32]::SetProcessDPIAware()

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
  Write-DebugLog "NO_OCR_ENGINE"
  Write-Output '{"error":"NO_OCR_ENGINE"}'
  exit 1
}

$bmp = $null
$gfx = $null
$ocrBmp = $null
$ocrGfx = $null
$curCropW = 0
$curCropH = 0
$curOcrW = 0
$curOcrH = 0
$sizeObj = $null

function Ensure-CaptureBuffers([int]$w, [int]$h) {
  if ($script:bmp -ne $null -and $script:curCropW -eq $w -and $script:curCropH -eq $h) {
    return
  }
  if ($script:ocrGfx -ne $null) { $script:ocrGfx.Dispose(); $script:ocrGfx = $null }
  if ($script:ocrBmp -ne $null) { $script:ocrBmp.Dispose(); $script:ocrBmp = $null }
  if ($script:gfx -ne $null) { $script:gfx.Dispose(); $script:gfx = $null }
  if ($script:bmp -ne $null) { $script:bmp.Dispose(); $script:bmp = $null }

  $script:curCropW = $w
  $script:curCropH = $h
  $script:bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $script:gfx = [System.Drawing.Graphics]::FromImage($script:bmp)
  $script:sizeObj = New-Object System.Drawing.Size($w, $h)

  # Downscale 4K/ultrawide captures to max 1920px width for 4-8x faster OCR & lower WIC memory
  if ($w -gt 1920) {
    $scale = 1920.0 / $w
    $script:curOcrW = 1920
    $script:curOcrH = [Math]::Max(100, [int][Math]::Round($h * $scale))
    $script:ocrBmp = New-Object System.Drawing.Bitmap($script:curOcrW, $script:curOcrH, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $script:ocrGfx = [System.Drawing.Graphics]::FromImage($script:ocrBmp)
    $script:ocrGfx.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
  } else {
    $script:curOcrW = $w
    $script:curOcrH = $h
  }
}

function Read-OverlayHwnd() {
  if (-not $OverlayStateFile) { return [IntPtr]::Zero }
  try {
    if (Test-Path -LiteralPath $OverlayStateFile) {
      $raw = (Get-Content -LiteralPath $OverlayStateFile -Raw -ErrorAction SilentlyContinue)
      if ($raw) {
        $trimmed = $raw.Trim()
        [long]$val = 0
        if ([long]::TryParse($trimmed, [ref]$val) -and $val -ne 0) {
          return [IntPtr]::new($val)
        }
      }
    }
  } catch {}
  return [IntPtr]::Zero
}

function Get-FingerprintAndBlack($bitmap, [int]$w, [int]$h) {
  $sb = New-Object System.Text.StringBuilder(192)
  $maxCh = 0
  for ($gy = 1; $gy -le 6; $gy++) {
    $py = [int]($h * $gy / 7.0)
    for ($gx = 1; $gx -le 10; $gx++) {
      $px = [int]($w * $gx / 11.0)
      $c = $bitmap.GetPixel($px, $py)
      if ($c.R -gt $maxCh) { $maxCh = $c.R }
      if ($c.G -gt $maxCh) { $maxCh = $c.G }
      if ($c.B -gt $maxCh) { $maxCh = $c.B }
      [void]$sb.Append([char](48 + ($c.R -shr 5)))
      [void]$sb.Append([char](48 + ($c.G -shr 5)))
      [void]$sb.Append([char](48 + ($c.B -shr 5)))
    }
  }
  return @{ fp = $sb.ToString(); isBlack = ($maxCh -le 14); maxCh = $maxCh }
}

function Try-PrintWindowCrop([IntPtr]$lolHwnd, [int]$gw, [int]$gh, [int]$relX, [int]$relY, [int]$cw, [int]$ch, $destGfx) {
  $fullBmp = $null
  $fullGfx = $null
  try {
    $fullBmp = New-Object System.Drawing.Bitmap($gw, $gh, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $fullGfx = [System.Drawing.Graphics]::FromImage($fullBmp)
    $hdc = $fullGfx.GetHdc()
    try {
      $ok = [HexWin32]::PrintWindow($lolHwnd, $hdc, 2)
      if (-not $ok) {
        $ok = [HexWin32]::PrintWindow($lolHwnd, $hdc, 0)
      }
    } finally {
      $fullGfx.ReleaseHdc($hdc)
    }
    if (-not $ok) { return $false }
    $srcRect = New-Object System.Drawing.Rectangle($relX, $relY, $cw, $ch)
    $dstRect = New-Object System.Drawing.Rectangle(0, 0, $cw, $ch)
    $destGfx.DrawImage($fullBmp, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
    return $true
  } catch {
    return $false
  } finally {
    if ($fullGfx -ne $null) { $fullGfx.Dispose() }
    if ($fullBmp -ne $null) { $fullBmp.Dispose() }
  }
}

function Run-OcrFrame($bitmap, [int]$gx, [int]$gy, [int]$gw, [int]$gh, [int]$relX, [int]$relY, [int]$cw, [int]$ch, [string]$captureSrc, [int]$maxCh) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $targetBmp = $bitmap
  $scaleX = 1.0
  $scaleY = 1.0
  if ($script:ocrBmp -ne $null -and $script:ocrGfx -ne $null) {
    $script:ocrGfx.DrawImage($bitmap, 0, 0, $script:curOcrW, $script:curOcrH)
    $targetBmp = $script:ocrBmp
    $scaleX = [double]$cw / [double]$script:curOcrW
    $scaleY = [double]$ch / [double]$script:curOcrH
  }

  $ms = $null
  $ras = $null
  $sbm = $null
  $res = $null
  try {
    $ms = New-Object System.IO.MemoryStream
    $targetBmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $ms.Position = 0
    $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sbm = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = AwaitOp ($engine.RecognizeAsync($sbm)) ([Windows.Media.Ocr.OcrResult])
  } finally {
    if ($sbm -ne $null) { try { $sbm.Dispose() } catch {} }
    if ($ras -ne $null) { try { $ras.Dispose() } catch {} }
    if ($ms -ne $null) { try { $ms.Dispose() } catch {} }
  }
  $sw.Stop()

  $gapThreshold = [double]([Math]::Max(18, $script:curOcrW * 0.024))
  $chunks = @()
  if ($res -ne $null) {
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
            xCenterRatio = [Math]::Round(($relX + (($curX1 + $curX2) / 2.0) * $scaleX) / $gw, 4)
            yRatio = [Math]::Round(($relY + $curY1 * $scaleY) / $gh, 4)
            wRatio = [Math]::Round((($curX2 - $curX1) * $scaleX) / $gw, 4)
            hRatio = [Math]::Round((($curY2 - $curY1) * $scaleY) / $gh, 4)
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
        xCenterRatio = [Math]::Round(($relX + (($curX1 + $curX2) / 2.0) * $scaleX) / $gw, 4)
        yRatio = [Math]::Round(($relY + $curY1 * $scaleY) / $gh, 4)
        wRatio = [Math]::Round((($curX2 - $curX1) * $scaleX) / $gw, 4)
        hRatio = [Math]::Round((($curY2 - $curY1) * $scaleY) / $gh, 4)
      }
    }
  }

  if ($chunks.Count -eq 0 -and $script:hadChunksRecently) {
    Write-DebugLog "OCR_ZERO_CHUNKS ms=$($sw.ElapsedMilliseconds) src=$captureSrc maxCh=$maxCh ocrSize=$($script:curOcrW)x$($script:curOcrH)"
  }
  $script:hadChunksRecently = ($chunks.Count -gt 0)

  $payload = [PSCustomObject]@{
    ms = $sw.ElapsedMilliseconds
    gameRect = [PSCustomObject]@{ x = $gx; y = $gy; w = $gw; h = $gh }
    chunks = @($chunks)
  }
  Write-Output (ConvertTo-Json -InputObject $payload -Depth 5 -Compress)
}

Write-Output '{"ready":true}'
$lastFp = ''
$ticksSinceOcr = 0
$ticksParentCheck = 0
$tickCounter = 0
$lastState = ''
$lastLoggedRect = ''
$script:hadChunksRecently = $false

try {
  while ($true) {
    $tickCounter++
    $ticksParentCheck++
    if ($ParentPid -gt 0 -and $ticksParentCheck -ge 30) {
      $ticksParentCheck = 0
      if ($null -eq (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
        break
      }
    }

    $forceScan = $false
    if ($ForceFile -and (Test-Path -LiteralPath $ForceFile)) {
      $forceScan = $true
      Remove-Item -LiteralPath $ForceFile -Force -ErrorAction SilentlyContinue
    }

    try {
      $lolHwnd = [HexWin32]::FindLeagueWindow()
      $rectArr = $null
      if ($lolHwnd -ne [IntPtr]::Zero) {
        $rectArr = [HexWin32]::GetClientScreenRect($lolHwnd)
      }

      if ($null -eq $rectArr) {
        if ($lastState -ne 'inactive:no_window') {
          $lastState = 'inactive:no_window'
          $lastFp = ''
          Write-DebugLog "STATE -> inactive:no_window"
          Write-Output '{"inactive":true,"inactiveReason":"no_window","chunks":[]}'
        }
        Start-Sleep -Milliseconds 120
        continue
      }

      $gx = [int]$rectArr[0]
      $gy = [int]$rectArr[1]
      $gw = [int]$rectArr[2]
      $gh = [int]$rectArr[3]
      $rectStr = "$gx,$gy,$gw,$gh"
      if ($rectStr -ne $lastLoggedRect) {
        $lastLoggedRect = $rectStr
        Write-DebugLog "GAME_RECT=$rectStr"
      }

      $overlayHwnd = Read-OverlayHwnd
      $checkResult = [HexWin32]::CheckGameAndPinOverlay($lolHwnd, $overlayHwnd, $ParentPid, $gx, $gy, $gw, $gh)

      if ($checkResult.StartsWith('inactive:')) {
        if ($lastState -ne $checkResult) {
          $lastState = $checkResult
          $lastFp = ''
          $reason = $checkResult.Substring(9)
          Write-DebugLog "STATE -> $checkResult"
          Write-Output (ConvertTo-Json -InputObject ([PSCustomObject]@{
            inactive = $true
            inactiveReason = $reason
            chunks = @()
          }) -Depth 3 -Compress)
        }
        Start-Sleep -Milliseconds 120
        continue
      }

      if ($checkResult -eq 'ok:pinned') {
        Write-DebugLog "PINNED overlayHwnd=$overlayHwnd above lolHwnd=$lolHwnd"
      }

      # Game just became active again -> trigger immediate OCR on this tick
      $justActivated = $false
      if ($lastState -ne 'active') {
        $lastState = 'active'
        $justActivated = $true
        $lastFp = ''
        Write-DebugLog "STATE -> active"
      }

      # Run Z-order pinning every tick (~100ms), and OCR capture every 2nd tick (~200ms)
      if ($forceScan -or $justActivated -or (($tickCounter % 2) -eq 0)) {
        $relX = [int]($gw * 0.04)
        $relY = [int]($gh * 0.14)
        $cropW = [int]($gw * 0.92)
        $cropH = [int]($gh * 0.68)
        $cropX = $gx + $relX
        $cropY = $gy + $relY

        Ensure-CaptureBuffers $cropW $cropH
        $gfx.CopyFromScreen($cropX, $cropY, 0, 0, $sizeObj)
        $captureSrc = 'copy'
        $info = Get-FingerprintAndBlack $bmp $cropW $cropH

        # Fallback to PrintWindow if CopyFromScreen captured pure black (e.g. DX11 flip transition)
        if ($info.isBlack) {
          $pwOk = Try-PrintWindowCrop $lolHwnd $gw $gh $relX $relY $cropW $cropH $gfx
          if ($pwOk) {
            $captureSrc = 'pw'
            $info = Get-FingerprintAndBlack $bmp $cropW $cropH
          }
        }

        if ($info.isBlack) {
          Write-DebugLog "BLACK_FRAME src=$captureSrc maxCh=$($info.maxCh)"
          Write-Output (ConvertTo-Json -InputObject ([PSCustomObject]@{
            blackFrame = $true
            gameRect = [PSCustomObject]@{ x = $gx; y = $gy; w = $gw; h = $gh }
            chunks = @()
          }) -Depth 4 -Compress)
        } else {
          $fp = $info.fp
          $ticksSinceOcr++
          if ($forceScan -or $justActivated -or ($fp -ne $lastFp) -or ($ticksSinceOcr -ge 10)) {
            $lastFp = $fp
            $ticksSinceOcr = 0
            Run-OcrFrame $bmp $gx $gy $gw $gh $relX $relY $cropW $cropH $captureSrc $info.maxCh
          }
        }
      }
    } catch {
      Write-DebugLog "LOOP_ERR: $($_.Exception.Message)"
    }

    Start-Sleep -Milliseconds 100
  }
} finally {
  if ($ocrGfx -ne $null) { $ocrGfx.Dispose() }
  if ($ocrBmp -ne $null) { $ocrBmp.Dispose() }
  if ($gfx -ne $null) { $gfx.Dispose() }
  if ($bmp -ne $null) { $bmp.Dispose() }
}
`

function normalizeLabel(text: string): string {
  return text
    .replace(/[\s·•\-_—:：,，.。!！?？()（）【】[\]「」"'`~～]/g, '')
    .toLowerCase()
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
    .map((r) => ({ rating: r, cleanName: normalizeLabel(r.name) }))
    .filter((x) => x.cleanName.length >= 2)

  interface Candidate {
    rating: ChampionAugmentRating
    chunk: OcrChunk
    confidence: number
  }

  const candidates: Candidate[] = []

  for (const chunk of chunks) {
    const cleanChunk = normalizeLabel(chunk.text)
    if (cleanChunk.length < 2 || cleanChunk.length > 16) continue

    let best: { rating: ChampionAugmentRating; score: number } | null = null

    for (const entry of preparedRatings) {
      const target = entry.cleanName
      let score = 0

      if (cleanChunk === target) {
        score = 1.0
      } else if (
        cleanChunk.includes(target) &&
        target.length >= 2 &&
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

      if (score >= 0.7 && (!best || score > best.score)) {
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

  // Find dominant horizontal row of cards (titles sit within ±0.16 vertical band)
  let bestRow: Candidate[] = []
  for (const anchor of candidates) {
    const row = candidates.filter((c) => Math.abs(c.chunk.yRatio - anchor.chunk.yRatio) <= 0.16)
    if (row.length > bestRow.length) {
      bestRow = row
    }
  }

  if (bestRow.length < 2) return []

  // Deduplicate by augmentId and horizontal proximity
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

  deduped.sort((a, b) => a.chunk.xCenterRatio - b.chunk.xCenterRatio)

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

export function getOcrDir(): string {
  const dir = path.join(os.tmpdir(), 'HexLens-OCR')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function getOverlayStateFilePath(): string {
  return path.join(getOcrDir(), `overlay-hwnd-${process.pid}.txt`)
}

export function getOverlayDebugLogPath(): string {
  return path.join(getOcrDir(), 'debug.log')
}

export function appendOverlayDebugLog(message: string): void {
  try {
    const now = new Date()
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(3, '0')}`
    fs.appendFileSync(getOverlayDebugLogPath(), `[${ts}] [MAIN] ${message}\n`, 'utf-8')
  } catch {
    // ignore
  }
}

function ensureWatchScript(): string {
  if (cachedWatchScriptPath && fs.existsSync(cachedWatchScriptPath)) {
    return cachedWatchScriptPath
  }
  const scriptFile = path.join(getOcrDir(), 'watch-ocr-v7.ps1')
  fs.writeFileSync(scriptFile, WATCHER_POWERSHELL_SCRIPT, 'utf-8')
  cachedWatchScriptPath = scriptFile
  return scriptFile
}

export class PersistentOcrWatcher extends EventEmitter {
  private proc: ChildProcess | null = null
  private forceFile: string
  private overlayStateFile: string
  private debugLogFile: string
  private running = false

  constructor(overlayStateFile?: string) {
    super()
    this.forceFile = path.join(getOcrDir(), `force-scan-${process.pid}.flag`)
    this.overlayStateFile = overlayStateFile ?? getOverlayStateFilePath()
    this.debugLogFile = getOverlayDebugLogPath()
  }

  public isRunning(): boolean {
    return this.running && this.proc !== null && !this.proc.killed
  }

  public start(): void {
    if (process.platform !== 'win32') return
    if (this.proc && !this.proc.killed) return

    const scriptFile = ensureWatchScript()
    this.running = true

    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptFile,
        '-ParentPid',
        String(process.pid),
        '-ForceFile',
        this.forceFile,
        '-OverlayStateFile',
        this.overlayStateFile,
        '-DebugLogFile',
        this.debugLogFile
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      }
    )

    this.proc = child

    if (child.stdout) {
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
              chunks: parsed.chunks,
              gameRect: parsed.gameRect,
              inactive: Boolean(parsed.inactive),
              inactiveReason: parsed.inactiveReason,
              blackFrame: Boolean(parsed.blackFrame)
            } as WorkerFrameEvent)
          }
        } catch {
          // ignore non-json output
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
  }

  public forceScan(): void {
    if (!this.isRunning()) {
      this.start()
      return
    }
    try {
      fs.writeFileSync(this.forceFile, String(Date.now()), 'utf-8')
    } catch {
      // ignore
    }
  }

  public stop(): void {
    this.running = false
    try {
      if (fs.existsSync(this.forceFile)) fs.unlinkSync(this.forceFile)
    } catch {
      // ignore
    }
    if (!this.proc) return
    const target = this.proc
    this.proc = null
    try {
      target.kill()
    } catch {
      // ignore
    }
  }
}
