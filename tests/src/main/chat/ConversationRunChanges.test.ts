import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActTracePage, ActTraceQuery } from '@velaros-ai/velaros'

import { isConversationRunChangesProjection } from '@shared/conversation/ConversationRunChanges'
import { createConversationRunChanges } from '@main/application/runtime/ConversationRunChanges'

const diff = '--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-before\n+after'
type Invocation = ActTracePage['turns'][number]['invocations'][number]
function invocation(
  id: string,
  options: {
    sessionId?: string
    root?: string
    lifecycle?: string
    diff?: string
    effect?: string
    moduleId?: string
    transactionId?: string
  } = {}
): Invocation {
  const prepared = {
    id,
    sessionId: options.sessionId ?? 's',
    executionId: `e-${id}`,
    binding: { moduleId: options.moduleId ?? 'velaros:project' },
    operation: options.lifecycle === 'rolled_back' ? 'undo' : 'edit',
  }
  const receipt = {
    effect: options.effect ?? 'committed',
    outcome: 'succeeded',
    diagnostic: {
      code: 'PROJECT_TRANSACTION_COMMITTED',
      message: JSON.stringify({
        root: options.root ?? '/real',
        transactionId: options.transactionId ?? id,
        lifecycle: options.lifecycle ?? 'applied',
        changedFiles: ['a.ts'],
        omittedFiles: 0,
      }),
    },
    value: {
      diff: options.diff ?? diff,
      oldRevisions: { 'a.ts': 'old' },
      newRevisions: { 'a.ts': 'new' },
    },
  }
  const body = JSON.stringify({ prepared, receipt })
  return {
    id,
    executionId: prepared.executionId,
    body,
    chars: body.length,
    truncated: false,
    summary: {
      moduleId: 'incorrect-summary',
      operation: 'edit',
      status: 'succeeded',
      effect: 'none',
      input: '',
      output: '',
      inputTruncated: true,
      outputTruncated: true,
    },
  }
}
function page(
  sessionId: string,
  records: Invocation[],
  branches: ActTracePage['branches'] = []
): ActTracePage {
  return {
    rootSessionId: 's',
    sessionId,
    branches,
    turns: [],
    nextAfter: null,
    snapshotVersion: 1,
    sessionActivity: {
      scope: 'session',
      sessionId,
      nextAfter: null,
      snapshotVersion: 1,
      entries: records.map((item) => ({
        executionId: item.executionId,
        taskId: 'task',
        mode: 'execute',
        kind: 'script-execution',
        startedSequence: 1,
        startRef: { sessionId, id: item.id },
        resultRef: null,
        records: [],
        invocations: [item],
        gaps: [],
      })),
    },
    accounting: {
      modelRequests: { known: 0, unknown: 0, inflight: 0 },
      verificationScope: 'session',
      verificationCost: { coverage: 'complete', charges: [], totals: [], conflictingChargeIds: [] },
    },
  } as ActTracePage
}

void test('uses full invocation bodies, excludes baseline, foreign roots, shells and duplicate records', async () => {
  let records = [invocation('old')]
  const read = async (query: ActTraceQuery): Promise<ActTracePage> => {
    assert.equal(query.fullContent, true)
    return page('s', records)
  }
  const track = createConversationRunChanges().begin('s', '/real', '/registered')
  await track.ready(new AbortController().signal, read)
  const fresh = invocation('new')
  records = [
    ...records,
    fresh,
    fresh,
    invocation('foreign', { root: '/other' }),
    invocation('shell', { moduleId: 'velaros:console' }),
    invocation('failed', { effect: 'none' }),
  ]
  await track.capture()
  const result = await track.finish('run', true)
  assert.ok(result)
  assert.equal(result.source, 'controlled')
  assert.equal(result.files.length, 1)
  assert.equal(result.files[0].root, '/registered')
  assert.equal(result.files[0].patch, '')
  assert.equal(result.files[0].patches?.length, 1)
  assert.equal(result.files[0].additions, 1)
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('keeps repeated writes and undo as independent patches without fabricating net changes', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', '/real', '/real')
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [
    invocation('edit', { transactionId: 'tx' }),
    invocation('undo', { transactionId: 'tx', lifecycle: 'rolled_back', diff: '' }),
  ]
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.files[0].patches?.length, 2)
  assert.match(result!.files[0].patches![1], /\+before/u)
  assert.match(result!.files[0].patches![1], /-after/u)
  assert.equal(result?.files[0].additions, 2)
  assert.equal(result?.files[0].deletions, 2)
})

void test('includes owned child invocations and keeps same paths in bound roots distinct', async () => {
  let active = false
  const branches: ActTracePage['branches'] = [
    {
      sessionId: 'child',
      rootSessionId: 's',
      parentSessionId: 's',
      kind: 'agent',
      depth: 1,
      activationId: 'a',
      deadline: 1,
      status: 'closed',
    },
  ]
  const track = createConversationRunChanges().beginMany('s', [
    { root: '/real', rootPath: '/real' },
    { root: '/second', rootPath: '/second' },
  ])
  await track.ready(new AbortController().signal, async ({ sessionId }) =>
    page(
      sessionId!,
      active
        ? [invocation(sessionId!, { sessionId, root: sessionId === 's' ? '/real' : '/second' })]
        : [],
      active ? branches : []
    )
  )
  active = true
  await track.capture()
  assert.deepEqual(
    (await track.finish('run', true))?.files.map((file) => file.root),
    ['/real', '/second']
  )
})

void test('summary-only receipts retain file identity, and truncated bodies are never parsed', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', '/real', '/real')
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [invocation('summary', { diff: '' }), { ...invocation('truncated'), truncated: true }]
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.files.length, 1)
  assert.deepEqual(result?.files[0].patches, [])
  assert.equal(result?.error, null)
  assert.equal(result?.omittedFiles, 0)
})

void test('does not share baseline across sessions or emit without collection', async () => {
  const track = createConversationRunChanges().begin('other', '/real', '/real')
  await track.ready(new AbortController().signal, async () => page('s', [invocation('wrong')]))
  await track.capture()
  assert.equal(await track.finish('run', true), null)
  assert.equal(await track.finish(null, true), null)
  assert.equal(await track.finish('run', false), null)
})

void test('paginates activity independently and keeps only complete patches within budget', async () => {
  let active = false
  const seen: Array<number | undefined> = []
  const large = `--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-before\n+${'x'.repeat(270000)}`
  const track = createConversationRunChanges().begin('s', '/real', '/real')
  await track.ready(new AbortController().signal, async (query) => {
    if (!active) return page('s', [])
    seen.push(query.activityAfter)
    const result = page('s', [
      invocation(query.activityAfter ? 'second' : 'first', {
        diff: query.activityAfter ? large : diff,
      }),
    ])
    return {
      ...result,
      sessionActivity: { ...result.sessionActivity, nextAfter: query.activityAfter ? null : 10 },
    }
  })
  active = true
  await track.capture()
  const result = await track.finish('run', true)
  assert.deepEqual(seen, [undefined, 10])
  assert.equal(result?.files[0].patches?.length, 1)
  assert.equal(result?.files[0].additions, 2)
  assert.equal(result?.files[0].patchOmitted, true)
  assert.equal(isConversationRunChangesProjection(result), true)
})
