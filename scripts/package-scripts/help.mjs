#!/usr/bin/env node
// 用途：生成 root 和 package scripts 的帮助、JSON、Markdown 和登记检查输出。

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getFullRootScriptEntries } from './full-root-scripts.mjs'
import { getPackageRole, getScriptMetadata } from './registry.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = resolve(SCRIPT_DIR, '..', '..')
const ROOT_PACKAGE_DIRECT_SCRIPT_NAMES = new Set([
  'scripts:help',
  'scripts:run',
  'postinstall',
  'prepare',
  'dev',
  'build',
  'release:mac',
  'release:candidates',
  'release:one-click',
  'check',
  'lint',
  'typecheck',
  'test',
  'format',
])

function parseArgs(argv) {
  const options = {
    audience: null,
    category: null,
    check: false,
    format: 'table',
    full: false,
    packageFilter: null,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const nextArg = argv[index + 1]

    if (arg === '--help' || arg === '-h') {
      options.format = 'help'
    } else if (arg === '--json') {
      options.format = 'json'
    } else if (arg === '--markdown') {
      options.format = 'markdown'
    } else if (arg === '--check') {
      options.check = true
    } else if (arg === '--full') {
      options.full = true
    } else if (arg === '--package' || arg === '-p') {
      options.packageFilter = nextArg
      index += 1
    } else if (arg.startsWith('--package=')) {
      options.packageFilter = arg.slice('--package='.length)
    } else if (arg === '--category' || arg === '-c') {
      options.category = nextArg
      index += 1
    } else if (arg.startsWith('--category=')) {
      options.category = arg.slice('--category='.length)
    } else if (arg === '--audience' || arg === '-a') {
      options.audience = nextArg
      index += 1
    } else if (arg.startsWith('--audience=')) {
      options.audience = arg.slice('--audience='.length)
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  return options
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'))
}

function collectPackageJsonFiles() {
  const files = [resolve(ROOT_DIR, 'package.json')]
  const packagesDir = resolve(ROOT_DIR, 'packages')

  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir).sort()) {
      const packageJsonPath = resolve(packagesDir, entry, 'package.json')
      if (existsSync(packageJsonPath)) {
        files.push(packageJsonPath)
      }
    }
  }

  return files
}

function normalizeRelativePath(filePath) {
  const relativePath = relative(ROOT_DIR, filePath)
  return relativePath.length === 0 ? '.' : relativePath.split('\\').join('/')
}

function createRunCommand(packagePath, scriptName) {
  if (packagePath === '.') {
    return `bun run ${scriptName}`
  }

  return `bun run --cwd ${packagePath} ${scriptName}`
}

function createFullRootRunCommand(scriptName) {
  return ROOT_PACKAGE_DIRECT_SCRIPT_NAMES.has(scriptName)
    ? createRunCommand('.', scriptName)
    : `bun run scripts:run ${scriptName}`
}

function createScriptRow(packageName, packagePath, packageRole, scriptName, command, run) {
  const metadata = getScriptMetadata(packageName, scriptName)

  return {
    audience: metadata.audience,
    category: metadata.category,
    command,
    packageName,
    packagePath,
    packageRole,
    run,
    scriptName,
    source: metadata.source,
    summary: metadata.summary,
  }
}

function collectRootRows(manifest, includeFullRoot) {
  const packagePath = '.'
  const packageName = manifest.name ?? packagePath
  const packageRole = getPackageRole(packageName)

  if (includeFullRoot) {
    return getFullRootScriptEntries().map(([scriptName, command]) =>
      createScriptRow(
        packageName,
        packagePath,
        packageRole,
        scriptName,
        command,
        createFullRootRunCommand(scriptName)
      )
    )
  }

  return Object.entries(manifest.scripts ?? {}).map(([scriptName, command]) =>
    createScriptRow(
      packageName,
      packagePath,
      packageRole,
      scriptName,
      command,
      createRunCommand(packagePath, scriptName)
    )
  )
}

function collectRows(options) {
  return collectPackageJsonFiles().flatMap((packageJsonPath) => {
    const manifest = readJson(packageJsonPath)
    const packagePath = normalizeRelativePath(dirname(packageJsonPath))
    const packageName = manifest.name ?? packagePath
    const packageRole = getPackageRole(packageName)
    const scripts = manifest.scripts ?? {}

    if (packagePath === '.') {
      return collectRootRows(manifest, options.full)
    }

    return Object.entries(scripts).map(([scriptName, command]) =>
      createScriptRow(
        packageName,
        packagePath,
        packageRole,
        scriptName,
        command,
        createRunCommand(packagePath, scriptName)
      )
    )
  })
}

