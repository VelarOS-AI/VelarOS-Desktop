#!/usr/bin/env node
// 用途：通过当前 ScriptAct 运行链检查模式说明、上下文按需注入及归档恢复。
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const result = spawnSync(
  'node',
  ['--test', 'tests/maintained/scripts/conversation/runtime.test.mjs'],
  {
    cwd: root,
    stdio: 'inherit',
  }
)
if (result.error) throw result.error
process.exitCode = result.status ?? 1
