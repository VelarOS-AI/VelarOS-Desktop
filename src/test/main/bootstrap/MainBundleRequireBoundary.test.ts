/**
 * @test-meta
 * title: 捆绑加载边界锁边界锁
 * summary: 主进程 · 启动边界锁：约束捆绑加载边界锁的跨层依赖与违规用法。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

const MainBundledPackageSources = [
  'packages/office-tools/src/officeShared.ts',
  'packages/workspace/src/core/defaults.ts',
  'src/main/codeIntelligence/codegraph/CodeGraphBinaryResolver.ts',
] as const

test('main-bundled package sources do not createRequire from import.meta.url directly', () => {
  const unsafeSources = MainBundledPackageSources.filter((relativePath) => {
    const source = readFileSync(resolve(RootDir, relativePath), 'utf8')
    return source.includes('createRequire(import.meta.url)')
  })

  assert.deepEqual(unsafeSources, [])
})
