import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ChatHookSessionRecordSchema,
  parseChatHookSessionRecord,
  projectHookPlatformDebug,
} from '../../../../src/main/domain/rules/InspectionProjections'

function request(index: number, basis = 'admission estimate') {
  return {
    requestSnapshot: {
      id: `conversation:request:run:${index}`,
      turn: index + 1,
      repair: 0,
      summary: {
        model: 'fixture',
        modelTruncated: false,
        fingerprint: '0123456789abcdef',
        inputTokens: 100,
        precision: 'exact',
        basis,
        basisTruncated: false,
        outputTokens: 10,
        messageCount: 2,
        toolCount: 1,
      },
    },
  }
}

void test('projects saved Platform requests, script cards and sub-agent threads without changing session data', () => {
  const script = (id: string, status: string) => ({
    type: 'script-execution',
    id,
    turnId: 'turn-1',
    status,
    source: '// 读取入口文件\nimport { project } from "velaros:project"',
    sourceTruncated: false,
    calls: [],
    error: status === 'failed' ? '第 1 行：找不到模块' : null,
  })
  const session = ChatHookSessionRecordSchema.parse({
    turnContexts: [request(0)],
    workerThreads: [
      {
        threadId: 'conversation:agent:execution-1:job-1:0',
        anchorId: 'conversation:script:run-1:turn-1:0',
        status: 'completed',
        output: '根目录下有 3 个文件。',
      },
    ],
    messages: [
      { id: 'user:1', role: 'user', blocks: [{ type: 'text', text: 'input' }] },
      {
        id: 'conversation:run:run-1',
        role: 'assistant',
        timestamp: 2,
        blocks: [
          script('conversation:script:run-1:turn-1:0', 'succeeded'),
          { type: 'text', text: '完成' },
          script('conversation:script:run-1:turn-1:1', 'failed'),
        ],
      },
    ],
  })
  const original = JSON.stringify(session)
  const result = projectHookPlatformDebug(session, { full: true })!
  assert.equal(result.source, 'saved-session')
  assert.equal(result.requestCount, 1)
  assert.deepEqual(result.requests, [request(0).requestSnapshot])
  assert.equal(result.executionCount, 2)
  assert.equal(result.executions[0]?.id, 'conversation:script:run-1:turn-1:0')
  assert.equal(result.executions[1]?.error, '第 1 行：找不到模块')
  assert.equal(result.workerThreadCount, 1)
  assert.equal(result.workerThreads[0]?.output, '根目录下有 3 个文件。')
  assert.equal(JSON.stringify(session), original)
})

void test('request selection keeps recent identities and clamps invalid or oversized limits', () => {
  const session = ChatHookSessionRecordSchema.parse({
    turnContexts: Array.from({ length: 30 }, (_, i) => request(i)),
  })
  for (const limit of [undefined, 0, -1, NaN, Infinity, 100]) {
    assert.equal(projectHookPlatformDebug(session, { full: true, limit })?.requests.length, 24)
  }
  const result = projectHookPlatformDebug(session, { full: true, limit: 2 })!
  assert.equal(result.requestCount, 30)
  assert.deepEqual(result.requests, [request(28).requestSnapshot, request(29).requestSnapshot])
})

void test('compact and full output preserve the same bounded request metadata without rewriting it', () => {
  const basis = 'x'.repeat(512)
  const session = ChatHookSessionRecordSchema.parse({ turnContexts: [request(0, basis)] })
  const compact = projectHookPlatformDebug(session, { full: false })!
  assert.ok(JSON.stringify(compact.requests).length < 3000)
  assert.ok(JSON.stringify(compact.requests).includes('0123456789abcdef'))
  assert.deepEqual(compact.requests, [request(0, basis).requestSnapshot])
  assert.deepEqual(projectHookPlatformDebug(session, { full: true })?.requests, [
    request(0, basis).requestSnapshot,
  ])
})

void test('history without Platform evidence remains available to the span reader', () => {
  const session = ChatHookSessionRecordSchema.parse({
    turnContexts: [
      null,
      { requestSnapshot: { id: 'other:1', summary: {} } },
      { requestSnapshot: { id: 'conversation:request:1', summary: null } },
      {
        requestSnapshot: {
          ...request(0).requestSnapshot,
          summary: { ...request(0).requestSnapshot.summary, messages: 'old request body' },
        },
      },
    ],
    messages: [null, { id: 'engine:1', blocks: [] }],
  })
  assert.equal(projectHookPlatformDebug(session, { full: false }), null)
})

void test('partial object metadata remains inspectable; non-object and corrupt JSON are rejected', () => {
  for (const data of ['{}', '{"messages":null,"turnContexts":"bad","updatedAt":"bad"}']) {
    const session = parseChatHookSessionRecord(data)!
    assert.ok(session)
    assert.deepEqual(session.messages, [])
    assert.deepEqual(session.turnContexts, [])
    assert.equal(projectHookPlatformDebug(session, { full: false }), null)
  }
  for (const data of ['{broken', 'null', '[]', '42'])
    assert.equal(parseChatHookSessionRecord(data), null)
})
