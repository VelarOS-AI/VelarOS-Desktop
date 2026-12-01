import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as files from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { afterEach, mock, test } from 'bun:test'
import { c as archive } from 'tar'

// 本文件由测试运行器单独启动 Bun；只拦当前夹具 UUID 目录的 rm，其余 IO 保持真实。
const actualFiles = { ...files }
const actualRm = actualFiles.rm
const removalFailures = new Map<string, Error>()
await mock.module('node:fs/promises', () => ({
  ...actualFiles,
  rm: (...args: Parameters<typeof actualRm>): ReturnType<typeof actualRm> => {
    const failure = typeof args[0] === 'string' ? removalFailures.get(dirname(args[0])) : undefined
    return failure ? Promise.reject(failure) : actualRm(...args)
  },
}))

const { FeatureImport } = await import(
  '../../../../../src/main/infrastructure/storage/FeatureImport'
)
const { PluginStore } = await import('../../../../../src/main/infrastructure/storage/PluginStore')
const roots: string[] = []

afterEach(async () => {
  removalFailures.clear()
  for (const root of roots.splice(0)) await actualRm(root, { recursive: true, force: true })
})

async function rootDirectory(): Promise<string> {
  const root = await actualFiles.mkdtemp(join(tmpdir(), 'velaros-feature-cleanup-'))
  roots.push(root)
  return root
}

async function pluginFixture() {
  const root = await rootDirectory()
  const source = join(root, 'source')
  const catalog = resolve('resources/plugins')
  const directory = join(root, 'plugins')
  const store = new PluginStore(directory, catalog)
  const manifest = store.catalog().find((item) => item.id === 'markitdown')!
  await actualFiles.cp(join(catalog, manifest.id), source, { recursive: true })
  const path = join(root, 'plugin.tar.gz')
  await archive({ file: path, cwd: source, gzip: true }, ['plugin.json', 'skills'])
  const bytes = await actualFiles.readFile(path)
  return {
    directory,
    staging: join(directory, 'staging'),
    packages: join(directory, 'packages'),
    prepare: (validChecksum = true) =>
      store.prepare(
        manifest,
        new Response(new Uint8Array(bytes)),
        {
          size: bytes.length,
          sha256: validChecksum ? createHash('sha256').update(bytes).digest('hex') : '0'.repeat(64),
        },
        new AbortController().signal
      ),
  }
}

test('Feature 转换与暂存清理同时失败时保留两项错误', async () => {
  const root = await rootDirectory()
  const source = join(root, 'source')
  const staging = join(root, 'staging')
  await actualFiles.mkdir(source)
  await actualFiles.writeFile(
    join(source, 'feature.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'example',
      name: 'Example',
      description: '',
      version: '1.0.0',
      instructions: '../outside.md',
    })
  )
  const cleanupError = new Error('fixture Feature staging cleanup failed')
  removalFailures.set(staging, cleanupError)
  const importer = new FeatureImport(staging)
  const failure = await importer.prepare(source, new AbortController().signal).then(
    () => null,
    (error: unknown) => error
  )
  assert(failure instanceof AggregateError)
  assert.equal(failure.errors.length, 2)
  assert.equal(failure.errors[0].code, 'PERMISSION')
  assert.equal(failure.errors[1], cleanupError)
  assert.equal((await actualFiles.readdir(staging)).length, 1)
})

test('插件校验与暂存清理同时失败时保留校验原错', async () => {
  const f = await pluginFixture()
  const cleanupError = new Error('fixture plugin staging cleanup failed')
  removalFailures.set(f.staging, cleanupError)
  const failure = await f.prepare(false).then(
    () => null,
    (error: unknown) => error
  )
  assert(failure instanceof AggregateError)
  assert.equal(failure.errors.length, 2)
  assert.equal(failure.errors[0].code, 'VALIDATION')
  assert.match(failure.errors[0].message, /checksum/u)
  assert.equal(failure.errors[1], cleanupError)
  assert(!(await actualFiles.readdir(f.directory)).includes('packages'))
})

test('插件已移动后暂存清理失败，回收尚未交付的准备目录', async () => {
  const f = await pluginFixture()
  const cleanupError = new Error('fixture plugin staging cleanup failed')
  removalFailures.set(f.staging, cleanupError)
  const failure = await f.prepare().then(
    () => null,
    (error: unknown) => error
  )
  assert.equal(failure, cleanupError)
  assert.equal((await actualFiles.readdir(f.staging)).length, 1)
  assert.deepEqual(await actualFiles.readdir(f.packages), [])
})

test('准备目录回滚也失败时保留两项错误与未回收目录身份', async () => {
  const f = await pluginFixture()
  const cleanupError = new Error('fixture plugin staging cleanup failed')
  const rollbackError = new Error('fixture prepared directory rollback failed')
  removalFailures.set(f.staging, cleanupError)
  removalFailures.set(f.packages, rollbackError)
  const failure = await f.prepare().then(
    () => null,
    (error: unknown) => error
  )
  assert(failure instanceof AggregateError)
  assert.deepEqual(failure.errors, [cleanupError, rollbackError])
  const generations = await actualFiles.readdir(f.staging)
  assert.equal(generations.length, 1)
  assert.deepEqual(await actualFiles.readdir(f.packages), generations)
  assert(failure.message.includes(join(f.packages, generations[0]!)))
})
