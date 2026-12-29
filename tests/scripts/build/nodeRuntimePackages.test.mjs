import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { inventory } from '@velaros-ai/host-build/nodeRuntime'
import { NodeDefaultPackages, nodeRuntimePackages } from '@velaros-ai/velaros/script'

import { installedPackage } from '../../../scripts/build/externalEsmArchive.mjs'
import {
  assertNodeRuntimePackages,
  prepareNodeRuntimePackages,
  reuseSignedMacRuntimePackages,
} from '../../../scripts/build/nodeRuntimePackages.mjs'

test('packaged Desktop exposes the same base imports as development in isolation', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-desktop-defaults-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'node-runtime')
  await prepareNodeRuntimePackages(join(import.meta.dirname, '../../..'), directory)
  const defaults = nodeRuntimePackages.defaults(directory)
  assert.deepEqual(
    defaults.map(({ name }) => name),
    ['execa', 'globby', 'diff']
  )
  assert.deepEqual(
    defaults,
    nodeRuntimePackages.defaults().map((pkg) => ({ ...pkg, directory }))
  )
  assert.ok((await assertNodeRuntimePackages(directory, process.execPath)) > 0)
})

const packages = Object.fromEntries(NodeDefaultPackages.map((name) => [name, '1.0.0']))

async function seedPackages(directory, signedBytes, resource = 'original') {
  await mkdir(directory, { recursive: true })
  const dependencies = { ...packages, npm: '1.0.0' }
  await writeFile(join(directory, 'package.json'), JSON.stringify({ dependencies }))
  for (const [name, version] of Object.entries(packages)) {
    const moduleRoot = join(directory, 'node_modules', name)
    await mkdir(moduleRoot, { recursive: true })
    await writeFile(join(moduleRoot, 'package.json'), JSON.stringify({ name, version }))
  }
  const binary = join(directory, 'rg')
  await writeFile(binary, signedBytes, { mode: 0o755 })
  await writeFile(join(directory, 'resource.txt'), resource)
  const executables = []
  const files = await inventory(directory, directory, executables)
  const manifest = JSON.stringify({ packages, installers: { npm: '1.0.0' }, files, executables })
  await writeFile(join(directory, 'manifest.json'), manifest)
  return { binary, manifest }
}

test('a new signature timestamp leaves both Mac seed bytes and the manifest unchanged', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-mac-seed-reuse-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const destination = join(root, 'current')
  const reference = join(root, 'previous')
  const current = await seedPackages(destination, 'signed with a new timestamp')
  const previous = await seedPackages(reference, 'signed with the old timestamp')
  assert.notEqual(current.manifest, previous.manifest)
  const codeIdentity = async (path) => {
    assert.ok(path === current.binary || path === previous.binary)
    return [['arm64', 'a'.repeat(64)]]
  }
  assert.equal(await reuseSignedMacRuntimePackages(destination, reference, { codeIdentity }), true)
  assert.equal(await readFile(current.binary, 'utf8'), 'signed with the old timestamp')
  assert.equal(await readFile(join(destination, 'manifest.json'), 'utf8'), previous.manifest)
})

for (const changed of ['native code', 'ordinary resource', 'tampered prior binary']) {
  test(`Mac seed reuse rejects ${changed}`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-mac-seed-reuse-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const destination = join(root, 'current')
    const reference = join(root, 'previous')
    const current = await seedPackages(destination, 'signed new', changed)
    const previous = await seedPackages(
      reference,
      'signed old',
      changed === 'ordinary resource' ? 'old contents' : changed
    )
    const codeIdentity = async (path) => {
      assert.equal(changed, 'native code')
      return [['arm64', (path === current.binary ? 'a' : 'b').repeat(64)]]
    }
    const reuse = () => reuseSignedMacRuntimePackages(destination, reference, { codeIdentity })
    if (changed === 'tampered prior binary') {
      await writeFile(previous.binary, 'manipulated bytes')
      await assert.rejects(reuse, /文件缺失、增加或被改动/u)
    } else {
      assert.equal(await reuse(), false)
    }
    assert.equal(await readFile(current.binary, 'utf8'), 'signed new')
    assert.equal(await readFile(join(destination, 'manifest.json'), 'utf8'), current.manifest)
  })
}

test('resource dependency lookup preserves npm packages sharing a Node built-in name', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-builtin-package-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, 'node_modules/string_decoder')
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({ name: 'string_decoder', version: '1.3.0' })
  )
  assert.equal(installedPackage('string_decoder', root).manifest.version, '1.3.0')
  assert.throws(() => installedPackage('velaros-missing-package-probe', root), /未安装/)
})

test('resource integrity rejects changed, missing and extra bytes before launching Node', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-node-integrity-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      packages,
      files: { 'artifact.js': createHash('sha256').update('original').digest('hex') },
    })
  )
  for (const corruption of ['changed', 'missing', 'extra']) {
    await writeFile(join(root, 'artifact.js'), corruption === 'changed' ? 'changed' : 'original')
    if (corruption === 'missing') await rm(join(root, 'artifact.js'))
    if (corruption === 'extra') await writeFile(join(root, 'extra.js'), 'unexpected')
    await assert.rejects(
      assertNodeRuntimePackages(root, join(root, 'must-not-launch')),
      /文件缺失、增加或被改动/u
    )
  }
})
