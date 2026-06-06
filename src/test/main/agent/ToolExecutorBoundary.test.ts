/**
 * @test-meta
 * title: 工具执行器控制工具边界
 * summary: 主进程 · 智能体：约束 ToolExecutor 只做调度，控制工具包装执行落到独立运行器。
 * area: main
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ExecutorPath = resolve(RootDir, 'packages/agent-runtime/src/tools/Executor.ts')
const ControlToolRunnerPath = resolve(
  RootDir,
  'packages/agent-runtime/src/tools/ControlToolRunner.ts'
)
const BrowserToolResultEnhancerPath = resolve(
  RootDir,
  'packages/agent-runtime/src/tools/BrowserToolResultEnhancer.ts'
)

test('ToolExecutor delegates control tool wrapper execution to ControlToolRunner', () => {
  const executorSource = readFileSync(ExecutorPath, 'utf-8')

  assert.equal(
    existsSync(ControlToolRunnerPath),
    true,
    'ControlToolRunner.ts should own timed/chain/reflect control tool execution'
  )
  assert.match(executorSource, /ControlToolRunner/)
  assert.doesNotMatch(executorSource, /private async runTimedToolCall/)
  assert.doesNotMatch(executorSource, /private async runReflectToolCall/)
  assert.doesNotMatch(executorSource, /private async runToolChainCall/)
  assert.doesNotMatch(executorSource, /private async executeNestedToolCall/)
  assert.doesNotMatch(executorSource, /private async executePreparedToolWithTimeout/)
})

test('ToolExecutor delegates browser screenshot result enrichment to BrowserToolResultEnhancer', () => {
  const executorSource = readFileSync(ExecutorPath, 'utf-8')

  assert.equal(
    existsSync(BrowserToolResultEnhancerPath),
    true,
    'BrowserToolResultEnhancer.ts should own browser screenshot/model-image enrichment'
  )
  assert.match(executorSource, /BrowserToolResultEnhancer/)
  assert.doesNotMatch(executorSource, /BrowserScreenFollowupTools/)
  assert.doesNotMatch(executorSource, /captureScreenFirstBrowserScreenshot/)
  assert.doesNotMatch(executorSource, /extractModelFacingBrowserScreenshot/)
  assert.doesNotMatch(executorSource, /maybeWaitForBrowserLogin/)
  assert.doesNotMatch(executorSource, /buildBrowserLoginActionCard/)
})
