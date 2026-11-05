#!/usr/bin/env node
// 用途：禁止恢复整仓单 Program 类型检查，验证每个分区的独立增量缓存，以及根 tsconfig 与分区的对应关系。

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { readSourceAliases } from '../build/sourceAliases.mjs'
import { getFullRootScriptCommand } from '../package-scripts/full-root-scripts.mjs'
import { collectTypecheckCoverage } from '../typecheck/coverage.mjs'
import { TypecheckPartitions } from '../typecheck/partitions.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const DesktopRoot = resolve(ScriptDirectory, '../..')

function readJson(relativePath) {
  const absolutePath = resolve(DesktopRoot, relativePath)
  const parsed = ts.parseConfigFileTextToJson(absolutePath, readFileSync(absolutePath, 'utf8'))
  assert.equal(parsed.error, undefined, `无法解析 ${relativePath}`)
  return parsed.config
}

/** 按 extends 展开后的编译选项。 */
function readCompilerOptions(relativePath) {
  const absolutePath = resolve(DesktopRoot, relativePath)
  return ts.parseJsonConfigFileContent(readJson(relativePath), ts.sys, dirname(absolutePath))
    .options
}

// 共用选项的基底不是程序：带了文件就会被当成一个整仓程序跑起来。
const baseConfig = readJson('tsconfig/base.json')
assert.equal(baseConfig.files, undefined, 'tsconfig/base.json 只放编译选项，不放 files')
assert.equal(baseConfig.include, undefined, 'tsconfig/base.json 只放编译选项，不放 include')

// 编辑器按根 tsconfig 的 references 找文件归属：必须正好是这些分区，否则 IDE 用默认选项检查，满屏假报错。
assert.deepEqual(
  (readJson('tsconfig.json').references ?? []).map((reference) => reference.path),
  TypecheckPartitions.map((partition) => `./${partition.config}`),
  '根 tsconfig.json 的 references 必须与类型检查分区一一对应'
)

// bun test 只认根 tsconfig.json 的 paths（不跟 references）：它得正好是两份基底源码别名的并集，也只能有这些。
const describeAliases = (configPath) =>
  readSourceAliases(resolve(DesktopRoot, configPath)).map(
    ({ specifier, wildcard, target }) =>
      `${specifier}${wildcard ? '/*' : ''} -> ${relative(DesktopRoot, target)}`
  )
const rootAliases = describeAliases('tsconfig.json').sort()
assert.deepEqual(
  rootAliases,
  [
    ...new Set(TypecheckPartitions.flatMap((partition) => describeAliases(partition.config))),
  ].sort(),
  '根 tsconfig.json 的 paths 必须正好是各分区源码别名的并集'
)
assert.equal(
  Object.keys(readJson('tsconfig.json').compilerOptions?.paths ?? {}).length,
  rootAliases.length,
  '根 tsconfig.json 的 paths 只放源码别名，类型钉子写在分区里'
)

const names = new Set()
const buildInfoPaths = new Set()
for (const partition of TypecheckPartitions) {
  assert.equal(names.has(partition.name), false, `重复分区名：${partition.name}`)
  names.add(partition.name)
  const options = readCompilerOptions(partition.config)
  assert.equal(options.noEmit, true, `${partition.name} 必须 noEmit`)
  assert.equal(options.incremental, true, `${partition.name} 必须开启增量检查`)
  const buildInfoPath = options.tsBuildInfoFile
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

const expectedRunner = 'node scripts/typecheck/runTypecheckPartitions.mjs'
assert.equal(getFullRootScriptCommand('typecheck'), expectedRunner)
assert.equal(getFullRootScriptCommand('typecheck:node'), `${expectedRunner} --group node`)
assert.equal(getFullRootScriptCommand('typecheck:web'), `${expectedRunner} --group web`)
// 发布只做快照预检；全量类型检查由下方独立 check 入口保证。
assert.doesNotMatch(getFullRootScriptCommand('check:release'), /run\.mjs typecheck(?:\s|$)/u)

const packageScripts = readJson('package.json').scripts ?? {}
assert.equal(packageScripts.check, 'node scripts/checks/runQualityChecks.mjs')
const qualitySource = ts.createSourceFile(
  'runQualityChecks.mjs',
  readFileSync(resolve(DesktopRoot, 'scripts/checks/runQualityChecks.mjs'), 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.JS
)
let fullPartitionChecks = 0
function visitQualityCalls(node) {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'run' &&
    node.arguments[0] &&
    ts.isStringLiteral(node.arguments[0]) &&
    node.arguments[0].text === 'typecheck'
  ) {
    const args = node.arguments[2]
    assert.ok(args && ts.isArrayLiteralExpression(args), '类型检查必须使用明确的分区入口')
    assert.deepEqual(
      args.elements.map((element) => (ts.isStringLiteral(element) ? element.text : null)),
      ['run', 'typecheck'],
      '常规 check 必须检查全部分区，不得只选一侧'
    )
    fullPartitionChecks++
  }
  ts.forEachChild(node, visitQualityCalls)
}
visitQualityCalls(qualitySource)
assert.equal(fullPartitionChecks, 1, '常规 check 必须恰好检查一次全部类型分区')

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
  getFullRootScriptCommand('typecheck:node'),
  getFullRootScriptCommand('typecheck:web'),
].filter(Boolean)
for (const command of registeredCommands) {
  assert.equal(
    /(?:^|[\s/])tsc(?:\s|$)/u.test(command),
    false,
    `类型检查只经分区调度器，不直接起 tsc：${command}`
  )
}

// 在临时目录复现覆盖判定：生产源码进入依赖闭包即算有归属，测试必须是分区的编译根。
const fixtureRoot = mkdtempSync(resolve(tmpdir(), 'velaros-typecheck-coverage-'))
const writeFixture = (path, content = 'export const value = 1\n') => {
  const absolutePath = resolve(fixtureRoot, path)
  mkdirSync(dirname(absolutePath), { recursive: true })
  writeFileSync(absolutePath, content)
}
try {
  // 配置解析和模块解析只证明归属，不创建 TypeScript Program。
  const partitions = [{ name: 'fixture', group: 'node', config: 'tsconfig/coverage.json' }]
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
    "import './leaf'; import '../tests/imported.test'; void import('./dynamic')\n"
  )
  writeFixture('src/leaf.ts')
  writeFixture('src/dynamic.ts')
  writeFixture('src/orphan.ts')
  writeFixture('src/globals.d.ts', 'type FixtureGlobal = string\n')
  writeFixture('tests/imported.test.ts')
  const missingCoverage = collectTypecheckCoverage({ root: fixtureRoot, partitions })
  assert.deepEqual(missingCoverage.uncoveredProduction, ['src/globals.d.ts', 'src/orphan.ts'])
  assert.deepEqual(
    missingCoverage.unrootedTests,
    ['tests/imported.test.ts'],
    '测试即使被其他源码导入也必须有明确的编译根'
  )
  assert.equal(missingCoverage.reachedFiles.has('src/leaf.ts'), true)
  assert.equal(missingCoverage.reachedFiles.has('src/dynamic.ts'), true)
  writeCoverageConfig([
    '../src/entry.ts',
    '../src/orphan.ts',
    '../src/globals.d.ts',
    '../tests/imported.test.ts',
  ])
  const completeCoverage = collectTypecheckCoverage({ root: fixtureRoot, partitions })
  assert.deepEqual(completeCoverage.uncoveredProduction, [])
  assert.deepEqual(completeCoverage.unrootedTests, [])
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true })
}

process.stdout.write(`typecheck partition gate ok (${TypecheckPartitions.length} partitions)\n`)
