/**
 * @test-meta
 * title: 主窗口 WebPreferences 安全位
 * summary: 主进程 · 启动：验证主窗口最终钉死 contextIsolation、nodeIntegration 和 sandbox。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(TestDir, '../../../..')
const WindowManagerPath = resolve(RootDir, 'src/main/bootstrap/WindowManager.ts')

function readWindowManagerSource(): string {
  return readFileSync(WindowManagerPath, 'utf8')
}

function getCreateWindowOptionsWebPreferencesBlock(): string {
  const source = readWindowManagerSource()
  const start = source.indexOf('webPreferences: {', source.indexOf('private createWindowOptions'))
  const end = source.indexOf('\n      },\n    }\n  }', start)

  assert.notEqual(start, -1, 'expected createWindowOptions webPreferences block')
  assert.notEqual(end, -1, 'expected createWindowOptions webPreferences block end')

  return source.slice(start, end)
}

test('main window security webPreferences override caller supplied values last', () => {
  const block = getCreateWindowOptionsWebPreferencesBlock()
  const spreadIndex = block.indexOf('...(windowOptions.webPreferences ?? {})')

  assert.notEqual(spreadIndex, -1, 'expected caller webPreferences spread')

  for (const requiredOption of [
    'contextIsolation: true',
    'nodeIntegration: false',
    'sandbox: true',
  ]) {
    const optionIndex = block.indexOf(requiredOption)

    assert.ok(
      optionIndex > spreadIndex,
      `${requiredOption} must be pinned after caller webPreferences spread.`
    )
  }
})
