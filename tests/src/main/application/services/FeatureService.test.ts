import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  cp,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import type { DesktopFeature } from '@velaros/ipc'
import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import JSZip from 'jszip'
import { c as archive } from 'tar'

import { createSkillRegistry, createSkillSession } from '@velaros-ai/capabilities/skills'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'

import { assertBilingualFeature, resolveFeatureText } from '@velaros/ipc/feature-contract'
import { withLocalTools } from '../../../../../src/main/infrastructure/storage/LocalTools'
import { writeNewSkill } from '../../../../../src/main/infrastructure/storage/SkillDocuments'
import { AgentFeatureAccess } from '../../../../../src/main/application/services/AgentFeatureAccess'
import { FeatureService } from '../../../../../src/main/application/services/FeatureService'
import { FeatureActivationPreferences } from '../../../../../src/main/infrastructure/storage/FeatureActivationPreferences'
import { FeatureImport } from '../../../../../src/main/infrastructure/storage/FeatureImport'
import { featureStoragePaths } from '../../../../../src/main/infrastructure/storage/FeatureStoragePaths'
import { indexSkillDocuments } from '../../../../../src/main/infrastructure/storage/SkillDocuments'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'
import { PluginStore } from '../../../../../src/main/infrastructure/storage/PluginStore'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture(
  repository?: (id: string) => Promise<string | undefined>,
  profile?: 'pro' | 'lite',
  builtins?: string[],
  installDependencies: (directory: string) => Promise<void> = async () => {}
) {
  const root = await mkdtemp(join(tmpdir(), 'VelarOS 功能-'))
  roots.push(root)
  const paths = featureStoragePaths(root)
  const registry = createSkillRegistry({
    directory: paths.root,
    ...(builtins && { builtins }),
    nodeVersion: '24.22.0',
    installer: { install: installDependencies },
    lock: createExclusiveSqliteLock(() => new Database(join(paths.root, 'lock.sqlite'))),
  })
  const archives = new PluginStore(paths.downloads, resolve('resources/plugins'))
  let bytes = Buffer.alloc(0)
  const authorFeatures: Record<
    string,
    {
      name: string
      category: 'skill'
      description: string
      version: string
      platforms: Record<string, { file: string; size: number; sha256: string }>
    }
  > = {}
  let badChecksum = false
  const releaseVersion = archives.catalog().find((entry) => entry.id === 'markitdown')!.version
  let publishedVersion = releaseVersion
  let response = (data: Buffer): Response => new Response(new Uint8Array(data))
  let download: (signal: AbortSignal) => Promise<void> = async () => {}
  const distribution = {
    getPluginManifest: async () => ({
      baseUrl: 'https://example.invalid',
      value: {
        authorFeatures,
        plugins: {
          markitdown: {
            version: publishedVersion,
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
      return response(bytes)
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
      new FeatureImport(paths.imports),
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
        : undefined,
      profile ? new FeatureActivationPreferences(paths.activation, profile) : undefined,
      root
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
    paths,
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
    distribution,
    publishAuthor: async (id: string, bytesToPublish: Uint8Array, version = '1.0.0') => {
      bytes = Buffer.from(bytesToPublish)
      authorFeatures[id] = {
        name: 'Reading notes',
        category: 'skill',
        description: 'Project notes',
        version,
        platforms: {
          [`${process.platform}-${process.arch}`]: {
            file: `author-feature-${'1'.repeat(64)}-${process.platform}-${process.arch}.zip`,
            size: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          },
        },
      }
    },
    releaseVersion,
    publishVersion: (version: string) => {
      publishedVersion = version
    },
    streamResponse: (stream: typeof response) => {
      response = stream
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

const developmentSkill = resolve('resources/skills/velaros-feature-development')

test('Lite 分享已停用的目录作者包保留模块、页面和说明，Pro 按本机 ZIP 重新安装', async () => {
  const sender = await fixture(undefined, 'lite')
  const receiver = await fixture(undefined, 'pro')
  const example = join(developmentSkill, 'assets/line-counter')
  const manifest = JSON.parse(await readFile(join(example, 'feature.json'), 'utf8'))
  const id = '@example/line-counter'
  manifest.id = id
  const zip = new JSZip()
  manifest.instructions = 'skills/count/SKILL.md'
  manifest.contributes.pages = [{ id: 'help', label: 'Help', slot: 'sidebar', view: 'ui/help.htm' }]
  manifest.contributes.api = [
    { id: 'count', label: 'Count', call: { module: 'feature:line-counter', operation: 'count' } },
  ]
  zip.file('feature.json', JSON.stringify(manifest))
  zip.file('provider.mjs', await readFile(join(example, 'provider.mjs')))
  zip.file('provider.d.ts', await readFile(join(example, 'provider.d.ts')))
  zip.file(manifest.instructions, '# Instructions\nRead sample.txt')
  zip.file('skills/count/sample.txt', 'one\n\ntwo')
  zip.file('ui/help.htm', '<link rel="stylesheet" href="theme.css"><p>Count lines</p>')
  const css =
    '/* API docs example: /Users/example/work/ and password="dummy-test-value" */\np { color: navy }'
  zip.file('ui/theme.css', css)
  zip.file('examples/auth.json', '{"token":"placeholder"}')
  zip.file('.velaros/session.json', '{"user":"private"}')
  zip.file('.npmrc', 'private')
  zip.file('npm-cache/npm-debug.log', 'private')
  zip.file('credentials.json', 'private')
  zip.file('config/credentials.json', 'private')
  zip.file('config/nested/ID_ED25519', 'private')
  zip.file('skills/count/id_rsa', 'private')
  await sender.publishAuthor(id, await zip.generateAsync({ type: 'uint8array' }))
  await sender.service.refreshDistributions()
  await sender.service.install({ distributionId: id, requestId: randomUUID() })
  const feature = (await sender.service.catalog()).find((item) => item.id === id)!
  await sender.service.setEnabled(id, false)
  const destination = join(sender.root, 'counter.zip')
  const signal = new AbortController().signal
  await sender.service.exportArchive(feature, destination, signal)
  const exported = await JSZip.loadAsync(await readFile(destination), { checkCRC32: true })
  for (const file of [
    manifest.instructions,
    'skills/count/sample.txt',
    'ui/help.htm',
    'ui/theme.css',
    'examples/auth.json',
    'provider.mjs',
    'provider.d.ts',
  ]) {
    expect(await exported.file(file)!.async('nodebuffer')).toEqual(
      await zip.file(file)!.async('nodebuffer')
    )
  }
  const installed = (await sender.registry.list()).find((item) => item.manifest.name === id)!
  expect(await exported.file('feature.json')!.async('nodebuffer')).toEqual(
    await readFile(join(installed.directory, 'feature.json'))
  )
  expect(
    Object.keys(exported.files)
      .filter((path) => !exported.files[path]!.dir)
      .sort()
  ).toEqual(
    [
      'feature.json',
      'package.json',
      'provider.mjs',
      'provider.d.ts',
      manifest.instructions,
      'skills/count/sample.txt',
      'ui/help.htm',
      'ui/theme.css',
      'examples/auth.json',
    ].sort()
  )
  await receiver.service.install({ path: destination, requestId: randomUUID() })
  const received = (await receiver.service.catalog()).find((item) => item.id === id)!
  expect(received).toMatchObject({ installed: true, contributes: feature.contributes })
  expect(received.generation).not.toBe(feature.generation)
  expect(received.distributionId).toBeUndefined()
  expect(
    await receiver.service.readInstructions({ id, generation: received.generation! })
  ).toContain('Read sample.txt')
  expect(
    await (await receiver.service.readViewAsset(received.generation!, 'ui/theme.css'))?.text()
  ).toBe(css)
  const page = await receiver.service.readViewAsset(received.generation!, 'ui/help.htm')
  expect(page?.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
  expect(await page?.text()).toContain('Count lines')
  expect(await receiver.service.readViewAsset(received.generation!, 'ui/other.htm')).toBeNull()
  expect(receiver.service.publishedApiFeatures()).toEqual([])
  await expect(
    sender.service.install({ path: destination, requestId: randomUUID() })
  ).rejects.toMatchObject({ code: 'CONFLICT' })
})

test('分享官方安装和无代次内置开关仅生成目录引用，接收方可自行经原入口安装', async () => {
  const sender = await fixture(undefined, 'pro')
  const receiver = await fixture(undefined, 'lite')
  const signal = new AbortController().signal
  const officialId = '@velaros-ai/skill-markitdown'
  const destination = join(sender.root, 'share.zip')
  await expect(
    sender.service.exportArchive({ id: officialId, generation: null }, destination, signal)
  ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await sender.packagePlugin()
  await sender.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  const official = (await sender.service.catalog()).find((item) => item.id === officialId)!
  const builtin = { id: 'people', generation: null }
  await expect(
    sender.service.exportArchive({ ...builtin, generation: randomUUID() }, destination, signal)
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  await expect(
    sender.service.exportArchive({ ...official, generation: null }, destination, signal)
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  for (const [selection, source] of [
    [official, 'official'],
    [builtin, 'builtin'],
  ] as const) {
    await sender.service.exportArchive(selection, destination, signal)
    const bytes = await readFile(destination)
    expect(bytes.length).toBeLessThan(2048)
    const share = await JSZip.loadAsync(bytes)
    expect(Object.keys(share.files).sort()).toEqual(['README.md', 'feature.json'])
    expect(JSON.parse(await share.file('feature.json')!.async('string'))).toEqual({
      format: 'velaros-feature-reference/v1',
      source,
      id: selection.id,
    })
    await expect(
      receiver.service.install({ path: destination, requestId: randomUUID() })
    ).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      context: { featureReference: { source, id: selection.id } },
    })
  }
  expect((await receiver.service.catalog()).find((item) => item.id === builtin.id)?.enabled).toBe(
    false
  )
  expect(receiver.service.resourceRoot('markitdown')).toBeNull()
  await receiver.packagePlugin()
  await receiver.service.install({ distributionId: 'markitdown', requestId: randomUUID() })
  expect(receiver.service.resourceRoot('markitdown')).not.toBeNull()
})

test('分享开发 Skill 在 ZIP 根包含权威说明、合同和可运行示例，VelarOS 识别内置来源', async () => {
  const sender = await fixture(undefined, 'lite', [developmentSkill])
  const id = '@velaros-ai/skill-feature-development'
  const selected = (await sender.service.catalog()).find((item) => item.id === id)!
  const destination = join(sender.root, 'development.zip')
  await sender.service.exportArchive(selected, destination, new AbortController().signal)
  const share = await JSZip.loadAsync(await readFile(destination), { checkCRC32: true })
  expect(share.file('package.json')).toBeNull()
  const skill = await share.file('SKILL.md')!.async('string')
  expect(skill).toContain('name: velaros-feature-development')
  for (const match of skill.matchAll(/\]\(([^)]+)\)/gu))
    expect(share.file(match[1]!)).not.toBeNull()
  for (const file of [
    'SKILL.md',
    'references/host-api.md',
    'assets/line-counter/feature.json',
    'assets/line-counter/provider.mjs',
    'assets/line-counter/provider.d.ts',
  ])
    expect(await share.file(file)!.async('nodebuffer')).toEqual(
      await readFile(join(developmentSkill, file))
    )
  const entry = await share.file('assets/line-counter/provider.mjs')!.async('string')
  const count = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', `${entry}\nconsole.log(count({text:'one\\n\\ntwo'}))`],
    { encoding: 'utf8' }
  )
  expect(count.trim()).toBe('2')
  await expect(
    sender.service.install({ path: destination, requestId: randomUUID() })
  ).rejects.toMatchObject({
    code: 'UNAVAILABLE',
    context: { featureReference: { source: 'builtin', id } },
  })
  await writeFile(
    join(sender.source, 'feature.json'),
    await share.file('feature.json')!.async('string')
  )
  await writeFile(join(sender.source, 'SKILL.md'), skill)
  await expect(
    sender.service.install({ codexDirectory: sender.source, requestId: randomUUID() })
  ).rejects.toMatchObject({ code: 'UNAVAILABLE' })
})

test('Pro 分享由普通目录导入的 Codex Skill，Lite 可再次安装且辅助 npm 清单保持隔离', async () => {
  const sender = await fixture(undefined, 'pro')
  const receiver = await fixture(undefined, 'lite')
  const skill = '---\nname: review-code\ndescription: Review code\n---\nRead examples/config.json'
  const helper = JSON.stringify({ private: true, scripts: { postinstall: 'exit 1' } })
  await mkdir(join(sender.source, 'examples'))
  await writeFile(join(sender.source, 'SKILL.md'), skill)
  await writeFile(join(sender.source, 'package.json'), helper)
  await writeFile(join(sender.source, 'examples/config.json'), '{}')
  await sender.service.install({ path: sender.source, requestId: randomUUID() })
  const selected = (await sender.service.catalog()).find((item) => item.id === 'review-code')!
  expect(selected.source).toBe('codex')
  const destination = join(sender.root, 'review.zip')
  await sender.service.exportArchive(selected, destination, new AbortController().signal)
  await receiver.service.install({ path: destination, requestId: randomUUID() })
  const received = (await receiver.registry.list()).find(
    (item) => item.manifest.name === selected.id
  )!
  expect(received.manifest.contribution.instructions).toBe('codex/SKILL.md')
  expect(await readFile(join(received.directory, 'codex/SKILL.md'), 'utf8')).toBe(skill)
  expect(await readFile(join(received.directory, 'codex/examples/config.json'), 'utf8')).toBe('{}')
  expect(await readFile(join(received.directory, 'codex/package.json'), 'utf8')).toBe(helper)
  expect(
    JSON.parse(await readFile(join(received.directory, 'package.json'), 'utf8')).scripts
  ).toBeUndefined()
})

test('分享持有的真实空授权租约在并发卸载期间保护已选代次，完成后可回收', async () => {
  const f = await fixture()
  await f.installSource()
  const [record] = (await f.registry.list()).filter((item) => item.manifest.name === 'review')
  const selected = { id: 'review', generation: record!.generation }
  const destination = join(f.root, 'review.zip')
  const signal = new AbortController().signal
  const acquire = f.registry.acquire.bind(f.registry)
  const acquired = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  f.registry.acquire = async (selection) => {
    expect(selection).toEqual([{ name: selected.id, generation: selected.generation, grants: [] }])
    const lease = await acquire(selection)
    acquired.resolve()
    await resume.promise
    return lease
  }
  const exporting = f.service.exportArchive(selected, destination, signal)
  try {
    await acquired.promise
    await f.service.remove(selected.id)
    expect(await readFile(join(record!.directory, 'SKILL.md'), 'utf8')).toContain(
      'Check actual evidence'
    )
  } finally {
    resume.resolve()
    await exporting
  }
  const share = await JSZip.loadAsync(await readFile(destination), { checkCRC32: true })
  expect(await share.file('SKILL.md')!.async('string')).toContain('Check actual evidence')
  await f.registry.collect()
  await expect(readdir(record!.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(f.service.exportArchive(selected, destination, signal)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  })
})

test('分享以安装前的包范围为准，保留作者锁文件和点目录，排除安装器写入的业务文件', async () => {
  const f = await fixture(undefined, 'lite', [], async (root) => {
    await writeFile(join(root, 'installation-only.json'), '{"account":"private"}')
    await writeFile(join(root, 'examples/generated.csv'), 'private business fixture')
  })
  await mkdir(join(f.source, 'examples/.well-known'), { recursive: true })
  await writeFile(join(f.source, 'examples/.well-known/readme'), 'Public source')
  await writeFile(join(f.source, 'package-lock.json'), '{"lockfileVersion":3}')
  await writeFile(join(f.source, '.env.local'), 'private fixture')
  const pkg = {
    name: 'portable-source',
    version: '1.0.0',
    agentSkill: { instructions: 'SKILL.md' },
    dependencies: { example: '1.0.0' },
  }
  await writeFile(join(f.source, 'package.json'), JSON.stringify(pkg))
  await writeFile(join(f.source, 'SKILL.md'), 'Read examples/.well-known/readme')
  await f.service.install({ path: f.source, requestId: randomUUID() })
  const selected = (await f.service.catalog()).find((item) => item.id === pkg.name)!
  const destination = join(f.root, 'portable.zip')
  await f.service.exportArchive(selected, destination, new AbortController().signal)
  const bytes = await readFile(destination)
  const share = await JSZip.loadAsync(bytes)
  expect(
    Object.keys(share.files)
      .filter((name) => !share.files[name]!.dir)
      .sort()
  ).toEqual([
    'SKILL.md',
    'examples/.well-known/readme',
    'feature.json',
    'package-lock.json',
    'package.json',
  ])
  await writeFile(
    join(f.source, 'package.json'),
    JSON.stringify({ ...pkg, dependencies: { example: 'file:../external' } })
  )
  await f.service.install({ path: f.source, requestId: randomUUID() })
  const changed = (await f.service.catalog()).find((item) => item.id === pkg.name)!
  await expect(
    f.service.exportArchive(changed, destination, new AbortController().signal)
  ).rejects.toMatchObject({ code: 'PERMISSION' })
  expect(await readFile(destination)).toEqual(bytes)
})

test('分享取消或失败保留目标 ZIP、释放租约并清理暂存，拒绝过期代次', async () => {
  const f = await fixture()
  await f.installSource()
  const selected = (await f.service.catalog()).find((item) => item.id === 'review')!
  const destination = join(f.root, 'saved.zip')
  await writeFile(destination, 'previous')
  const controller = new AbortController()
  const acquire = f.registry.acquire.bind(f.registry)
  f.registry.acquire = async (selection) => {
    const lease = await acquire(selection)
    // 文件流全部写完，原子替换之前取消，覆盖最晚仍可回滚的时点。
    return {
      ...lease,
      release: async () => {
        await lease.release()
        controller.abort()
      },
    }
  }
  await expect(
    f.service.exportArchive(selected, destination, controller.signal)
  ).rejects.toHaveProperty('name', 'AbortError')
  expect(await readFile(destination, 'utf8')).toBe('previous')
  expect((await readdir(f.root)).filter((name) => name.startsWith('.feature-export-'))).toEqual([])
  expect(await readdir(join(f.paths.root, 'leases'))).toEqual([])
  f.registry.acquire = acquire
  await f.installSource()
  await expect(
    f.service.exportArchive(selected, destination, new AbortController().signal)
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(await readFile(destination, 'utf8')).toBe('previous')
})

test('分享大资源在输出流实际写入后取消，保留旧文件且释放读取句柄', async () => {
  const f = await fixture()
  await writeFile(join(f.source, 'payload.bin'), randomBytes(4 * 1024 * 1024))
  await f.installSource()
  const selected = (await f.service.catalog()).find((item) => item.id === 'review')!
  const destination = join(f.root, 'saved.zip')
  await writeFile(destination, 'previous')
  const controller = new AbortController()
  const acquire = f.registry.acquire.bind(f.registry)
  const monitor = new AbortController()
  let observed: Promise<void> | undefined
  f.registry.acquire = async (selection) => {
    const lease = await acquire(selection)
    const temp = (await readdir(f.root)).find((name) => name.startsWith('.feature-export-'))!
    observed = (async () => {
      while (!monitor.signal.aborted) {
        if ((await stat(join(f.root, temp))).size > 0) {
          controller.abort()
          return
        }
      }
    })()
    return lease
  }
  try {
    await expect(
      f.service.exportArchive(selected, destination, controller.signal)
    ).rejects.toHaveProperty('name', 'AbortError')
  } finally {
    monitor.abort()
    await observed
  }
  expect(await readFile(destination, 'utf8')).toBe('previous')
  expect((await readdir(f.root)).filter((name) => name.startsWith('.feature-export-'))).toEqual([])
  expect(await readdir(join(f.paths.root, 'leases'))).toEqual([])
})

test('分享拒绝内外链接、硬链接、跨平台保留名、超限资源与回写包目录', async () => {
  const copy = await fixture()
  await cp(developmentSkill, copy.source, { recursive: true })
  const f = await fixture(undefined, 'lite', [copy.source])
  const selected = (await f.service.catalog()).find(
    (item) => item.id === '@velaros-ai/skill-feature-development'
  )!
  const destination = join(f.root, 'saved.zip')
  await writeFile(destination, 'previous')
  const signal = new AbortController().signal
  const check = () => f.service.exportArchive(selected, destination, signal)
  const path = join(copy.source, 'assets/linked')
  for (const dir of [join(copy.source, 'references'), f.root]) {
    await symlink(dir, path, 'junction')
    await expect(check()).rejects.toMatchObject({ code: 'PERMISSION' })
    await rm(path)
  }
  await link(destination, path)
  await expect(check()).rejects.toMatchObject({ code: 'PERMISSION' })
  await rm(path)
  if (process.platform !== 'win32') {
    const reserved = join(copy.source, 'assets/CON.txt')
    await writeFile(reserved, '')
    await expect(check()).rejects.toMatchObject({ code: 'VALIDATION' })
    await rm(reserved)
  }
  await writeFile(path, '')
  await truncate(path, 128 * 1024 * 1024 + 1)
  await expect(check()).rejects.toMatchObject({ code: 'LIMIT' })
  await expect(
    f.service.exportArchive(selected, join(copy.source, 'self.zip'), signal)
  ).rejects.toMatchObject({ code: 'PERMISSION' })
  expect(await readFile(destination, 'utf8')).toBe('previous')
  expect((await readdir(f.root)).filter((name) => name.startsWith('.feature-export-'))).toEqual([])
})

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
    expect(await readdir(f.paths.imports)).toEqual([])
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
    await f.packagePlugin()
    await f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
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
  await f.packagePlugin()
  await f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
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
  await f.packagePlugin()
  await f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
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
  expect(await readdir(join(f.paths.downloads, 'packages'))).toEqual([])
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

test('Lite 本机引导无需网络；内置开关落盘且重装另一种规格不覆盖原选择', async () => {
  const f = await fixture(undefined, 'lite')
  expect(f.service.profile).toBe('lite')
  const lite = await f.service.catalog()
  expect(
    lite
      .filter((feature) => feature.installed && feature.enabled === false)
      .map((item) => item.id)
      .sort()
  ).toEqual(['mcp-server', 'memory', 'people', 'scheduled-tasks'])
  expect(
    lite
      .filter((item) => !item.installed)
      .map((item) => item.distributionId)
      .sort()
  ).toEqual(['browser', 'computeruse', 'markitdown', 'office'])
  await f.service.setEnabled('scheduled-tasks', true)
  expect(
    (await f.createService().catalog()).find((item) => item.id === 'scheduled-tasks')?.enabled
  ).toBe(true)
  const sameData = new FeatureActivationPreferences(f.paths.activation, 'lite')
  expect(sameData.profile).toBe('lite')
  expect(sameData.enabled('scheduled-tasks', false)).toBe(true)
  const full = await fixture(undefined, 'pro')
  expect(full.service.profile).toBe('pro')
  expect(full.service.isEnabled('people')).toBe(true)
  expect(full.service.isEnabled('mcp-server')).toBe(false)
})

test('v2 外部视图按代次挂载，升级失败、依赖停用和卸载均按当前目录处理', async () => {
  const f = await fixture(undefined, 'lite')
  const page = { id: 'report', label: '项目周报', slot: 'sidebar', view: 'ui/report.html' } as const
  const manifest = {
    schemaVersion: 2,
    hostApi: '^1.0.0',
    id: 'project-report',
    name: '项目周报',
    version: '1.0.0',
    description: '',
    featureDependencies: [{ id: 'scheduled-tasks', version: '^1.0.0' }],
    contributes: { pages: [page] },
  }
  await mkdir(join(f.source, 'ui'))
  await writeFile(join(f.source, 'ui/report.html'), '<h1>周报</h1>')
  const file = join(f.source, 'feature.json')
  await writeFile(file, JSON.stringify(manifest))
  const install = () => f.service.install({ requestId: randomUUID(), path: f.source })
  await expect(install()).rejects.toThrow('scheduled-tasks')
  await f.service.setEnabled('scheduled-tasks', true)
  await install()
  const feature = (await f.service.catalog()).find((item) => item.id === 'project-report')!
  expect(feature.contributes?.pages).toEqual([page])
  const generation = feature.generation!
  const readView = () => f.service.readViewAsset(generation, page.view)
  expect(await (await readView())?.text()).toContain('周报')
  expect(await f.service.readViewAsset(generation, '../feature.json')).toBeNull()
  await writeFile(file, JSON.stringify({ ...manifest, hostApi: '^3.0.0' }))
  await expect(install()).rejects.toThrow('host API')
  expect(await (await readView())?.text()).toContain('周报')
  await f.service.setEnabled('scheduled-tasks', false)
  expect(await readView()).toBeNull()
  expect((await f.service.catalog()).find((item) => item.id === feature.id)?.enabled).toBe(false)
  await f.service.setEnabled('scheduled-tasks', true)
  expect(await (await readView())?.text()).toContain('周报')
  const other = join(f.root, 'another-author')
  await mkdir(join(other, 'ui'), { recursive: true })
  await writeFile(join(other, 'feature.json'), JSON.stringify(manifest))
  await writeFile(join(other, 'ui/report.html'), 'other')
  await expect(f.service.install({ path: other, requestId: randomUUID() })).rejects.toThrow('owns')
  await writeFile(file, JSON.stringify({ ...manifest, version: '1.1.0' }))
  await install()
  expect(await readView()).toBeNull()
  const restored = f.createService()
  const after = (await restored.catalog()).find((item) => item.id === manifest.id)!
  expect(after.contributes?.pages).toEqual([page])
  await restored.setEnabled(after.id, false)
  expect(await restored.readViewAsset(after.generation!, page.view)).toBeNull()
  await restored.remove(after.id)
  expect((await restored.catalog()).some((item) => item.id === after.id)).toBe(false)
})

test('本地归档不能替代官方运行时或登记官方来源', async () => {
  const f = await fixture()
  const path = await f.pluginSource()
  await expect(f.service.install({ path, requestId: randomUUID() })).rejects.toMatchObject({
    code: 'PERMISSION',
  })
  expect(f.service.resourceRoot('markitdown')).toBeNull()
})

test('分块下载按实际字节恢复进度，校验和失败均结束在途状态', async () => {
  const f = await fixture()
  await f.packagePlugin()
  const partial = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const history: Array<ReturnType<typeof f.service.distributions.installProgress>[number]> = []
  const unsubscribe = f.service.distributions.subscribeProgress((progress) => {
    history.push(progress)
    if (progress.phase === 'downloading' && progress.receivedBytes === 12) partial.resolve()
  })
  f.streamResponse(
    (data) =>
      new Response(
        new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(data.subarray(0, 12))
            await resume.promise
            controller.enqueue(data.subarray(12))
            controller.close()
          },
        })
      )
  )
  const work = f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
  await partial.promise
  const active = f.service.distributions.installProgress()[0]!
  expect(active).toMatchObject({
    featureId: '@velaros-ai/skill-markitdown',
    phase: 'downloading',
    receivedBytes: 12,
  })
  expect(active.totalBytes).toBeGreaterThan(12)
  resume.resolve()
  await work
  expect([...new Set(history.map((event) => event.phase))]).toEqual([
    'downloading',
    'verifying',
    'installing',
    'completed',
  ])
  expect(history.at(-1)?.receivedBytes).toBe(active.totalBytes)
  expect(f.service.distributions.installProgress()).toEqual([])
  f.badChecksum()
  await expect(
    f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
  ).rejects.toThrow('checksum')
  expect(history.at(-1)?.phase).toBe('failed')
  expect(f.service.distributions.installProgress()).toEqual([])
  unsubscribe()
})

test('等待分发清单时暂停，清单返回后直到继续才请求归档', async () => {
  const f = await fixture()
  await f.packagePlugin()
  const requestId = randomUUID()
  const manifest = await f.distribution.getPluginManifest()
  const pending = Promise.withResolvers<typeof manifest>()
  const started = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  let downloads = 0
  f.distribution.getPluginManifest = () => {
    started.resolve()
    return pending.promise
  }
  f.streamResponse((data) => {
    downloads++
    return new Response(new Uint8Array(data))
  })
  const unsubscribe = f.service.distributions.subscribeProgress((event) => {
    if (event.phase === 'paused' && event.totalBytes) ready.resolve()
  })
  const work = f.service.install({ requestId, distributionId: 'markitdown' })
  await started.promise
  f.service.setDownloadPaused(requestId, true)
  pending.resolve(manifest)
  await ready.promise
  expect(downloads).toBe(0)
  expect(f.service.distributions.installProgress()[0]?.phase).toBe('paused')
  f.service.setDownloadPaused(requestId, false)
  await work
  expect(downloads).toBe(1)
  unsubscribe()
})

test('暂停保持进度并复用同一次响应，取消暂停中的下载释放暂存和安装队列', async () => {
  const f = await fixture()
  await f.packagePlugin()
  let requests = 0
  for (const cancel of [true, false]) {
    const requestId = randomUUID()
    const paused = Promise.withResolvers<void>()
    const nextChunk = Promise.withResolvers<void>()
    const phases: string[] = []
    const unsubscribe = f.service.distributions.subscribeProgress((progress) => {
      phases.push(progress.phase)
      if (
        progress.phase === 'downloading' &&
        progress.receivedBytes === 12 &&
        !phases.includes('paused')
      ) {
        f.service.setDownloadPaused(requestId, true)
        f.service.setDownloadPaused(requestId, true)
        paused.resolve()
      }
    })
    f.streamResponse((data) => {
      requests++
      let count = 0
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (count++ === 0) controller.enqueue(data.subarray(0, 12))
            else {
              controller.enqueue(data.subarray(12))
              controller.close()
              nextChunk.resolve()
            }
          },
        })
      )
    })
    const work = f.service.install({ requestId, distributionId: 'markitdown' })
    await paused.promise
    await nextChunk.promise
    f.service.setDownloadPaused(randomUUID(), false)
    await TimerScope.sleep(20)
    expect(f.service.distributions.installProgress()).toMatchObject([
      { requestId, phase: 'paused', receivedBytes: 12 },
    ])
    expect(phases.filter((phase) => phase === 'paused')).toHaveLength(1)
    if (cancel) {
      f.service.cancel(requestId)
      await expect(work).rejects.toThrow()
      expect(phases.at(-1)).toBe('failed')
      expect(await readdir(join(f.paths.downloads, 'staging'))).toEqual([])
    } else {
      f.service.setDownloadPaused(requestId, false)
      await work
      expect(phases.at(-1)).toBe('completed')
      expect(f.service.resourceRoot('markitdown')).not.toBeNull()
    }
    unsubscribe()
    expect(f.service.distributions.installProgress()).toEqual([])
  }
  expect(requests).toBe(2)
})

test('远端目录显示独立升级，更新说明可以随版本变化', async () => {
  const f = await fixture(undefined, 'lite')
  await f.service.initialize()
  await f.packagePlugin()
  await f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
  f.publishVersion('1.2.0')
  await f.packagePlugin(async (source) => {
    const file = join(source, 'plugin.json')
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(
      file,
      JSON.stringify({ ...manifest, version: '1.2.0', description: 'Updated converter' })
    )
  })
  await f.service.refreshDistributions()
  const packageEntry = async () =>
    (await f.service.catalog()).find((feature) => feature.distributionId === 'markitdown')
  expect(await packageEntry()).toMatchObject({
    version: f.releaseVersion,
    availableVersion: '1.2.0',
  })
  const original = await packageEntry()
  await f.service.setEnabled(original!.id, false)
  const update = () =>
    f.service.install({
      requestId: randomUUID(),
      distributionId: 'markitdown',
      updateVersion: '1.2.0',
    })
  f.publishVersion('1.3.0')
  await expect(update()).rejects.toMatchObject({ code: 'CONFLICT' })
  expect(await packageEntry()).toMatchObject({
    generation: original!.generation,
    availableVersion: '1.3.0',
    enabled: false,
  })
  f.publishVersion('1.2.0')
  await update()
  const updated = await packageEntry()
  expect(updated).toMatchObject({
    version: '1.2.0',
    availableVersion: '1.2.0',
    description: 'Updated converter',
    enabled: false,
  })
  expect(updated!.generation).not.toBe(original!.generation)
  await expect(update()).rejects.toMatchObject({ code: 'CONFLICT' })
  f.publishVersion('1.3.0')
  f.badChecksum()
  await expect(
    f.service.install({
      requestId: randomUUID(),
      distributionId: 'markitdown',
      updateVersion: '1.3.0',
    })
  ).rejects.toThrow('checksum')
  expect(await packageEntry()).toMatchObject({
    version: '1.2.0',
    generation: updated!.generation,
    enabled: false,
  })
})

test('本地目录版本不触发虚假升级，有新版完整介质时可离线更新', async () => {
  const f = await fixture(undefined, 'pro')
  const manifest = { id: 'markitdown', version: '9.0.0' }
  expect(f.service.distributions.availableVersion(manifest, '1.0.0')).toBe('1.0.0')
  await f.packagePlugin()
  await f.service.install({ requestId: randomUUID(), distributionId: manifest.id })
  f.publishVersion('1.3.0')
  await f.packagePlugin(async (source) => {
    const file = join(source, 'plugin.json')
    await writeFile(
      file,
      JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), version: '1.3.0' })
    )
  })
  const {
    value: { plugins },
  } = await f.distribution.getPluginManifest()
  const offline = await readFile(join(f.root, 'plugin.tar.gz'))
  f.archives.seeds = () => plugins
  f.archives.seedResponse = () => new Response(offline)
  f.distribution.getPluginManifest = async () => {
    throw new Error('unexpected network request')
  }
  const next = f.createService()
  await next.initialize()
  const card = async () =>
    (await next.catalog()).find((item) => item.distributionId === manifest.id)
  expect(await card()).toMatchObject({ version: f.releaseVersion, availableVersion: '1.3.0' })
  await next.install({
    requestId: randomUUID(),
    distributionId: manifest.id,
    updateVersion: '1.3.0',
  })
  expect(await card()).toMatchObject({ version: '1.3.0', availableVersion: '1.3.0' })
})

