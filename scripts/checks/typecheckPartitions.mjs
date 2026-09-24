#!/usr/bin/env node
// 用途：禁止恢复整仓单 Program 类型检查，并验证每个分区的独立增量缓存。

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { getFullRootScriptCommand } from '../package-scripts/full-root-scripts.mjs'
import { collectTypecheckCoverage } from '../typecheck/coverage.mjs'
import { TypecheckPartitions } from '../typecheck/partitions.mjs'
import { selectTypecheckPartitions } from '../typecheck/selection.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const DesktopRoot = resolve(ScriptDirectory, '../..')

function readJson(relativePath) {
  const absolutePath = resolve(DesktopRoot, relativePath)
  const parsed = ts.parseConfigFileTextToJson(absolutePath, readFileSync(absolutePath, 'utf8'))
  assert.equal(parsed.error, undefined, `无法解析 ${relativePath}`)
  return parsed.config
}

for (const baseConfigPath of ['tsconfig.node.json', 'tsconfig.web.json']) {
  const config = readJson(baseConfigPath)
  assert.deepEqual(config.files, [], `${baseConfigPath} 只能作为编译选项基底`)
  assert.equal(config.include, undefined, `${baseConfigPath} 不得重建整仓 include`)
}

const names = new Set()
const buildInfoPaths = new Set()
for (const partition of TypecheckPartitions) {
  assert.equal(names.has(partition.name), false, `重复分区名：${partition.name}`)
  names.add(partition.name)
  const config = readJson(partition.config)
  assert.equal(config.compilerOptions?.noEmit, true, `${partition.name} 必须 noEmit`)
  assert.equal(config.compilerOptions?.incremental, true, `${partition.name} 必须开启增量检查`)
  const buildInfoPath = config.compilerOptions?.tsBuildInfoFile
  assert.equal(typeof buildInfoPath, 'string', `${partition.name} 缺少 tsBuildInfoFile`)
  assert.equal(
    buildInfoPaths.has(buildInfoPath),
    false,
    `${partition.name} 与其他分区共用了 tsBuildInfoFile`
  )
  buildInfoPaths.add(buildInfoPath)
}

// 选择全部分区不会自动纳入未知文件；生产源码允许依赖闭包，测试必须是编译根。
const coverage = collectTypecheckCoverage({ root: DesktopRoot, partitions: TypecheckPartitions })
assert.deepEqual(coverage.uncoveredProduction, [], '生产源码没有进入任何分区的编译依赖闭包')
assert.deepEqual(coverage.unrootedTests, [], '维护测试没有纳入任何分区的编译根')
assert.deepEqual(coverage.uncoveredSelections, [], '文件改动选中的分区没有实际编译该文件')

const expectedRunner = 'node scripts/typecheck/runTypecheckPartitions.mjs'
assert.equal(getFullRootScriptCommand('typecheck'), `${expectedRunner} --changed`)
assert.equal(getFullRootScriptCommand('typecheck:all'), `${expectedRunner} --group all`)
assert.equal(getFullRootScriptCommand('typecheck:node'), `${expectedRunner} --group node`)
assert.equal(getFullRootScriptCommand('typecheck:web'), `${expectedRunner} --group web`)
assert.match(getFullRootScriptCommand('release:1.0'), /run\.mjs typecheck:all(?:\s|$)/u)

const packageScripts = readJson('package.json').scripts ?? {}
assert.match(
  packageScripts.check ?? '',
  /run\.mjs typecheck$/u,
  '常规 check 必须使用区分本地与 CI 的入口'
)
assert.doesNotMatch(
  packageScripts.check ?? '',
  /typecheck:all/u,
  '常规 check 不得硬编码全量入口，选择范围由本地或 CI 上下文决定'
)

