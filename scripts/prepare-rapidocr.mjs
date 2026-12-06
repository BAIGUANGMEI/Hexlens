import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const TARGET_DIR = path.join(ROOT_DIR, 'build', 'rapidocr')
const TARGET_MODELS_DIR = path.join(TARGET_DIR, 'models')

const RELEASE_URL =
  'https://github.com/hiroi-sora/RapidOCR-json/releases/download/v0.2.0/RapidOCR-json_v0.2.0.7z'
const ARCHIVE_ROOT = 'RapidOCR-json_v0.2.0'

const REQUIRED_FILES = [
  'RapidOCR-json.exe',
  'models/ch_PP-OCRv4_det_infer.onnx',
  'models/rec_ch_PP-OCRv4_infer.onnx',
  'models/ch_ppocr_mobile_v2.0_cls_infer.onnx',
  'models/dict_chinese.txt'
]

function isReady() {
  return REQUIRED_FILES.every((rel) => {
    const full = path.join(TARGET_DIR, rel)
    return fs.existsSync(full) && fs.statSync(full).size > 1000
  })
}

async function downloadFile(url, dest) {
  console.log(`[prepare-rapidocr] Downloading ${url}...`)
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'HexLens-Builder/1.6' }
  })
  if (!res.ok) {
    throw new Error(`Download failed: HTTP ${res.status} ${res.statusText}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  fs.writeFileSync(dest, buf)
  console.log(`[prepare-rapidocr] Downloaded ${(buf.length / 1024 / 1024).toFixed(1)} MB`)
}

function extractRequired(archivePath, extractDir) {
  fs.mkdirSync(extractDir, { recursive: true })
  const archiveEntries = REQUIRED_FILES.map((rel) => `${ARCHIVE_ROOT}/${rel}`)

  // Try 7z first (available on GitHub Actions windows-latest), then Windows built-in bsdtar
  const candidates = [
    { bin: '7z', args: ['x', '-y', `-o${extractDir}`, archivePath, ...archiveEntries] },
    { bin: 'tar', args: ['-xf', archivePath, '-C', extractDir, ...archiveEntries] }
  ]

  let lastErr = null
  for (const cand of candidates) {
    try {
      execFileSync(cand.bin, cand.args, { stdio: 'inherit' })
      return
    } catch (err) {
      lastErr = err
    }
  }
  throw new Error(`Failed to extract RapidOCR archive via 7z/tar: ${lastErr?.message ?? lastErr}`)
}

async function main() {
  if (isReady()) {
    console.log('[prepare-rapidocr] Already prepared at build/rapidocr — skipping.')
    return
  }

  const tmpDir = path.join(os.tmpdir(), 'hexlens-rapidocr-prep')
  fs.mkdirSync(tmpDir, { recursive: true })

  // Reuse already-downloaded archive in %TEMP% if present
  const cachedArchive = path.join(os.tmpdir(), 'rapidocr_dl', 'RapidOCR-json_v0.2.0.7z')
  const archivePath = fs.existsSync(cachedArchive)
    ? cachedArchive
    : path.join(tmpDir, 'RapidOCR-json_v0.2.0.7z')

  if (!fs.existsSync(archivePath)) {
    await downloadFile(RELEASE_URL, archivePath)
  }

  const extractDir = path.join(tmpDir, 'ext')
  extractRequired(archivePath, extractDir)

  fs.mkdirSync(TARGET_MODELS_DIR, { recursive: true })
  let totalBytes = 0

  for (const rel of REQUIRED_FILES) {
    const src = path.join(extractDir, ARCHIVE_ROOT, rel)
    const dst = path.join(TARGET_DIR, rel)
    if (!fs.existsSync(src)) {
      throw new Error(`Missing extracted file: ${src}`)
    }
    fs.copyFileSync(src, dst)
    totalBytes += fs.statSync(dst).size
  }

  console.log(
    `[prepare-rapidocr] Ready! ${REQUIRED_FILES.length} files (${(totalBytes / 1024 / 1024).toFixed(1)} MB) copied to build/rapidocr`
  )
}

main().catch((err) => {
  console.error('[prepare-rapidocr] ERROR:', err)
  process.exit(1)
})