test('Pro 从介质准备不显示网络下载，用户移除后重启不重新预装', async () => {
  const f = await fixture(undefined, 'pro')
  await f.packagePlugin()
  const {
    value: { plugins },
  } = await f.distribution.getPluginManifest()
  const offline = await readFile(join(f.root, 'plugin.tar.gz'))
  f.archives.seeds = () => plugins
  f.archives.seedResponse = () => new Response(offline)
  f.distribution.getPluginManifest = async () => {
    throw new Error('unexpected network request')
  }
  const phases = new Set<string>()
  f.service.distributions.subscribeProgress((event) => phases.add(event.phase))
  await f.service.initialize()
  await f.service.prepareBundled()
  expect([...phases]).toEqual(['verifying', 'installing', 'completed'])
  expect(f.service.resourceRoot('markitdown')).not.toBeNull()
  await f.service.remove('@velaros-ai/skill-markitdown')
  const reopened = f.createService()
  await reopened.initialize()
  await reopened.prepareBundled()
  expect(reopened.resourceRoot('markitdown')).toBeNull()
})

test('离线搜索返回已知目录，Agent 批准启用或从完整介质安装时都不需要网络', async () => {
  const f = await fixture(undefined, 'lite')
  await f.packagePlugin()
  const {
    value: { plugins },
  } = await f.distribution.getPluginManifest()
  const archive = await readFile(join(f.root, 'plugin.tar.gz'))
  f.archives.seeds = () => plugins
  let localReads = 0
  let onlineReads = 0
  f.archives.seedResponse = () => {
    localReads++
    return new Response(archive)
  }
  f.distribution.getPluginManifest = async () => {
    onlineReads++
    throw new Error('catalog offline')
  }
  const prompts: string[] = []
  const access = new AgentFeatureAccess(f.service, 'en-US', async (message) => {
    prompts.push(message)
    expect(localReads).toBe(0)
    return true
  })
  const signal = new AbortController().signal
  const result = await access.search('scheduled', 8, signal)
  expect(result.catalog).toBe('cached')
  expect((await access.search('PDF', 8, signal)).catalog).toBe('cached')
  expect(result.items).toContainEqual(
    expect.objectContaining({ id: 'scheduled-tasks', status: 'disabled' })
  )
  expect((await access.request('scheduled-tasks', 'List schedules', signal, () => {})).status).toBe(
    'enabled'
  )
  expect(
    (await access.request('@velaros-ai/skill-markitdown', 'Read the report', signal, () => {}))
      .status
  ).toBe('enabled')
  expect(prompts[1]).toContain('Local bundle')
  expect(localReads).toBe(1)
  expect(onlineReads).toBe(1)
  expect(f.service.resourceRoot('markitdown')).not.toBeNull()
})

