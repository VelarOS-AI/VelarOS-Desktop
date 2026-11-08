import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ScriptExecutionBlock, TextBlock } from '@velaros/ipc/protocol'

import { workerThreadConversation } from '@/components/chat/conversation/worker-threads/workerThreadConversation.pure'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import {
  projectConversationWorkerThreadForUi,
  projectProductConversationMessageForUi,
  restoreConversationBlockForProduct,
} from '@/runtime/conversation/projectProductConversationForUi'
import { projectScriptExecutionBlockForUi } from '@/runtime/conversation/scriptExecutionProjection'

const call = (module: string) => ({
  module,
  operation: 'run',
  status: 'succeeded' as const,
  effect: 'none' as const,
  input: '{}',
  output: '{}',
  inputTruncated: false,
  outputTruncated: false,
})
const script = (
  turnId: string,
  source = '',
  changes: Partial<ScriptExecutionBlock> = {}
): ScriptExecutionBlock => ({
  type: 'script-execution',
  id: `conversation:script:run:${turnId}:${source.length}`,
  turnId,
  kind: 'execute',
  durationMs: null,
  status: 'succeeded',
  source,
  sourceTruncated: false,
  calls: [call('velaros:shell')],
  error: null,
  ...changes,
})
const text = (turnId: string, value: string): TextBlock => ({ type: 'text', text: value, turnId })

void test('a worker detail keeps its projected blob title', () => {
  const session = applyNoticeToSession(createSession(), {
    type: 'notice',
    kind: 'conversation-agent',
    payload: {
      id: 'conversation:agent:execution:worker:0',
      agentId: 'worker',
      anchorId: null,
      task: 'Read source',
      profile: 'worker',
      phase: 'synthesizing',
      status: 'completed',
      answer: '',
      error: null,
      startedAt: 1,
      updatedAt: 2,
      activity: [
        {
          kind: 'conversation-script',
          payload: {
            id: 'conversation:script:run:turn:blob',
            kind: 'blobs',
            runId: 'run',
            turnId: 'turn',
            blobName: 'Source document',
            source: 'Document text',
            sourceTruncated: false,
            status: 'succeeded',
            calls: [],
            error: null,
            durationMs: null,
          },
        },
      ],
    },
  })
  const projected = projectConversationWorkerThreadForUi(session.workerThreads[0]!)
  const view = workerThreadConversation(session.id, projected, (key) => key)
  const card = view.messages
    .flatMap((message) => message.blocks)
    .find((block) => block.type === 'script-execution')
  assert.equal(card?.title, 'Source document')
})

void test('persisted execution timestamps survive UI projection and restoration', () => {
  const original = script('running', '// 正在读取', { status: 'running', startedAt: 10_000 })
  const projected = projectScriptExecutionBlockForUi(JSON.parse(JSON.stringify(original)))
  assert.equal(projected.startedAt, 10_000)
  const restored = restoreConversationBlockForProduct(projected)
  assert.equal(restored.type, 'script-execution')
  if (restored.type === 'script-execution') assert.equal(restored.startedAt, 10_000)
  assert.equal(projectScriptExecutionBlockForUi(script('missing')).startedAt, undefined)
})

void test('blobs survive saved-block projection without treating their contents as a task title', () => {
  const original = '// this is original document text\n${literal} **not a task title**'
  const projected = projectScriptExecutionBlockForUi(
    script('turn-blob', original, { kind: 'blobs', calls: [] })
  )
  assert.equal(projected.kind, 'blobs')
  assert.equal(projected.title, '')
  assert.equal(projected.source, original)
  assert.equal(projected.status, 'succeeded')
})

void test('every card, execute or observe, takes its title from the first comment of its own script', () => {
  const observe = script('turn-1', '// 每回合查看根目录文件\nawait shell.run()', {
    kind: 'observe',
  })
  const execute = script('turn-1', '\n  // 查询当前系统时间\nawait shell.run()')
  assert.equal(projectScriptExecutionBlockForUi(observe).title, '每回合查看根目录文件')
  assert.equal(projectScriptExecutionBlockForUi(execute).title, '查询当前系统时间')
})

