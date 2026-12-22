import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { DesktopFeature } from '@velaros/ipc'
import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import JSZip from 'jszip'
import { c as archive } from 'tar'

import { createSkillRegistry, createSkillSession } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'

import { FeatureService } from '../../../../../src/main/application/services/FeatureService'
import { FeatureImport } from '../../../../../src/main/infrastructure/storage/FeatureImport'
import { indexSkillDocuments } from '../../../../../src/main/infrastructure/storage/SkillDocuments'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'
import { PluginStore } from '../../../../../src/main/infrastructure/storage/PluginStore'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture(repository?: (id: string) => Promise<string | undefined>) {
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
  const people = new PeopleStore(join(root, 'people'))
  const member = (name: string, capabilities: string[]) => {
    const template = createPersonTemplateFixture()
    return people.create(name, {
      ...template,
      configuration: { ...template.configuration, capabilities },
    })
  }
  const createService = (): FeatureService =>
    new FeatureService(
      registry,
      new FeatureImport(join(stateRoot, 'staging')),
      archives,
      distribution,
      people,
      repository
        ? {
            skills: async (id, signal) => {
              const root = await repository(id)
              return root ? indexSkillDocuments(root, 'person', signal, id) : []
            },
          }
        : undefined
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
    people,
    member,
    registry,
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
  const selected = [{ id: feature.id, generation: feature.generation! }]
  const instructions = await f.service.readInstructions(selected[0]!)
  expect(instructions).toContain('Read references/guide.md.')
  expect(instructions).not.toContain('Review the final report')
  const lease = await f.service.runtime.acquire(
    selected.map((item) => ({ name: item.id, generation: item.generation, grants: feature.grants }))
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

test('详情只读当前安装版本，拒绝过期代次并在读取后释放租约', async () => {
  const f = await fixture()
  await f.installSource()
  const first = (await f.service.catalog()).find((item) => item.id === 'review')!
  const selection = { id: first.id, generation: first.generation! }
  const instructions = await f.service.readInstructions(selection)
  expect(instructions).toContain('Check actual evidence.')
  expect(instructions).not.toContain('Review before delivery')
  await f.installSource('review', false)
  await expect(f.service.readInstructions(selection)).rejects.toMatchObject({ code: 'CONFLICT' })
  const current = (await f.registry.list()).find((item) => item.manifest.name === 'review')!
  expect(
    await f.service.readInstructions({ id: 'review', generation: current.generation })
  ).toContain('Check actual evidence.')
  await f.service.remove('review')
  await expect(readFile(join(current.directory, 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
  await expect(
    f.service.readInstructions({ id: 'review', generation: current.generation })
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('本轮目录排除刚安装和已被替换的代次，下轮可发现新版本', async () => {
  const f = await fixture()
  const session = await createSkillSession({ registry: f.registry })
  try {
    await f.installSource()
    expect(await f.service.host(f.root, session).list()).toEqual([])
    const next = await createSkillSession({ registry: f.registry })
    try {
      const host = f.service.host(f.root, next)
      expect((await host.list()).map((item) => item.id)).toEqual(['review'])
      await f.installSource('review', false)
      expect(await host.list()).toEqual([])
      await expect(host.load({ id: 'review' }, new AbortController().signal)).rejects.toMatchObject(
        { code: 'CONFLICT' }
      )
    } finally {
      await next.release()
    }
  } finally {
    await session.release()
  }
})

test('多技能包、人员和项目按本轮范围加载，匿名任务无法通过已知 id 读取人员正文', async () => {
  const f = await fixture(async (id) => (id === 'expert' ? join(f.root, 'person') : undefined))
  const signal = new AbortController().signal
  const project = join(f.root, 'project')
  const person = join(f.root, 'person')
  for (const [root, folder] of [
    [project, '.agents/skills'],
    [person, '.claude/skills'],
  ] as const) {
    const location = join(root, folder, 'review')
    await mkdir(location, { recursive: true })
    await writeFile(
      join(location, 'SKILL.md'),
      '---\nname: review\ndescription: Review evidence\n---\n' + folder
    )
  }
  await symlink(join(person, '.claude/skills/review'), join(project, '.agents/skills/leak'), 'dir')
  const zip = new JSZip()
    .file('bundle/skills/word/SKILL.md', '# Word\nprivate word')
    .file('bundle/skills/slides/SKILL.md', '# Slides\nprivate slides')
  const path = join(f.root, 'bundle.zip')
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
  await f.service.install({ requestId: randomUUID(), path })
  const session = await createSkillSession({ registry: f.registry })
  try {
    const host = await f.service.sessionHost(f.root, session, [], [project], signal, 'expert')
    const resources = await host.discover(signal)
    expect(resources).toHaveLength(5)
    expect(JSON.stringify(resources)).not.toContain('private word')
    expect(session.skills).toHaveLength(0)
    const id = resources.find((item) => item.scope === 'person')!.id
    expect((await host.load({ id }, signal)).instructions).toContain('.claude/skills')
    const anonymous = await f.service.sessionHost(f.root, session, [], [project], signal)
    await expect(anonymous.load({ id }, signal)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const projectId = resources.find((item) => item.scope === 'project')!.id
    expect((await anonymous.load({ id: projectId }, signal)).instructions).toContain(
      '.agents/skills'
    )
    expect(session.skills).toHaveLength(0)
    const word = resources.find((item) => item.id.startsWith('global:word:'))!
    const result = await host.load({ id: word.id }, signal)
    expect(result.instructions).toBe('# Word\nprivate word')
    expect(session.skills).toHaveLength(1)
    await f.service.remove(result.feature.id)
    expect((await host.discover(signal)).some((item) => item.scope === 'global')).toBe(false)
    await expect(host.load({ id: word.id }, signal)).rejects.toMatchObject({ code: 'CONFLICT' })
  } finally {
    await session.release()
  }
})

test('未默认引用的能力仍可发现并按需加载原始说明', async () => {
  const f = await fixture()
  await f.installSource('review', false)
  const feature = (await f.service.catalog()).find((item) => item.id === 'review')!
  expect(feature.source).toBe('codex')
  expect((await f.service.runtime.list()).map((record) => record.manifest.name)).toEqual(['review'])
  const registry = f.service.runtime
  const session = await createSkillSession({
    registry,
    selection: [],
  })
  try {
    const available = await f.service.host(f.root, session).list()
    expect(available.map((item) => item.id)).toEqual(['review'])
    expect(
      (await f.service.catalog()).some(
        (item) => !item.installed && item.distributionId === 'markitdown'
      )
    ).toBe(true)
    const loaded = await f.service
      .host(f.root, session)
      .load({ id: 'review' }, new AbortController().signal)
    expect(loaded.instructions).toContain('Check actual evidence.')
    expect(loaded.instructions).not.toContain('Review before delivery')
  } finally {
    await session.release()
  }
})

test('直接选择 Codex 目录只安装说明，保留同目录资源和辅助包原文', async () => {
  const f = await fixture()
  const codexDirectory = f.source
  const install = () => f.service.install({ codexDirectory, requestId: randomUUID() })
  await expect(install()).rejects.toThrow('SKILL.md')
  await mkdir(join(codexDirectory, 'assets'))
  await writeFile(
    join(codexDirectory, 'SKILL.md'),
    '---\nname: code-review\ndescription: Review code\n---\nRead assets/check.txt'
  )
  await writeFile(join(codexDirectory, 'assets/check.txt'), 'review checklist')
  const helper = JSON.stringify({
    private: true,
    scripts: { postinstall: 'exit 1' },
    dependencies: { helper: '1.0.0' },
  })
  await writeFile(join(codexDirectory, 'package.json'), helper)
  await install()
  const signal = new AbortController().signal
  const session = await createSkillSession({ registry: f.registry, selection: [] })
  try {
    const loaded = await f.service.host(f.root, session).load({ id: 'code-review' }, signal)
    expect(loaded.feature.source).toBe('codex')
    expect(loaded.instructions).toContain('Read assets/check.txt')
    expect(await readFile(join(loaded.directory, 'assets/check.txt'), 'utf8')).toBe(
      'review checklist'
    )
    expect(await readFile(join(loaded.directory, 'package.json'), 'utf8')).toBe(helper)
    const runtime = JSON.parse(await readFile(join(loaded.directory, '..', 'package.json'), 'utf8'))
    expect(runtime.dependencies).toBeUndefined()
    expect(runtime.scripts).toBeUndefined()
  } finally {
    await session.release()
  }
  await mkdir(join(codexDirectory, 'agents'))
  await writeFile(
    join(codexDirectory, 'agents/openai.yaml'),
    'interface:\n  display_name: 审查代码'
  )
  await install()
  expect((await f.service.catalog()).find((item) => item.id === 'code-review')?.name).toBe(
    '审查代码'
  )
})

test('引用和加载只读取目标定义，明确引用损坏项及失效代次仍失败', async () => {
  const f = await fixture()
  await f.installSource()
  const source = join(f.root, 'broken-display')
  await mkdir(source)
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      name: 'broken-display',
      version: '1.0.0',
      agentSkill: { instructions: 'SKILL.md' },
    })
  )
  await writeFile(join(source, 'SKILL.md'), 'Valid technical instructions.')
  await writeFile(join(source, 'feature.json'), '{')
  const signal = new AbortController().signal
  const broken = await f.registry.install({ directory: source }, signal)
  const installed = (await f.registry.list()).find((record) => record.manifest.name === 'review')!
  const selected = [{ id: installed.manifest.name, generation: installed.generation }]
  const reader = f.createService()
  await expect(reader.catalog()).rejects.toThrow(SyntaxError)
  expect(await reader.readInstructions(selected[0]!)).toContain('Check actual evidence.')
  const session = await createSkillSession({ registry: f.registry, selection: [] })
  const host = reader.host(f.root, session)
  try {
    const loaded = await host.load({ id: 'review' }, signal)
    expect(loaded.feature.generation).toBe(installed.generation)
    expect(loaded.instructions).toContain('Check actual evidence.')
    await expect(host.load({ id: broken.manifest.name }, signal)).rejects.toThrow(SyntaxError)
    const updated = await f.registry.install({ directory: installed.directory }, signal)
    expect(updated.generation).not.toBe(installed.generation)
    await expect(host.load({ id: 'review' }, signal)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(
      await reader.readInstructions({ id: updated.manifest.name, generation: updated.generation })
    ).toContain('Check actual evidence.')
    await expect(reader.catalog()).rejects.toThrow(SyntaxError)
  } finally {
    await session.release()
  }
})

test('无关展示损坏不改变安装成功回执，变更通知与目标加载正常', async () => {
  const f = await fixture()
  const source = join(f.root, 'broken-display')
  await mkdir(source)
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      name: 'broken-display',
      version: '1.0.0',
      agentSkill: { instructions: 'SKILL.md' },
    })
  )
  await writeFile(join(source, 'SKILL.md'), 'Valid technical instructions.')
  await writeFile(join(source, 'feature.json'), '{')
  const signal = new AbortController().signal
  await f.registry.install({ directory: source }, signal)
  let changes = 0
  f.service.subscribe(() => {
    changes++
  })
  await f.installSource()
  expect(changes).toBe(1)
  const session = await createSkillSession({ registry: f.registry, selection: [] })
  let installed: DesktopFeature
  try {
    installed = await f.service.host(f.root, session).install({ path: f.source }, signal)
    expect(installed.id).toBe('review')
    expect(installed.installed).toBe(true)
    expect(changes).toBe(2)
  } finally {
    await session.release()
  }
  const current = (await f.registry.list()).find((item) => item.manifest.name === installed.id)!
  expect(installed.generation).toBe(current.generation)
  const loading = await createSkillSession({ registry: f.registry, selection: [] })
  try {
    const loaded = await f.service.host(f.root, loading).load({ id: installed.id }, signal)
    expect(loaded.instructions).toContain('Check actual evidence.')
    expect(loaded.feature.generation).toBe(installed.generation)
    await expect(f.service.install({ path: source, requestId: randomUUID() })).rejects.toThrow(
      SyntaxError
    )
    expect(changes).toBe(2)
    expect(
      (await f.registry.list()).find((item) => item.manifest.name === installed.id)?.generation
    ).toBe(current.generation)
    await expect(f.service.catalog()).rejects.toThrow(SyntaxError)
  } finally {
    await loading.release()
  }
})

test('目录与初始引用直接使用安装代次，不维护额外启停状态', async () => {
  const f = await fixture()
  await f.installSource()
  const original = (await f.service.catalog()).find((item) => item.id === 'review')!
  const installed = (await f.registry.list()).find((item) => item.manifest.name === original.id)!
  expect(original.generation).toBe(installed.generation)
  expect((await f.service.catalog()).find((item) => item.id === original.id)?.generation).toBe(
    installed.generation
  )
  expect(f.service.runtime).toBe(f.registry)
  await expect(readFile(join(f.root, 'features/state.json'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
})

test('旧目录查询保持完整快照，迟到结果不撤销新安装的资源视图', async () => {
  const f = await fixture()
  await f.installSource()
  const list = f.registry.list.bind(f.registry)
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let held = false
  f.registry.list = async () => {
    const state = await list()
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
    f.registry.list = list
  }
})

test('较新的目录查询失败不会阻止已有完整查询发布资源视图', async () => {
  const f = await fixture()
  await f.service.install({ requestId: randomUUID(), path: await f.pluginSource() })
  const reader = f.createService()
  const list = f.registry.list.bind(f.registry)
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let held = false
  f.registry.list = async () => {
    const state = await list()
    if (held) throw new Error('fixture catalog read failed')
    held = true
    entered.resolve()
    await resume.promise
    return state
  }
  const querying = reader.catalog()
  await entered.promise
  try {
    await expect(reader.catalog()).rejects.toThrow('fixture catalog read failed')
    resume.resolve()
    const features = await querying
    expect(features.some((item) => item.installed && item.distributionId === 'markitdown')).toBe(
      true
    )
    expect(reader.resourceRoot('markitdown')).not.toBeNull()
    Reflect.set(features.find((item) => item.distributionId === 'markitdown')!, 'installed', false)
    expect(reader.resourceRoot('markitdown')).not.toBeNull()
  } finally {
    resume.resolve()
    await querying
    f.registry.list = list
  }
})

test('升级保留默认技能，卸载只更新引用该技能的成员，重新安装不会恢复绑定', async () => {
  const f = await fixture()
  await f.installSource()
  const first = await f.member('林澈', ['other', 'review', 'review-plus'])
  const second = await f.member('沈安', ['review'])
  const unrelated = await f.member('许诺', ['review-plus'])
  const changes: boolean[] = []
  f.service.subscribe((_change, changed) => {
    changes.push(changed)
  })
  await f.installSource('review', false)
  expect(await f.people.list()).toEqual([first, second, unrelated])
  await f.service.remove('review')
  expect(changes).toEqual([false, true])
  const expected = [
    {
      ...first,
      revision: 1,
      configuration: { ...first.configuration, capabilities: ['other', 'review-plus'] },
    },
    { ...second, revision: 1, configuration: { ...second.configuration, capabilities: [] } },
    unrelated,
  ]
  expect(await new PeopleStore(join(f.root, 'people')).list()).toEqual(expected)
  await expect(
    f.people.update({
      personId: first.id,
      expectedRevision: 0,
      name: first.name,
      instructions: first.configuration.instructions,
      responseStyle: 'concise',
      capabilities: first.configuration.capabilities,
    })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  await f.installSource()
  expect(await f.people.list()).toEqual(expected)
  await f.service.remove('review')
  expect(changes).toEqual([false, true, false, false])
  expect(await f.people.list()).toEqual(expected)
})

test('卸载请求被拒时丢弃暂存修改，保留原有成员配置且不广播', async () => {
  const f = await fixture()
  const missing = await f.member('林澈', ['missing'])
  const changes: boolean[] = []
  f.service.subscribe((_change, changed) => {
    changes.push(changed)
  })
  await expect(f.service.remove('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await f.people.list()).toEqual([missing])
  expect(await readdir(join(f.root, 'people'))).toEqual(['people.json'])
  expect(changes).toEqual([])
})

test('成员目录损坏时保留原件，避免提交无法清理默认引用的卸载', async () => {
  const f = await fixture()
  await f.installSource()
  await f.member('沈安', ['review'])
  const file = join(f.root, 'people', 'people.json')
  await writeFile(file, '{bad')
  await expect(f.service.remove('review')).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' })
  expect((await f.registry.list()).map((record) => record.manifest.name)).toEqual(['review'])
  expect(await readFile(file, 'utf8')).toBe('{bad')
})

test('执行环境发起卸载同样清理成员默认能力', async () => {
  const f = await fixture()
  await f.installSource()
  await f.member('沈安', ['review'])
  const session = await createSkillSession({ registry: f.registry })
  try {
    const signal = new AbortController().signal
    const host = await f.service.sessionHost(f.root, session, [], [], signal)
    await host.remove({ id: 'review' }, signal)
    expect((await f.people.list())[0]!.configuration.capabilities).toEqual([])
  } finally {
    await session.release()
  }
})

test('卸载撤销发现资格，活跃租约继续保护旧安装文件', async () => {
  const f = await fixture()
  await f.installSource()
  const record = (await f.service.runtime.list())[0]!
  const lease = await f.service.runtime.acquire([
    { name: 'review', generation: record.generation, grants: [] },
  ])
  await f.service.remove('review')
  expect((await f.service.catalog()).some((item) => item.id === 'review')).toBe(false)
  expect(await readFile(join(record.directory, 'SKILL.md'), 'utf8')).toContain('actual evidence')
  await lease.release()
  await f.service.collect()
  await expect(readFile(join(record.directory, 'SKILL.md'))).rejects.toThrow('ENOENT')
})

test('卸载独立于损坏的展示定义，迟到目录也不能恢复已移除的资源视图', async () => {
  const f = await fixture()
  await f.service.install({ requestId: randomUUID(), path: await f.pluginSource() })
  const plugin = (await f.service.catalog()).find((item) => item.distributionId === 'markitdown')!
  expect(f.service.resourceRoot('markitdown')).not.toBeNull()
  const source = join(f.root, 'broken-display')
  await mkdir(source)
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      name: 'broken-display',
      version: '1.0.0',
      agentSkill: { instructions: 'SKILL.md' },
    })
  )
  await writeFile(join(source, 'SKILL.md'), 'Valid technical instructions.')
  await writeFile(join(source, 'feature.json'), '{')
  const list = f.registry.list.bind(f.registry)
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let held = false
  f.registry.list = async () => {
    const state = await list()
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
    // 技术清单合法且由真实安装记录持有；损坏正文在安装前存在，不修改已校验文件。
    await f.registry.install({ directory: source }, new AbortController().signal)
    let changes = 0
    f.service.subscribe(() => {
      changes++
    })
    await f.service.remove(plugin.id)
    expect(changes).toBe(1)
    expect(f.service.resourceRoot('markitdown')).toBeNull()
    resume.resolve()
    expect((await querying).some((item) => item.id === plugin.id && item.installed)).toBe(true)
    expect(f.service.resourceRoot('markitdown')).toBeNull()
    await expect(f.service.catalog()).rejects.toThrow()
    await f.service.remove('broken-display')
    expect(changes).toBe(2)
    expect(await f.registry.list()).toEqual([])
    expect((await f.service.catalog()).find((item) => item.id === plugin.id)?.installed).toBe(false)
    expect(await readFile(join(source, 'feature.json'), 'utf8')).toBe('{')
  } finally {
    resume.resolve()
    await querying
    f.registry.list = list
  }
})

test('导入失败保留当前安装版本', async () => {
  const f = await fixture()
  await f.installSource()
  const before = (await f.service.catalog()).find((item) => item.id === 'review')!
  await writeFile(join(f.source, 'agents/openai.yaml'), 'interface:\n  display_name: 42\n')
  await expect(f.service.install({ path: f.source, requestId: randomUUID() })).rejects.toThrow()
  const after = (await f.service.catalog()).find((item) => item.id === 'review')!
  expect(after.generation).toBe(before.generation)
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

test('关闭等待已受理的卸载，并拒绝后续变更', async () => {
  const f = await fixture()
  await f.installSource()
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const remove = f.registry.remove.bind(f.registry)
  f.registry.remove = async (id) => {
    entered.resolve()
    await resume.promise
    await remove(id)
  }
  const changing = f.service.remove('review')
  await entered.promise
  let closed = false
  const closing = f.service.dispose().then(() => {
    closed = true
  })
  try {
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(closed).toBe(false)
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
  expect((await f.service.catalog()).some((item) => item.id === 'review')).toBe(false)
})

test('卸载已经提交时，即使后续回收失败也发布真实目录变更', async () => {
  const f = await fixture()
  await f.installSource()
  let changes = 0
  f.service.subscribe(() => {
    changes++
  })
  await f.member('林澈', ['review'])
  const failure = new Error('fixture collection failed')
  f.registry.collect = async () => {
    throw failure
  }
  await expect(f.service.remove('review')).rejects.toBe(failure)
  expect((await f.people.list())[0]!.configuration.capabilities).toEqual([])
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
    manifest.agentSkill.hostCapabilities = ['velaros:cua']
    await writeFile(path, JSON.stringify(manifest))
  })
  await expect(
    grants.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  ).rejects.toThrow('host capability')
  expect(await grants.registry.list()).toEqual([])
})
