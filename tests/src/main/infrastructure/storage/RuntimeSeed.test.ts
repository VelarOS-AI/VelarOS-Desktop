import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { c as createTar } from 'tar'
import { canonicalJson } from '../../../../../scripts/publishing/canonicalJson.mjs'
import { openStandardNodeRuntime } from '../../../../../src/main/infrastructure/StandardNodeRuntime'
import {
  hasRuntimeSeed,
  nodeSeedPath,
  parseRuntimeSeed,
  prepareRuntimeSeed,
  readRuntimeSeed,
  retireLegacyRuntimeExecutable,
} from '../../../../../src/main/infrastructure/storage/RuntimeSeed'

const sha = (value: string) => createHash('sha256').update(value).digest('hex')
async function media(root: string, name: string, unpacked = false) {
  const source = join(root, `source-${name}`)
  const resources = join(root, `resources-${name}`)
  const npm = 'node_modules/npm/bin/npm-cli.js'
  const inventory = JSON.stringify({
    files: { [npm]: sha(name) },
    executables: [],
    installers: { npm: '1.0.0' },
  })
  const fields = {
    schemaVersion: 1,
    target: `${process.platform}-${process.arch}`,
    node: { version: '24.0.0', path: nodeSeedPath, sourceSha256: sha(name) },
    npm: { path: `node-runtime/${npm}`, version: '1.0.0' },
    packages: { path: 'node-runtime', manifestSha256: sha(inventory) },
  }
  const descriptor = { ...fields, id: sha(canonicalJson(fields)) }
  await mkdir(resources)
  await mkdir(dirname(join(source, nodeSeedPath)), { recursive: true })
  await mkdir(dirname(join(source, descriptor.npm.path)), { recursive: true })
  await writeFile(join(source, nodeSeedPath), name, { mode: 0o755 })
  await writeFile(join(source, descriptor.npm.path), name)
  await writeFile(join(source, 'node-runtime/manifest.json'), inventory)
  await writeFile(join(resources, 'runtime-seed.json'), JSON.stringify(descriptor))
  if (unpacked) {
    const executable = join(resources, nodeSeedPath)
    await mkdir(dirname(executable), { recursive: true })
    await copyFile(join(source, nodeSeedPath), executable)
  }
  await createTar(
    { cwd: source, file: join(resources, 'runtime-seed.tar.gz'), gzip: true },
    unpacked ? ['node-runtime'] : [nodeSeedPath, 'node-runtime']
  )
  return { resources, descriptor, source }
}

test('full installs once, core reuses, corruption is isolated and repaired, and a new generation preserves its predecessor', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-seed-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { resources, descriptor } = await media(root, 'one')
  const data = join(root, 'data')
  const [a, b] = await Promise.all([
    openStandardNodeRuntime(resources, data),
    openStandardNodeRuntime(resources, data),
  ])
  assert(a.ready && b.ready)
  assert.equal(a.executable, b.executable)
  const inode = (await stat(a.executable)).ino
  const abandoned = join(data, 'runtime-seeds', `.prepare-${descriptor.id}-abandoned`)
  await mkdir(abandoned)
  const core = join(root, 'core')
  await mkdir(core)
  await writeFile(join(core, 'runtime-seed.json'), JSON.stringify(descriptor))
  const reused = await openStandardNodeRuntime(core, data)
  assert(await reused.canReuse(descriptor.id))
  assert.equal((await stat(reused.executable)).ino, inode)
  await assert.rejects(stat(abandoned), { code: 'ENOENT' })
  assert.equal(await reused.canReuse('0'.repeat(64)), false)
  await writeFile(a.npmCli, 'corrupt')
  assert.equal(await a.canReuse(descriptor.id), false)
  assert.equal((await openStandardNodeRuntime(core, data)).ready, false)
  assert((await openStandardNodeRuntime(resources, data)).ready)
  assert.equal(await readFile(a.npmCli, 'utf8'), 'one')
  if (process.platform !== 'win32') {
    await chmod(a.executable, 0o600)
    assert.equal(await a.canReuse(descriptor.id), false)
    assert((await openStandardNodeRuntime(resources, data)).ready)
  }
  const second = await media(root, 'two')
  const next = await openStandardNodeRuntime(second.resources, data)
  assert.notEqual(a.executable, next.executable)
  assert(await a.canReuse(descriptor.id))
  await writeFile(join(second.resources, 'runtime-seed.tar.gz'), 'broken')
  await rm(next.executable)
  assert.equal((await openStandardNodeRuntime(second.resources, data)).ready, false)
  assert(await a.canReuse(descriptor.id))
  assert.equal((await openStandardNodeRuntime(core, join(root, 'empty'))).ready, false)
  await rm(join(core, 'runtime-seed.json'))
  const missingDescriptor = await openStandardNodeRuntime(core, data)
  assert.equal(missingDescriptor.ready, false)
  assert.equal(await missingDescriptor.canReuse(descriptor.id), false)
  assert.throws(() =>
    parseRuntimeSeed({ ...descriptor, node: { ...descriptor.node, path: '../outside' } })
  )
  assert.throws(() => parseRuntimeSeed({ ...descriptor, id: '0'.repeat(64) }))
})

