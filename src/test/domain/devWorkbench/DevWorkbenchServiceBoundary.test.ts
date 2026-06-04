/**
 * @test-meta
 * title: 开发工作台服务边界锁
 * summary: 领域 · 开发工作台边界锁：约束开发工作台服务的事件尾部投影实现位置。
 * area: domain
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ServicePath = resolve(RootDir, 'src/main/execution/devWorkbench/Service.ts')

test('DevWorkbenchService keeps event tail projection as a private helper', () => {
  const source = readFileSync(ServicePath, 'utf-8')

  assert.match(source, /private buildRunEventTail/)
  assert.match(source, /kind: 'velaros\.devWorkbenchRunEventTail'/)
})
