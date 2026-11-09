import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

import velaros, { runArchGuard } from '@velaros/arch-guard-velaros'

// 在所有临时项目建立之前导入并装配一次；项目身份只能来自随后每次 run。
const Plugin = velaros()
const OriginalRootEnvironment = process.env.ARCH_GUARD_ROOT
const Repository = resolve(import.meta.dirname, '../../..')

function tsconfig(paths) {
  return JSON.stringify({ compilerOptions: { paths } })
}

async function project(context, label, files) {
  const rootDir = await mkdtemp(join(tmpdir(), `arch-guard-${label}-`))
  context.after(() => rm(rootDir, { recursive: true, force: true }))
  await Promise.all(
    Object.entries({
      'tsconfig.json': tsconfig({ '@/*': ['./src/renderer/src/*'] }),
      ...files,
    }).map(async ([file, content]) => {
      const target = join(rootDir, file)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content)
    })
  )
  return rootDir
}

async function run(rootDir, checkId, rules = {}) {
  const result = await runArchGuard({
    config: { rootDir, plugins: [Plugin], checks: [], rules },
    filter: { only: [checkId] },
    reporters: [],
    ignoreBaseline: true,
    logLevel: 'error',
    fix: false,
  })
  assert.equal(process.env.ARCH_GUARD_ROOT, OriginalRootEnvironment)
  return result
}

function messages(result) {
  assert.deepEqual(result.aggregate.executionErrors, [])
  return result.aggregate.allViolations.map(({ message }) => message)
}

function registryFiles(label) {
  return {
    'src/renderer/src/pages/registry/pageRegistry.tsx': [
      "import { PageDefinitionList } from './pageDefinitions'",
      'export const PageDefinitions = PageDefinitionList',
      'export const NavigationPages = PageDefinitions.filter(page => page.showInSidebar)',
    ].join('\n'),
    'src/renderer/src/pages/registry/pageDefinitions.tsx': [
      'function definePage(definition) { return definition }',
      "export const PageDefinitionList = [definePage({ id: 'sample', path: '/', labelKey: 'sample', icon: null, showInSidebar: true, render: () => null })]",
    ].join('\n'),
    'src/renderer/src/pages/registry/pageTypes.ts':
      'export interface PageDefinition { id: string; path: string; labelKey: string; icon: unknown; showInSidebar: boolean; render(): unknown }',
    'src/renderer/src/App.tsx': [
      "import { PageDefinitions } from './pages/registry/pageRegistry'",
      'export const App = () => PageDefinitions.map(definition => definition.render())',
    ].join('\n'),
    'src/renderer/src/components/shell/Sidebar.tsx': [
      "import { NavigationPages } from '../../pages/registry/pageRegistry'",
      'export const Sidebar = () => NavigationPages',
    ].join('\n'),
    'src/renderer/src/components/shell/sidebar/SidebarNavigation.tsx':
      'export const SidebarNavigation = ({ pages }) => pages.map(page => page.labelKey)',
    [`src/renderer/src/pages/${label}.page.tsx`]: `export const page = '${label}'`,
  }
}

test('one plugin keeps actual project roots through A to B to A and overlapping runs', async (context) => {
  const a = await project(context, 'registry-a', registryFiles('A'))
  const b = await project(context, 'registry-b', registryFiles('B'))
  const inspect = (rootDir) => run(rootDir, 'velaros/renderer-registries')
  const expected = (rootDir, label) => [
    `${join(rootDir, `src/renderer/src/pages/${label}.page.tsx`)}: 页面定义必须放在 pages/registry/pageDefinitions.tsx，不再拆成单独的 *.page.tsx 文件。`,
  ]
  assert.deepEqual(messages(await inspect(a)), expected(a, 'A'))
  assert.deepEqual(messages(await inspect(b)), expected(b, 'B'))
  assert.deepEqual(messages(await inspect(a)), expected(a, 'A'))
  const [parallelA, parallelB] = await Promise.all([inspect(a), inspect(b)])
  assert.deepEqual(messages(parallelA), expected(a, 'A'))
  assert.deepEqual(messages(parallelB), expected(b, 'B'))
})

