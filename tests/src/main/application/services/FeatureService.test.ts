import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import JSZip from 'jszip'
import { c as archive } from 'tar'

import { createSkillRegistry, createSkillSession } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'

import { FeatureService } from '../../../../../src/main/application/services/FeatureService'
import { FeatureImport } from '../../../../../src/main/infrastructure/storage/FeatureImport'
import { FeatureStore } from '../../../../../src/main/infrastructure/storage/FeatureStore'
import { PluginStore } from '../../../../../src/main/infrastructure/storage/PluginStore'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-features-'))
  roots.push(root)
  const stateRoot = join(root, 'features')
  const runtimeRoot = join(root, 'skills')
  await mkdir(runtimeRoot)
  const registry = createSkillRegistry({
    directory: runtimeRoot,
    nodeVersion: '24.22.0',
    installer: { install: async () => {} },
    lock: createExclusiveSqliteLock(() => new Database(join(runtimeRoot, 'lock.sqlite'))),
  })
  const archives = new PluginStore(join(root, 'plugins'), resolve('resources/plugins'))
  let bytes = Buffer.alloc(0)
  let badChecksum = false
  let download: (signal: AbortSignal) => Promise<void> = async () => {}
  const distribution = {
    getPluginManifest: async () => ({
      baseUrl: 'https://example.invalid',
      value: {
        plugins: {
          markitdown: {
            version: '1.0.0',
            platforms: {
              [`${process.platform}-${process.arch}`]: {
                file: 'markitdown-test.tar.gz',
                sha256: badChecksum
                  ? '0'.repeat(64)
                  : createHash('sha256').update(bytes).digest('hex'),
                size: bytes.length,
              },
            },
          },
        },
      },
    }),
    fetchPluginArtifact: async (_input: unknown, signal: AbortSignal) => {
      await download(signal)
      return new Response(bytes)
    },
  }
  const store = new FeatureStore(
    stateRoot,
    createExclusiveSqliteLock(() => new Database(join(stateRoot, 'lock.sqlite')))
  )
  const createService = (): FeatureService =>
    new FeatureService(
      registry,
      store,
      new FeatureImport(join(stateRoot, 'staging')),
      archives,
      distribution
    )
  const service = createService()
  const source = join(root, 'source')
  await mkdir(source)
  const installSource = async (name = 'review', implicit = true): Promise<void> => {
    await writeFile(
      join(source, 'SKILL.md'),
      `---\nname: ${name}\ndescription: Review evidence\n---\nCheck actual evidence.`
    )
    await mkdir(join(source, 'agents'), { recursive: true })
    await writeFile(
      join(source, 'agents/openai.yaml'),
      `interface:\n  display_name: Evidence review\n  default_prompt: Review before delivery\npolicy:\n  allow_implicit_invocation: ${implicit}\n`
    )
    await service.install({ path: source, requestId: randomUUID() })
  }
  const pluginSource = async (): Promise<string> => {
    const path = join(root, 'plugin-source')
    await cp(resolve('resources/plugins/markitdown'), path, { recursive: true })
    const runtime = join(
      path,
      'resources/markitdown',
      `markitdown-${process.platform}-${process.arch}`
    )
    await mkdir(join(runtime, 'bin'), { recursive: true })
    await writeFile(join(runtime, 'package.json'), JSON.stringify({ version: '1.0.0' }))
    await writeFile(
      join(runtime, 'bin', process.platform === 'win32' ? 'markitdown.cmd' : 'markitdown'),
      'fixture'
    )
    return path
  }
  return {
    root,
    registry,
    store,
    archives,
    service,
    createService,
    source,
    installSource,
    pluginSource,
    packagePlugin: async (modify?: (path: string) => Promise<void>) => {
      const source = await pluginSource()
      await modify?.(source)
      const path = join(root, 'plugin.tar.gz')
      await archive({ file: path, cwd: source, gzip: true }, ['plugin.json', 'skills', 'resources'])
      bytes = await readFile(path)
    },
    badChecksum: () => {
      badChecksum = true
    },
    holdDownload: () => {
      let ready: () => void = () => {}
      const started = new Promise<void>((done) => {
        ready = done
      })
      download = (signal) =>
        new Promise<void>((_done, reject) => {
          ready()
          signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
        })
      return started
    },
  }
}

