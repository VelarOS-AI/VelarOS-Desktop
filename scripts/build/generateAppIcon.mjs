// 用途：从品牌 SVG 单一真源渲染出生产打包图标和带 DEV 标记的开发图标。
//
// 输入：apps/desktop/src/renderer/public/velaros-icon.svg（与 brandIcon.ts 的 VelarSailIconSvg 同一帆标）
// 输出：build/icon.png（1024×1024，透明圆角）——electron-builder 以 buildResources(build/)
//       下的 icon.png 为源，自动生成 mac 的 .icns 与 win 的 .ico；
//       apps/desktop/src/renderer/public/velaros-icon-dev.png（512×512）供未打包开发进程使用。
//
// 用 @napi-rs/canvas（已是依赖）光栅化，无需额外的 SVG 渲染器。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createCanvas, loadImage } from '@napi-rs/canvas'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SVG_SOURCE = join(repoRoot, 'apps/desktop/src', 'renderer', 'public', 'velaros-icon.svg')
const PACKAGED_OUTPUT = join(repoRoot, 'build', 'icon.png')
const DEVELOPMENT_OUTPUT = join(
  repoRoot,
  'apps/desktop/src',
  'renderer',
  'public',
  'velaros-icon-dev.png'
)
const PACKAGED_ICON_SIZE = 1024
const DEVELOPMENT_ICON_SIZE = 512

const svg = await readFile(SVG_SOURCE)
const image = await loadImage(svg)

function createAppIcon(size, decorate) {
  const canvas = createCanvas(size, size)
  const context = canvas.getContext('2d')
  context.drawImage(image, 0, 0, size, size)
  decorate?.(context, size)
  return canvas.toBuffer('image/png')
}

function drawDevelopmentBadge(context, size) {
  const scale = size / 1024
  const badge = {
    x: 540 * scale,
    y: 92 * scale,
    width: 340 * scale,
    height: 170 * scale,
    radius: 52 * scale,
  }

  context.save()
  context.beginPath()
  context.roundRect(badge.x, badge.y, badge.width, badge.height, badge.radius)
  context.fillStyle = '#f97316'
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
await mkdir(dirname(DEVELOPMENT_OUTPUT), { recursive: true })
await Promise.all([
  writeFile(PACKAGED_OUTPUT, createAppIcon(PACKAGED_ICON_SIZE)),
  writeFile(
    DEVELOPMENT_OUTPUT,
    createAppIcon(DEVELOPMENT_ICON_SIZE, drawDevelopmentBadge)
  ),
])

console.log(
  `✓ 应用图标已生成: build/icon.png (${PACKAGED_ICON_SIZE}×${PACKAGED_ICON_SIZE})、` +
    `apps/desktop/src/renderer/public/velaros-icon-dev.png (${DEVELOPMENT_ICON_SIZE}×${DEVELOPMENT_ICON_SIZE})，` +
    '源: apps/desktop/src/renderer/public/velaros-icon.svg'
)
