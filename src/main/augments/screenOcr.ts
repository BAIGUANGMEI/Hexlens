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

export interface WorkerStateEvent {
  active: boolean
  gameRect?: GameScreenRect
  inactiveReason?: string
}

export interface WorkerOcrEvent {
  ms: number
  seq: number
  chunks: OcrChunk[]
}

const WIN_STATE_POWERSHELL_SCRIPT = `
param(
  [int]$ParentPid = 0,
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
  try { Set-Content -LiteralPath $DebugLogFile -Value "=== HexLens WinState v9 (RapidOCR + WGC/DXGI) started $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" -Encoding UTF8 -ErrorAction SilentlyContinue } catch {}
}

Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class HexWin32V8 {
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

  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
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

  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOMOVE = 0x0002;
  public const uint SWP_NOACTIVATE = 0x0010;
  public const uint SWP_SHOWWINDOW = 0x0040;

  public static void EnableBestDpiAwareness() {
    try {
      if (SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) return;
    } catch {}
    try { SetProcessDPIAware(); } catch {}
  }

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

      if (parentPid > 0 && fgPid == (uint)parentPid) {
        return "inactive:hexlens_focused";
      }

      StringBuilder clsBuf = new StringBuilder(64);
      GetClassName(fg, clsBuf, clsBuf.Capacity);
      string cls = clsBuf.ToString();

      bool isShell = (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd");
      if (!isShell) {
        RECT fgRect;
        if (GetWindowRect(fg, out fgRect)) {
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
[HexWin32V8]::EnableBestDpiAwareness()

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

Write-Output '{"ready":true}'
$ticksParentCheck = 0
$lastStateKey = ''

while ($true) {
  $ticksParentCheck++
  if ($ParentPid -gt 0 -and $ticksParentCheck -ge 30) {
    $ticksParentCheck = 0
    if ($null -eq (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
      break
    }
  }

  try {
    $lolHwnd = [HexWin32V8]::FindLeagueWindow()
    $rectArr = $null
    if ($lolHwnd -ne [IntPtr]::Zero) {
      $rectArr = [HexWin32V8]::GetClientScreenRect($lolHwnd)
    }

    if ($null -eq $rectArr) {
      if ($lastStateKey -ne 'inactive:no_window') {
        $lastStateKey = 'inactive:no_window'
        Write-DebugLog "STATE -> inactive:no_window"
        Write-Output '{"state":true,"active":false,"inactiveReason":"no_window"}'
      }
    } else {
      $gx = [int]$rectArr[0]
      $gy = [int]$rectArr[1]
      $gw = [int]$rectArr[2]
      $gh = [int]$rectArr[3]
      $overlayHwnd = Read-OverlayHwnd
      $checkResult = [HexWin32V8]::CheckGameAndPinOverlay($lolHwnd, $overlayHwnd, $ParentPid, $gx, $gy, $gw, $gh)

      if ($checkResult.StartsWith('inactive:')) {
        if ($lastStateKey -ne $checkResult) {
          $lastStateKey = $checkResult
          $reason = $checkResult.Substring(9)
          Write-DebugLog "STATE -> $checkResult"
          Write-Output (ConvertTo-Json -InputObject ([PSCustomObject]@{
            state = $true
            active = $false
            inactiveReason = $reason
          }) -Depth 3 -Compress)
        }
      } else {
        if ($checkResult -eq 'ok:pinned') {
          Write-DebugLog "PINNED overlayHwnd=$overlayHwnd above lolHwnd=$lolHwnd"
        }
        $activeKey = "active:$gx,$gy,$gw,$gh"
        if ($lastStateKey -ne $activeKey) {
          $lastStateKey = $activeKey
          Write-DebugLog "STATE -> $activeKey"
          Write-Output (ConvertTo-Json -InputObject ([PSCustomObject]@{
            state = $true
            active = $true
            gameRect = [PSCustomObject]@{ x = $gx; y = $gy; w = $gw; h = $gh }
          }) -Depth 4 -Compress)
        }
      }
    }
  } catch {
    Write-DebugLog "STATE_ERR: $($_.Exception.Message)"
  }

  Start-Sleep -Milliseconds 100
}
`

