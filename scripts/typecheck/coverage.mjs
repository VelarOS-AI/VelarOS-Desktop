// 用途：只解析配置与静态依赖，证明生产源码有编译归属、维护测试直接进入分区根。

import { dirname, isAbsolute, relative, resolve } from 'node:path'
import ts from 'typescript'

import { matchesPartition } from './selection.mjs'

const SourceRoots = ['src', 'packages/ipc/src', 'tests/maintained']

function relativePath(root, path) {
  return relative(root, path).replaceAll('\\', '/')
}

function isProjectSource(root, path) {
  const name = relativePath(root, path)
  return (
    name !== '..' &&
    !name.startsWith('../') &&
    !isAbsolute(name) &&
    !name.split('/').includes('node_modules')
  )
}

function isAgentLabWorkspace(path) {
  // 这些是供 Agent 修改和执行的独立挑战工作区，含有意设置的缺陷；不属于 Desktop 源码。
  return path.startsWith('src/devtools/agent-lab/tasks/') && path.includes('/workspace/')
}

function collectTypecheckCoverage({ root, partitions }) {
  const rootFiles = new Set()
  const reachedFiles = new Set()
  const rootsByPartition = new Map()
  const reachedByPartition = new Map()
  const importCache = new Map()
  for (const partition of partitions) {
    const configPath = resolve(root, partition.config)
    const config = ts.readConfigFile(configPath, ts.sys.readFile)
    if (config.error) throw new Error(`Cannot read typecheck config: ${partition.config}`)
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      dirname(configPath),
      undefined,
      configPath
    )
    if (parsed.errors.length > 0) {
      throw new Error(`Invalid typecheck config: ${partition.config}`)
    }
    const queue = [...parsed.fileNames]
    const partitionRoots = new Set(parsed.fileNames.map((path) => relativePath(root, path)))
    const partitionReached = new Set()
    rootsByPartition.set(partition.name, partitionRoots)
    reachedByPartition.set(partition.name, partitionReached)
    const visited = new Set()
    const resolutionCache = ts.createModuleResolutionCache(root, (path) => path, parsed.options)
    for (const path of parsed.fileNames) rootFiles.add(relativePath(root, path))
    for (let index = 0; index < queue.length; index += 1) {
      const path = queue[index]
      if (!isProjectSource(root, path) || visited.has(path)) continue
      visited.add(path)
      reachedFiles.add(relativePath(root, path))
      partitionReached.add(relativePath(root, path))
      let imports = importCache.get(path)
      if (!imports) {
        const content = ts.sys.readFile(path)
        if (content === undefined) continue
        imports = ts.preProcessFile(content, true, true)
        importCache.set(path, imports)
      }
      for (const importedFile of imports.importedFiles) {
        const resolved = ts.resolveModuleName(
          importedFile.fileName,
          path,
          parsed.options,
          ts.sys,
          resolutionCache
        ).resolvedModule
        if (resolved) queue.push(resolved.resolvedFileName)
      }
      for (const referencedFile of imports.referencedFiles) {
        const target = resolve(dirname(path), referencedFile.fileName)
        if (ts.sys.fileExists(target)) queue.push(target)
      }
    }
  }
  const files = SourceRoots.flatMap((path) =>
    ts.sys.readDirectory(resolve(root, path), ['.ts', '.tsx'])
  )
    .map((path) => relativePath(root, path))
    .sort()
  const fixtures = files.filter(isAgentLabWorkspace)
  const productionFiles = files.filter(
    (path) => !path.startsWith('tests/maintained/') && !isAgentLabWorkspace(path)
  )
  const testFiles = files.filter((path) => path.startsWith('tests/maintained/'))
  const uncoveredSelections = [...productionFiles, ...testFiles].flatMap((path) => {
    const matched = partitions.filter((partition) => matchesPartition(path, partition))
    const selected = matched.length > 0 ? matched : partitions
    const ownership = path.startsWith('tests/maintained/') ? rootsByPartition : reachedByPartition
    return selected.some((partition) => ownership.get(partition.name).has(path))
      ? []
      : [{ path, partitions: selected.map((partition) => partition.name) }]
  })
  return {
    files,
    fixtures,
    rootFiles,
    reachedFiles,
    uncoveredProduction: productionFiles.filter((path) => !reachedFiles.has(path)),
    unrootedTests: testFiles.filter((path) => !rootFiles.has(path)),
    uncoveredSelections,
  }
}

export { collectTypecheckCoverage }
