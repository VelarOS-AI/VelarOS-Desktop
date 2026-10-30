// 用途：用真实 Chromium 字形验证 PPTX 刻度不会重复缩放，放映后不丢字体。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('PPTX chart labels stay inside the SVG across scale and slideshow reparenting', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-pptx-layout-'))
  const require = createRequire(import.meta.url)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(
    require('electron'),
    [fileURLToPath(new URL('./pptx-chart-layout.fixture.mjs', import.meta.url)), directory],
    { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })
  const timer = setTimeout(() => child.kill(), 30000)
  try {
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', resolve)
    })
    assert.equal(code, 0, output)
    assert.match(output, /PPTX_CHART_LAYOUT_PASS/)
  } finally {
    clearTimeout(timer)
    if (child.exitCode === null) child.kill()
  }
})
