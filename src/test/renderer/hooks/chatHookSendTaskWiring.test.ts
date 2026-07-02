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
// hook send_task 的 renderer 处理链在 gateway 桥接模块（从 useChat Provider 拆出）。
const UseChatSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChat/useChatGatewayBridges.ts'
)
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
  // 新模型：folder/成员解析为目标成员会话后，用 memberId 一致地驱动 stream scope 与发送。
  assert.match(source, /resolveHookTargetMemberSession/u)
  assert.match(source, /prepareSessionStreamStart\(memberId/u)
  // member=session：scope key 就是 memberId。
  assert.match(source, /getChatStreamScopeId\(memberId\)/u)
  assert.match(source, /markSessionStreaming\(streamScopeId,\s*true\)/u)
  assert.match(source, /setPendingClientRequest\(streamScopeId,\s*requestPayload\)/u)
})

test('hook send_task forwards send config (model/run mode/reasoning) overrides end to end', () => {
  const composition = readFileSync(CompositionSourcePath, 'utf8')
  const sendTaskBlock = composition.match(/sendTask:\s*async \(command\) => \{[\s\S]*?abortSession:/u)
  assert.ok(sendTaskBlock)
  // 主进程把 command.config 透传到 renderer 事件
  assert.match(sendTaskBlock[0], /config:\s*toOptional\(command\.config\)/u)

  // 渲染层把 config 覆盖映射进 sendChat（省略字段回落上下文默认）
  const renderer = readFileSync(UseChatSourcePath, 'utf8')
  const hookHandler = renderer.match(/handleHookSendTask = useMemoizedFn[\s\S]*?\n {2}\}\)/u)
  assert.ok(hookHandler)
  assert.match(hookHandler[0], /const config = event\.config \?\? \{\}/u)
  assert.match(hookHandler[0], /reasoningLevel:\s*config\.reasoningLevel/u)
  assert.match(hookHandler[0], /runProfile:\s*config\.runProfile/u)
  assert.match(hookHandler[0], /model:\s*config\.model/u)
})

test('hook debug/transcript readers read flat session timeline (member=session)', () => {
  const service = readFileSync(resolve('src/main/chat/Service.ts'), 'utf8')
  // v5：会话即工作区，turnContexts / messages 直接落在 session 顶层，不再有 workspace context 分区。
  assert.doesNotMatch(service, /resolveSessionWorkspaceContextScope/u)
  assert.match(service, /session\.turnContexts/u)
  assert.match(service, /session\.messages/u)
})

test('IPC exposes a typed Chat_HookSendTask event to renderer chat runtime', () => {
  const channels = readFileSync(IpcChannelsPath, 'utf8')
  const contracts = readFileSync(IpcContractsPath, 'utf8')
  const rendererIpc = readFileSync(RendererIpcPath, 'utf8')

  assert.match(channels, /Chat_HookSendTask/u)
  assert.match(contracts, /ChatHookSendTaskEvent/u)
  assert.match(rendererIpc, /onHookSendTask/u)
})