test('rejects a symlinked seed root', { skip: process.platform === 'win32' }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-seed-link-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { resources } = await media(root, 'one')
  const data = join(root, 'data')
  const outside = join(root, 'outside')
  await mkdir(data)
  await mkdir(outside)
  await symlink(outside, join(data, 'runtime-seeds'))
  assert.equal((await openStandardNodeRuntime(resources, data)).ready, false)
})

test('a full package shares the updater executable with the runtime seed and verifies it on repair', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-shared-node-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { resources, descriptor, source } = await media(root, 'split', true)
  const data = join(root, 'data')
  const shipped = join(resources, nodeSeedPath)
  const installed = await openStandardNodeRuntime(resources, data)
  assert(installed.ready && (await installed.canReuse(descriptor.id)))
  assert.equal(await readFile(installed.executable, 'utf8'), 'split')

  await rm(installed.executable)
  await writeFile(shipped, 'tampered')
  assert.equal((await openStandardNodeRuntime(resources, data)).ready, false)
  await copyFile(join(source, nodeSeedPath), shipped)
  assert((await openStandardNodeRuntime(resources, data)).ready)
})

test('the Electron runtime verifies and reuses a seed containing only npm and default packages', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-electron-seed-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { resources } = await media(root, 'embedded', true)
  await rm(join(resources, nodeSeedPath))
  const seed = await readRuntimeSeed(resources)
  const data = join(root, 'electron-runtime-seeds', seed.id)
  assert.equal(await prepareRuntimeSeed(resources, data, seed, true), true)
  assert.equal(await readFile(join(data, seed.npm.path), 'utf8'), 'embedded')
  assert.equal(await hasRuntimeSeed(data, seed, true), true)
  assert.equal(await hasRuntimeSeed(data, seed), false)
  await rm(join(resources, 'runtime-seed.tar.gz'))
  assert.equal(await prepareRuntimeSeed(resources, data, seed, true), true)
})

test('the Electron core migrates verified legacy packages and retires only the standalone executable', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-electron-legacy-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { resources } = await media(root, 'legacy')
  const seed = await readRuntimeSeed(resources)
  const legacy = join(root, 'runtime-seeds', seed.id)
  const embedded = join(root, 'electron-runtime-seeds', seed.id)
  assert.equal(await prepareRuntimeSeed(resources, legacy, seed), true)
  await rm(join(resources, 'runtime-seed.tar.gz'))
  assert.equal(await prepareRuntimeSeed(resources, embedded, seed, true, legacy), true)
  assert.equal(await hasRuntimeSeed(embedded, seed, true), true)
  await retireLegacyRuntimeExecutable(legacy, seed)
  await assert.rejects(stat(join(legacy, seed.node.path)), { code: 'ENOENT' })
  assert.equal(await readFile(join(legacy, seed.npm.path), 'utf8'), 'legacy')
  await writeFile(join(embedded, seed.npm.path), 'damaged')
  assert.equal(await prepareRuntimeSeed(resources, embedded, seed, true, legacy), true)
  assert.equal(await readFile(join(embedded, seed.npm.path), 'utf8'), 'legacy')
})
