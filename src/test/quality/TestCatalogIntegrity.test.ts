/**
 * @test-meta
 * title: 测试目录完整性
 * summary: 质量元测试：测试目录扫描结果与全部测试文件及运行器元数据一致。
 * area: quality
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

interface CatalogItem {
  kind: string
  id: string
  path: string
  name: string
  summary: string
  runner: string
  needsBuild: boolean
  packageDir?: string | null
}

// @ts-expect-error scripts/quality/test-catalog.mjs is a Node ESM helper consumed at test runtime.
const { buildTestFileCatalog } = (await import('../../../scripts/quality/test-catalog.mjs')) as {
  buildTestFileCatalog: (rootDir: string) => {
    total: number
    items: CatalogItem[]
    groups: unknown[]
  }
}

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

test('test file catalog lists every app/package/eval test file', () => {
  const catalog = buildTestFileCatalog(RootDir)

  assert.ok(catalog.total >= 200, `expected a large catalog, got ${catalog.total}`)
  assert.ok(catalog.items.every((item: CatalogItem) => existsSync(resolve(RootDir, item.path))))
  assert.ok(catalog.items.every((item: CatalogItem) => item.kind === 'test-file'))
  assert.ok(catalog.groups.length > 0)

  const ids = catalog.items.map((item: CatalogItem) => item.id)
  assert.equal(new Set(ids).size, ids.length, 'duplicate catalog ids')

  assert.ok(
    catalog.items.some((item: CatalogItem) => item.path === 'src/test/shared/extensions.test.ts'),
    'missing known app test'
  )
  assert.ok(
    catalog.items.some((item: CatalogItem) => item.path === 'packages/workspace/test/workspace.test.mjs'),
    'missing known package test'
  )
  assert.ok(
    catalog.items.some((item: CatalogItem) => item.path === 'tests/eval/mock/smoke.eval.test.ts'),
    'missing eval test'
  )
  assert.ok(
    !catalog.items.some((item: CatalogItem) => item.path === 'packages/workspace/test/smoke.mjs'),
    'deleted orphan smoke.mjs must not appear'
  )
  assert.ok(
    catalog.items.some((item: CatalogItem) => item.path === 'packages/workspace/test/production.test.mjs'),
    'production.test.mjs should be cataloged'
  )

  const missingMeta = catalog.items.filter(
    (item: CatalogItem) => /[A-Za-z]{4,}/.test(`${item.name} ${item.summary}`)
  )
  assert.deepEqual(
    missingMeta.map((item: CatalogItem) => item.path),
    [],
    'test summaries should be Chinese-only'
  )
})

test('test file catalog entries expose runnable metadata', () => {
  const catalog = buildTestFileCatalog(RootDir)
  const appItem = catalog.items.find((item: CatalogItem) => item.path.endsWith('extensions.test.ts'))
  const pkgItem = catalog.items.find((item: CatalogItem) => item.path.endsWith('workspace.test.mjs'))

  assert.ok(appItem)
  assert.equal(appItem.runner, 'bun')
  assert.equal(appItem.needsBuild, false)
  assert.ok(appItem.name.length > 0)
  assert.ok(appItem.summary.length > 0)

  assert.ok(pkgItem)
  assert.equal(pkgItem.runner, 'node')
  assert.equal(pkgItem.needsBuild, true)
  assert.equal(pkgItem.packageDir, 'packages/workspace')
})
