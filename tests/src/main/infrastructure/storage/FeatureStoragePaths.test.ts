import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve, win32 } from 'node:path'

import { expect, test } from 'bun:test'

import { FeatureService } from '@main/application/services/FeatureService'
import { createShellHostRegistry } from '@main/application/services/ShellHostRegistry'
import { assembleSkills } from '@main/bootstrap/assembly/SkillsAssembly'
import { openStandardNodeRuntime } from '@main/infrastructure/StandardNodeRuntime'
import { openDesktopFeaturePreferences } from '@main/infrastructure/storage/DesktopFeatureProfile'
import { FeatureImport } from '@main/infrastructure/storage/FeatureImport'
import { featureStoragePaths } from '@main/infrastructure/storage/FeatureStoragePaths'
import { PeopleStore } from '@main/infrastructure/storage/PeopleStore'
import { PluginStore } from '@main/infrastructure/storage/PluginStore'

for (const [platform, path, dataRoot] of [
  ['POSIX', posix, '/home/小 林/应用 数据'],
  ['Windows drive', win32, 'D:\\帐户\\小 林\\应用 数据'],
  ['Windows UNC', win32, '\\\\server\\用户 数据\\小 林'],
] as const) {
  test(`${platform} keeps every writable Feature path inside the supplied root`, () => {
    const paths = featureStoragePaths(dataRoot, path.join)
    const relative = (value: string) => path.relative(dataRoot, value).split(path.sep).join('/')
    expect(
      Object.fromEntries(Object.entries(paths).map(([key, value]) => [key, relative(value)]))
    ).toEqual({
      root: 'features',
      activation: 'features/activation.json',
      imports: 'features/staging/imports',
      downloads: 'features/downloads',
      npmCache: 'features/npm-cache',
    })
    for (const value of Object.values(paths)) {
      expect(path.parse(value).root).toBe(path.parse(dataRoot).root)
      expect(path.isAbsolute(value)).toBe(true)
    }
  })
}

const id = '@studio/nul'
const dependency = '@studio/notes'

async function writeSource(directory: string, version: string) {
  await mkdir(join(directory, 'vendor', 'notes'), { recursive: true })
  await writeFile(join(directory, '使用 说明.md'), `Notes ${version}`)
  await writeFile(
    join(directory, 'feature.json'),
    JSON.stringify({
      schemaVersion: 1,
      id,
      name: '笔记',
      description: 'Read notes',
      version,
      instructions: '使用 说明.md',
      runtime: { packages: [dependency] },
    })
  )
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({
      name: id,
      version,
      dependencies: { [dependency]: 'file:vendor/notes' },
    })
  )
  await writeFile(
    join(directory, 'vendor', 'notes', 'package.json'),
    JSON.stringify({
      name: dependency,
      version,
      main: 'index.cjs',
    })
  )
  await writeFile(join(directory, 'vendor', 'notes', 'index.cjs'), `module.exports = '${version}'`)
}

async function openInstallation(
  dataRoot: string,
  shells: ReturnType<typeof createShellHostRegistry>
) {
  const storage = featureStoragePaths(dataRoot)
  const resources = resolve('resources')
  const activation = openDesktopFeaturePreferences(dataRoot, undefined, 'lite')
  const runtime = await openStandardNodeRuntime(undefined, dataRoot)
  const registry = assembleSkills(shells, runtime, storage, resources)
  const service = new FeatureService(
    registry,
    new FeatureImport(storage.imports),
    new PluginStore(storage.downloads, join(resources, 'plugins')),
    {
      getPluginManifest: async () => {
        throw new Error('Unexpected catalog request')
      },
      fetchPluginArtifact: async () => {
        throw new Error('Unexpected network download')
      },
    },
    new PeopleStore(join(dataRoot, 'storage', 'people')),
    undefined,
    activation
  )
  return { registry, service, storage }
}

test('normal installation, npm, restart and lease collection stay in their own data root', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'VelarOS 功能-')))
  const shells = createShellHostRegistry()
  try {
    const data = join(root, '用户 甲')
    const a = await openInstallation(data, shells)
    const b = await openInstallation(join(root, '用户 乙'), shells)
    const source = join(root, '作者 目录')
    const install = (service: FeatureService) =>
      service.install({ path: source, requestId: randomUUID() })
    await writeSource(source, '1.0.0')
    await install(a.service)
    await install(b.service)
    const record = (await a.registry.list()).find((item) => item.manifest.name === id)!
    const other = (await b.registry.list()).find((item) => item.manifest.name === id)!
    expect(record.generation).not.toBe(other.generation)
    const { directory, generation } = record
    expect(directory).toBe(join(data, 'features', 'packages', generation, 'package'))
    const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'))
    expect(await json(join(a.storage.root, 'index.json'))).toMatchObject({
      skills: [{ manifest: { name: id }, generation, directory }],
    })
    expect(await json(join(dirname(directory), 'receipt.json'))).toMatchObject({
      manifest: { name: id },
    })
    expect(await json(join(directory, 'feature.json'))).toMatchObject({ id, version: '1.0.0' })
    expect(await json(join(directory, 'package.json'))).toMatchObject({
      name: id,
      version: '1.0.0',
    })
    expect(await readdir(a.storage.npmCache)).not.toEqual([])
    expect(await readdir(a.storage.imports)).toEqual([])
    expect(
      (await a.registry.list()).find((item) => item.manifest.name === 'scheduled-tasks')
    ).toMatchObject({ builtin: true, directory: resolve('resources', 'skills', 'scheduled-tasks') })

    const lease = await a.registry.acquire([{ name: id, generation, grants: [] }])
    try {
      const [leaseFile] = await readdir(join(a.storage.root, 'leases'))
      expect(await json(join(a.storage.root, 'leases', leaseFile!))).toMatchObject({
        generations: [generation],
      })
      const modules = join(a.storage.root, 'environments', lease.environment.id, 'node_modules')
      expect(await realpath(join(modules, dependency))).toBe(
        await realpath(join(directory, 'node_modules', dependency))
      )
      await a.service.setEnabled(id, false)
      await writeSource(source, '2.0.0')
      await install(a.service)
      const reopened = await openInstallation(data, shells)
      const active = (await reopened.service.catalog()).find((entry) => entry.id === id)!
      expect(active).toMatchObject({ version: '2.0.0', enabled: false })
      expect(active.generation).not.toBe(generation)
      expect((await b.service.catalog()).find((entry) => entry.id === id)).toMatchObject({
        version: '1.0.0',
        enabled: true,
        generation: other.generation,
      })
      await reopened.service.remove(id)
      await reopened.service.collect()
      expect(await readdir(join(a.storage.root, 'packages'))).toEqual([generation])
      expect(await readFile(join(modules, dependency, 'index.cjs'), 'utf8')).toContain('1.0.0')
    } finally {
      await lease.release()
    }
    await a.service.collect()
    for (const kind of ['leases', 'environments', 'packages']) {
      expect(await readdir(join(a.storage.root, kind))).toEqual([])
    }
    expect(await readFile(join(other.directory, '使用 说明.md'), 'utf8')).toBe('Notes 1.0.0')
    expect(await readdir(join(b.storage.root, 'packages'))).toEqual([other.generation])
  } finally {
    await shells.dispose()
    await rm(root, { recursive: true, force: true })
  }
}, 30_000)
