#!/usr/bin/env node
// 用途：从完整根命令表验证 package.json 日常脚本入口，并要求每条根命令与 package 脚本都登记了说明，避免命令契约彼此漂移。

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ROOT_PACKAGE_DIRECT_SCRIPT_NAMES,
  getFullRootScriptCommand,
  getFullRootScriptEntries,
} from '../package-scripts/full-root-scripts.mjs'
import { getScriptMetadata, listDescribedRootScriptNames } from '../package-scripts/registry.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const RootDirectory = resolve(ScriptDirectory, '../..')
const PackageJsonPath = resolve(RootDirectory, 'package.json')

const packageJson = JSON.parse(readFileSync(PackageJsonPath, 'utf8'))
const scripts = packageJson.scripts ?? {}
const violations = []

for (const scriptName of ROOT_PACKAGE_DIRECT_SCRIPT_NAMES) {
  const expectedCommand = getFullRootScriptCommand(scriptName)
  const actualCommand = scripts[scriptName]

  if (!expectedCommand) {
    violations.push(`${scriptName}: 日常入口未在完整根命令表登记。`)
  } else if (actualCommand !== expectedCommand) {
    violations.push(
      `${scriptName}: package.json 命令与完整根命令表不一致。\n` +
        `  期望：${expectedCommand}\n` +
        `  实际：${actualCommand ?? '<missing>'}`
    )
  }
}

for (const scriptName of Object.keys(scripts)) {
  if (!ROOT_PACKAGE_DIRECT_SCRIPT_NAMES.has(scriptName)) {
    violations.push(`${scriptName}: 不属于日常入口，请通过 scripts:run 暴露低频命令。`)
  }
}

// scripts:help 靠 registry.mjs 的说明：每条命令都要有，删掉的命令不留说明。
const rootScriptNames = new Set(getFullRootScriptEntries().map(([scriptName]) => scriptName))
for (const scriptName of rootScriptNames) {
  if (getScriptMetadata(packageJson.name, scriptName).source === 'missing') {
    violations.push(`${scriptName}: 没在 scripts/package-scripts/registry.mjs 登记说明。`)
  }
}
for (const scriptName of listDescribedRootScriptNames()) {
  if (!rootScriptNames.has(scriptName)) {
    violations.push(`${scriptName}: registry.mjs 还登记着说明，但完整根命令表里已没有这条命令。`)
  }
}
const PackagesDirectory = resolve(RootDirectory, 'packages')
for (const entry of readdirSync(PackagesDirectory, { withFileTypes: true })) {
  const manifestPath = resolve(PackagesDirectory, entry.name, 'package.json')
  if (!entry.isDirectory() || !existsSync(manifestPath)) continue
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  for (const scriptName of Object.keys(manifest.scripts ?? {})) {
    if (getScriptMetadata(manifest.name, scriptName).source === 'missing') {
      violations.push(
        `${manifest.name} ${scriptName}: 没在 scripts/package-scripts/registry.mjs 登记说明。`
      )
    }
  }
}

if (violations.length > 0) {
  console.error('根脚本契约验证失败：')
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log(
  `OK: package.json 的 ${ROOT_PACKAGE_DIRECT_SCRIPT_NAMES.size} 个日常入口与完整根命令表一致，${rootScriptNames.size} 条根命令都有说明。`
)
