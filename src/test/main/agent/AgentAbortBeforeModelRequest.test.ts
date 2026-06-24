/**
 * @test-meta
 * title: Agent pre-request abort gates
 * summary: 主进程 · Agent：验证用户在模型请求前中止时不会继续进入模型请求。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const SoloLoopSourcePath = resolve(RootDir, 'packages/agent-runtime/src/agent/SoloLoop.ts')
const StreamTurnSourcePath = resolve(RootDir, 'packages/agent-runtime/src/agent/StreamTurn.ts')

test('SoloLoop checks the execution abort signal before entering a model turn', () => {
  const source = readFileSync(SoloLoopSourcePath, 'utf8')

  assert.match(
    source,
    /prompt build end[\s\S]*args\.abortController\.signal\.throwIfAborted\(\)[\s\S]*emitTurnContext/u
  )
})

test('StreamTurn checks the abort signal before opening the provider stream', () => {
  const source = readFileSync(StreamTurnSourcePath, 'utf8')

  assert.match(
    source,
    /args\.abortSignal\.throwIfAborted\(\)[\s\S]*ChatRuntimeEvents\.phase\('requesting-model'\)/u
  )
  assert.match(
    source,
    /args\.abortSignal\.throwIfAborted\(\)[\s\S]*modelRequestService\.openAgentStreamTurn/u
  )
})
