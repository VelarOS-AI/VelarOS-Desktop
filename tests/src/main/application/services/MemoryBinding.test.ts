import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createProductAnalyticsMetrics } from '@main/application/state/ProductAnalyticsMetrics'
import { createMemoryBinding } from '@main/application/services/MemoryBinding'
import { createHttpClient } from '@main/infrastructure/HttpClient'

const FirstPerson = 'f11d45b8-ae41-4db6-97de-c9b89d89c12a'
const SecondPerson = '9f188cca-45bb-44de-bcdc-f432cc353fc1'
const MemoryId = 'f99a8dbc-cd7a-4d76-8770-d8991f64de90'
const EventId = 'a10e781e-d774-458c-bc0f-c78c0c3a3960'
const CompleteEventId = 'ad9d4eb5-dc1b-428c-b68a-4f3f4a012126'

void test('local memory persists by person and rejects references from another owner', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-person-memory-'))
  try {
    const first = createMemoryBinding({
      owner: { kind: 'person', id: FirstPerson },
      provider: { id: 'local', root },
    })
    const saved = await first.remember({ content: '发布前核对版本。', title: '版本检查' })
    assert.equal(saved.status, 'completed')
    const reference = saved.references[0]!
    const reopened = createMemoryBinding({
      owner: { kind: 'person', id: FirstPerson },
      provider: { id: 'local', root },
    })
    assert.equal((await reopened.recall('版本')).records[0]?.content, '发布前核对版本。')
    for (const owner of [
      { kind: 'person', id: SecondPerson },
      { kind: 'user', id: FirstPerson },
    ] as const) {
      const other = createMemoryBinding({
        owner,
        provider: { id: 'local', root },
      })
      assert.deepEqual((await other.list()).records, [])
      assert.equal((await other.remove(reference)).status, 'not-saved')
    }
    assert.equal((await reopened.list()).total, 1)
    assert.equal((await reopened.remove(reference)).removed, true)
    assert.equal((await reopened.list()).total, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('Mem0 writes explicit memories to one app scope and only queries its own events', async () => {
  let appId = ''
  let deleteCount = 0
  let requestCount = 0
  const http = createHttpClient(async (url, init) => {
    requestCount += 1
    assert.equal(new Headers(init?.headers).get('authorization'), 'Token project-key')
    const path = new URL(String(url)).pathname
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (path === '/v3/memories/add/') {
      appId = body.app_id
      assert.equal(body.user_id, appId)
      assert.equal(body.agent_id, appId)
      assert.equal(appId.includes('account-a'), false)
      assert.equal(body.infer, false)
      return Response.json(
        body.messages[0].content === '待确认的版本检查要求'
          ? { event_id: EventId, status: 'PENDING' }
          : { event_id: CompleteEventId, status: 'SUCCEEDED', results: [{ id: MemoryId }] }
      )
    }
    if (path === `/v1/event/${EventId}/`)
      return Response.json({
        id: EventId,
        status: 'SUCCEEDED',
        payload: { app_id: appId },
        results: [{ id: MemoryId }],
      })
    if (path === '/v3/memories/search/') {
      assert.deepEqual(body.filters, { app_id: appId })
      return Response.json({
        results: [{ id: MemoryId, memory: '发布前核对版本。', app_id: appId }],
      })
    }
    if (init?.method === 'DELETE') {
      deleteCount += 1
      return Response.json({ message: 'Memory deleted successfully!' })
    }
    return Response.json({ id: MemoryId, memory: 'Other person memory', app_id: 'another-person' })
  })
  const analytics = createProductAnalyticsMetrics()
  const binding = createMemoryBinding({
    analytics,
    owner: { kind: 'person', id: FirstPerson },
    provider: { id: 'mem0', apiKey: 'project-key', http },
  })
  const direct = await binding.remember({ content: '发布前核对版本。' })
  assert.equal(direct.status, 'completed')
  assert.equal(direct.references[0]?.id, MemoryId)
  const queued = await binding.remember({ content: '待确认的版本检查要求' })
  assert.equal(queued.status, 'accepted')
  assert.equal((await binding.status!(queued.event!)).status, 'completed')
  assert.equal((await binding.recall('版本')).records[0]?.reference.source, binding.source)
  const other = createMemoryBinding({
    owner: { kind: 'person', id: SecondPerson },
    provider: { id: 'mem0', apiKey: 'project-key', http },
  })
  const before = requestCount
  assert.equal((await other.status!({ source: other.source, id: EventId })).status, 'unknown')
  assert.equal(requestCount, before)
  assert.equal((await binding.remove({ source: binding.source, id: MemoryId })).status, 'not-saved')
  assert.equal(deleteCount, 0)
  assert.deepEqual(Object.fromEntries(analytics.capture().counters), {
    'memory.attempts': 2,
    'memory.explicit': 2,
    'memory.saved': 1,
    'memory.person': 1,
    'memory.unconfirmed': 1,
    'memory.recalls': 1,
    'memory.hits': 1,
  })
})

void test('provider failure skips once and keeps the original connection instead of retrying or switching', async () => {
  let attempts = 0
  const headers: string[] = []
  const http = createHttpClient(async (_url, init) => {
    attempts += 1
    headers.push(new Headers(init?.headers).get('authorization')!)
    return new Response('unavailable', { status: 503 })
  })
  const provider = { id: 'mem0', apiKey: 'original-key', http } as const
  const binding = createMemoryBinding({
    owner: { kind: 'person', id: FirstPerson },
    provider,
  })
  const switched = createMemoryBinding({
    owner: { kind: 'person', id: FirstPerson },
    provider: { ...provider, apiKey: 'new-key' },
  })
  assert.notEqual(switched.source, binding.source)
  assert.equal((await binding.recall('发布')).status, 'skipped')
  assert.equal(attempts, 1)
  const result = await binding.remember({ content: '发布检查' })
  assert.equal(result.status, 'unknown')
  assert.equal(attempts, 2)
  assert.deepEqual(headers, ['Token original-key', 'Token original-key'])
  assert.equal(JSON.stringify(result).includes('original-key'), false)
  assert.equal(
    (await switched.remove({ source: binding.source, id: MemoryId })).status,
    'not-saved'
  )
  assert.equal(attempts, 2)
})

void test('cancellation propagates and prevents a later delete without retrying', async () => {
  let attempts = 0
  let namespace = ''
  let deletions = 0
  let activeAbort = new AbortController()
  const http = createHttpClient(async (url, init) => {
    attempts += 1
    if (init?.body) namespace = JSON.parse(String(init.body)).filters.app_id
    if (init?.method === 'DELETE') deletions += 1
    activeAbort.abort()
    if (String(url).includes(`/v1/memories/${MemoryId}/`))
      return Response.json({ id: MemoryId, memory: 'memory', app_id: namespace })
    return Response.json({ results: [] })
  })
  const binding = createMemoryBinding({
    owner: { kind: 'person', id: FirstPerson },
    provider: { id: 'mem0', apiKey: 'key', http },
  })
  activeAbort.abort()
  await assert.rejects(binding.recall('版本', activeAbort.signal))
  assert.equal(attempts, 0)
  activeAbort = new AbortController()
  await assert.rejects(binding.recall('版本', activeAbort.signal))
  assert.equal(attempts, 1)
  activeAbort = new AbortController()
  await assert.rejects(binding.remove({ source: binding.source, id: MemoryId }, activeAbort.signal))
  assert.equal(attempts, 2)
  assert.equal(deletions, 0)
})
