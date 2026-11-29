import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = path.join(root, 'server', 'db', 'fixtures', 'demo')
const sourceDir = path.join(dataDir, 'source-panels')
const cropDir = path.join(dataDir, 'cropped-evidence')
const profileDir = path.join(dataDir, 'profile-images')
const evidenceDir = path.join(root, 'server', '.dev-storage', 'evidence')
const manifestPath = path.join(dataDir, 'manifest.json')

const equipment = JSON.parse(await readFile(path.join(dataDir, 'equipment.json'), 'utf8')).equipment
const inspections = JSON.parse(await readFile(path.join(dataDir, 'inspections.json'), 'utf8')).inspections
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))

for (const dir of [sourceDir, cropDir, profileDir, evidenceDir]) {
  try { await mkdir(dir, { recursive: true }) } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
}

const palettes = [
  ['#385d45', '#b7c6a1'], ['#5b6e83', '#d2b184'], ['#7d5a3b', '#c6a56b'],
  ['#496a72', '#d49d54'], ['#5f6870', '#c4b08c'], ['#6b573c', '#b9b7a3'],
  ['#3f6657', '#d0a35f'], ['#556b39', '#c5b27d'], ['#705d42', '#b4c0a5'],
  ['#476275', '#caa56d'], ['#6a623e', '#c2aa7d'], ['#42614f', '#c8b48b'],
]

function hex(value) {
  return [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16))
}

function scene(width, height, index, type, panel) {
  const [base, accent] = palettes[index % palettes.length].map(hex)
  const pixels = Buffer.alloc(width * height * 3)
  const put = (x, y, color) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const offset = (y * width + x) * 3
    pixels[offset] = color[0]
    pixels[offset + 1] = color[1]
    pixels[offset + 2] = color[2]
  }
  const rect = (x0, y0, x1, y1, color) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += 1) {
      for (let x = Math.max(0, x0); x < Math.min(width, x1); x += 1) put(x, y, color)
    }
  }
  const circle = (cx, cy, radius, color) => {
    for (let y = cy - radius; y <= cy + radius; y += 1) {
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) put(x, y, color)
      }
    }
  }

  for (let y = 0; y < height; y += 1) {
    const t = y / height
    const sky = [Math.round(94 + 70 * t), Math.round(122 + 55 * t), Math.round(131 + 35 * t)]
    for (let x = 0; x < width; x += 1) put(x, y, sky)
  }
  rect(0, Math.floor(height * 0.64), width, height, [74, 68, 49])
  for (let y = Math.floor(height * 0.64); y < height; y += 18) rect(0, y, width, y + 2, [99, 86, 57])
  rect(0, Math.floor(height * 0.60), width, Math.floor(height * 0.64), [62, 83, 58])

  const cx = Math.floor(width * (panel === 0 ? 0.51 : panel === 1 ? 0.54 : 0.5))
  const cy = Math.floor(height * 0.55)
  const body = base
  const dark = [32, 38, 36]
  const metal = [178, 178, 157]
  if (panel === 2) {
    rect(cx - 235, cy - 140, cx + 235, cy + 155, [45, 48, 44])
    rect(cx - 205, cy - 110, cx + 205, cy + 112, [218, 213, 187])
    rect(cx - 177, cy - 80, cx + 177, cy - 35, [148, 142, 122])
    for (let i = 0; i < 8; i += 1) rect(cx - 150 + i * 42, cy - 15, cx - 134 + i * 42, cy + 82, i % 2 ? [51, 57, 52] : [109, 105, 91])
    rect(cx - 135, cy + 100, cx + 140, cy + 119, dark)
    rect(cx - 95, cy + 124, cx + 95, cy + 140, [109, 91, 65])
    for (let i = 0; i < 5; i += 1) rect(cx - 110 + i * 52, cy - 165, cx - 98 + i * 52, cy - 145, accent)
  } else {
    const scale = type === 'COLHEITADEIRA' ? 1.22 : type === 'CAMINHAO' ? 1.08 : type === 'PA_CARREGADEIRA' ? 1.12 : 1
    const w = Math.floor(290 * scale)
    const h = Math.floor(150 * scale)
    rect(cx - w, cy - h, cx + w, cy + 30, body)
    rect(cx - Math.floor(w * 0.35), cy - h - 70, cx + Math.floor(w * 0.30), cy - h + 8, metal)
    rect(cx - Math.floor(w * 0.2), cy - h - 58, cx + Math.floor(w * 0.18), cy - h - 15, [44, 61, 58])
    rect(cx + Math.floor(w * 0.45), cy - 15, cx + w + 75, cy + 10, accent)
    circle(cx - Math.floor(w * 0.58), cy + 50, Math.floor(62 * scale), dark)
    circle(cx + Math.floor(w * 0.55), cy + 50, Math.floor(52 * scale), dark)
    circle(cx - Math.floor(w * 0.58), cy + 50, Math.floor(30 * scale), metal)
    circle(cx + Math.floor(w * 0.55), cy + 50, Math.floor(25 * scale), metal)
    for (let i = -2; i <= 2; i += 1) rect(cx + i * 34, cy - h + 22, cx + i * 34 + 10, cy - h + 48, accent)
  }
  // Imperfect capture artifacts: mild shade bands and a few water/dust spots.
  if ((index + panel) % 3 === 0) rect(0, 0, width, Math.floor(height * 0.08), [48, 64, 67])
  for (let i = 0; i < 7; i += 1) circle((index * 131 + panel * 277 + i * 83) % width, (index * 71 + i * 97) % height, 3 + ((index + i) % 7), [153, 148, 120])
  return pixels
}

