import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url))
const OriginalRegistry = `${JSON.stringify({
  note: 'Keep this classification rationale.',
  channels: { Read: 'Read-only metadata.' },
})}\n`

async function createFixture(
  t,
  {
    requests = ['Read', 'Write'],
    highRisk = ['Write'],
    schemas = ['Write'],
    registry = OriginalRegistry,
  } = {}
) {
  const temporaryRoot = await realpath(tmpdir())
  const prefix = 'velaros-ipc-classification-'
  const directory = await mkdtemp(join(temporaryRoot, prefix))
  t.after(async () => {
    const actual = await realpath(directory)
    assert.equal(dirname(actual), temporaryRoot)
    assert.ok(basename(actual).startsWith(prefix))
    await rm(actual, { recursive: true, force: true })
  })
  await symlink(join(repositoryRoot, 'node_modules'), join(directory, 'node_modules'), 'junction')
  const scriptDirectory = join(directory, 'scripts/checks')
  const ipcDirectory = join(directory, 'packages/ipc/src')
  const mainDirectory = join(directory, 'src/main/adapters/ipc')
  await Promise.all(
    [scriptDirectory, ipcDirectory, mainDirectory].map((path) => mkdir(path, { recursive: true }))
  )
  const script = join(scriptDirectory, 'ipcRiskClassification.mjs')
  const registryPath = join(scriptDirectory, 'ipcRiskClassification.lowrisk.json')
  await copyFile(join(repositoryRoot, 'scripts/checks/ipcRiskClassification.mjs'), script)
  await writeFile(
    join(ipcDirectory, 'channels.ts'),
    `export enum IpcChannel { ${requests.join(', ')} }`
  )
  await writeFile(
    join(ipcDirectory, 'contracts.ts'),
    `export type IpcRequestContracts = { ${requests.map((channel) => `[IpcChannel.${channel}]: unknown`).join('; ')} }`
  )
  await writeFile(
    join(mainDirectory, 'senderPolicy.ts'),
    `export const HighRiskRendererIpcChannels = new Set([${highRisk.map((channel) => `IpcChannel.${channel}`).join(', ')}])`
  )
  await writeFile(
    join(mainDirectory, 'requestSchemas.ts'),
    `export const IpcRequestArgSchemas = { ${schemas.map((channel) => `[IpcChannel.${channel}]: schema`).join(', ')} }`
  )
  if (registry !== null) await writeFile(registryPath, registry)
  return {
    registryPath,
    run(update = true) {
      const result = spawnSync(process.execPath, [script, ...(update ? ['--update'] : [])], {
        cwd: directory,
        encoding: 'utf8',
        timeout: 10_000,
        windowsHide: true,
      })
      assert.equal(result.error, undefined)
      return result
    },
  }
}

for (const scenario of [
  {
    name: 'unclassified request',
    requests: ['Read', 'Write', 'NewAction'],
    error: /NewAction.*未分级/u,
  },
  {
    name: 'unclassified request even with a schema',
    requests: ['Read', 'Write', 'NewAction'],
    schemas: ['Write', 'NewAction'],
    error: /NewAction.*未分级/u,
  },
  {
    name: 'inherited object name',
    requests: ['Read', 'Write', 'toString'],
    error: /toString.*未分级/u,
  },
  { name: 'high-risk request without a schema', schemas: [], error: /高危通道缺/u },
  {
    name: 'blank rationale',
    registry: JSON.stringify({ channels: { Read: '  ' } }),
    error: /理由必须是非空文本/u,
  },
  {
    name: 'non-text rationale',
    registry: JSON.stringify({ channels: { Read: { reason: 'metadata' } } }),
    error: /理由必须是非空文本/u,
  },
  { name: 'malformed JSON', registry: '{"channels":', error: /SyntaxError/u },
  { name: 'invalid registry shape', registry: '{"channels":[]}', error: /channels 对象/u },
  { name: 'missing registry', registry: null, error: /ENOENT/u },
]) {
  test(`update rejects ${scenario.name} without changing the registry`, async (t) => {
    const fixture = await createFixture(t, scenario)
    const result = fixture.run()
    assert.notEqual(result.status, 0)
    assert.match(result.stdout + result.stderr, scenario.error)
    if (scenario.registry === null) {
      await assert.rejects(readFile(fixture.registryPath), { code: 'ENOENT' })
    } else {
      assert.equal(
        await readFile(fixture.registryPath, 'utf8'),
        scenario.registry ?? OriginalRegistry
      )
    }
  })
}

test('update only removes retired or promoted entries and retains explicit reasons and document metadata', async (t) => {
  const registry = `${JSON.stringify({
    note: 'Keep this exact rationale.',
    channels: {
      Read: 'Read-only metadata.',
      Write: 'Previously read-only.',
      Retired: 'Removed request.',
    },
  })}\n`
  const fixture = await createFixture(t, { registry })
  assert.notEqual(fixture.run(false).status, 0)
  assert.equal(await readFile(fixture.registryPath, 'utf8'), registry)
  assert.equal(fixture.run().status, 0)
  assert.deepEqual(JSON.parse(await readFile(fixture.registryPath, 'utf8')), {
    note: 'Keep this exact rationale.',
    channels: { Read: 'Read-only metadata.' },
  })
  assert.equal(fixture.run(false).status, 0)
  const updated = await readFile(fixture.registryPath, 'utf8')
  assert.equal(fixture.run().status, 0)
  assert.equal(await readFile(fixture.registryPath, 'utf8'), updated)
})