test('Codex .skill 包安装后进入统一目录，暂存清理后仍可加载相对资源', async () => {
  const f = await fixture()
  const zip = new JSZip()
  zip.file(
    'codex-review/SKILL.md',
    '---\nname: packaged-review\ndescription: Review a report\n---\nRead references/guide.md.'
  )
  zip.file(
    'codex-review/agents/openai.yaml',
    'interface:\n  display_name: PackagedReview\n  default_prompt: Review the final report\n'
  )
  zip.file('codex-review/references/guide.md', 'Use original evidence.')
  const path = join(f.root, 'review.skill')
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
  await f.service.install({ requestId: randomUUID(), path, allowDependencyScripts: true })
  const feature = (await f.service.catalog()).find((item) => item.id === 'packaged-review')!
  expect(feature.name).toBe('PackagedReview')
  expect(feature.source).toBe('codex')
  expect(feature.installed).toBe(true)
  const selected = [{ id: feature.id, generation: feature.generation!, grants: feature.grants }]
  const instructions = await f.service.instructions(selected)
  expect(instructions).toContain('velaros:features.load({id:"packaged-review"})')
  expect(instructions).toContain('Read references/guide.md.')
  expect(instructions).not.toContain('Review the final report')
  const lease = await f.service
    .runtime()
    .acquire(
      selected.map((item) => ({ name: item.id, generation: item.generation, grants: item.grants }))
    )
  try {
    expect(await readFile(join(lease.skills[0]!.directory, 'references/guide.md'), 'utf8')).toBe(
      'Use original evidence.'
    )
    expect(await readdir(join(f.root, 'features/staging'))).toEqual([])
  } finally {
    await lease.release()
  }
})

test('未默认引用的能力仍可发现并按需加载原始说明', async () => {
  const f = await fixture()
  await f.installSource('review', false)
  const feature = (await f.service.catalog()).find((item) => item.id === 'review')!
  expect(feature.source).toBe('codex')
  expect((await f.service.runtime().list()).map((record) => record.manifest.name)).toEqual([
    'review',
  ])
  const selected = [{ id: feature.id, generation: feature.generation!, grants: feature.grants }]
  const registry = f.service.runtime()
  const session = await createSkillSession({
    registry,
    selection: [],
  })
  try {
    const instructions = await f.service.instructions(selected)
    expect(instructions).toContain('velaros:features.load({id:"review"})')
    expect(instructions).toContain('Check actual evidence.')
    expect(instructions).not.toContain('Review before delivery')
    expect(
      (await f.service.host(f.root, session).load({ id: 'review' }, new AbortController().signal))
        .instructions
    ).toContain('Check actual evidence.')
  } finally {
    await session.release()
  }
})

test('停用和重新启用产生新的授权代次，旧队列不会自动恢复权限', async () => {
  const f = await fixture()
  await f.installSource()
  const original = (await f.service.catalog()).find((item) => item.id === 'review')!
  const old = { name: original.id, generation: original.generation!, grants: [] }
  const registry = f.service.runtime()
  const lease = await registry.acquire([old])
  await f.service.setEnabled('review', false)
  expect(await registry.list()).toEqual([])
  await expect(registry.acquire([old])).rejects.toThrow('disabled')
  await f.service.setEnabled('review', true)
  const current = (await f.service.catalog()).find((item) => item.id === 'review')!
  expect(current.generation).not.toBe(original.generation)
  await expect(registry.acquire([old])).rejects.toThrow('changed')
  await lease.release()
})

test('旧目录查询保持完整快照，迟到结果不撤销新安装的资源视图', async () => {
  const f = await fixture()
  await f.installSource()
  const readState = f.store.read.bind(f.store)
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let held = false
  f.store.read = async () => {
    const state = await readState()
    if (!held) {
      held = true
      entered.resolve()
      await resume.promise
    }
    return state
  }
  const querying = f.service.catalog()
  await entered.promise
  try {
    await f.service.install({ requestId: randomUUID(), path: await f.pluginSource() })
    const currentRoot = f.service.resourceRoot('markitdown')
    expect(currentRoot).not.toBeNull()
    resume.resolve()
    const earlier = await querying
    expect(earlier.filter((item) => item.installed).map((item) => item.id)).toEqual(['review'])
    expect(f.service.resourceRoot('markitdown')).toBe(currentRoot)
  } finally {
    resume.resolve()
    await querying
    f.store.read = readState
  }
})

