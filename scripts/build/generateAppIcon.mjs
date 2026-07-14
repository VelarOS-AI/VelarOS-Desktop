// 用途：从品牌 SVG 单一真源渲染出打包用的应用图标。
//
// 输入：src/renderer/public/velaros-icon.svg（与 brandIcon.ts 的 VelarSailIconSvg 同一帆标）
// 输出：build/icon.png（1024×1024，透明圆角）——electron-builder 以 buildResources(build/)
//       下的 icon.png 为源，自动生成 mac 的 .icns 与 win 的 .ico。
//
// 用 @napi-rs/canvas（已是依赖）光栅化，无需额外的 SVG 渲染器。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createCanvas, loadImage } from '@napi-rs/canvas'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SVG_SOURCE = join(repoRoot, 'src', 'renderer', 'public', 'velaros-icon.svg')
const OUTPUT = join(repoRoot, 'build', 'icon.png')
const SIZE = 1024

const svg = await readFile(SVG_SOURCE)
const image = await loadImage(svg)

const canvas = createCanvas(SIZE, SIZE)
const ctx = canvas.getContext('2d')
ctx.drawImage(image, 0, 0, SIZE, SIZE)

await mkdir(dirname(OUTPUT), { recursive: true })
await writeFile(OUTPUT, canvas.toBuffer('image/png'))

console.log(`✓ 应用图标已生成: build/icon.png (${SIZE}×${SIZE})，源: src/renderer/public/velaros-icon.svg`)