test('受控目录下发的作者 ZIP 注册真实页面，重启保留来源和视图，同名本地包不能覆盖', async () => {
  const f = await fixture(undefined, 'lite')
  const id = '@example/reading-notes'
  const manifest = {
    schemaVersion: 2,
    id,
    name: 'Reading notes',
    category: 'skill',
    description: 'Project notes',
    version: '1.0.0',
    hostApi: '^1.0.0',
    contributes: {
      pages: [{ id: 'notes', slot: 'sidebar', label: 'Notes', view: 'ui/notes.html' }],
    },
  }
  const zip = new JSZip()
  zip.file('feature.json', JSON.stringify(manifest))
  zip.file('ui/notes.html', '<h1>Weekly notes</h1>')
  const bytes = await zip.generateAsync({ type: 'uint8array' })
  await f.publishAuthor(id, bytes)
  expect((await f.service.catalog()).some((feature) => feature.id === id)).toBe(false)
  await f.service.refreshDistributions()
  expect((await f.service.catalog()).find((feature) => feature.id === id)).toMatchObject({
    distributionId: id,
    category: 'skill',
    installed: false,
  })
  await f.service.install({ requestId: randomUUID(), distributionId: id })
  const reopened = f.createService()
  const installed = (await reopened.catalog()).find((feature) => feature.id === id)!
  expect(installed).toMatchObject({
    distributionId: id,
    category: 'skill',
    installed: true,
    enabled: true,
    contributes: manifest.contributes,
  })
  expect(await (await reopened.readViewAsset(installed.generation!, 'ui/notes.html'))?.text()).toBe(
    '<h1>Weekly notes</h1>'
  )
  const local = join(f.root, 'reading-notes.zip')
  await writeFile(local, bytes)
  await expect(reopened.install({ requestId: randomUUID(), path: local })).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  await reopened.setEnabled(id, false)
  expect(await reopened.readViewAsset(installed.generation!, 'ui/notes.html')).toBeNull()
  zip.file('feature.json', JSON.stringify({ ...manifest, version: '1.1.0' }))
  zip.file('ui/notes.html', '<h1>Updated notes</h1>')
  await f.publishAuthor(id, await zip.generateAsync({ type: 'uint8array' }), '1.1.0')
  await reopened.refreshDistributions()
  expect((await reopened.catalog()).find((item) => item.id === id)).toMatchObject({
    version: '1.0.0',
    availableVersion: '1.1.0',
    enabled: false,
  })
  await reopened.install({ requestId: randomUUID(), distributionId: id, updateVersion: '1.1.0' })
  const afterUpdate = f.createService()
  await afterUpdate.initialize()
  const updated = (await afterUpdate.catalog()).find((item) => item.id === id)!
  expect(updated).toMatchObject({ version: '1.1.0', enabled: false, distributionId: id })
  await afterUpdate.setEnabled(id, true)
  expect(
    await (await afterUpdate.readViewAsset(updated.generation!, 'ui/notes.html'))?.text()
  ).toBe('<h1>Updated notes</h1>')
})