test('plugin layer defaults read each project alias target and explicit options still win', async (context) => {
  const files = {
    'src/shared/entry.ts': "import { value } from '@target/value'\nexport const entry = value",
    'src/shared/target/value.ts': 'export const value = 1',
    'src/main/target/value.ts': 'export const value = 2',
  }
  const a = await project(context, 'aliases-a', {
    ...files,
    'tsconfig.json': tsconfig({ '@target/*': ['./src/shared/target/*'] }),
  })
  const b = await project(context, 'aliases-b', {
    ...files,
    'tsconfig.json': tsconfig({ '@target/*': ['./src/main/target/*'] }),
  })
  const inspect = (rootDir, rules) => run(rootDir, 'imports/layer-boundaries', rules)
  const expected = ['src/shared/entry.ts (shared) cannot import "@target/value" → main.']
  assert.deepEqual(messages(await inspect(a)), [])
  assert.deepEqual(messages(await inspect(b)), expected)
  assert.deepEqual(messages(await inspect(a)), [])
  const [parallelA, parallelB] = await Promise.all([inspect(a), inspect(b)])
  assert.deepEqual(messages(parallelA), [])
  assert.deepEqual(messages(parallelB), expected)
  assert.deepEqual(
    messages(
      await inspect(b, {
        'imports/layer-boundaries': {
          options: { aliases: [{ prefix: '@target', target: 'src/shared/target' }] },
        },
      })
    ),
    []
  )
})

test('source checks use actual roots for main IO policy and alias-based renderer cycles', async (context) => {
  const aliases = { '@cycle/*': ['./src/renderer/src/features/*'] }
  const a = await project(context, 'source-a', {
    'tsconfig.json': tsconfig(aliases),
    'src/main/infrastructure/storage/read.ts':
      "import { readFile } from 'node:fs'\nexport const read = readFile",
    'src/renderer/src/features/a.ts': 'export const a = 1',
    'src/renderer/src/features/b.ts': "import { a } from '@cycle/a'\nexport const b = a",
  })
  const b = await project(context, 'source-b', {
    'tsconfig.json': tsconfig(aliases),
    'src/main/application/invalid.ts':
      "import { readFile } from 'node:fs'\nexport const read = readFile",
    'src/renderer/src/features/a.ts': "import { b } from '@cycle/b'\nexport const a = b",
    'src/renderer/src/features/b.ts': "import { a } from '@cycle/a'\nexport const b = a",
  })
  const inspect = (rootDir) => run(rootDir, 'velaros/source-layer-boundaries')
  assert.deepEqual(messages(await inspect(a)), [])
  const invalid = messages(await inspect(b))
  assert.equal(invalid.length, 2)
  assert.match(invalid[0], /^src\/main\/application\/invalid\.ts: 这里直接导入了 node:fs/u)
  assert.match(
    invalid[1],
    /renderer runtime import cycle: src\/renderer\/src\/features\/a\.ts <-> src\/renderer\/src\/features\/b\.ts/u
  )
  assert.deepEqual(messages(await inspect(a)), [])
  const [parallelA, parallelB] = await Promise.all([inspect(a), inspect(b)])
  assert.deepEqual(messages(parallelA), [])
  assert.deepEqual(messages(parallelB), invalid)
})

