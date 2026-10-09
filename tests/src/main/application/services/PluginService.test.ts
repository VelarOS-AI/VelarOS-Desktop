import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, expect, test } from 'bun:test'
import { c as archive } from 'tar'

import { createSkillRegistry, skillComposition, skillsOperations } from '@velaros-ai/velaros/skills'

import { PluginService } from '../../../../../src/main/application/services/PluginService'
import { PluginStore } from '../../../../../src/main/infrastructure/storage/PluginStore'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-plugin-test-'))
  roots.push(root)
  const source = join(root, 'source')
  await cp(resolve('resources/plugins/markitdown'), source, { recursive: true })
  const runtime = join(
    source,
    'resources/markitdown',
    `markitdown-${process.platform}-${process.arch}`
  )
  await mkdir(join(runtime, 'bin'), { recursive: true })
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ version: '1.0.0' }))
  await writeFile(
    join(runtime, 'bin', process.platform === 'win32' ? 'markitdown.cmd' : 'markitdown'),
    'fixture'
  )
  const store = new PluginStore(join(root, 'installed'), resolve('resources/plugins'))
  let bytes = Buffer.alloc(0)
  let corruptChecksum = false
  let delayDownload: (signal: AbortSignal) => Promise<void> = async () => {}
  const plugins = new PluginService(
    store,
    {
      getPluginManifest: async () => ({
        baseUrl: 'https://example.invalid',
        value: {
          plugins: {
            markitdown: {
              version: '1.0.0',
              platforms: {
                [`${process.platform}-${process.arch}`]: {
                  file: 'markitdown-test.tar.gz',
                  size: bytes.length,
                  sha256: corruptChecksum
                    ? '0'.repeat(64)
                    : createHash('sha256').update(bytes).digest('hex'),
                },
              },
            },
          },
        },
      }),
      fetchPluginArtifact: async (_input, signal) => {
        await delayDownload(signal)
        return new Response(bytes)
      },
    },
    {
      validate: (directory, signal) => skills.validate(directory, signal),
      list: () => skills.list(),
    }
  )
  const skills = createSkillRegistry({
    directory: join(root, 'skills'),
    nodeVersion: '24.15.0',
    plugins: {
      list: async () => plugins.skillSources(),
      subscribe: (listener) => plugins.subscribe(listener),
    },
    installer: {
      install: async () => {
        throw new Error('Plugin skills must not use a second installer')
      },
    },
    lock: { acquire: () => true, release: () => {} },
  })
  const pack = async () => {
    const path = join(root, 'package.tar.gz')
    await archive({ file: path, cwd: source, gzip: true }, ['plugin.json', 'skills', 'resources'])
    bytes = await readFile(path)
  }
  await pack()
  return {
    plugins,
    skills,
    store,
    source,
    pack,
    holdDownload: () => {
      const started = Promise.withResolvers<void>()
      delayDownload = (signal) =>
        new Promise((_resolve, reject) => {
          signal.throwIfAborted()
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          started.resolve()
        })
      return started.promise
    },
    corrupt: () => {
      corruptChecksum = true
    },
  }
}

