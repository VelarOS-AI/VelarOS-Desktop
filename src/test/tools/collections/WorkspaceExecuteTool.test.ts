/**
 * @test-meta
 * title: Workspace execute tools
 * summary: 工具 · 工作区命令执行只对危险指令请求确认，普通后台命令默认放行。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { codingExecuteTools } from '../../../main/tools/collections/workspace/Execute.tool'

function createCommandContext(): {
  ctx: any
  confirmations: Array<{ message: string; options: any }>
  runs: Array<{ command: string; options: any; allowDangerous: boolean }>
} {
  const confirmations: Array<{ message: string; options: any }> = []
  const runs: Array<{ command: string; options: any; allowDangerous: boolean }> = []

  return {
    confirmations,
    runs,
    ctx: {
      abortSignal: new AbortController().signal,
      system: {
        canStartBackgroundCommands: () => true,
        listWorkspaceRoots: () => [],
      },
      execution: {
        awaitConfirmation: async (message: string, _signal: AbortSignal, options: any) => {
          confirmations.push({ message, options })
        },
      },
      workspace: {
        getRootPath: () => '/repo',
        runCommand: async (command: string, options: any, allowDangerous: boolean) => {
          runs.push({ command, options, allowDangerous })
          return {
            command,
            exitCode: 0,
            stdout: '',
            stderr: '',
            backgroundProcess: options.background
              ? { id: 'job-1', command, status: 'running' }
              : null,
          }
        },
      },
    },
  }
}

test('ws_run_command starts ordinary long-running commands without confirmation', async () => {
  const { ctx, confirmations, runs } = createCommandContext()

  const result = await codingExecuteTools.ws_run_command.execute(
    { command: 'npm run dev -- --port 3000' },
    ctx
  )

  assert.equal(confirmations.length, 0)
  assert.equal(runs.length, 1)
  assert.equal(runs[0]?.command, 'npm run dev -- --port 3000')
  assert.equal(runs[0]?.options.background, true)
  assert.equal(runs[0]?.allowDangerous, false)
  assert.deepEqual((result as any).backgroundProcess.ports, [3000])
  assert.equal((result as any).backgroundProcess.autoStarted, true)
})

test('ws_run_command requests parent confirmation only for dangerous commands', async () => {
  const { ctx, confirmations, runs } = createCommandContext()

  await codingExecuteTools.ws_run_command.execute({ command: 'rm -rf dist' }, ctx)

  assert.equal(confirmations.length, 1)
  assert.match(confirmations[0]?.message ?? '', /rm -rf dist/)
  assert.equal(confirmations[0]?.options?.approvalRisk, 'high')
  assert.equal(confirmations[0]?.options?.riskScope, 'workspace-command:dangerous')
  assert.equal(runs.length, 1)
  assert.equal(runs[0]?.allowDangerous, true)
})