test('package checks resolve their manifests root policy and app-owned aliases per run', async (context) => {
  const files = {
    'package.json': JSON.stringify({
      private: true,
      devDependencies: { '@velaros/arch-guard-velaros': 'workspace:*' },
    }),
    'electron.vite.config.ts':
      "const enableSourceMaps = mode !== 'production'\nexport default { sourcemap: enableSourceMaps }",
    'packages/probe/package.json': JSON.stringify({
      name: '@velaros/probe',
      private: true,
      description: 'Controlled package for the actual root ownership regression.',
      exports: { '.': './src/index.ts' },
    }),
    'packages/probe/README.md':
      '# @velaros/probe\n## Responsibility\nControlled fixture.\n## Public Imports\n@velaros/probe\n## Boundary\nNo host ownership.',
    'packages/probe/src/index.ts':
      "import { value } from '@product/thing'\nexport const probe = value",
    'packages/probe/src/thing.ts': 'export const value = 1',
    'src/shared/thing.ts': 'export const value = 2',
  }
  const a = await project(context, 'package-a', {
    ...files,
    'tsconfig.json': tsconfig({ '@product/*': ['./packages/probe/src/*'] }),
  })
  const b = await project(context, 'package-b', {
    ...files,
    'tsconfig.json': tsconfig({ '@product/*': ['./src/shared/*'] }),
  })
  const inspect = (rootDir) => run(rootDir, 'velaros/publishable-package-boundaries')
  assert.deepEqual(messages(await inspect(a)), [])
  const invalid = messages(await inspect(b))
  assert.deepEqual(invalid, [
    `${join(b, 'packages/probe/src/index.ts')} -> @product/thing: publishable packages must not depend on Desktop renderer or shared aliases.`,
  ])
  assert.deepEqual(messages(await inspect(a)), [])
  const [parallelA, parallelB] = await Promise.all([inspect(a), inspect(b)])
  assert.deepEqual(messages(parallelA), [])
  assert.deepEqual(messages(parallelB), invalid)
})

