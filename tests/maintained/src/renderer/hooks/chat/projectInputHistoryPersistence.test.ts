import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ToolCallBlock } from '@velaros-ai/agent/protocol'

import { createSession } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { serializeMessages } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionMessageState'
import { sanitizeSessionModelPayloads } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads'

void test('Desktop history serialization preserves original input handles across every saved tool representation', () => {
  const text = '中文🙂\\path\r\n'.repeat(1_000)
  const args = { actions: [{ op: 'create', path: 'source.ts', text }] }
  const block: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: 'block-call',
    toolName: 'project:file',
    args,
    result: { changed: true },
  }
  const session = createSession()
  session.messages = [
    {
      id: 'assistant',
      role: 'assistant',
      timestamp: 1,
      blocks: [block],
      serialized: {
        role: 'assistant',
        textBlocks: [],
        toolCalls: [{ toolCallId: 'serialized-call', toolName: 'project:file', args }],
      },
    },
  ]
  session.trace = [
    { id: 'trace', kind: 'tool-start', timestamp: 1, toolCallId: 'trace-call', args },
  ]

  const replay = serializeMessages(session.messages)
  assert.equal(replay[0]!.toolCalls[0]!.args.__historyInputRef, 'input:block-call')
  const saved = sanitizeSessionModelPayloads(session)
  const savedBlock = saved.messages[0]!.blocks[0] as ToolCallBlock
  assert.equal(savedBlock.args.__historyInputRef, 'input:block-call')
  assert.equal(
    saved.messages[0]!.serialized!.toolCalls[0]!.args.__historyInputRef,
    'input:serialized-call'
  )
  assert.equal(saved.trace[0]!.args!.__historyInputRef, 'input:trace-call')
  assert.deepEqual(sanitizeSessionModelPayloads(saved), saved)
  assert.equal(args.actions[0]!.text, text)
})
