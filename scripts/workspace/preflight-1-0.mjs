#!/usr/bin/env node
// 用途：运行 workspace package 1.0 发布前的 schema 和 CLI 预检。

import { spawnSync } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SchemaBundleBudgetChars = 40_000

function run(label, command, args) {
  console.log(`\n==> ${label}`)
  console.log([command, ...args].join(' '))
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: false,
  })
  if (result.error) {
    console.error(`${command} 启动失败：${result.error.message}`)
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

function runNpm(label, args) {
  // Windows 上不能把 npm.cmd 直接交给 spawnSync(shell: false)，Node 24 会返回 EINVAL。
  // npm 生命周期始终提供 npm_execpath；用当前 Node 进程执行 npm CLI，避免 cmd.exe
  // 参与参数解析，同时保留 shell: false 的安全边界。
  if (process.platform === 'win32' && process.env.npm_execpath) {
    run(label, process.execPath, [process.env.npm_execpath, ...args])
    return
  }
  run(label, 'npm', args)
}

async function verifySchemaBundleBudget() {
  console.log('\n==> workspace 1.0 schema 契约')
  const workspaceModule = await import(
    pathToFileURL(resolve(repoRoot, 'packages/workspace/dist/index.js')).href
  )
  const root = await mkdtemp(join(tmpdir(), 'velaros-workspace-1-0-schema-'))
  const workspace = await workspaceModule.createWorkspace({ root })
  const tools = workspaceModule.createAgentTools(workspace)
  const bundle = workspaceModule.createWorkspaceToolSchemaBundle(tools)
  const bundleChars = JSON.stringify(bundle).length
  const sharedDefCount = Object.keys(bundle.$defs).length
  console.log(
    JSON.stringify(
      {
        schemaVersion: bundle.schemaVersion,
        toolCount: bundle.tools.length,
        sharedDefCount,
        bundleChars,
        budgetChars: SchemaBundleBudgetChars,
      },
      null,
      2
    )
  )
  if (bundle.schemaVersion !== 1) {
    throw new Error(`workspace schema bundle 版本变更：${bundle.schemaVersion}`)
  }
  if (bundle.tools.length !== 16) {
    throw new Error(`workspace 工具数量变更：${bundle.tools.length}`)
  }
  if (bundleChars > SchemaBundleBudgetChars) {
    throw new Error(`workspace schema bundle 超过预算：${bundleChars}`)
  }
}

runNpm('core package 构建', ['--workspace', '@velaros/core', 'run', 'build'])
runNpm('workspace package 构建', [
  '--workspace',
  '@velaros/workspace',
  'run',
  'build',
])
await verifySchemaBundleBudget()
run('工具文件边界架构门禁', 'bun', [
  '--conditions=source',
  'packages/arch-guard/src/bin.ts',
  'run',
  '--changed',
  '--no-baseline',
  '--only',
  'velaros/tool-file-boundaries',
])
run('workspace diff 空白检查', 'git', [
  'diff',
  '--check',
  '--',
  'packages/workspace',
  'packages/arch-guard-velaros',
])
