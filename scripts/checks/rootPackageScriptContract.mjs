#!/usr/bin/env node
// 用途：从完整根命令表验证 package.json 日常脚本入口，避免多份命令契约彼此漂移。

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ROOT_PACKAGE_DIRECT_SCRIPT_NAMES,
  getFullRootScriptCommand,
} from '../package-scripts/full-root-scripts.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const RootDirectory = resolve(ScriptDirectory, '../..')
const PackageJsonPath = resolve(RootDirectory, 'package.json')
const ForbiddenRootScriptReferences = [
  'scripts/checkArchitecture.mjs',
  'scripts/checkMigrations.mjs',
  'scripts/checkComponentLibraryDocsFreshness.mjs',
  'scripts/checks/architecture.mjs',
]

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

for (const [scriptName, command] of Object.entries(scripts)) {
  if (!ROOT_PACKAGE_DIRECT_SCRIPT_NAMES.has(scriptName)) {
    violations.push(`${scriptName}: 不属于日常入口，请通过 scripts:run 暴露低频命令。`)
  }

  for (const forbiddenReference of ForbiddenRootScriptReferences) {
    if (command.includes(forbiddenReference)) {
      violations.push(`${scriptName}: 引用了已退役入口 ${forbiddenReference}。`)
    }
  }
}

if (violations.length > 0) {
  console.error('根脚本契约验证失败：')
  for (const violation of violations) console.error(`- ${violation}`)
  process.exit(1)
}

console.log(
  `OK: package.json 的 ${ROOT_PACKAGE_DIRECT_SCRIPT_NAMES.size} 个日常入口与完整根命令表一致。`
)
