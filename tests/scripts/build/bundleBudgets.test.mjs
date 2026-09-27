import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { checkBundleBudgets } from '../../../scripts/build/checkBundleBudgets.mjs'

const MainSource = "import './chunks/session.mjs'\n"
const ChunkSource = 'export const session = "会话"\n'
const RendererSource = 'console.log("renderer")\n'
const RendererStyle = 'body{margin:0}\n'

function createFixture(t, chunkSource = ChunkSource) {
  const root = mkdtempSync(join(tmpdir(), 'velaros-bundle-budgets-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const mainRoot = join(root, 'build/electron/main')
  const rendererRoot = join(root, 'build/electron/renderer')
  mkdirSync(join(mainRoot, 'chunks'), { recursive: true })
  mkdirSync(join(rendererRoot, 'assets'), { recursive: true })
  writeFileSync(join(mainRoot, 'index.mjs'), MainSource)
  writeFileSync(join(mainRoot, 'chunks/session.mjs'), chunkSource)
  writeFileSync(
    join(rendererRoot, 'index.html'),
    [
      '<link rel="stylesheet" href="./assets/main.css">',
      '<script type="module" src="./assets/main.js"></script>',
    ].join('\n')
  )
  writeFileSync(join(rendererRoot, 'assets/main.js'), RendererSource)
  writeFileSync(join(rendererRoot, 'assets/main.css'), RendererStyle)
  return root
}

void test('counts native ESM entry and chunks in the main JavaScript budget', async (t) => {
  const metrics = await checkBundleBudgets(createFixture(t))

  assert.equal(metrics.mainEntry, Buffer.byteLength(MainSource))
  assert.equal(
    metrics.mainJavaScript,
    Buffer.byteLength(MainSource) + Buffer.byteLength(ChunkSource)
  )
  assert.equal(
    metrics.rendererStartup,
    Buffer.byteLength(RendererSource) + Buffer.byteLength(RendererStyle)
  )
})

void test('rejects oversized ESM chunks even when the main entry is small', async (t) => {
  const root = createFixture(t, Buffer.alloc(20_000_000, ' '))

  await assert.rejects(checkBundleBudgets(root), (error) => {
    assert.match(error.message, /Desktop bundle budget exceeded:/u)
    assert.match(error.message, /mainJavaScript:/u)
    assert.doesNotMatch(error.message, /mainEntry:/u)
    return true
  })
})
