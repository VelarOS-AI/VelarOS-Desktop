/**
 * @test-meta
 * title: Velar Hooks send task renderer wiring
 * summary: 渲染层 · Hooks：外部 send_task 必须回到 renderer 发送投影，而不是绕过用户消息与 stream scope。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const CompositionSourcePath = resolve('src/main/bootstrap/Composition.ts')
const UseChatSourcePath = resolve('src/renderer/src/hooks/chat/runtime/hooks/useChat/index.tsx')
const IpcChannelsPath = resolve('packages/ipc/src/channels.ts')
const IpcContractsPath = resolve('packages/ipc/src/contracts.ts')
const RendererIpcPath = resolve('src/renderer/src/ipc/index.ts')

test('hook send_task is delivered to renderer instead of directly starting backend execution', () => {
  const source = readFileSync(CompositionSourcePath, 'utf8')
  const sendTaskBlock = source.match(/sendTask:\s*async \(command\) => \{[\s\S]*?abortSession:/u)

  assert.ok(sendTaskBlock)
  assert.match(sendTaskBlock[0], /IpcChannel\.Chat_HookSendTask/u)
  assert.match(sendTaskBlock[0], /typedIpc\.renderer\.send/u)
  assert.doesNotMatch(sendTaskBlock[0], /chatService\.handleSend/u)
})

test('renderer hook send_task handler appends a user message and prepares the workspace stream scope', () => {
  const source = readFileSync(UseChatSourcePath, 'utf8')

  assert.match(source, /onHookSendTask/u)
  assert.match(source, /applyOptimisticUserMessageToSession/u)
  assert.match(source, /prepareSessionStreamStart\(event\.sessionId/u)
  assert.match(source, /getChatStreamScopeId\(event\.sessionId,\s*workspaceContextId\)/u)
  assert.match(source, /markSessionStreaming\(streamScopeId,\s*true\)/u)
  assert.match(source, /setPendingClientRequest\(streamScopeId,\s*requestPayload\)/u)
})

test('IPC exposes a typed Chat_HookSendTask event to renderer chat runtime', () => {
  const channels = readFileSync(IpcChannelsPath, 'utf8')
  const contracts = readFileSync(IpcContractsPath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcPath, 'utf8')

  assert.match(channels, /Chat_HookSendTask/u)
  assert.match(contracts, /ChatHookSendTaskEvent/u)
  assert.match(rendererIpc, /onHookSendTask/u)
})
