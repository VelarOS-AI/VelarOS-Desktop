// 用途：从同一份品牌 SVG 生成打包图标、正式版窗口图标和带 DEV 标记的开发图标。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createCanvas, loadImage } from '@napi-rs/canvas'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const publicDir = join(repoRoot, 'src', 'renderer', 'public')
const SVG_SOURCE = join(publicDir, 'velaros-icon.svg')
const PACKAGED_OUTPUT = join(repoRoot, 'resources', 'packaging', 'icon.png')
const PRODUCTION_OUTPUT = join(publicDir, 'velaros-icon.png')
const DEVELOPMENT_OUTPUT = join(publicDir, 'velaros-icon-dev.png')
const PACKAGED_ICON_SIZE = 1024
const WINDOW_ICON_SIZE = 512

const svg = await readFile(SVG_SOURCE)
const image = await loadImage(svg)

function createAppIcon(size, decorate) {
  const canvas = createCanvas(size, size)
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, 0, 0, size, size)
  decorate?.(context, size)
  return canvas.toBuffer('image/png')
}

function drawDevelopmentBadge(context, size) {
  const scale = size / PACKAGED_ICON_SIZE
  const badge = {
    x: 604 * scale,
    y: 738 * scale,
    width: 340 * scale,
    height: 170 * scale,
    radius: 52 * scale,
  }

  context.save()
  context.beginPath()
  context.roundRect(badge.x, badge.y, badge.width, badge.height, badge.radius)
  context.fillStyle = '#ed591c'
  context.fill()
  context.lineWidth = 10 * scale
  context.strokeStyle = 'rgba(255, 255, 255, 0.94)'
  context.stroke()

  context.fillStyle = '#ffffff'
  context.font = `800 ${104 * scale}px sans-serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText('DEV', badge.x + badge.width / 2, badge.y + badge.height / 2 + 4 * scale)
  context.restore()
}

await mkdir(dirname(PACKAGED_OUTPUT), { recursive: true })
await Promise.all([
  writeFile(PACKAGED_OUTPUT, createAppIcon(PACKAGED_ICON_SIZE)),
  writeFile(PRODUCTION_OUTPUT, createAppIcon(WINDOW_ICON_SIZE)),
  writeFile(DEVELOPMENT_OUTPUT, createAppIcon(WINDOW_ICON_SIZE, drawDevelopmentBadge)),
])

console.log(
  `✓ 应用图标已生成: resources/packaging/icon.png (${PACKAGED_ICON_SIZE}×${PACKAGED_ICON_SIZE})、` +
    `velaros-icon.png、velaros-icon-dev.png (${WINDOW_ICON_SIZE}×${WINDOW_ICON_SIZE})，` +
    '源: src/renderer/public/velaros-icon.svg'
)
