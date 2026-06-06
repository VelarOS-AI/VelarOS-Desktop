import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

import { findProjectRoot, normalizePath } from './common.mjs'
import { FILE_OVERRIDES, GROUP_LABELS } from './test-catalog.overrides.mjs'
import { classifyTestFile, parseTestMetaBlock } from './test-file-classify.mjs'
import { generateTestMeta, hasCompleteTestMeta } from './test-meta-generate.mjs'

const SKIP_DIRS = new Set(['node_modules', 'setup', 'support', 'fixtures'])

function walkTestFiles(dir, results = []) {
  if (!existsSync(dir)) return results

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walkTestFiles(fullPath, results)
    } else if (/\.test\.(ts|mjs)$/.test(entry.name) || /\.eval\.test\.ts$/.test(entry.name)) {
      results.push(fullPath)
    }
  }

  return results
}

function groupSortKey(group) {
  const order = [
    'arch-guard',
    'domain',
    'main',
    'renderer',
    'shared',
    'storage',
    'tools',
    'services',
    'quality',
    'meta',
    'eval',
    '@velaros/workspace',
    '@velaros/cli',
    '@velaros/browser-tools',
    '@velaros/memory-knowledge',
    '@velaros/office-tools',
    '@velaros/system-tools',
  ]

  const base = group.split('/')[0]
  const index = order.indexOf(base.startsWith('@') ? group : base)
  return index >= 0 ? index : 99
}

function buildTestFileEntry(rootDir, absolutePath) {
  const relativePath = normalizePath(relative(rootDir, absolutePath))
  const classification = classifyTestFile(relativePath)
  const content = readFileSync(absolutePath, 'utf-8')
  const meta = parseTestMetaBlock(content)
  const shouldUseFileMeta = hasCompleteTestMeta(content)
  const override = FILE_OVERRIDES[relativePath] ?? {}
  const fileName = basename(relativePath)
  const generated = generateTestMeta(relativePath, content)

  const title = override.title ?? (shouldUseFileMeta ? meta.title : undefined) ?? generated.title
  const summary = override.summary ?? (shouldUseFileMeta ? meta.summary : undefined) ?? generated.summary

  return {
    kind: 'test-file',
    id: relativePath,
    path: relativePath,
    name: title,
    summary,
    tab: classification.tab,
    area: classification.area,
    group: classification.group,
    groupLabel: GROUP_LABELS[classification.group] ?? classification.group,
    runner: classification.runner,
    needsBuild: classification.needsBuild,
    packageDir: classification.packageDir ?? null,
    fileName,
  }
}

function buildTestFileCatalog(rootDir = findProjectRoot()) {
  const scanRoots = [
    resolve(rootDir, 'src/test'),
    resolve(rootDir, 'tests/eval'),
    resolve(rootDir, 'packages'),
  ]

  const files = []
  for (const scanRoot of scanRoots) {
    if (!existsSync(scanRoot)) continue

    if (normalizePath(relative(rootDir, scanRoot)) === 'packages') {
      for (const pkgEntry of readdirSync(scanRoot, { withFileTypes: true })) {
        if (!pkgEntry.isDirectory()) continue
        const testDir = resolve(scanRoot, pkgEntry.name, 'test')
        walkTestFiles(testDir, files)
      }
    } else {
      walkTestFiles(scanRoot, files)
    }
  }

  const items = files
    .map((absolutePath) => buildTestFileEntry(rootDir, absolutePath))
    .sort((a, b) => {
      const groupCmp = groupSortKey(a.group) - groupSortKey(b.group)
      if (groupCmp !== 0) return groupCmp
      return a.path.localeCompare(b.path)
    })

  const groups = []
  const groupMap = new Map()

  for (const item of items) {
    if (!groupMap.has(item.group)) {
      const group = {
        id: item.group,
        label: item.groupLabel,
        tab: item.tab,
        items: [],
      }
      groupMap.set(item.group, group)
      groups.push(group)
    }
    groupMap.get(item.group).items.push(item)
  }

  const tabIds = ['all', 'app-test', 'pkg-test', 'agent']
  const tabLabels = {
    all: '全部',
    'app-test': '应用',
    'pkg-test': '发布包',
    agent: '智能体评估',
  }

  const tabs = tabIds.map((tabId) => ({
    id: tabId,
    label: tabLabels[tabId],
    groups:
      tabId === 'all'
        ? groups
        : groups.filter((group) => group.tab === tabId),
    fileCount:
      tabId === 'all'
        ? items.length
        : items.filter((item) => item.tab === tabId).length,
  }))

  return { items, groups, tabs, total: items.length }
}

export { buildTestFileCatalog, classifyTestFile, parseTestMetaBlock }