function matchesPackageFilter(row, packageFilter) {
  if (!packageFilter) {
    return true
  }

  const normalizedFilter = packageFilter.trim()
  const packageDirectoryName = row.packagePath.split('/').at(-1)

  return (
    row.packageName === normalizedFilter ||
    row.packagePath === normalizedFilter ||
    packageDirectoryName === normalizedFilter
  )
}

function filterRows(rows, options) {
  return rows.filter(
    (row) =>
      matchesPackageFilter(row, options.packageFilter) &&
      (!options.category || row.category === options.category) &&
      (!options.audience || row.audience === options.audience)
  )
}

function printHelp() {
  console.log(`VelarOS package scripts 说明

用法：
  bun run scripts:help
  bun run scripts:help -- --package @velaros/core
  bun run scripts:help -- --package packages/core
  bun run scripts:help -- --category quality
  bun run scripts:help -- --audience ai
  bun run scripts:help -- --json
  bun run scripts:help -- --markdown
  bun run scripts:help -- --full
  bun run scripts:help -- --check
  bun run scripts:run check:architecture:fix

说明：
  - package.json 只保留常用命令。
  - 完整 root 命令写在 scripts/package-scripts/full-root-scripts.mjs。
  - 命令用途写在 scripts/package-scripts/registry.mjs。
  - docs/package-scripts.md 是给人看的总览文档。`)
}

function truncate(value, width) {
  if (value.length <= width) {
    return value
  }

  return `${value.slice(0, width - 1)}...`
}

function pad(value, width) {
  return value.padEnd(width, ' ')
}

function printTable(rows) {
  const columns = [
    ['包', (row) => row.packageName, 28],
    ['脚本', (row) => row.scriptName, 32],
    ['分类', (row) => row.category, 18],
    ['使用者', (row) => row.audience, 20],
    ['说明', (row) => row.summary, 80],
  ]

  const widths = columns.map(([header, read, maxWidth]) =>
    Math.min(
      maxWidth,
      Math.max(header.length, ...rows.map((row) => String(read(row)).length))
    )
  )

  console.log(columns.map(([header], index) => pad(header, widths[index])).join('  '))
  console.log(widths.map((width) => '-'.repeat(width)).join('  '))

  for (const row of rows) {
    console.log(
      columns
        .map(([, read], index) => pad(truncate(String(read(row)), widths[index]), widths[index]))
        .join('  ')
    )
  }
}

function escapeMarkdown(value) {
  return String(value).replaceAll('|', '\\|')
}

function printMarkdown(rows) {
  const groupedRows = new Map()
  for (const row of rows) {
    const packageRows = groupedRows.get(row.packageName) ?? []
    packageRows.push(row)
    groupedRows.set(row.packageName, packageRows)
  }

  console.log(`# Package Scripts

> 本页由 \`scripts/package-scripts/registry.mjs\` 生成。
> \`package.json\` 只保留可执行命令；用途、分类和使用者写在注册表里。

## 常用入口

| 需求 | 命令 |
| --- | --- |
| 启动桌面开发环境 | \`bun run dev\` |
| 完整发布门禁 | \`bun run check\` |
| 本机打 macOS 包 | \`bun run release:mac\` |
| 发布三平台候选 | \`bun run release:one-click --channel canary\` |
| 查看脚本说明 | \`bun run scripts:help\` |
| 运行完整命令表 | \`bun run scripts:run <script>\` |

## 全部脚本
`)

  for (const [packageName, packageRows] of groupedRows) {
    const packageRole = packageRows[0]?.packageRole
    console.log(`### ${packageName}`)
    if (packageRole) {
      console.log(`\n${packageRole}\n`)
    } else {
      console.log('')
    }

    console.log('| 脚本 | 分类 | 使用者 | 说明 | 执行命令 |')
    console.log('| --- | --- | --- | --- | --- |')
    for (const row of packageRows) {
      console.log(
        `| \`${escapeMarkdown(row.scriptName)}\` | ${escapeMarkdown(row.category)} | ${escapeMarkdown(
          row.audience
        )} | ${escapeMarkdown(row.summary)} | \`${escapeMarkdown(row.run)}\` |`
      )
    }
    console.log('')
  }
}

function runCheck(rows) {
  const missingRows = rows.filter((row) => row.source === 'missing')

  if (missingRows.length > 0) {
    console.error('以下脚本缺少说明元数据：')
    for (const row of missingRows) {
      console.error(`- ${row.packageName} ${row.scriptName}`)
    }
    process.exitCode = 1
    return
  }

  console.log(`OK: ${rows.length} 个脚本都已登记说明元数据。`)
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2))
    const rows = filterRows(collectRows(options), options)

    if (options.format === 'help') {
      printHelp()
      return
    }

    if (options.check) {
      runCheck(rows)
      return
    }

    if (options.format === 'json') {
      console.log(JSON.stringify(rows, null, 2))
      return
    }

    if (options.format === 'markdown') {
      printMarkdown(rows)
      return
    }

    printTable(rows)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}

main()