test('较新的目录查询失败不会阻止已有完整查询发布资源视图', async () => {
  const f = await fixture()
  await f.service.install({ requestId: randomUUID(), path: await f.pluginSource() })
  const reader = f.createService()
  const readState = f.store.read.bind(f.store)
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let held = false
  f.store.read = async () => {
    const state = await readState()
    if (held) throw new Error('fixture state read failed')
    held = true
    entered.resolve()
    await resume.promise
    return state
  }
  const querying = reader.catalog()
  await entered.promise
  try {
    await expect(reader.catalog()).rejects.toThrow('fixture state read failed')
    resume.resolve()
    const features = await querying
    expect(features.some((item) => item.installed && item.distributionId === 'markitdown')).toBe(
      true
    )
    expect(reader.resourceRoot('markitdown')).not.toBeNull()
    Reflect.set(
      features.find((item) => item.distributionId === 'markitdown')!,
      'enabled',
      false
    )
    expect(reader.resourceRoot('markitdown')).not.toBeNull()
  } finally {
    resume.resolve()
    await querying
    f.store.read = readState
  }
})

for (const operation of ['acquire', 'assertGranted'] as const)
  test(`旧产品代次在并发刷新后仍以原物理代次 ${operation}`, async () => {
    const f = await fixture()
    await f.installSource()
    await f.service.setEnabled('review', false)
    await f.service.setEnabled('review', true)
    const original = (await f.service.catalog()).find((item) => item.id === 'review')!
    const previous = await f.registry.list()
    expect(original.generation).not.toBe(previous[0]!.generation)
    await f.installSource()
    const current = await f.registry.list()
    expect(current[0]!.generation).not.toBe(previous[0]!.generation)

    const list = f.registry.list.bind(f.registry)
    const snapshots = [previous, current]
    // 查询已读到的旧索引和随后刷新的新索引都来自真实 Registry，不改服务的私有状态。
    f.registry.list = () => {
      const snapshot = snapshots.shift()
      return snapshot ? Promise.resolve(snapshot) : list()
    }
    const readState = f.store.read.bind(f.store)
    let reads = 0
    let refreshed = Promise.resolve()
    f.store.read = () => {
      const pending = readState()
      // 旧适配器在第二次状态读取后完成产品校验；刷新在其继续转换物理代次前落位。
      if (++reads === 2) refreshed = pending.then(() => f.service.initialize())
      return pending
    }
    const generations: string[] = []
    const acquire = f.registry.acquire.bind(f.registry)
    const assertGranted = f.registry.assertGranted.bind(f.registry)
    f.registry.acquire = (selection = []) => {
      generations.push(...selection.map((item) => item.generation))
      return acquire(selection)
    }
    f.registry.assertGranted = (id, generation, module) => {
      generations.push(generation)
      return assertGranted(id, generation, module)
    }
    try {
      const runtime = f.service.runtime()
      const pending =
        operation === 'acquire'
          ? runtime
              .acquire([{ name: 'review', generation: original.generation!, grants: [] }])
              .then((lease) => lease.release())
          : runtime.assertGranted('review', original.generation!, 'velaros:project')
      const failure = await pending.then(
        () => null,
        (error: unknown) => error
      )
      await refreshed
      expect(generations).toEqual([previous[0]!.generation])
      expect(failure).toMatchObject({
        code: operation === 'acquire' ? 'CONFLICT' : 'PERMISSION',
      })
    } finally {
      f.registry.list = list
      f.registry.acquire = acquire
      f.registry.assertGranted = assertGranted
      f.store.read = readState
    }
  })

test('卸载撤销发现资格，活跃租约继续保护旧安装文件', async () => {
  const f = await fixture()
  await f.installSource()
  const record = (await f.service.runtime().list())[0]!
  const lease = await f.service
    .runtime()
    .acquire([{ name: 'review', generation: record.generation, grants: [] }])
  await f.service.remove('review')
  expect((await f.service.catalog()).some((item) => item.id === 'review')).toBe(false)
  expect(await readFile(join(record.directory, 'SKILL.md'), 'utf8')).toContain('actual evidence')
  await lease.release()
  await f.service.collect()
  await expect(readFile(join(record.directory, 'SKILL.md'))).rejects.toThrow('ENOENT')
})

test('导入失败保留旧版本、启停和授权状态', async () => {
  const f = await fixture()
  await f.installSource()
  await f.service.setEnabled('review', false)
  const before = (await f.service.catalog()).find((item) => item.id === 'review')!
  await writeFile(
    join(f.source, 'agents/openai.yaml'),
    'policy:\n  allow_implicit_invocation: invalid\n'
  )
  await expect(f.service.install({ path: f.source, requestId: randomUUID() })).rejects.toThrow()
  const after = (await f.service.catalog()).find((item) => item.id === 'review')!
  expect(after.generation).toBe(before.generation)
  expect(after.enabled).toBe(false)
})

