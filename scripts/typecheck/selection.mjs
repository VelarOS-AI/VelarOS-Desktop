// 用途：区分本地改动、PR 基线差分与 CI 全量检查，并保留删除和重命名前路径。

import { execFileSync } from 'node:child_process'

import { TypecheckPartitions } from './partitions.mjs'

function parseOptions(argv) {
  const options = { changed: false, base: null, group: null, partition: null }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--') continue
    if (argument === '--changed') {
      options.changed = true
      continue
    }
    const name = { '--base': 'base', '--group': 'group', '--partition': 'partition' }[argument]
    if (!name) throw new Error(`未知类型检查参数：${argument}`)
    const value = argv[++index]
    if (!value || value.startsWith('--')) throw new Error(`类型检查参数 ${argument} 缺少值`)
    if (options[name] !== null) throw new Error(`重复类型检查参数：${argument}`)
    options[name] = value
  }
  if ((options.changed || options.base) && (options.group || options.partition)) {
    throw new Error('差分类型检查不能同时指定 --group 或 --partition')
  }
  if (options.group && !['all', 'node', 'web'].includes(options.group)) {
    throw new Error(`未知类型检查分组：${options.group}`)
  }
  return options
}

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function listChangedFiles(root, base) {
  // 禁止 rename 压缩，跨分区移动必须同时检查旧路径与新路径；NUL 保留合法文件名。
  const diffArguments = ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=ACDMRTUXB']
  const outputs = [
    git(root, [...diffArguments, 'HEAD', '--']),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]
  if (base) {
    const baseCommit = git(root, [
      'rev-parse',
      '--verify',
      '--end-of-options',
      `${base}^{commit}`,
    ]).trim()
    const mergeBase = git(root, ['merge-base', baseCommit, 'HEAD']).trim()
    outputs.push(git(root, [...diffArguments, mergeBase, 'HEAD', '--']))
  }
  return [...new Set(outputs.flatMap((output) => output.split('\0').filter(Boolean)))]
}

function matchesPartition(path, partition) {
  return (
    path === partition.config ||
    path === `tsconfig.${partition.group}.json` ||
    partition.paths.some((prefix) =>
      prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix
    )
  )
}

function affectsEveryPartition(path) {
  return (
    ['package.json', 'bun.lock', 'tsconfig.json'].includes(path) ||
    path.startsWith('scripts/typecheck/') ||
    path.startsWith('src/types/') ||
    path.startsWith('patches/') ||
    // 新增源码边界尚未登记时先检查全部分区，不能把未知 TypeScript 改动当成文档。
    (/\.[cm]?[jt]sx?$/u.test(path) &&
      (path.startsWith('src/') || path.startsWith('packages/') || path.startsWith('tests/'))) ||
    /^tsconfig(?:[/.].*)?\.json$/u.test(path)
  )
}

function isCi(environment) {
  return [environment.CI, environment.GITHUB_ACTIONS].some(
    (value) => value && !['false', '0'].includes(value.toLowerCase())
  )
}

function selectTypecheckPartitions({ root, argv = [], environment = process.env }) {
  const options = parseOptions(argv)
  if (options.base || (options.changed && !isCi(environment))) {
    const changedFiles = listChangedFiles(root, options.base)
    const affectsAll = changedFiles.some(
      (path) =>
        !TypecheckPartitions.some((partition) => matchesPartition(path, partition)) &&
        affectsEveryPartition(path)
    )
    return {
      scope: options.base ? `changes since merge-base ${options.base}` : 'local working tree',
      partitions: TypecheckPartitions.filter(
        (partition) => affectsAll || changedFiles.some((path) => matchesPartition(path, partition))
      ),
    }
  }
  const group = options.group ?? 'all'
  const partitions = TypecheckPartitions.filter(
    (partition) =>
      (group === 'all' || partition.group === group) &&
      (!options.partition || partition.name === options.partition)
  )
  if (partitions.length === 0) {
    throw new Error(`没有匹配的类型检查分区：${options.partition ?? group}`)
  }
  return {
    scope: options.changed
      ? 'CI full partition check (no PR base)'
      : `explicit ${options.partition ?? group}`,
    partitions,
  }
}

export { matchesPartition, selectTypecheckPartitions }
