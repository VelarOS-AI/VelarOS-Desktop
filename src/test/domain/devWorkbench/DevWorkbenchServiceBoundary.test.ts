/**
 * @test-meta
 * title: 开发工作台服务边界锁
 * summary: 领域 · 开发工作台边界锁：约束开发工作台服务的事件尾部投影跨层依赖。
 * area: domain
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ServicePath = resolve(RootDir, 'src/main/execution/devWorkbench/Service.ts')
const ServiceEventStreamsPath = resolve(
  RootDir,
  'src/main/execution/devWorkbench/ServiceEventStreams.ts'
)

test('DevWorkbenchService delegates event tail projection to ServiceEventStreams', () => {
  const source = readFileSync(ServicePath, 'utf-8')

  assert.equal(existsSync(ServiceEventStreamsPath), true, 'ServiceEventStreams.ts should exist')
  const eventStreamsSource = readFileSync(ServiceEventStreamsPath, 'utf-8')

  assert.match(eventStreamsSource, /function buildDevWorkbenchRunEventTail/)
  assert.match(source, /from '\.\/ServiceEventStreams'/)
  assert.equal(
    source.includes("kind: 'velaros.devWorkbenchRunEventTail'"),
    false,
    'DevWorkbenchService should not inline event tail response projection'
  )
})
