#!/usr/bin/env node
// 用途：禁止恢复整仓单 Program 类型检查，并验证每个分区的独立增量缓存。

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { getFullRootScriptCommand } from '../package-scripts/full-root-scripts.mjs'
import { TypecheckPartitions } from '../typecheck/partitions.mjs'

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

const expectedRunner = 'node scripts/typecheck/runTypecheckPartitions.mjs'
assert.equal(getFullRootScriptCommand('typecheck'), `${expectedRunner} --changed`)
assert.equal(getFullRootScriptCommand('typecheck:all'), `${expectedRunner} --group all`)
assert.equal(getFullRootScriptCommand('typecheck:node'), `${expectedRunner} --group node`)
assert.equal(getFullRootScriptCommand('typecheck:web'), `${expectedRunner} --group web`)

const packageScripts = readJson('package.json').scripts ?? {}
assert.match(packageScripts.check ?? '', /run\.mjs typecheck$/u, '常规 check 必须只检查改动分区')
assert.doesNotMatch(
  packageScripts.check ?? '',
  /typecheck:all/u,
  '常规 check 不得触发全部类型检查分区'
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
assert.match(
  runnerSource,
  /changedFiles\.includes\(partition\.config\)/u,
  '分区配置变更必须命中自身'
)
assert.match(
  runnerSource,
  /tsconfig\.\$\{partition\.group\}\.json/u,
  'Node/Web 基础配置变更必须命中对应分组'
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

process.stdout.write(`typecheck partition gate ok (${TypecheckPartitions.length} partitions)\n`)