function normalizeLabel(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/[\s·•\-_—:：,，.。!！?？()（）【】[\]「」"'`~～%+\d]/g, '')
    .toLowerCase()
    .trim()
}

function normalizeTitle(text: string): string {
  return text
    .replace(/[\s·•\-_—:：,，.。!！?？()（）【】[\]「」"'`~～]/g, '')
    .toLowerCase()
    .trim()
}

function ngrams(s: string, n: number): Set<string> {
  const set = new Set<string>()
  for (let i = 0; i <= s.length - n; i++) {
    set.add(s.slice(i, i + n))
  }
  return set
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const ba = ngrams(a, 2)
  const bb = ngrams(b, 2)
  let inter = 0
  for (const g of ba) {
    if (bb.has(g)) inter++
  }
  return (2 * inter) / (ba.size + bb.size)
}

function lcsSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const m = a.length
  const n = b.length
  if (Math.abs(m - n) > 4) return 0
  const dp = new Uint16Array(n + 1)
  for (let i = 1; i <= m; i++) {
    let prev = 0
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j]
      if (a.charCodeAt(i - 1) === b.charCodeAt(j - 1)) {
        dp[j] = prev + 1
      } else if (dp[j - 1] > dp[j]) {
        dp[j] = dp[j - 1]
      }
      prev = tmp
    }
  }
  return (2 * dp[n]) / (m + n)
}

/**
 * Build synthetic merged title chunks for long augment names that RapidOCR splits across
 * two adjacent horizontal boxes (e.g. "鼓声暴起" + "低音轰鸣") or wraps across 2 stacked lines
 * (e.g. "任务：沃格勒特的" + "巫师帽").
 */
function expandChunksWithTitleMerges(chunks: OcrChunk[]): OcrChunk[] {
  const result: OcrChunk[] = [...chunks]
  const titleBand = chunks.filter(
    (c) => c.yRatio >= 0.28 && c.yRatio <= 0.56 && normalizeTitle(c.text).length <= 14
  )

  for (let i = 0; i < titleBand.length; i++) {
    const a = titleBand[i]
    for (let j = i + 1; j < titleBand.length; j++) {
      const b = titleBand[j]
      const dy = Math.abs(a.yRatio - b.yRatio)
      const dx = Math.abs(a.xCenterRatio - b.xCenterRatio)

      // Case 1: Same horizontal row, closely adjacent (split by space/colon)
      if (dy <= 0.018 && dx <= 0.14) {
        const left = a.xCenterRatio <= b.xCenterRatio ? a : b
        const right = left === a ? b : a
        const leftRightEdge = left.xCenterRatio + left.wRatio / 2
        const rightLeftEdge = right.xCenterRatio - right.wRatio / 2
        if (rightLeftEdge - leftRightEdge <= 0.035) {
          const x1 = left.xCenterRatio - left.wRatio / 2
          const x2 = right.xCenterRatio + right.wRatio / 2
          result.push({
            text: `${left.text}${right.text}`,
            xCenterRatio: Number(((x1 + x2) / 2).toFixed(4)),
            yRatio: Math.min(left.yRatio, right.yRatio),
            wRatio: Number(Math.max(0.01, x2 - x1).toFixed(4)),
            hRatio: Math.max(left.hRatio, right.hRatio)
          })
        }
      }

      // Case 2: Vertically stacked 2-line wrapped title inside the same card column
      if (dx <= 0.055 && dy >= 0.012 && dy <= 0.052) {
        const top = a.yRatio <= b.yRatio ? a : b
        const bot = top === a ? b : a
        if (normalizeTitle(top.text).length <= 10 && normalizeTitle(bot.text).length <= 10) {
          result.push({
            text: `${top.text}${bot.text}`,
            xCenterRatio: Number(((top.xCenterRatio + bot.xCenterRatio) / 2).toFixed(4)),
            yRatio: top.yRatio,
            wRatio: Math.max(top.wRatio, bot.wRatio),
            hRatio: Number((bot.yRatio - top.yRatio + bot.hRatio).toFixed(4))
          })
        }
      }
    }
  }

  return result
}

