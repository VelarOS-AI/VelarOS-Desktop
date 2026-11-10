import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'

import { verifyElectronOutput } from '../../../scripts/build/verifyElectronOutput.mjs'

const fixtures = []

afterEach(() => {
  for (const fixture of fixtures.splice(0)) rmSync(fixture, { force: true, recursive: true })
})

const RendererHtml = [
  '<head>',
  '  <link rel="stylesheet" crossorigin href="./assets/global-styles-Ab1_c.css">',
  '  <link rel="stylesheet" crossorigin href="./assets/MessageBubble-Cd2-e.css">',
  '</head>',
  '',
].join('\n')

function createFixture(
  mainSource,
  preloadSource = 'module.exports = {}\n',
  rendererHtml = RendererHtml
) {
  const root = mkdtempSync(join(tmpdir(), 'velaros-electron-output-'))
  fixtures.push(root)
  mkdirSync(join(root, 'build/electron/main'), { recursive: true })
  mkdirSync(join(root, 'build/electron/preload'), { recursive: true })
  mkdirSync(join(root, 'build/electron/renderer'), { recursive: true })
  writeFileSync(join(root, 'package.json'), '{"main":"./build/electron/main/index.mjs"}\n')
  writeFileSync(join(root, 'build/electron/main/index.mjs'), mainSource)
  writeFileSync(join(root, 'build/electron/preload/index.js'), preloadSource)
  writeFileSync(join(root, 'build/electron/renderer/index.html'), rendererHtml)
  return root
}

void test('accepts a non-empty Electron entry matching package.json#main', () => {
  const root = createFixture("console.log('VELAROS_MAC_LAUNCH_SMOKE_OK')\n")
  assert.doesNotThrow(() => verifyElectronOutput(root))
})

void test('rejects stale workspace SDKs even when root SDK and all Electron outputs are current', () => {
  const root = createFixture("console.log('VELAROS_MAC_LAUNCH_SMOKE_OK')\n")
  const name = '@velaros-ai/capabilities'
  const specification =
    'https://github.com/VelarOS-AI/VelarOS-Platform/releases/download/v0.7.8/velaros-ai-capabilities-0.9.7.tgz'
  const workspace = join(root, 'packages/ipc')
  for (const [directory, version] of [
    [root, '0.9.7'],
    [workspace, '0.9.5'],
  ]) {
    const installed = join(directory, 'node_modules', name)
    mkdirSync(installed, { recursive: true })
    writeFileSync(join(installed, 'package.json'), JSON.stringify({ name, version }))
    writeFileSync(
      join(directory, 'package.json'),
      JSON.stringify({
        main: './build/electron/main/index.mjs',
        dependencies: { [name]: specification },
      })
    )
  }
  assert.throws(
    () => verifyElectronOutput(root),
    /packages[\\/]ipc \/ @velaros-ai\/capabilities.*0\.9\.5/u
  )
})

void test('rejects an empty main facade before launch or packaging', () => {
  const root = createFixture('')
  assert.throws(() => verifyElectronOutput(root), /Electron main 产物缺失或为空/u)
})

void test('rejects a non-empty chunk that no longer contains the real startup path', () => {
  const root = createFixture('module.exports = {}\n')
  assert.throws(() => verifyElectronOutput(root), /疑似被错误 tree-shake/u)
})

void test('rejects a main bundle containing the Electron installer bootstrap', () => {
  const root = createFixture(
    "console.log('VELAROS_MAC_LAUNCH_SMOKE_OK', 'Downloading Electron binary...')\n"
  )
  assert.throws(() => verifyElectronOutput(root), /递归自启动/u)
})

void test('rejects a preload bundle containing the Electron installer bootstrap', () => {
  const root = createFixture(
    "console.log('VELAROS_MAC_LAUNCH_SMOKE_OK')\n",
    "console.log('Downloading Electron binary...')\n"
  )
  assert.throws(() => verifyElectronOutput(root), /renderer 将无法获得 IPC 桥/u)
})

void test('rejects a renderer whose first stylesheet is not the global stylesheet', () => {
  const root = createFixture(
    "console.log('VELAROS_MAC_LAUNCH_SMOKE_OK')\n",
    undefined,
    [
      '<head>',
      '  <link rel="stylesheet" crossorigin href="./assets/MessageBubble-Cd2-e.css">',
      '  <link rel="stylesheet" crossorigin href="./assets/global-styles-Ab1_c.css">',
      '</head>',
      '',
    ].join('\n')
  )
  assert.throws(() => verifyElectronOutput(root), /第一张样式表不是全局样式表/u)
})

void test('rejects a main manifest pointing at a CommonJS entry', () => {
  const root = createFixture("console.log('VELAROS_MAC_LAUNCH_SMOKE_OK')")
  writeFileSync(join(root, 'package.json'), '{"main":"./build/electron/main/index.js"}')
  assert.throws(() => verifyElectronOutput(root), /原生 ESM/u)
})
