import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import JSZip from 'jszip'
import { c as archive } from 'tar'

import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { createSkillRegistry, createSkillSession } from '@velaros-ai/velaros/skills'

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
  const service = new FeatureService(
    registry,
    new FeatureStore(
      stateRoot,
      createExclusiveSqliteLock(() => new Database(join(stateRoot, 'lock.sqlite')))
    ),
    new FeatureImport(join(stateRoot, 'staging')),
    archives,
    distribution
  )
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
    archives,
    service,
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
  expect(await f.service.instructions(selected)).toContain('Review the final report')
  const lease = await f.service
    .runtime(selected)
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

test('Codex 显式调用策略控制本轮发现，手动选择传入默认提示并加载原始说明', async () => {
  const f = await fixture()
  await f.installSource('review', false)
  const feature = (await f.service.catalog()).find((item) => item.id === 'review')!
  expect(feature.source).toBe('codex')
  expect(await f.service.runtime([]).list()).toEqual([])
  const selected = [{ id: feature.id, generation: feature.generation!, grants: feature.grants }]
  const registry = f.service.runtime(selected)
  const session = await createSkillSession({
    registry,
    selection: selected.map((item) => ({
      name: item.id,
      generation: item.generation,
      grants: item.grants,
    })),
  })
  try {
    expect(await f.service.instructions(selected)).toContain('Review before delivery')
    expect(
      (await f.service.host(f.root, session).load({ id: 'review' }, new AbortController().signal))
        .instructions
    ).toContain('Check actual evidence.')
  } finally {
    await session.release()
  }
})

test('旧安装项无需重写文件或改变代次，也能识别 Codex 调用策略', async () => {
  const f = await fixture()
  await writeFile(
    join(f.source, 'SKILL.md'),
    '---\nname: legacy-codex\ndescription: Original description\n---\nOriginal instructions'
  )
  await mkdir(join(f.source, 'agents'))
  await writeFile(
    join(f.source, 'agents/openai.yaml'),
    'interface:\n  display_name: Existing Codex Skill\npolicy:\n  allow_implicit_invocation: false\n'
  )
  const old = await f.registry.install({ directory: f.source }, new AbortController().signal)
  const feature = (await f.service.catalog()).find((item) => item.id === 'legacy-codex')!
  expect(feature.generation).toBe(old.generation)
  expect(feature.name).toBe('Existing Codex Skill')
  expect(feature.implicit).toBe(false)
  expect(await f.service.runtime([]).list()).toEqual([])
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
  expect(f.archives.read()).toEqual([])
  expect(f.service.resourceRoot('markitdown')).toContain('resources')
  f.badChecksum()
  await expect(
    f.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  ).rejects.toThrow('checksum')
  expect((await f.service.catalog()).find((item) => item.id === before.id)?.generation).toBe(
    before.generation
  )
})

test('旧插件迁移成功后移出旧索引，内部 Skill 和运行资源归同一个 Feature', async () => {
  const f = await fixture()
  const generation = randomUUID()
  await cp(await f.pluginSource(), f.archives.directory(generation), { recursive: true })
  await f.archives.write([
    { manifest: f.archives.catalog()[0]!, generation, activation: randomUUID(), enabled: false },
  ])
  await f.service.initialize()
  const features = (await f.service.catalog()).filter(
    (item) => item.distributionId === 'markitdown'
  )
  expect(features).toHaveLength(1)
  expect(features[0]?.installed).toBe(true)
  expect(features[0]?.enabled).toBe(false)
  expect(f.archives.read()).toEqual([])
  expect((await f.registry.list())[0]?.manifest.contribution.instructions).toBe(
    'skills/markitdown/SKILL.md'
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