test('one plugin install registers internal skills; chat selection and lazy instructions stay authoritative', async () => {
  const f = await fixture()
  let changed = 0
  const unsubscribe = f.skills.subscribe(() => {
    changed++
  })
  expect(await f.skills.list()).toEqual([])
  await f.plugins.install('markitdown', crypto.randomUUID())
  expect(changed).toBe(1)
  const records = await f.skills.list()
  const skill = records[0]!
  expect(skill.plugin).toBe('markitdown')
  expect(skill.builtin).toBeUndefined()
  expect(skillComposition.select(records, [])).toEqual([])
  const empty = await f.skills.acquire()
  const context = {
    registry: f.skills,
    lease: empty,
    cwd: f.source,
    sourceScope: 'workspace' as const,
    abortSignal: new AbortController().signal,
    authorize: async () => {},
    recordEffect: () => {},
  }
  await expect(skillsOperations.load({ name: skill.manifest.name }, context)).rejects.toThrow(
    '未被本轮选择'
  )
  const lease = await f.skills.acquire([
    { name: skill.manifest.name, generation: skill.generation, grants: ['velaros:markitdown'] },
  ])
  expect(lease.environment.skills[0]!.instructions).toBe('SKILL.md')
  const loaded = await skillsOperations.load({ name: skill.manifest.name }, { ...context, lease })
  expect(loaded.instructions).toContain('toMarkdown')
  await expect(f.skills.remove(skill.manifest.name)).rejects.toThrow('插件管理')
  const standalone = join(f.source, 'skills/markitdown')
  await expect(
    f.skills.install({ directory: standalone }, new AbortController().signal)
  ).rejects.toThrow('插件管理')
  await f.plugins.setEnabled('markitdown', false)
  expect(await f.skills.list()).toEqual([])
  expect(f.plugins.resourceRoot('markitdown')).toBeUndefined()
  await expect(
    f.skills.assertGranted(skill.manifest.name, skill.generation, 'velaros:markitdown')
  ).rejects.toThrow('已失效')
  await f.plugins.setEnabled('markitdown', true)
  await expect(
    f.skills.assertGranted(skill.manifest.name, skill.generation, 'velaros:markitdown')
  ).rejects.toThrow('已失效')
  await f.plugins.remove('markitdown')
  expect(await f.skills.list()).toEqual([])
  expect(await readFile(join(loaded.directory, 'SKILL.md'), 'utf8')).toContain('MarkItDown')
  await Promise.all([empty.release(), lease.release(), f.plugins.dispose()])
  unsubscribe()
})

test('bad checksums and link entries cannot publish a partial plugin', async () => {
  const bad = await fixture()
  bad.corrupt()
  await expect(bad.plugins.install('markitdown', crypto.randomUUID())).rejects.toThrow('checksum')
  expect(bad.store.read()).toEqual([])
  const link = await fixture()
  await symlink('/tmp', join(link.source, 'skills/escape'))
  await link.pack()
  await expect(link.plugins.install('markitdown', crypto.randomUUID())).rejects.toThrow('unsafe')
  expect(link.store.read()).toEqual([])
  expect(await link.skills.list()).toEqual([])
  await Promise.all([bad.plugins.dispose(), link.plugins.dispose()])
})

test('failed or cancelled replacement preserves the installed plugin and its Skill generation', async () => {
  const f = await fixture()
  await f.plugins.install('markitdown', crypto.randomUUID())
  const installed = f.store.read()
  const [skill] = await f.skills.list()
  f.corrupt()
  await expect(f.plugins.install('markitdown', crypto.randomUUID())).rejects.toThrow('checksum')
  expect(f.store.read()).toEqual(installed)
  const downloading = f.holdDownload()
  const requestId = crypto.randomUUID()
  const cancelled = f.plugins.install('markitdown', requestId)
  await downloading
  f.plugins.cancel(requestId)
  await expect(cancelled).rejects.toThrow()
  expect(f.store.read()).toEqual(installed)
  expect((await f.skills.list())[0]!.generation).toBe(skill!.generation)
  await f.plugins.dispose()
})

test('a plugin cannot register a host module outside its runtime contract', async () => {
  const f = await fixture()
  const path = join(f.source, 'skills/markitdown/package.json')
  const manifest = JSON.parse(await readFile(path, 'utf8'))
  manifest.agentSkill.hostCapabilities = ['velaros:computer']
  await writeFile(path, JSON.stringify(manifest))
  await f.pack()
  await expect(f.plugins.install('markitdown', crypto.randomUUID())).rejects.toThrow(
    'host capability'
  )
  expect(f.store.read()).toEqual([])
  await f.plugins.dispose()
})
