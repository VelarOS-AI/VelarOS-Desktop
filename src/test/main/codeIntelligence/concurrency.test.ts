/**
 * @test-meta
 * title: 代码智能模块
 * summary: 主进程 · 代码智能代码智能：本模块的符号、图谱与并发解析。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { AsyncSemaphore } from '../../../main/codeIntelligence/codegraph/concurrency'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const CodeIntelligenceRuntimeSourcePath = resolve(RootDir, 'src/main/codeIntelligence/Runtime.ts')

test('CodeIntelligence runtime routes process timeouts through TimerScope', () => {
  const source = readFileSync(CodeIntelligenceRuntimeSourcePath, 'utf8')

  assert.match(source, /TimerScope/)
  assert.doesNotMatch(source, /\b(?:setTimeout|clearTimeout)\s*\(/)
})

test('CodeIntelligence runtime force-kills CLI processes that outlive timeout SIGTERM', () => {
  const source = readFileSync(CodeIntelligenceRuntimeSourcePath, 'utf8')

  assert.match(source, /child\.kill\('SIGTERM'\)/)
  assert.match(source, /child\.kill\('SIGKILL'\)/)
  assert.match(source, /codegraph-cli-force-kill/)
})

test('AsyncSemaphore caps concurrent tasks', async () => {
  const semaphore = new AsyncSemaphore(2)
  let active = 0
  let peak = 0

  const task = () =>
    semaphore.run(async () => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 10))
      active -= 1
      return active
    })

  await Promise.all(Array.from({ length: 8 }, () => task()))

  assert.equal(peak, 2)
  assert.equal(active, 0)
})

test('AsyncSemaphore releases on task failure', async () => {
  const semaphore = new AsyncSemaphore(1)

  await assert.rejects(
    semaphore.run(async () => {
      throw new Error('boom')
    })
  )

  const result = await semaphore.run(async () => 'ok')
  assert.equal(result, 'ok')
})