test('官方目录、内置包和同版本安装后的名称及说明均支持中英', async () => {
  const f = await fixture(undefined, 'lite')
  const before = await f.service.catalog()
  for (const item of before) assertBilingualFeature(item)
  const name = '@velaros-ai/skill-markitdown'
  const en = resolveFeatureText(before.find((item) => item.id === name)!, 'en-GB')
  expect(en.description).toContain('Convert PDFs')
  await f.packagePlugin(async (source) => {
    const file = join(source, 'plugin.json')
    const old = JSON.parse(await readFile(file, 'utf8'))
    old.name = '旧版名称'
    old.description = '旧版说明'
    old.translations['en-US'].description = 'Old copy'
    await writeFile(file, JSON.stringify(old))
  })
  await f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
  expect(
    resolveFeatureText((await f.service.catalog()).find((item) => item.id === name)!, 'en-US')
  ).toEqual(en)
  expect(
    resolveFeatureText((await f.service.catalog()).find((item) => item.id === name)!, 'zh-CN')
  ).toEqual(resolveFeatureText(before.find((item) => item.id === name)!, 'zh-CN'))
})

for (const locale of ['en-US', 'zh-CN', undefined]) {
  test(`单语官方插件（${locale ?? '未标注语言'}）可安装，重读后缺少译文时展示原文`, async () => {
    const f = await fixture(undefined, 'lite')
    const version = '1.0.0'
    const original =
      locale === 'zh-CN'
        ? { name: '文档转换', description: '将文档转换为 Markdown。' }
        : { name: 'Document converter', description: 'Convert documents to Markdown.' }
    f.publishVersion(version)
    await f.packagePlugin(async (source) => {
      const file = join(source, 'plugin.json')
      const { translations: _, ...manifest } = JSON.parse(await readFile(file, 'utf8'))
      await writeFile(
        file,
        JSON.stringify({ ...manifest, version, ...original, defaultLocale: locale })
      )
    })
    await f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
    const reopened = f.createService()
    const installed = (await reopened.catalog()).find(
      (item) => item.distributionId === 'markitdown'
    )!
    expect(installed).toMatchObject({ installed: true, version })
    expect(resolveFeatureText(installed, 'zh-CN')).toEqual(original)
    expect(resolveFeatureText(installed, 'en-US')).toEqual(original)
  })
}

