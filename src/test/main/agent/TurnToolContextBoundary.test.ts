/**
 * @test-meta
 * title: Turn tool context boundary
 * summary: 主进程 · Agent：约束 StreamTurn/QueryTurn 的工具 registry 使用具体 tool context 类型，避免 any 逃逸。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const StreamTurnPath = resolve(RootDir, 'packages/agent-runtime/src/agent/StreamTurn.ts')
const QueryTurnPath = resolve(RootDir, 'packages/agent-runtime/src/agent/QueryTurn.ts')

test('turn helpers keep toolContext typed in tool registry contracts', () => {
  const streamTurnSource = readFileSync(StreamTurnPath, 'utf-8')
  const queryTurnSource = readFileSync(QueryTurnPath, 'utf-8')

  assert.doesNotMatch(streamTurnSource, /toolContext:\s*any/)
  assert.doesNotMatch(queryTurnSource, /toolContext:\s*any/)
})

test('turn helpers pass prepared tool schema chars into toAiTools', () => {
  const streamTurnSource = readFileSync(StreamTurnPath, 'utf-8')
  const queryTurnSource = readFileSync(QueryTurnPath, 'utf-8')

  assert.match(
    streamTurnSource,
    /toAiTools\(\s*args\.toolContext,\s*providerToolNamePlan\.providerToolNames,\s*\{\s*toolSchemaChars:\s*args\.toolSchemaChars,\s*historyToolNames:\s*providerToolNamePlan\.historyToolNames,?\s*\}/s
  )
  assert.match(
    queryTurnSource,
    /toAiTools\(\s*args\.toolContext,\s*providerToolNames,\s*\{\s*toolSchemaChars:\s*args\.toolSchemaChars,\s*historyToolNames:\s*providerToolNamePlan\.historyToolNames,?\s*\}/s
  )
})
