/**
 * @test-meta
 * title: 终端展示
 * summary: 渲染层 · 功能：验证终端 prompt 与会话标题格式。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  buildWorkbenchTerminalSessionTitle,
  formatWorkbenchTerminalPrompt,
} from '../../../../renderer/src/features/workbench/models/commands/workbenchTerminalPresentation'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('workbench terminal prompt uses folder name and shell marker', () => {
  assert.equal(
    formatWorkbenchTerminalPrompt({
      id: 'session-1',
      title: 'Local',
      shell: '/bin/zsh',
      cwd: '/Users/mac/VelarOS-Desktop',
      input: '',
      isRunning: true,
      lines: [],
    }),
    'VelarOS-Desktop % '
  )
})

test('workbench terminal header keeps only create and collapse controls', () => {
  const source = readRendererFile(
    'features/workbench/components/terminal/WorkbenchTerminalToolChrome.tsx'
  )

  assert.match(source, /PlusIcon/u)
  assert.match(source, /MinusIcon/u)
  assert.match(source, /onCreateTerminalSession/u)
  assert.match(source, /onToggleCollapsed/u)
  assert.doesNotMatch(source, /CaretDownIcon/u)
  assert.doesNotMatch(source, /StopIcon/u)
  assert.doesNotMatch(source, /terminalStop/u)
  assert.doesNotMatch(source, /onStopTerminalSession/u)
})

test('workbench terminal session titles follow local naming', () => {
  assert.equal(
    buildWorkbenchTerminalSessionTitle(0, {
      local: '本地',
      localIndexed: (index) => `本地 (${index})`,
    }),
    '本地'
  )
  assert.equal(
    buildWorkbenchTerminalSessionTitle(1, {
      local: '本地',
      localIndexed: (index) => `本地 (${index})`,
    }),
    '本地 (2)'
  )
})