test('官方插件的语言标签冲突仍会中止安装', async () => {
  const f = await fixture()
  await f.packagePlugin(async (source) => {
    const file = join(source, 'plugin.json')
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    manifest.defaultLocale = 'en-us'
    await writeFile(file, JSON.stringify(manifest))
  })
  await expect(
    f.service.install({ requestId: randomUUID(), distributionId: 'markitdown' })
  ).rejects.toThrow('en-US')
  expect(f.service.resourceRoot('markitdown')).toBeNull()
})

test('Agent 搜索未安装和未启用的 Feature，拒绝、取消和并发请求都不会下载或打开开关', async () => {
  const f = await fixture(undefined, 'lite')
  await f.packagePlugin()
  const signal = new AbortController().signal
  const shown = Promise.withResolvers<string>()
  const decide = Promise.withResolvers<boolean>()
  const id = '@velaros-ai/skill-markitdown'
  let count = 0
  let transfers = 0
  f.streamResponse((bytes) => {
    transfers++
    return new Response(new Uint8Array(bytes))
  })
  const access = new AgentFeatureAccess(f.service, 'en-US', (message) => {
    count++
    shown.resolve(message)
    return decide.promise
  })
  expect((await access.search('定时任务', 8, signal)).items).toContainEqual(
    expect.objectContaining({ id: 'scheduled-tasks', name: 'Scheduled tasks', status: 'disabled' })
  )
  expect((await access.search('PDF', 8, signal)).items).toContainEqual(
    expect.objectContaining({ id, status: 'available' })
  )
  const requested = access.request(id, 'Read the attached report', signal, () => {})
  const message = await shown.promise
  expect(message).toContain('Download, install, and enable MarkItDown?')
  expect(message).toContain('example.invalid')
  expect(message).toContain('Read the attached report')
  expect(message).toContain(f.releaseVersion)
  expect(transfers).toBe(0)
  await expect(access.request(id, 'other reason', signal, () => {})).rejects.toThrow('pending')
  decide.resolve(false)
  expect((await requested).status).toBe('declined')
  expect((await access.request(id, 'again', signal, () => {})).status).toBe('declined')
  expect(count).toBe(1)
  expect(transfers).toBe(0)
  expect(await f.registry.list()).toEqual([])
  const cancellation = new AbortController()
  const cancelled = new AgentFeatureAccess(f.service, 'zh-CN', async () => {
    cancellation.abort()
    return true
  })
  await expect(
    cancelled.request('scheduled-tasks', '查看这个项目的计划', cancellation.signal, () => {})
  ).rejects.toThrow()
  expect(f.service.isEnabled('scheduled-tasks')).toBe(false)
})