const runnerSource = readFileSync(
  resolve(DesktopRoot, 'scripts/typecheck/runTypecheckPartitions.mjs'),
  'utf8'
)
assert.match(runnerSource, /--max-old-space-size=2048/u, '单分区必须限制为 2GB 内存')
assert.match(runnerSource, /GOMEMLIMIT: '2GiB'/u, '原生编译器必须保留 2GB 内存目标')
assert.match(runnerSource, /GOMAXPROCS: '2'/u, '原生编译器最多使用两个 CPU 核心')
assert.match(
  runnerSource,
  /node_modules\/@typescript\/native\/bin\/tsc/u,
  '类型检查必须优先使用项目内原生编译器'
)
assert.match(runnerSource, /timeout:\s*45_000/u, '单分区必须在 45 秒后停止')
assert.match(runnerSource, /spawnSync\('nice', \['-n', '10'/u, 'POSIX 类型检查必须低优先级运行')

const registeredCommands = [
  ...Object.values(packageScripts),
  getFullRootScriptCommand('typecheck'),
  getFullRootScriptCommand('typecheck:all'),
  getFullRootScriptCommand('typecheck:node'),
  getFullRootScriptCommand('typecheck:web'),
].filter(Boolean)
for (const command of registeredCommands) {
  assert.equal(
    /tsc\b.*(?:tsconfig\.node\.json|tsconfig\.web\.json)/u.test(command),
    false,
    `禁止整仓单 Program 类型检查：${command}`
  )
}

for (const workflowPath of ['.github/workflows/pr.yml', '.github/workflows/nightly.yml']) {
  const workflow = readFileSync(resolve(DesktopRoot, workflowPath), 'utf8')
  assert.match(workflow, /^name: '\[DISABLED\]/mu, `${workflowPath} 必须明确标记为禁用`)
  assert.match(workflow, /^on: \[\]$/mu, `${workflowPath} 不得保留触发器`)
  assert.match(workflow, /^permissions: \{\}$/mu, `${workflowPath} 不得保留 GitHub 权限`)
  assert.match(workflow, /^ {4}if: \$\{\{ false \}\}$/mu, `${workflowPath} 必须静态跳过`)
  assert.doesNotMatch(workflow, /github\.|secrets\.|vars\.|uses:/u)
}

// 在独占临时 Git 仓库复现 clean checkout、PR 分叉以及真实删除/重命名；不启动编译器。
const fixtureRoot = mkdtempSync(resolve(tmpdir(), 'velaros-typecheck-selection-'))
const namesOf = (partitions) => partitions.map((partition) => partition.name).sort()
const allNames = namesOf(TypecheckPartitions)
const fixtureGit = (...args) =>
  execFileSync('git', args, {
    cwd: fixtureRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
const writeFixture = (path, content = 'export const value = 1\n') => {
  const absolutePath = resolve(fixtureRoot, path)
  mkdirSync(dirname(absolutePath), { recursive: true })
  writeFileSync(absolutePath, content)
}
const commitFixture = () => {
  fixtureGit('add', '--all')
  fixtureGit(
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    'fixture'
  )
}
const selectFixture = (argv = ['--changed'], environment = {}) =>
  namesOf(selectTypecheckPartitions({ root: fixtureRoot, argv, environment }).partitions)
try {
  // 配置解析和模块解析只证明归属，不创建 TypeScript Program。
  const coveragePartition = [
    { name: 'fixture', group: 'node', config: 'tsconfig/coverage.json', paths: ['src/'] },
  ]
  const writeCoverageConfig = (files) =>
    writeFixture(
      'tsconfig/coverage.json',
      JSON.stringify({
        compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler' },
        files,
      })
    )
  writeCoverageConfig(['../src/entry.ts'])
  writeFixture(
    'src/entry.ts',
    "import './leaf'; import '../tests/maintained/imported.test'; void import('./dynamic')\n"
  )
  writeFixture('src/leaf.ts')
  writeFixture('src/dynamic.ts')
  writeFixture('src/orphan.ts')
  writeFixture('src/globals.d.ts', 'type FixtureGlobal = string\n')
  writeFixture('tests/maintained/imported.test.ts')
  const challengePath = 'src/devtools/agent-lab/tasks/example/workspace/broken.ts'
  writeFixture(challengePath, 'a deliberately broken challenge\n')
  const missingCoverage = collectTypecheckCoverage({
    root: fixtureRoot,
    partitions: coveragePartition,
  })
  assert.deepEqual(missingCoverage.uncoveredProduction, ['src/globals.d.ts', 'src/orphan.ts'])
  assert.deepEqual(
    missingCoverage.unrootedTests,
    ['tests/maintained/imported.test.ts'],
    '测试即使被其他源码导入也必须有明确的编译根'
  )
  assert.deepEqual(missingCoverage.fixtures, [challengePath])
  assert.equal(missingCoverage.reachedFiles.has('src/leaf.ts'), true)
  assert.equal(missingCoverage.reachedFiles.has('src/dynamic.ts'), true)
  writeCoverageConfig([
    '../src/entry.ts',
    '../src/orphan.ts',
    '../src/globals.d.ts',
    '../tests/maintained/imported.test.ts',
  ])
  const completeCoverage = collectTypecheckCoverage({
    root: fixtureRoot,
    partitions: coveragePartition,
  })
  assert.deepEqual(completeCoverage.uncoveredProduction, [])
  assert.deepEqual(completeCoverage.unrootedTests, [])
  assert.deepEqual(completeCoverage.uncoveredSelections, [])
  writeFixture('tsconfig/wrong-owner.json', JSON.stringify({ files: ['../src/leaf.ts'] }))
  const mismatchedCoverage = collectTypecheckCoverage({
    root: fixtureRoot,
    partitions: [
      { ...coveragePartition[0], paths: ['src/leaf.ts'] },
      {
        name: 'wrong-owner',
        group: 'node',
        config: 'tsconfig/wrong-owner.json',
        paths: ['src/entry.ts'],
      },
    ],
  })
  assert.deepEqual(mismatchedCoverage.uncoveredProduction, [])
  assert.deepEqual(mismatchedCoverage.unrootedTests, [])
  assert.deepEqual(mismatchedCoverage.uncoveredSelections, [
    { path: 'src/entry.ts', partitions: ['wrong-owner'] },
  ])
  for (const directory of ['src', 'tests', 'tsconfig']) {
    rmSync(resolve(fixtureRoot, directory), { recursive: true, force: true })
  }

  fixtureGit('init', '--initial-branch=main')
  fixtureGit('config', 'user.name', 'Typecheck Probe')
  fixtureGit('config', 'user.email', 'typecheck-probe@example.invalid')
  writeFixture('src/main/platform/adapters/ipc/changed.ts')
  writeFixture('src/main/platform/adapters/ipc/deleted.ts')
  writeFixture('src/main/platform/application/state/renamed.ts')
  commitFixture()
  const base = fixtureGit('rev-parse', 'HEAD').trim()
  assert.deepEqual(selectFixture(), [], '本地干净工作区可跳过')
  assert.deepEqual(selectFixture(['--changed'], { CI: 'true' }), allNames, 'CI 干净检出必须全分区')
  assert.deepEqual(selectFixture(['--changed'], { GITHUB_ACTIONS: 'true' }), allNames)
  assert.deepEqual(selectFixture(['--changed'], { CI: 'false' }), [])
  assert.deepEqual(selectFixture(['--group', 'all']), allNames, '本地发布入口必须全分区')

  fixtureGit('checkout', '-b', 'pr')
  writeFixture('src/main/platform/adapters/ipc/changed.ts', 'export const value = 2\n')
  commitFixture()
  assert.deepEqual(selectFixture(), [], '已提交的 PR 在工作区层面是干净的')
  assert.deepEqual(selectFixture(['--changed', '--base', base], { CI: 'true' }), ['node-shell'])

  // 新文件名含空格、Unicode 与换行，验证 NUL 路径解析不依赖 Git 引号显示。
  const renamedPath =
    process.platform === 'win32'
      ? 'src/renderer/跨分区 空格 renamed.ts'
      : 'src/renderer/跨分区 空格\nrenamed.ts'
  mkdirSync(resolve(fixtureRoot, 'src/renderer'), { recursive: true })
  renameSync(
    resolve(fixtureRoot, 'src/main/platform/application/state/renamed.ts'),
    resolve(fixtureRoot, renamedPath)
  )
  rmSync(resolve(fixtureRoot, 'src/main/platform/adapters/ipc/deleted.ts'))
  assert.deepEqual(selectFixture(), ['node-core', 'node-shell', 'web-app'])
  fixtureGit('add', '--all')
  assert.deepEqual(
    selectFixture(),
    ['node-core', 'node-shell', 'web-app'],
    '暂存删除和重命名两端都要检查'
  )
  commitFixture()
  assert.deepEqual(selectFixture(['--base', base], { CI: 'true' }), [
    'node-core',
    'node-shell',
    'web-app',
  ])

  fixtureGit('checkout', 'main')
  writeFixture('src/devtools/base-only.ts')
  commitFixture()
  fixtureGit('checkout', 'pr')
  assert.deepEqual(
    selectFixture(['--base', 'main']),
    ['node-core', 'node-shell', 'web-app'],
    'PR 必须使用 merge-base，不能包含基线分支独有改动'
  )

  writeFixture('src/main/hooks/untracked.ts')
  assert.deepEqual(selectFixture(), ['node-runtime-services'])
  assert.deepEqual(selectFixture(['--base', base]), [
    'node-core',
    'node-runtime-services',
    'node-shell',
    'web-app',
  ])
  rmSync(resolve(fixtureRoot, 'src/main/hooks/untracked.ts'))

  for (const [path, expected] of [
    [
      'tsconfig.node.json',
      namesOf(TypecheckPartitions.filter((partition) => partition.group === 'node')),
    ],
    [
      'tsconfig.web.json',
      namesOf(TypecheckPartitions.filter((partition) => partition.group === 'web')),
    ],
    [TypecheckPartitions[0].config, [TypecheckPartitions[0].name]],
    ['tsconfig.json', allNames],
    ['tsconfig/new-shared.json', allNames],
    ['package.json', allNames],
    ['bun.lock', allNames],
    ['scripts/typecheck/selection.mjs', allNames],
    ['src/main/platform/index.ts', ['node-bootstrap']],
    ['src/main/platform/bootstrap/runtime/ApplicationRuntime.ts', ['node-bootstrap']],
    ['src/main/platform/application/runtime/SessionAccess.ts', ['node-core']],
    ['src/main/platform/application/state/ConfigStore.ts', ['node-core']],
    ['src/main/platform/adapters/ipc/IpcEndpoint.ts', ['node-shell']],
    ['tests/maintained/src/main/ipc/IpcLifecycle.test.ts', ['node-tests-runtime']],
    ['tests/maintained/src/main/application/Application.test.ts', ['node-tests-runtime']],
    ['src/mods/index.ts', ['node-mods-services', 'web-app']],
    ['src/preload/index.d.ts', ['node-shell', 'web-app']],
    ['src/main/platform/bootstrap/assembly/Composition.ts', ['node-bootstrap', 'node-shell']],
    ['tests/maintained/src/devtools/RendererCsp.test.ts', ['node-devtools']],
    ['tests/maintained/src/main/bootstrap/Environment.test.ts', ['node-tests-runtime']],
    ['tests/maintained/src/shared/DesktopToolSpacePolicy.test.ts', ['node-tests-core']],
    ['tests/maintained/src/renderer/UserFacingError.test.ts', ['web-tests-settings']],
    ['src/types/global.d.ts', allNames],
    ['patches/dependency.patch', allNames],
    ['src/new-boundary/entry.ts', allNames],
    ['docs/typecheck.md', []],
  ]) {
    writeFixture(path)
    assert.deepEqual(selectFixture(), expected, `${path} 选择范围不正确`)
    rmSync(resolve(fixtureRoot, path))
  }
  writeFixture('docs/typecheck.md')
  commitFixture()
  const docsBase = fixtureGit('rev-parse', 'HEAD~1').trim()
  assert.deepEqual(
    selectFixture(['--base', docsBase], { CI: 'true' }),
    [],
    '只有文档的 PR 可以跳过'
  )
  assert.throws(
    () => selectFixture(['--base', 'missing-ref']),
    /Command failed/u,
    '缺失基线必须报错，不能当作零改动'
  )
  assert.throws(() => selectFixture(['--base']), /缺少值/u)
  assert.throws(() => selectFixture(['--changed', '--group', 'all']), /不能同时指定/u)
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true })
}

process.stdout.write(`typecheck partition gate ok (${TypecheckPartitions.length} partitions)\n`)
