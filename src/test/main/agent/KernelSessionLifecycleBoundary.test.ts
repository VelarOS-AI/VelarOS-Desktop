/**
 * @test-meta
 * title: Kernel Session Lifecycle Boundary
 * summary: 主进程 · 智能体：锁定 session 级内存状态释放和 background job 终态淘汰契约。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

function readRepoFile(path: string): string {
  return readFileSync(resolve(process.cwd(), path), 'utf8')
}

test('kernel session memory stores expose dropSession and bridge calls cleanup hooks', () => {
  const sessionLaneSource = readRepoFile('packages/agent-runtime/src/kernel/session-lane.ts')
  const backgroundJobsSource = readRepoFile('packages/agent-runtime/src/kernel/background-jobs.ts')
  const bridgeSource = readRepoFile('src/main/chat/KernelSessionBridge.ts')

  assert.match(sessionLaneSource, /dropSession\(sessionId: string\)/u)
  assert.match(backgroundJobsSource, /dropSession\(sessionId: string\)/u)
  assert.match(backgroundJobsSource, /terminalJobTtlMs/u)
  assert.match(backgroundJobsSource, /terminalJobLimit/u)
  assert.match(bridgeSource, /inputStore\.dropSession\(sessionId\)/u)
  assert.match(bridgeSource, /backgroundJobManager\.pruneTerminalJobs\(\)/u)
})