test('同一审批处理内置启用和网络安装，核验归档后才报告 enabled；变更的发行物需要重新批准', async () => {
  const f = await fixture(undefined, 'lite')
  await f.packagePlugin()
  const signal = new AbortController().signal
  const id = '@velaros-ai/skill-markitdown'
  const changed = new AgentFeatureAccess(f.service, 'en-US', async () => {
    f.publishVersion('9.0.0')
    return true
  })
  let transfers = 0
  f.streamResponse((bytes) => {
    transfers++
    return new Response(new Uint8Array(bytes))
  })
  await expect(changed.request(id, 'Read the report', signal, () => {})).rejects.toThrow(
    'release changed'
  )
  expect(transfers).toBe(0)
  expect(f.service.resourceRoot('markitdown')).toBeNull()
  f.publishVersion(f.releaseVersion)
  const prompts: string[] = []
  const effects: string[] = []
  const access = new AgentFeatureAccess(f.service, 'zh-CN', async (message) => {
    prompts.push(message)
    return true
  })
  expect(
    await access.request('scheduled-tasks', '读计划', signal, (state) => effects.push(state))
  ).toMatchObject({ status: 'enabled' })
  expect(prompts[0]).toContain('允许启用 定时任务')
  expect(transfers).toBe(0)
  expect(f.service.isEnabled('scheduled-tasks')).toBe(true)
  expect(
    await access.request(id, '转换数据', signal, (state) => effects.push(state))
  ).toMatchObject({ status: 'enabled', generation: expect.any(String) })
  expect(transfers).toBe(1)
  expect(effects).toEqual(['unknown', 'committed', 'unknown', 'committed'])
  expect(f.service.resourceRoot('markitdown')).not.toBeNull()
  await access.request(id, '转换数据', signal, () => {})
  expect(prompts).toHaveLength(2)
})