interface PreparedRating {
  rating: ChampionAugmentRating
  cleanName: string
  cleanDesc: string
  descTrigrams: Set<string>
}

interface CardCandidate {
  rating: ChampionAugmentRating
  xCenterRatio: number
  yRatio: number
  wRatio: number
  hRatio: number
  confidence: number
  viaDesc?: boolean
}

/**
 * Dual-stage augment matcher:
 *   Stage 1: Direct fuzzy match on card titles (exact/substring/Dice)
 *   Stage 2: Column-level Title + Description fusion fallback — recovers cards
 *            even if OCR clipped part of the title (e.g. "王冠" + description "获得攻击力、法术强度...")
 */
export function matchChunksToCardBadges(
  chunks: OcrChunk[],
  ratings: ChampionAugmentRating[]
): CardBadgeItem[] {
  if (chunks.length === 0 || ratings.length === 0) return []

  const prepared: PreparedRating[] = ratings
    .map((r) => {
      const cleanName = normalizeTitle(r.name)
      const cleanDesc = normalizeLabel(r.description || '')
      return {
        rating: r,
        cleanName,
        cleanDesc,
        descTrigrams: cleanDesc.length >= 6 ? ngrams(cleanDesc, 3) : new Set<string>()
      }
    })
    .filter((x) => x.cleanName.length >= 2)

  // --- Stage 1: Direct Title Matching (including merged 2-part / 2-line long titles) ---
  const expandedChunks = expandChunksWithTitleMerges(chunks)
  const titleCandidates: CardCandidate[] = []

  for (const chunk of expandedChunks) {
    const cleanChunk = normalizeTitle(chunk.text)
    if (cleanChunk.length < 2 || cleanChunk.length > 22) continue

    let best: { rating: ChampionAugmentRating; score: number } | null = null

    for (const entry of prepared) {
      const target = entry.cleanName
      let score = 0

      if (cleanChunk === target) {
        score = 1.0
      } else if (
        cleanChunk.includes(target) &&
        target.length >= 2 &&
        cleanChunk.length <= target.length + 4
      ) {
        score = 0.92
      } else if (
        target.includes(cleanChunk) &&
        cleanChunk.length >= 3 &&
        target.length <= cleanChunk.length + 3
      ) {
        score = 0.84
      } else if (Math.abs(cleanChunk.length - target.length) <= 3) {
        const dice = diceSimilarity(cleanChunk, target)
        // LCS handles 1-2 single-character OCR typos in long Chinese names (e.g. 深红钻蓝闪光 vs 深红钴蓝闪光)
        const lcs =
          target.length >= 4 && cleanChunk.length >= 4 ? lcsSimilarity(cleanChunk, target) : 0
        score = Math.max(dice, lcs >= 0.74 ? lcs * 0.96 : 0)
      }

      if (score >= 0.68 && (!best || score > best.score)) {
        best = { rating: entry.rating, score }
      }
    }

    if (best) {
      titleCandidates.push({
        rating: best.rating,
        xCenterRatio: chunk.xCenterRatio,
        yRatio: chunk.yRatio,
        wRatio: chunk.wRatio,
        hRatio: chunk.hRatio,
        confidence: best.score
      })
    }
  }

  // Pick dominant horizontal title row from Stage 1
  let bestTitleRow: CardCandidate[] = []
  for (const anchor of titleCandidates) {
    const row = titleCandidates.filter((c) => Math.abs(c.yRatio - anchor.yRatio) <= 0.16)
    if (row.length > bestTitleRow.length) {
      bestTitleRow = row
    }
  }

  bestTitleRow.sort((a, b) => b.confidence - a.confidence)
  const deduped: CardCandidate[] = []
  const seenIds = new Set<number>()

  for (const cand of bestTitleRow) {
    if (seenIds.has(cand.rating.augmentId)) continue
    const overlapsX = deduped.some((d) => Math.abs(d.xCenterRatio - cand.xCenterRatio) < 0.08)
    if (overlapsX) continue
    seenIds.add(cand.rating.augmentId)
    deduped.push(cand)
  }

  // --- Stage 2: Column-based Title + Description Fusion Fallback ---
  // Group card-band chunks into horizontal columns (handles 2, 3, and 4 cards)
  const bandChunks = chunks.filter((c) => c.yRatio >= 0.24 && c.yRatio <= 0.78)
  const sortedByX = [...bandChunks].sort((a, b) => a.xCenterRatio - b.xCenterRatio)
  const columns: OcrChunk[][] = []

  for (const c of sortedByX) {
    const lastCol = columns[columns.length - 1]
    if (!lastCol) {
      columns.push([c])
      continue
    }
    const avgX = lastCol.reduce((sum, item) => sum + item.xCenterRatio, 0) / lastCol.length
    if (Math.abs(c.xCenterRatio - avgX) <= 0.12) {
      lastCol.push(c)
    } else {
      columns.push([c])
    }
  }

  const medianTitleY =
    deduped.length > 0
      ? deduped.map((d) => d.yRatio).sort((a, b) => a - b)[Math.floor(deduped.length / 2)]
      : 0.45

  for (const col of columns) {
    const colCenterX = col.reduce((s, c) => s + c.xCenterRatio, 0) / col.length
    // Skip columns that already have a Stage 1 title match
    if (deduped.some((d) => Math.abs(d.xCenterRatio - colCenterX) < 0.1)) continue

    const cleanChunks = col
      .map((c) => normalizeLabel(c.text))
      .filter((t) => t.length >= 2)
    const combined = cleanChunks.join('')
    if (combined.length < 6) continue

    const colTrigrams = ngrams(combined, 3)

    let top1: { entry: PreparedRating; score: number } | null = null
    let top2Score = 0

    for (const entry of prepared) {
      if (seenIds.has(entry.rating.augmentId)) continue
      if (entry.cleanDesc.length < 6) continue

      let score = 0

      // Partial title prefix/contains bonus (e.g. "王冠" inside "王冠之重")
      for (const ch of cleanChunks) {
        if (ch.length >= 2 && ch.length <= 8 && entry.cleanName.includes(ch)) {
          score += ch.length * 1.6
        }
        if (ch.length >= 4 && entry.cleanDesc.includes(ch)) {
          score += ch.length * 1.4
        }
      }

      // Description trigram containment
      if (entry.descTrigrams.size > 0 && colTrigrams.size > 0) {
        let triHits = 0
        for (const g of colTrigrams) {
          if (entry.descTrigrams.has(g)) triHits++
        }
        score += triHits * 1.8
      }

      if (score > (top1?.score ?? 0)) {
        top2Score = top1?.score ?? 0
        top1 = { entry, score }
      } else if (score > top2Score) {
        top2Score = score
      }
    }

    // Require high absolute description score + clear separation from runner-up
    if (top1 && top1.score >= 12 && (top1.score >= top2Score * 1.25 || top1.score >= 22)) {
      seenIds.add(top1.entry.rating.augmentId)
      const topChunk = [...col].sort((a, b) => a.yRatio - b.yRatio)[0]
      const anchorY =
        deduped.length > 0
          ? medianTitleY
          : Math.max(0.36, Math.min(0.52, topChunk.yRatio))

      deduped.push({
        rating: top1.entry.rating,
        xCenterRatio: colCenterX,
        yRatio: anchorY,
        wRatio: topChunk.wRatio,
        hRatio: topChunk.hRatio,
        confidence: Math.min(0.9, top1.score / 30),
        viaDesc: true
      })
    }
  }

  if (deduped.length < 2) return []

  deduped.sort((a, b) => a.xCenterRatio - b.xCenterRatio)

  // Prefer Blitz-rated augments over unrated ('待定') fallbacks when highlighting 👑 推荐
  const ratedPool = deduped.filter((d) => d.rating.gradeLabel !== '待定')
  const bestPool = ratedPool.length > 0 ? ratedPool : deduped
  const bestTier = Math.min(...bestPool.map((d) => d.rating.tierNum))
  const bestTierCandidates = bestPool.filter((d) => d.rating.tierNum === bestTier)
  let bestPlacement = Infinity
  for (const c of bestTierCandidates) {
    if (c.rating.avgPlacement !== undefined && c.rating.avgPlacement < bestPlacement) {
      bestPlacement = c.rating.avgPlacement
    }
  }

  return deduped.map((item) => {
    const { rating } = item
    const eligibleForBest = ratedPool.length === 0 || rating.gradeLabel !== '待定'
    const isBest =
      eligibleForBest &&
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
      xCenterRatio: item.xCenterRatio,
      yRatio: item.yRatio,
      wRatio: item.wRatio,
      hRatio: item.hRatio,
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

function ensureWinStateScript(): string {
  if (cachedWatchScriptPath && fs.existsSync(cachedWatchScriptPath)) {
    return cachedWatchScriptPath
  }
  const dir = getOcrDir()
  // Clean up obsolete legacy OCR PowerShell scripts from previous versions
  for (const obsolete of [
    'win-ocr-v2.ps1',
    'watch-ocr-v3.ps1',
    'watch-ocr-v4.ps1',
    'watch-ocr-v5.ps1',
    'watch-ocr-v6.ps1',
    'watch-ocr-v7.ps1',
    'ocr-engine-v8.ps1',
    'debug-ocr.ps1'
  ]) {
    try {
      const p = path.join(dir, obsolete)
      if (fs.existsSync(p)) fs.unlinkSync(p)
    } catch {
      // ignore
    }
  }
  const scriptFile = path.join(dir, 'win-state-v9.ps1')
  fs.writeFileSync(scriptFile, WIN_STATE_POWERSHELL_SCRIPT, 'utf-8')
  cachedWatchScriptPath = scriptFile
  return scriptFile
}

export class PersistentOcrWorker extends EventEmitter {
  private proc: ChildProcess | null = null
  private overlayStateFile: string
  private debugLogFile: string
  private running = false

  constructor(overlayStateFile?: string) {
    super()
    this.overlayStateFile = overlayStateFile ?? getOverlayStateFilePath()
    this.debugLogFile = getOverlayDebugLogPath()
  }

  public isRunning(): boolean {
    return this.running && this.proc !== null && !this.proc.killed
  }

  public start(): void {
    if (process.platform !== 'win32') return
    if (this.proc && !this.proc.killed) return

    const scriptFile = ensureWinStateScript()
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
          const parsed = JSON.parse(trimmed) as {
            ready?: boolean
            error?: string
            state?: boolean
            active?: boolean
            gameRect?: GameScreenRect
            inactiveReason?: string
          }
          if (parsed.ready) {
            this.emit('ready')
          } else if (parsed.error) {
            this.emit('error', new Error(parsed.error))
          } else if (parsed.state) {
            this.emit('state', {
              active: Boolean(parsed.active),
              gameRect: parsed.gameRect,
              inactiveReason: parsed.inactiveReason
            } as WorkerStateEvent)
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

  public stop(): void {
    this.running = false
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
