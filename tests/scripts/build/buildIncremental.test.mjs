import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'

import {
  acquireBuildLock,
  electronInputFingerprint,
  readBuildCache,
} from '../../../scripts/build/buildIncremental.mjs'

const BuildModuleUrl = new URL('../../../scripts/build/buildIncremental.mjs', import.meta.url)

function createFixture(t) {
  const temporaryRoot = realpathSync(tmpdir())
  const prefix = 'velaros-incremental-owner-'
  const directory = mkdtempSync(join(temporaryRoot, prefix))
  const lockPath = join(directory, 'build.lock')
  const children = []
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    const actual = realpathSync(directory)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith(prefix))
    rmSync(actual, { recursive: true, force: true })
  })
  return {
    directory,
    lockPath,
    startOwner() {
      const worker = join(directory, 'owner.mjs')
      writeFileSync(
        worker,
        [
          `import { acquireBuildLock } from ${JSON.stringify(BuildModuleUrl.href)}`,
          'const release = acquireBuildLock(process.argv[2])',
          "process.once('message', () => { release(); process.disconnect() })",
          'process.send({ pid: process.pid })',
        ].join('\n')
      )
      const child = fork(worker, [lockPath], {
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        windowsHide: true,
      })
      children.push(child)
      return child
    },
  }
}

test('invalid current caches become empty mutable stage records without rewriting the cache', (t) => {
  const fixture = createFixture(t)
  const cachePath = join(fixture.directory, 'cache.json')
  const empty = { schemaVersion: 1, stages: {} }
  assert.deepEqual(readBuildCache(cachePath), empty)
  assert.equal(existsSync(cachePath), false)
  for (const bytes of [
    '{',
    'null',
    JSON.stringify({ schemaVersion: 1, stages: null }),
    JSON.stringify({ schemaVersion: 1, stages: [] }),
    JSON.stringify({
      schemaVersion: 1,
      stages: { 'electron-app': { inputFingerprint: 'source' } },
    }),
  ]) {
    writeFileSync(cachePath, bytes)
    const cache = readBuildCache(cachePath)
    assert.deepEqual(cache, empty)
    cache.stages['electron-app'] = { inputFingerprint: 'source', outputFingerprint: 'output' }
    assert.equal(readFileSync(cachePath, 'utf8'), bytes)
  }
  const valid = {
    schemaVersion: 1,
    stages: { 'electron-app': { inputFingerprint: 'source', outputFingerprint: 'output' } },
  }
  writeFileSync(cachePath, JSON.stringify(valid))
  assert.deepEqual(readBuildCache(cachePath), valid)
})

test('package module bytes and manifest changes invalidate the Electron input', (t) => {
  const { directory } = createFixture(t)
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({ dependencies: { '@velaros-ai/velaros': '1.0.0' } })
  )
  const packageRoot = join(directory, 'node_modules/@velaros-ai/velaros')
  mkdirSync(join(packageRoot, 'dist'), { recursive: true })
  mkdirSync(join(packageRoot, 'modules/core/dist'), { recursive: true })
  const manifestPath = join(packageRoot, 'package.json')
  const manifest = {
    name: '@velaros-ai/velaros',
    version: '1.0.0',
    exports: { '.': './dist/index.js', './core': './modules/core/dist/index.js' },
  }
  writeFileSync(manifestPath, JSON.stringify(manifest))
  writeFileSync(join(packageRoot, 'dist/index.js'), 'export const desktop = 1\n')
  const corePath = join(packageRoot, 'modules/core/dist/index.js')
  writeFileSync(corePath, 'export const core = 1\n')
  const initial = electronInputFingerprint(directory)
  assert.equal(electronInputFingerprint(directory), initial)

  writeFileSync(corePath, 'export const core = 2\n')
  const changedModule = electronInputFingerprint(directory)
  assert.notEqual(changedModule, initial)

  writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: '1.0.1' }))
  assert.notEqual(electronInputFingerprint(directory), changedModule)
})

test('empty, incomplete and malformed locks retain their unknown ownership', (t) => {
  const { lockPath } = createFixture(t)
  mkdirSync(lockPath)
  assert.throws(() => acquireBuildLock(lockPath), /构建锁身份未知/u)
  assert.deepEqual(readdirSync(lockPath), [])

  const pendingOwner = join(lockPath, `${process.pid}-${randomUUID()}.json`)
  for (const bytes of ['', '{']) {
    writeFileSync(pendingOwner, bytes)
    assert.throws(() => acquireBuildLock(lockPath), /构建锁身份未知/u)
    assert.equal(readFileSync(pendingOwner, 'utf8'), bytes)
  }
  unlinkSync(pendingOwner)
  rmdirSync(lockPath)
  writeFileSync(lockPath, 'unknown owner')
  assert.throws(() => acquireBuildLock(lockPath), /构建锁身份未知/u)
  assert.equal(readFileSync(lockPath, 'utf8'), 'unknown owner')
})

test(
  'a real owner excludes contenders, preserves a successor on release and can be reclaimed after exit',
  { timeout: 10_000 },
  async (t) => {
    const fixture = createFixture(t)
    const child = fixture.startOwner()
    const exited = once(child, 'exit')
    const [owner] = await once(child, 'message')
    assert.equal(owner.pid, child.pid)
    assert.throws(
      () => acquireBuildLock(fixture.lockPath),
      new RegExp(`正在运行（pid ${child.pid}）`, 'u')
    )

    const displaced = join(fixture.directory, 'displaced.lock')
    renameSync(fixture.lockPath, displaced)
    const releaseSuccessor = acquireBuildLock(fixture.lockPath)
    const successorNames = readdirSync(fixture.lockPath)
    child.send('release')
    const [code, signal] = await exited
    assert.equal(code, 0)
    assert.equal(signal, null)
    assert.deepEqual(readdirSync(fixture.lockPath), successorNames)
    assert.equal(releaseSuccessor(), true)
    assert.equal(existsSync(fixture.lockPath), false)

    // 被移走的旧记录来自刚退出的真实进程；只有此时才允许回收并重新取得锁。
    const staleNames = readdirSync(displaced)
    renameSync(displaced, fixture.lockPath)
    const releaseReclaimed = acquireBuildLock(fixture.lockPath)
    assert.notDeepEqual(readdirSync(fixture.lockPath), staleNames)
    assert.equal(releaseReclaimed(), true)
    assert.equal(existsSync(fixture.lockPath), false)
  }
)