function ppm(width, height, pixels) {
  return Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), pixels])
}

function ffmpeg(args, input) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-vcodec', 'ppm', '-i', 'pipe:0', ...args], { input })
  if (result.status !== 0) throw new Error(result.stderr?.toString() || 'ffmpeg failed')
}

function ffmpegFile(args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { input: undefined })
  if (result.status !== 0) throw new Error(result.stderr?.toString() || 'ffmpeg file failed')
}

function sha256(file) { return createHash('sha256').update(file).digest('hex') }

for (let index = 0; index < equipment.length; index += 1) {
  const eq = equipment[index]
  const width = 1800
  const height = 900
  const panels = [0, 1, 2].map((panel) => scene(width / 3, height, index, eq.type, panel))
  const combined = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    for (let panel = 0; panel < 3; panel += 1) {
      const sourceOffset = y * (width / 3) * 3
      const targetOffset = (y * width + panel * (width / 3)) * 3
      panels[panel].copy(combined, targetOffset, sourceOffset, sourceOffset + (width / 3) * 3)
    }
  }
  // The source is deliberately a combined three-panel contact sheet; crops are derived below.
  const sourcePath = path.join(sourceDir, `${eq.key}-front.png`)
  const pngResult = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-vcodec', 'ppm', '-i', 'pipe:0', '-frames:v', '1', sourcePath], { input: ppm(width, height, combined) })
  if (pngResult.status !== 0) throw new Error(pngResult.stderr?.toString() || 'source ffmpeg failed')
  const profilePath = path.join(profileDir, `${eq.key}.jpeg`)
  ffmpegFile(['-i', sourcePath, '-vf', 'crop=600:900:0:0', '-frames:v', '1', '-q:v', '3', profilePath])
}

for (let i = 0; i < inspections.length; i += 1) {
  const inspection = inspections[i]
  const eq = equipment.find((candidate) => candidate.key === inspection.equipmentKey)
  const slots = [
    ['FRONT_VIEW', 0],
    ['LATERAL_VIEW', 600],
    ['SERIAL_PLATE', 1200],
  ]
  for (let slotIndex = 0; slotIndex < slots.length; slotIndex += 1) {
    const [slot, x] = slots[slotIndex]
    const item = manifest.imagePaths.croppedEvidence.files[i * 3 + slotIndex]
    if (!item) throw new Error(`manifest missing evidence ${inspection.key}/${slot}`)
    const jpeg = path.join(root, 'server', 'db', 'fixtures', 'demo', item.path)
    const sourcePath = path.join(sourceDir, `${eq.key}-front.png`)
    ffmpegFile(['-i', sourcePath, '-vf', `crop=600:900:${x}:0`, '-frames:v', '1', '-q:v', slot === 'SERIAL_PLATE' ? '2' : '4', jpeg])
    const encoded = await readFile(jpeg)
    await writeFile(path.join(evidenceDir, `${item.evidenceId}.jpeg`), encoded)
    item.sha256 = sha256(encoded)
  }
}

const files = [...manifest.imagePaths.croppedEvidence.files]
manifest.evidencePlaceholders = false
delete manifest.placeholdersDir
delete manifest.placeholderImageNote
manifest.imageGeneration = { method: 'B', description: 'Raster procedural sintético; cada fonte é um contato de três painéis e os crops são determinísticos por slot.' }
manifest.fileHashes.images = {
  sourcePanels: Object.fromEntries(await Promise.all(equipment.map(async (eq) => [`${eq.key}-front.png`, sha256(await readFile(path.join(sourceDir, `${eq.key}-front.png`)))]))),
  croppedEvidence: Object.fromEntries(files.map((item) => [item.path.replace('cropped-evidence/', ''), item.sha256])),
  profileImages: Object.fromEntries(await Promise.all(equipment.map(async (eq) => [`${eq.key}.jpeg`, sha256(await readFile(path.join(profileDir, `${eq.key}.jpeg`)))]))),
}
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

for (const dir of [sourceDir, cropDir, profileDir]) {
  for (const entry of await readdir(dir)) if (entry.startsWith('.tmp-')) await unlink(path.join(dir, entry))
}
console.log(JSON.stringify({ method: 'B', equipment: equipment.length, inspections: inspections.length, evidence: files.length, sources: equipment.length, profiles: equipment.length }, null, 2))