test('内置包只有英文时中文界面使用原文，目录仍可读取', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-builtin-'))
  roots.push(root)
  const directory = join(root, 'scheduled-tasks')
  await cp(resolve('resources/skills/scheduled-tasks'), directory, { recursive: true })
  const file = join(directory, 'feature.json')
  const { translations, ...manifest } = JSON.parse(await readFile(file, 'utf8'))
  const original = translations['en-US']
  await writeFile(file, JSON.stringify({ ...manifest, ...original, defaultLocale: 'en-US' }))
  const f = await fixture(undefined, 'lite', [directory])
  const item = (await f.service.catalog()).find((feature) => feature.id === manifest.id)!
  expect(item.builtin).toBe(true)
  expect(resolveFeatureText(item, 'zh-CN')).toEqual(original)
})

test('内置定时任务的 UI 和真实代理包共用一条目录记录与启停授权', async () => {
  const id = 'scheduled-tasks'
  const operation = 'velaros:scheduled-tasks'
  const f = await fixture(undefined, 'lite', [resolve('resources/skills/scheduled-tasks')])
  const [record] = await f.registry.list()
  const entries = (await f.service.catalog()).filter((item) => item.id === id)
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({
    name: '定时任务',
    defaultLocale: 'zh-CN',
    translations: { 'en-US': { name: 'Scheduled tasks', description: expect.any(String) } },
    enabled: false,
    builtin: true,
    delivery: 'builtin',
    generation: record.generation,
    grants: [operation],
  })
  const registry = f.service.executionRegistry
  expect(await registry.list()).toEqual([])
  await f.service.setEnabled(id, true)
  const session = await createSkillSession({ registry })
  try {
    const host = f.service.host(f.root, session)
    const signal = new AbortController().signal
    expect((await host.discover(signal)).map((item) => item.id)).toEqual([id])
    expect(session.skills).toHaveLength(0)
    expect((await host.load({ id }, signal)).instructions).toContain('pause({id})')
    expect(session.skills[0]?.generation).toBe(record.generation)
    await registry.assertGranted(id, record.generation, operation)
    await f.installSource('another-feature')
    const other = (await registry.list()).find((item) => item.manifest.name === 'another-feature')!
    expect(other.builtin).toBeFalsy()
    await expect(
      registry.assertGranted(other.manifest.name, other.generation, operation)
    ).rejects.toThrow('Only the bundled scheduled-tasks package owns this module.')
    await expect(registry.assertGranted(id, randomUUID(), operation)).rejects.toMatchObject({
      code: 'PERMISSION',
    })
    await f.service.setEnabled(id, false)
    expect(await host.discover(signal)).toEqual([])
    await expect(host.load({ id }, signal)).rejects.toThrow('disabled')
    await expect(registry.assertGranted(id, record.generation, operation)).rejects.toMatchObject({
      code: 'PERMISSION',
    })
  } finally {
    await session.release()
  }
})

