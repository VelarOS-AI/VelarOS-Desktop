#!/usr/bin/env node
// 用途：检查 Desktop 实际模型提示词、技能与 provider 工具面，阻止旧编辑协议进入发布包。
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const test = fileURLToPath(
  new URL(
    '../../tests/maintained/src/main/agent/DesktopProjectPromptAssembly.test.ts',
    import.meta.url
  )
)
const preload = fileURLToPath(new URL('../../tests/maintained/setup.ts', import.meta.url))
const result = spawnSync('bun', ['test', test, '--preload', preload], {
  cwd: root,
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
