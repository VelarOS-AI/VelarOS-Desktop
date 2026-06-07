/**
 * @test-meta
 * title: 开屏动画时序
 * summary: 渲染层 · 启动性能：开屏遮罩退场时长保持短促，并与运行时常量一致。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

test('startup reveal duration stays short and matches CSS animation duration', () => {
  const constantsSource = readFileSync(resolve(RendererDir, 'runtime/startupConstants.ts'), 'utf8')
  const cssSource = readFileSync(resolve(RendererDir, 'styles/entry/base/startup-part-2.css'), 'utf8')
  const constantMatch = /StartupRevealDurationMs\s*=\s*(\d+)/u.exec(constantsSource)
  const cssMatch = /animation:\s*startup-intro-reveal\s+(\d+)ms/u.exec(cssSource)

  assert.ok(constantMatch)
  assert.ok(cssMatch)

  const runtimeDuration = Number(constantMatch[1])
  const cssDuration = Number(cssMatch[1])

  assert.equal(runtimeDuration, cssDuration)
  assert.ok(runtimeDuration <= 360)
})

test('startup sequence mounts app runtime while intro is still loading', () => {
  const source = readFileSync(resolve(RendererDir, 'runtime/StartupSequence.tsx'), 'utf8')

  assert.match(source, /const shouldRenderRuntime = true/u)
  assert.doesNotMatch(source, /const shouldRenderRuntime = phase !== ['"]loading['"]/u)
})
