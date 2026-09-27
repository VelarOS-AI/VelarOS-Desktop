#!/usr/bin/env node
// 用途：提交前跑一遍对话运行时的集成用例（模式说明、上下文按需注入、归档恢复、准入与取消等）。
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const result = spawnSync('node', ['--test', 'tests/scripts/conversation/runtime.test.mjs'], {
  cwd: root,
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