void test('the turn narration stays in the text instead of moving into a card title', () => {
  const narration = text('turn-1', '我会先登记观察，然后读取当前系统时间。')
  const message = projectProductConversationMessageForUi({
    id: 'conversation:run:run-1',
    role: 'assistant',
    timestamp: 1,
    blocks: [narration, script('turn-1', '// 查询当前系统时间\nawait shell.run()')],
  })
  assert.deepEqual(
    message.blocks.map((block) => (block.type === 'script-execution' ? block.title : block.type)),
    ['text', '查询当前系统时间']
  )
})

void test('a script without a leading comment leaves the title to the interface', () => {
  const projected = projectScriptExecutionBlockForUi(
    script('turn-2', 'await shell.run() // 行尾注释不算')
  )
  assert.equal(projected.title, '')
  assert.equal(projected.error, undefined)
  assert.equal(projected.kind, 'execute')
  assert.equal(projected.durationMs, null)
  assert.equal(
    projectScriptExecutionBlockForUi(script('turn-2', '', { kind: 'observe', durationMs: 42 }))
      .durationMs,
    42
  )
})

void test('a worker thread keeps the script card it hangs under when it reaches the interface', () => {
  const projected = projectConversationWorkerThreadForUi({
    threadId: 'conversation:agent:execution-1:job-1:0',
    agentId: 'job-1',
    activationId: 'conversation:agent:execution-1:job-1:0',
    anchorId: 'conversation:script:run-1:turn-1:0',
    taskId: null,
    nodeId: null,
    title: '数一数根目录的文件',
    agentName: null,
    roleId: null,
    phase: null,
    status: 'completed',
    workspaceTarget: null,
    dag: null,
    subagentType: 'worker',
    mode: null,
    model: null,
    startedAt: 1_000,
    updatedAt: 2_000,
    input: '数一数根目录的文件',
    output: '根目录下有 3 个文件。',
    summary: null,
    error: null,
    messages: [],
  })
  const origin = {
    relation: 'parent' as const,
    sessionId: 'parent',
    title: 'Parent',
    folderId: 'folder',
  }
  projected.messages = [
    {
      id: 'parent-input',
      role: 'user',
      conversationKind: 'run-guidance',
      guidanceStatus: 'applied',
      peerOrigin: origin,
      blocks: [{ type: 'text', text: 'Continue' }],
      timestamp: 1500,
    },
  ]
  const view = workerThreadConversation('parent', projected, (key) => key)
  assert.deepEqual(
    view.messages.find((message) => message.id === 'parent-input')?.peerOrigin,
    origin
  )
  assert.equal(projected.anchorId, 'conversation:script:run-1:turn-1:0')
  assert.equal(projected.output, '根目录下有 3 个文件。')
})

void test('native process results remain visible after live output closes without inventing Kernel receipts', () => {
  const block = script('node-result', 'console.log(42)', {
    calls: [],
    processOutput: '{"exitCode":0,"stdout":"42","logPath":"/logs/run.log"}',
    processOutputTruncated: false,
  })
  const projected = projectScriptExecutionBlockForUi(block)
  assert.equal(block.calls.length, 0)
  assert.equal(projected.calls.length, 1)
  assert.equal(projected.calls[0].module, 'node')
  assert.match(projected.calls[0].output, /42/)
  assert.equal(projected.calls[0].effect, 'unknown')
})

void test('Shell cards use their own comment and process label', () => {
  const projected = projectScriptExecutionBlockForUi(
    script('shell-result', '# 统计文件\nwc -l data.txt', {
      language: 'shell',
      calls: [],
      processOutput: '{"exitCode":0,"stdout":"4"}',
      processOutputTruncated: false,
    })
  )
  assert.equal(projected.title, '统计文件')
  assert.equal(projected.calls[0]?.module, 'shell')
  assert.match(projected.calls[0]?.output ?? '', /4/)
})

void test('queued state reaches the shared UI and keeps process receipts pending', () => {
  const projected = projectScriptExecutionBlockForUi(
    script('queued', '// 等待执行', {
      status: 'queued',
      processOutput: '{"stdout":""}',
      calls: [],
      durationMs: null,
    })
  )
  assert.equal(projected.status, 'queued')
  assert.equal(projected.durationMs, null)
  assert.equal(projected.calls[0]?.status, 'pending')
})

void test('blob field names survive saved block projection', () => {
  const block = script('blob', 'literal', { kind: 'blobs', blobName: 'patch', calls: [] })
  const projected = projectScriptExecutionBlockForUi(JSON.parse(JSON.stringify(block)))
  assert.equal(projected.title, 'patch')
  assert.equal(projected.source, 'literal')
})