test('分发安装在同一索引发布资源和 Skill，校验失败保留当前代次', async () => {
  const f = await fixture()
  await f.packagePlugin()
  await f.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  const before = (await f.service.catalog()).find((item) => item.distributionId === 'markitdown')!
  expect(before.installed).toBe(true)
  expect((await f.registry.list()).filter((item) => item.manifest.name === before.id)).toHaveLength(
    1
  )
  expect(await readdir(join(f.root, 'plugins/packages'))).toEqual([])
  expect(f.service.resourceRoot('markitdown')).toContain('resources')
  f.badChecksum()
  await expect(
    f.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  ).rejects.toThrow('checksum')
  expect((await f.service.catalog()).find((item) => item.id === before.id)?.generation).toBe(
    before.generation
  )
})

test('取消分发替换会保留旧代次，服务关闭等待取消回执', async () => {
  const f = await fixture()
  await f.packagePlugin()
  await f.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  const before = (await f.service.catalog()).find((item) => item.distributionId === 'markitdown')!
  const started = f.holdDownload()
  const requestId = randomUUID()
  const installing = f.service.install({ distributionId: 'markitdown', requestId })
  await started
  await f.service.dispose()
  await expect(installing).rejects.toThrow('cancelled')
  expect((await f.service.catalog()).find((item) => item.id === before.id)?.generation).toBe(
    before.generation
  )
})

for (const operation of ['enable', 'remove'] as const)
  test(`关闭等待已受理的 ${operation}，并拒绝后续变更`, async () => {
    const f = await fixture()
    await f.installSource()
    const entered = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    if (operation === 'enable') {
      const persist = f.store.setEnabled.bind(f.store)
      f.store.setEnabled = async (id, enabled) => {
        entered.resolve()
        await resume.promise
        await persist(id, enabled)
      }
    } else {
      const remove = f.registry.remove.bind(f.registry)
      f.registry.remove = async (id) => {
        entered.resolve()
        await resume.promise
        await remove(id)
      }
    }
    const changing =
      operation === 'enable' ? f.service.setEnabled('review', false) : f.service.remove('review')
    await entered.promise
    let closed = false
    const closing = f.service.dispose().then(() => {
      closed = true
    })
    try {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(closed).toBe(false)
      await expect(f.service.setEnabled('review', true)).rejects.toMatchObject({ code: 'CLOSED' })
      await expect(f.service.remove('review')).rejects.toMatchObject({ code: 'CLOSED' })
      await expect(
        f.service.install({ path: f.source, requestId: randomUUID() })
      ).rejects.toMatchObject({ code: 'CLOSED' })
    } finally {
      resume.resolve()
      await Promise.allSettled([changing, closing])
    }
    expect(closed).toBe(true)
    await changing
    const feature = (await f.service.catalog()).find((item) => item.id === 'review')
    if (operation === 'enable') expect(feature?.enabled).toBe(false)
    else expect(feature).toBeUndefined()
  })

test('卸载已经提交时，即使后续回收失败也发布真实目录变更', async () => {
  const f = await fixture()
  await f.installSource()
  let changes = 0
  f.service.subscribe(() => {
    changes++
  })
  const failure = new Error('fixture collection failed')
  f.registry.collect = async () => {
    throw failure
  }
  await expect(f.service.remove('review')).rejects.toBe(failure)
  expect(changes).toBe(1)
  expect(await f.registry.list()).toEqual([])
  expect((await f.service.catalog()).some((item) => item.id === 'review')).toBe(false)
})

test('分发归档中的链接和旧插件额外宿主授权不能进入能力库', async () => {
  const links = await fixture()
  await links.packagePlugin(async (source) => {
    await symlink(links.root, join(source, 'skills/escape'), 'junction')
  })
  await expect(
    links.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  ).rejects.toThrow('unsafe')
  expect(await links.registry.list()).toEqual([])
  const grants = await fixture()
  await grants.packagePlugin(async (source) => {
    const path = join(source, 'skills/markitdown/package.json')
    const manifest = JSON.parse(await readFile(path, 'utf8'))
    manifest.agentSkill.hostCapabilities = ['velaros:computer']
    await writeFile(path, JSON.stringify(manifest))
  })
  await expect(
    grants.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  ).rejects.toThrow('host capability')
  expect(await grants.registry.list()).toEqual([])
})