test('点击内置工具下载复用本机命令，拒绝未知和未装载的卡片，排队时可取消', async () => {
  const f = await fixture(undefined, 'lite', [resolve('resources/skills/tool-lark-cli')])
  await f.service.initialize()
  const localToolId = '@velaros-ai/skill-tool-lark-cli'
  for (const id of ['untrusted', '@velaros-ai/skill-tool-gh'])
    await expect(
      f.service.install({ localToolId: id, requestId: randomUUID() })
    ).rejects.toMatchObject({ code: 'VALIDATION' })
  const requestId = randomUUID()
  const cancelled = f.service.install({ localToolId, requestId })
  f.service.cancel(requestId)
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
  const previous = process.env.PATH
  try {
    await writeFile(
      join(f.root, process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli'),
      'fake',
      { mode: 0o755 }
    )
    process.env.PATH = f.root
    await f.service.install({ localToolId, requestId: randomUUID() })
    const cards = await withLocalTools(await f.service.catalog())
    expect(cards.find((item) => item.id === localToolId)?.localTool?.available).toBe(true)
  } finally {
    if (previous === undefined) delete process.env.PATH
    else process.env.PATH = previous
  }
})

test('业务工具卡片只探测可执行文件，保留环境工具标识，不复用其他插件的依赖', async () => {
  const ids = ['gh', 'lark-cli', 'gws']
  const f = await fixture(
    undefined,
    'lite',
    ids.map((id) => resolve('resources/skills/tool-' + id))
  )
  await f.service.initialize()
  const cards = (await f.service.catalog()).filter((item) =>
    item.id.startsWith('@velaros-ai/skill-tool-')
  )
  expect(cards).toHaveLength(3)
  const access = new AgentFeatureAccess(f.service, 'zh-CN', async () => false)
  const { items } = await access.search('gws', 8, new AbortController().signal, () => 'ready')
  const gmail = items.find((item) => item.id.endsWith('-tool-gws'))
  expect(gmail?.status).toBe('ready')
  expect(typeof gmail?.commandDetected).toBe('boolean')
  expect(gmail?.upstream).toBe('https://github.com/googleworkspace/cli/releases/latest')
  for (const card of await withLocalTools(cards, [f.root]))
    expect(card.localTool?.available).toBe(false)
  for (const command of ['gh', 'rg', 'lark-cli', 'gws', 'python3'])
    await writeFile(join(f.root, command + (process.platform === 'win32' ? '.exe' : '')), 'fake', {
      mode: 0o755,
    })
  for (const card of await withLocalTools(cards, [f.root])) {
    expect(card.localTool?.available).toBe(true)
    expect(card.localTool?.url.startsWith('https://')).toBe(true)
    expect(JSON.stringify(card.localTool)).not.toContain(f.root)
  }
  const signal = new AbortController().signal
  const session = await createSkillSession({ registry: f.registry })
  try {
    const host = f.service.host(f.root, session)
    const helper = await import(resolve('resources/skills/tool-setup/register-tool.mjs'))
    const tool = {
      slug: 'my-python',
      name: 'Example',
      description: 'Check JSON',
      instructions: 'Read JSON',
      command: 'python3.exe',
    }
    for (const command of [tool.command, 'py.exe', 'ripgrep', 'rg', 'python']) {
      await expect(helper.registerTool(host, { ...tool, command })).rejects.toThrow(
        'Managed by execution environment'
      )
    }
    expect((await helper.registerTool(host, { ...tool, command: 'gh.exe' })).id).toBe(
      '@velaros-ai/skill-tool-gh'
    )
    const created = await helper.registerTool(
      {
        list: () => host.list(),
        validate: (input: { path: string }) => host.validate(input, signal),
        install: (input: { path: string }) => host.install(input, signal),
      },
      { ...tool, slug: 'example', command: 'example' }
    )
    expect(created.id).toBe('local-tool-example')
    expect(created.category).toBe('tool')
    expect(created.toolDependencies).toEqual(['example'])
  } finally {
    await session.release()
  }
})

test('技能文件只新建，禁止覆盖和目录跳转，下轮发现、加载和删除均按文件生效', async () => {
  const f = await fixture()
  const signal = new AbortController().signal
  const write = (slug: string) => writeNewSkill(f.root, slug, '# Check results', () => true, signal)
  expect(await write('../outside')).toBe(false)
  expect(await write('check')).toBe(true)
  expect(await write('check')).toBe(false)
  const session = await createSkillSession({ registry: f.registry })
  try {
    const open = () => f.service.sessionHost(f.root, session, [], [], signal)
    const host = await open()
    const [saved] = await host.discover(signal)
    expect(saved!.summary).toContain('Check results')
    expect((await host.load({ id: saved!.id }, signal)).feature).toMatchObject({
      category: 'skill',
    })
    await writeFile(join(f.root, 'skills/check/SKILL.md'), '# Updated')
    expect((await host.load({ id: saved!.id }, signal)).instructions).toBe('# Updated')
    await rm(join(f.root, 'skills/check/SKILL.md'))
    expect(await (await open()).discover(signal)).toEqual([])
  } finally {
    await session.release()
  }
})
