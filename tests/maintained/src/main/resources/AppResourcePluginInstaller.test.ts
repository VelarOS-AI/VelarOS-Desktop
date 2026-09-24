import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, test } from 'node:test'
import * as tar from 'tar'

import { AppResourcePluginInstaller } from '../../../../../src/main/platform/infrastructure/resources/AppResourcePluginInstaller'

const roots: string[] = []
const installers: AppResourcePluginInstaller[] = []
afterEach(async () => {
  await Promise.all(installers.splice(0).map((installer) => installer.dispose()))
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function fixture(
  change?: (artifact: { file: string; sha256: string; size: number }) => void
) {
  const root = await mkdtemp(join(tmpdir(), 'desktop-plugin-install-'))
  roots.push(root)
  const input = join(root, 'input')
  const installRoot = join(root, 'installed')
  await mkdir(join(input, 'markitdown-test'), { recursive: true })
  await writeFile(join(input, 'markitdown-test', 'package.json'), '{"version":"2.0.0"}')
  const archive = join(root, 'markitdown-test.tar.gz')
  await tar.c({ gzip: true, file: archive, cwd: input }, ['markitdown-test'])
  const bytes = await readFile(archive)
  const artifact = {
    file: 'markitdown-test.tar.gz',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
  }
  change?.(artifact)
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      plugins: { markitdown: { version: '2.0.0', platforms: { 'test-cpu': artifact } } },
    })
  )
  const installer = new AppResourcePluginInstaller({
    installRoot: () => installRoot,
    artifactBase: () => pathToFileURL(root).href,
    fetchImpl: fetch,
    platform: 'test',
    arch: 'cpu',
    now: () => 123,
  })
  installers.push(installer)
  return { root, installRoot, installer, bytes }
}

async function previousInstallation(root: string) {
  await mkdir(join(root, 'markitdown'), { recursive: true })
  await writeFile(join(root, 'markitdown', 'previous.txt'), 'working version')
}

test('coalesces reentrant installs and replaces the installed directory before activating', async () => {
  const { installer, installRoot } = await fixture()
  await previousInstallation(installRoot)
  let activationCount = 0
  const phases: string[] = []
  const nested: Promise<void>[] = []
  installer.registerRuntimeSynchronizer('markitdown', async () => {
    activationCount += 1
    assert.equal(
      JSON.parse(
        await readFile(join(installRoot, 'markitdown', 'markitdown-test', 'package.json'), 'utf8')
      ).version,
      '2.0.0'
    )
  })
  installer.subscribe(() => {
    const state = installer.installState('markitdown')
    if (state) phases.push(state.phase)
    if (state?.phase === 'downloading') nested.push(installer.install('markitdown'))
  })
  const running = installer.install('markitdown')
  assert.equal(installer.installState('markitdown')?.phase, 'downloading')
  assert.equal(installer.install('markitdown'), running)
  await running
  assert(nested.length > 0)
  assert(nested.every((promise) => promise === running))
  assert.equal(activationCount, 1)
  assert.equal(installer.installState('markitdown'), null)
  assert.deepEqual(await readdir(installRoot), ['markitdown'])
  assert(
    phases.includes('verifying') && phases.includes('extracting') && phases.includes('activating')
  )
  const marker = JSON.parse(
    await readFile(join(installRoot, 'markitdown', '.velaros-resource.json'), 'utf8')
  )
  assert.equal(marker.installedAt, 123)
  assert.equal(marker.platform, 'test')
})

for (const [label, change, expected] of [
  [
    'checksum',
    (artifact: { sha256: string }) => {
      artifact.sha256 = '0'.repeat(64)
    },
    'checksum-mismatch',
  ],
  [
    'size',
    (artifact: { size: number }) => {
      artifact.size += 1
    },
    'artifact-size-mismatch',
  ],
  [
    'oversized body',
    (artifact: { size: number }) => {
      artifact.size -= 1
    },
    'artifact-size-mismatch',
  ],
  [
    'path traversal',
    (artifact: { file: string }) => {
      artifact.file = '../outside.tar.gz'
    },
    'manifest-invalid',
  ],
] as const) {
  test(`${label} failure preserves the previous installation and skips activation`, async () => {
    const { installer, installRoot } = await fixture(change)
    await previousInstallation(installRoot)
    let activated = false
    installer.registerRuntimeSynchronizer('markitdown', () => {
      activated = true
    })
    await installer.install('markitdown')
    assert.equal(installer.installState('markitdown')?.error, expected)
    assert.equal(
      await readFile(join(installRoot, 'markitdown', 'previous.txt'), 'utf8'),
      'working version'
    )
    assert.deepEqual(await readdir(installRoot), ['markitdown'])
    assert.equal(activated, false)
  })
}

test('shutdown cancels a stalled download and leaves the installed resource intact', async () => {
  const { root, installRoot, bytes } = await fixture()
  await previousInstallation(installRoot)
  let streamCancelled = false
  let activate = false
  const manifest = await readFile(join(root, 'manifest.json'), 'utf8')
  let downloadStarted!: () => void
  const started = new Promise<void>((resolve) => {
    downloadStarted = resolve
  })
  const installer = new AppResourcePluginInstaller({
    installRoot: () => installRoot,
    artifactBase: () => 'https://resources.test/',
    platform: 'test',
    arch: 'cpu',
    fetchImpl: (async (input) => {
      if (String(input).endsWith('manifest.json')) return new Response(manifest)
      downloadStarted()
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, 2))
          },
          cancel() {
            streamCancelled = true
          },
        })
      )
    }) as typeof fetch,
  })
  installers.push(installer)
  installer.registerRuntimeSynchronizer('markitdown', () => {
    activate = true
  })
  const running = installer.install('markitdown')
  await started
  const closing = installer.dispose()
  assert.equal(installer.dispose(), closing)
  await closing
  await running
  assert.equal(streamCancelled, true)
  assert.equal(activate, false)
  assert.equal(
    await readFile(join(installRoot, 'markitdown', 'previous.txt'), 'utf8'),
    'working version'
  )
  assert.deepEqual(await readdir(installRoot), ['markitdown'])
  await installer.install('markitdown')
  assert.equal(activate, false)
})

test('shutdown waits for an activation callback already in progress', async () => {
  const { installer } = await fixture()
  let release!: () => void
  let entered!: () => void
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  installer.registerRuntimeSynchronizer('markitdown', async () => {
    entered()
    await waiting
  })
  const synchronization = installer.synchronizeRuntime('markitdown')
  await ready
  let closed = false
  const closing = installer.dispose().then(() => {
    closed = true
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(closed, false)
  release()
  await closing
  await synchronization
  assert.equal(closed, true)
})