async function ipcFiles() {
  const paths = [
    'packages/ipc/src/channels.ts',
    'packages/ipc/src/contracts.ts',
    'packages/ipc/src/rendererIpcContract.ts',
    'src/main/adapters/ipc/IpcEndpoint.ts',
    'src/main/adapters/ipc/IpcTransport.ts',
    'src/preload/index.ts',
    'src/preload/index.d.ts',
    'src/preload/IpcBridge.ts',
    'src/renderer/src/ipc.ts',
  ]
  const files = Object.fromEntries(
    await Promise.all(
      paths.map(async (file) => [file, await readFile(join(Repository, file), 'utf8')])
    )
  )
  const names = [...files[paths[0]].matchAll(/\b(\w+)\s*=\s*'[^']+'/gu)].map((match) => match[1])
  files['src/main/producers.ts'] = names.map((name) => `IpcChannel.${name}`).join('\n')
  return files
}

test('IPC paths and derived sender-policy coordinates stay with the actual run without aliases', async (context) => {
  const files = await ipcFiles()
  const contract = 'packages/ipc/src/rendererIpcContract.ts'
  const renderer = 'src/renderer/src/ipc.ts'
  const a = await project(context, 'ipc-a', {
    ...files,
    'tsconfig.json': '{',
    [contract]: files[contract].replace(
      'export interface RendererIpcBridge',
      'interface MissingBridge'
    ),
  })
  const b = await project(context, 'ipc-b', {
    ...files,
    'tsconfig.json': '{',
    [renderer]: files[renderer].replace('window.electron.ipcRenderer.on(', 'otherBridge.on('),
  })
  const inspect = (rootDir) => run(rootDir, 'velaros/ipc-strong-bindings')
  const firstA = messages(await inspect(a))
  const firstB = messages(await inspect(b))
  assert.equal(firstA.length, 1)
  assert.match(firstA[0], /canonical RendererIpcApi and payload-only RendererIpcBridge/u)
  assert.equal(firstB.length, 1)
  assert.match(firstB[0], /bind RendererIpcApi directly to the shared narrow preload bridge/u)
  assert.deepEqual(messages(await inspect(a)), firstA)
  const [parallelA, parallelB] = await Promise.all([inspect(a), inspect(b)])
  assert.deepEqual(messages(parallelA), firstA)
  assert.deepEqual(messages(parallelB), firstB)
  // 风险名单里的引用不能替代真正 producer，且名单路径必须跟随 B 的根。
  const producer = 'src/main/producers.ts'
  const otherMain = Object.entries(files)
    .filter(([file]) => file.startsWith('src/main/') && file !== producer)
    .map(([, source]) => source)
    .join('\n')
  const reference = files[producer].split('\n').find((line) => !otherMain.includes(line))
  assert.ok(reference, '真实合同必须存在一个不由通用适配器直接生产的通道')
  await writeFile(
    join(b, producer),
    files[producer]
      .split('\n')
      .filter((line) => line !== reference)
      .join('\n')
  )
  await writeFile(join(b, 'src/main/adapters/ipc/senderPolicy.ts'), files[producer])
  const withPolicyOnly = messages(await inspect(b))
  assert.equal(withPolicyOnly.length, 2)
  assert.ok(
    withPolicyOnly.includes(
      `${reference.slice('IpcChannel.'.length)}: missing from main process handler/producer wiring.`
    )
  )
  assert.deepEqual(messages(await inspect(a)), firstA)
})

test('renderer object checks select the current root and preserve mixed consumer thresholds', async (context) => {
  const properties = [...Array.from({ length: 11 }, (_, index) => `value${index + 1}`), 'onChange']
  const model = `const model = { ${properties.map((name) => `${name}: 1`).join(', ')} }`
  const a = await project(context, 'objects-a', {
    'tsconfig.json': '{',
    'src/renderer/src/model.ts': `${model}\nconst { value1, onChange } = model`,
  })
  const b = await project(context, 'objects-b', {
    'tsconfig.json': '{',
    'src/renderer/src/model.ts': `${model}\nconst { ${properties.join(', ')} } = model`,
  })
  const inspect = (rootDir) => run(rootDir, 'velaros/object-assembly')
  assert.deepEqual(messages(await inspect(a)), [])
  const invalid = messages(await inspect(b))
  assert.equal(invalid.length, 1)
  assert.match(invalid[0], /destructures 12 mixed state\/action fields/u)
  assert.ok(invalid[0].startsWith(join(b, 'src/renderer/src/model.ts')))
  assert.deepEqual(messages(await inspect(a)), [])
  const [parallelA, parallelB] = await Promise.all([inspect(a), inspect(b)])
  assert.deepEqual(messages(parallelA), [])
  assert.deepEqual(messages(parallelB), invalid)
})

test('required alias IO errors remain incomplete while unrelated checks and explicit inputs stay usable', async (context) => {
  const a = await project(context, 'config-a', { 'src/shared/value.ts': 'export const value = 1' })
  const b = await project(context, 'config-b', { ...registryFiles('B'), 'tsconfig.json': '{' })
  const checkId = 'imports/layer-boundaries'
  assert.deepEqual(messages(await run(a, checkId)), [])
  const invalid = await runArchGuard({
    config: { rootDir: b, plugins: [Plugin], checks: [] },
    filter: { only: [checkId, 'velaros/renderer-registries'] },
    reporters: [],
    ignoreBaseline: true,
    logLevel: 'error',
    fix: false,
  })
  assert.equal(process.env.ARCH_GUARD_ROOT, OriginalRootEnvironment)
  assert.equal(invalid.exitCode, 2)
  assert.equal(invalid.aggregate.executionErrors.length, 1)
  assert.equal(invalid.aggregate.executionErrors[0].checkId, checkId)
  assert.equal(invalid.aggregate.allViolations.length, 1)
  assert.equal(invalid.aggregate.allViolations[0].checkId, 'velaros/renderer-registries')
  assert.deepEqual(messages(await run(a, checkId)), [])
  assert.equal(messages(await run(b, 'velaros/renderer-registries')).length, 1)
  assert.deepEqual(messages(await run(b, checkId, { [checkId]: { options: { aliases: [] } } })), [])
  await writeFile(join(b, 'tsconfig.json'), tsconfig({}))
  assert.deepEqual(messages(await run(b, checkId)), [])
})
