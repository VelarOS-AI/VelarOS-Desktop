import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import type { ActTracePage, ActTraceQuery } from '@velaros-ai/velaros'

import {
  ConversationRunChangesLimits as Limits,
  isConversationRunChangesProjection,
} from '@shared/conversation/ConversationRunChanges'
import { createConversationRunChanges } from '@main/application/runtime/ConversationRunChanges'

const Root = resolve('project')
const Second = join(Root, 'second')

const diff = '--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-before\n+after'

void test('父目录绑定时收集子仓库补丁，沿用绑定别名且不混入同前缀目录与历史重试', async () => {
  let records = [invocation('old', { root: Second })]
  const track = createConversationRunChanges().begin('s', Root, '/registered')
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [
    invocation('retry', { root: Second, transactionId: 'old' }),
    invocation('outside', { root: `${Root}-other` }),
    invocation('escape', { root: Second, changedFiles: ['../bad.ts'] }),
    invocation('new', { root: Second, fileStats: { 'a.ts': { additions: 4, deletions: 2 } } }),
    invocation('duplicate', { root: Second, transactionId: 'new' }),
  ]
  await track.capture()
  const result = await track.finish('run', true)
  assert.ok(result)
  assert.equal(isConversationRunChangesProjection(JSON.parse(JSON.stringify(result))), true)
  const files = result.projects.flatMap((project) => project.files)
  assert.equal(files.length, 1)
  const [file] = files
  assert.equal(file.root, '/registered')
  assert.equal(file.path, 'second/a.ts')
  assert.equal(file.additions, 4)
  assert.equal(file.deletions, 2)
  assert.equal(file.patches.length, 1)
  assert.match(file.patches[0], /\+\+\+ b\/second\/a\.ts/)
  assert.match(file.patches[0], /\+after/)
})

void test('嵌套绑定选择最深绑定，子目录和直接提交的同一文件合并统计', async () => {
  const track = createConversationRunChanges().beginMany('s', [
    { root: Second, rootPath: '/nested' },
    { root: Root, rootPath: '/outer' },
  ])
  let records: Invocation[] = []
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [
    invocation('sub', { root: join(Second, 'src') }),
    invocation('direct', {
      root: Second,
      changedFiles: ['src/a.ts'],
      diff: diff.replaceAll('a.ts', 'src/a.ts'),
    }),
    invocation('other', { root: join(Root, 'other') }),
  ]
  await track.capture()
  const result = await track.finish('run', true)
  assert.deepEqual(
    result?.projects.flatMap((project) =>
      project.files.map((file) => [file.root, file.path, file.additions, file.patches.length])
    ),
    [
      ['/nested', 'src/a.ts', 2, 2],
      ['/outer', 'other/a.ts', 1, 1],
    ]
  )
})

void test('同一真实项目的绑定别名共用一份提交分组', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().beginMany('s', [
    { root: Root, rootPath: Root },
    { root: Root, rootPath: `${Root}/` },
  ])
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [invocation('alias')]
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.projects.length, 1)
  assert.equal(result?.projects[0]?.files.length, 1)
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('file limits count omitted root and path identities once, including assets', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().beginMany('s', [
    { root: Root, rootPath: Root },
    { root: Second, rootPath: Second },
  ])
  await track.ready(new AbortController().signal, async () => page('s', records))
  const paths = Array.from({ length: Limits.files + 2 }, (_, index) => `file-${index}.ts`)
  records = [
    invocation('many', { changedFiles: paths, diff: '' }),
    invocation('repeat', {
      changedFiles: [...paths.slice(Limits.files), 'image.svg', 'bun.lock'],
      diff: '',
    }),
    invocation('other-root', { root: Second, changedFiles: [paths[Limits.files]!], diff: '' }),
  ]
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.projects.flatMap((project) => project.files).length, Limits.files)
  assert.equal(
    result?.projects.reduce((sum, project) => sum + project.omittedFiles, 0),
    5
  )
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('the patch-file budget applies across the whole run while retaining every file count', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  const paths = Array.from({ length: Limits.patchFiles + 1 }, (_, index) => `file-${index}.ts`)
  records = [
    invocation('many-patches', {
      changedFiles: paths,
      diff: paths.map((path) => diff.replaceAll('a.ts', path)).join('\n'),
    }),
  ]
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.projects.flatMap((project) => project.files).length, paths.length)
  assert.equal(
    result?.projects.flatMap((project) => project.files).filter((file) => file.patches.length)
      .length,
    Limits.patchFiles
  )
  assert.equal(result?.projects.flatMap((project) => project.files).at(-1)?.patchOmitted, true)
  assert.equal(result?.projects.flatMap((project) => project.files).at(-1)?.additions, 1)
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('cumulative per-file line limits remove earlier previews while retaining measured counts', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [
    invocation('boundary', {
      fileStats: { 'a.ts': { additions: Limits.patchLinesPerFile, deletions: 0 } },
    }),
  ]
  await track.capture()
  assert.equal(
    (await track.finish('run', true))?.projects.flatMap((project) => project.files)[0]?.patches
      .length,
    1
  )
  records.push(invocation('over', { fileStats: { 'a.ts': { additions: 1, deletions: 0 } } }))
  await track.capture()
  const result = await track.finish('run', true)
  assert.deepEqual(result?.projects.flatMap((project) => project.files)[0]?.patches, [])
  assert.equal(
    result?.projects.flatMap((project) => project.files)[0]?.additions,
    Limits.patchLinesPerFile + 1
  )
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.patchOmitted, true)
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('per-file character budgets include all retained patches', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  const patch = diff.replace('+after', `+${'x'.repeat(Math.ceil(Limits.patchCharsPerFile / 2))}`)
  records = [invocation('first', { diff: patch }), invocation('second', { diff: patch })]
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.patches.length, 1)
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.additions, 2)
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.patchOmitted, true)
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('multiple operations on one file do not use omitted previews to infer its status', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [invocation('add', { diff: '' }), invocation('delete', { diff: '' })].map(
    (record, index) => {
      const body = JSON.parse(record.body!)
      if (index === 0) body.receipt.value.oldRevisions = {}
      else body.receipt.value.newRevisions['a.ts'] = 'deleted'
      const serialized = JSON.stringify(body)
      return { ...record, body: serialized, chars: serialized.length }
    }
  )
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.status, 'modified')
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.patchOmitted, true)
})

void test('truncated multi-file patches retain complete per-file counts from the transaction fact', async () => {
  let active = false
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () =>
    page(
      's',
      active
        ? [
            invocation('large', {
              operation: 'commit',
              changedFiles: ['a.ts', 'new.ts'],
              diffTruncated: true,
              fileStats: {
                'a.ts': { additions: 8, deletions: 3 },
                'new.ts': { additions: 60, deletions: 0 },
              },
            }),
          ]
        : []
    )
  )
  active = true
  await track.capture()
  const result = await track.finish('run', true)
  assert.deepEqual(
    result?.projects
      .flatMap((project) => project.files)
      .map((file) => ({
        path: file.path,
        additions: file.additions,
        deletions: file.deletions,
        statsOmitted: file.statsOmitted,
      })),
    [
      { path: 'a.ts', additions: 8, deletions: 3, statsOmitted: false },
      { path: 'new.ts', additions: 60, deletions: 0, statsOmitted: false },
    ]
  )
  assert.ok(result?.projects.flatMap((project) => project.files).every((file) => file.patchOmitted))
})

void test('legacy truncated receipts mark unknown counts instead of presenting zero as measured', async () => {
  let active = false
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () =>
    page('s', active ? [invocation('large', { diffTruncated: true })] : [])
  )
  active = true
  await track.capture()
  assert.equal(
    (await track.finish('run', true))?.projects.flatMap((project) => project.files)[0]
      ?.statsOmitted,
    true
  )
})
type Invocation = ActTracePage['turns'][number]['invocations'][number]
function invocation(
  id: string,
  options: {
    sessionId?: string
    root?: string
    lifecycle?: string
    diff?: string
    effect?: string
    operation?: string
    moduleId?: string
    transactionId?: string
    changedFiles?: string[]
    fileStats?: Record<string, { additions: number; deletions: number }>
    diffTruncated?: boolean
  } = {}
): Invocation {
  const prepared = {
    id,
    sessionId: options.sessionId ?? 's',
    executionId: `e-${id}`,
    binding: { moduleId: options.moduleId ?? 'velaros:project' },
    operation: options.operation ?? 'commit',
  }
  const receipt = {
    effect: options.effect ?? 'committed',
    outcome: 'succeeded',
    diagnostic: {
      code: 'PROJECT_TRANSACTION_COMMITTED',
      message: JSON.stringify({
        root: options.root ?? Root,
        transactionId: options.transactionId ?? id,
        lifecycle: options.lifecycle ?? 'applied',
        changedFiles: options.changedFiles ?? ['a.ts'],
        fileStats: options.fileStats,
        omittedFiles: 0,
      }),
    },
    value: {
      diff: options.diff ?? diff,
      diffTruncated: options.diffTruncated,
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
      programs: {
        initial: 0,
        syntaxErrors: 0,
        initialSyntaxErrorRate: null,
        automatic: 0,
        retries: 0,
        localRepairSuccessRate: null,
        repairTokens: 0,
        visible: 0,
        failures: 0,
        visibleFailureRate: null,
      },
      modelRequests: { known: 0, unknown: 0, inflight: 0 },
    },
  } as ActTracePage
}

void test('uses full invocation bodies, excludes baseline, foreign roots, shells and duplicate records', async () => {
  let records = [invocation('old')]
  const read = async (query: ActTraceQuery): Promise<ActTracePage> => {
    assert.equal(query.fullContent, true)
    return page('s', records)
  }
  const track = createConversationRunChanges().begin('s', Root, '/registered')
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
  assert.equal(result.projects.flatMap((project) => project.files).length, 1)
  assert.equal(result.projects.flatMap((project) => project.files)[0].root, '/registered')
  assert.equal(result.projects.flatMap((project) => project.files)[0].patches.length, 1)
  assert.equal(result.projects.flatMap((project) => project.files)[0].additions, 1)
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('only applied commits contribute to the run report', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [
    invocation('edit', { operation: 'edit' }),
    invocation('patch', { operation: 'patch' }),
    invocation('undo', { operation: 'undo', lifecycle: 'rolled_back' }),
    invocation('rolled-back', { lifecycle: 'rolled_back' }),
  ]
  await track.capture()
  assert.equal(await track.finish('run', true), null)

  records.push(
    invocation('first'),
    invocation('second', { diff: diff.replace('+after', '+final') })
  )
  await track.capture()
  const file = (await track.finish('run', true))?.projects[0]?.files[0]
  assert.equal(file?.patches.length, 2)
  assert.match(file!.patches[0]!, /\+after/u)
  assert.match(file!.patches[1]!, /\+final/u)
  assert.equal(file?.additions, 2)
  assert.equal(file?.deletions, 2)
})

void test('counts a commit once across retries, including a prior run', async () => {
  let records = [invocation('previous', { operation: 'commit', transactionId: 'old' })]
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [
    ...records,
    invocation('old-retry', { operation: 'commit', transactionId: 'old' }),
    invocation('fresh', { operation: 'commit', transactionId: 'new' }),
    invocation('retry', { operation: 'commit', transactionId: 'new' }),
    invocation('undo', { operation: 'undo', lifecycle: 'rolled_back', transactionId: 'new' }),
  ]
  await track.capture()
  const file = (await track.finish('run', true))?.projects.flatMap((project) => project.files)[0]
  assert.equal(file?.patches.length, 1)
  assert.match(file!.patches[0]!, /\+after/u)
})

void test('truncated commit bodies retain only the separate host transaction fact', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  const truncated = { ...invocation('large'), truncated: true, body: 'incomplete json' }
  records = [
    {
      ...truncated,
      summary: {
        ...truncated.summary,
        moduleId: 'velaros:project',
        operation: 'commit',
        effect: 'committed',
        projectChange: {
          root: Root,
          transactionId: 'tx',
          lifecycle: 'applied',
          changedFiles: ['large.ts'],
          omittedFiles: 0,
          diff: '',
          patchOmitted: true,
        },
      },
    },
  ]
  await track.capture()
  const file = (await track.finish('run', true))?.projects.flatMap((project) => project.files)[0]
  assert.equal(file?.path, 'large.ts')
  assert.equal(file.patchOmitted, true)
  assert.deepEqual(file.patches, [])
})

void test('a complete receipt restores paths omitted from the diagnostic without parsing partial hunks', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  const item = invocation('large', { operation: 'commit' })
  const record = JSON.parse(item.body!)
  const fact = JSON.parse(record.receipt.diagnostic.message)
  record.receipt.diagnostic.message = JSON.stringify({ ...fact, omittedFiles: 1 })
  Object.assign(record.receipt.value, { changedFiles: ['a.ts', 'b.ts'], diffTruncated: true })
  records = [{ ...item, body: JSON.stringify(record) }]
  await track.capture()
  const result = await track.finish('run', true)
  assert.deepEqual(
    result?.projects
      .flatMap((project) => project.files)
      .map((file) => [file.path, file.patchOmitted, file.patches]),
    [
      ['a.ts', true, []],
      ['b.ts', true, []],
    ]
  )
})

void test('includes owned child invocations and keeps same paths in bound roots distinct', async () => {
  let active = false
  const branches: ActTracePage['branches'] = [
    {
      rootTaskId: 'fixture-root-task',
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
    { root: Root, rootPath: Root },
    { root: Second, rootPath: Second },
  ])
  await track.ready(new AbortController().signal, async ({ sessionId }) =>
    page(
      sessionId!,
      active
        ? [invocation(sessionId!, { sessionId, root: sessionId === 's' ? Root : Second })]
        : [],
      active ? branches : []
    )
  )
  active = true
  await track.capture()
  assert.deepEqual(
    (await track.finish('run', true))?.projects
      .flatMap((project) => project.files)
      .map((file) => file.root),
    [Root, Second]
  )
})

void test('summary-only receipts retain file identity, and truncated bodies are never parsed', async () => {
  let records: Invocation[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', records))
  records = [invocation('summary', { diff: '' }), { ...invocation('truncated'), truncated: true }]
  await track.capture()
  const result = await track.finish('run', true)
  assert.equal(result?.projects.flatMap((project) => project.files).length, 1)
  assert.deepEqual(result?.projects.flatMap((project) => project.files)[0].patches, [])
  assert.equal(result?.projects[0]?.error, null)
  assert.equal(
    result?.projects.reduce((sum, project) => sum + project.omittedFiles, 0),
    0
  )
})

void test('does not share baseline across sessions or emit without collection', async () => {
  const track = createConversationRunChanges().begin('other', Root, Root)
  await track.ready(new AbortController().signal, async () => page('s', [invocation('wrong')]))
  await track.capture()
  assert.match((await track.finish('run', true))!.projects[0]!.error!, /baseline/u)
  assert.equal(await track.finish(null, true), null)
  assert.equal(await track.finish('run', false), null)
})

void test('paginates activity independently and keeps only complete patches within budget', async () => {
  let active = false
  const seen: Array<number | undefined> = []
  const large = `--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-before\n+${'x'.repeat(270000)}`
  const track = createConversationRunChanges().begin('s', Root, Root)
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
  assert.equal(result?.projects.flatMap((project) => project.files)[0].patches.length, 1)
  assert.equal(result?.projects.flatMap((project) => project.files)[0].additions, 2)
  assert.equal(result?.projects.flatMap((project) => project.files)[0].patchOmitted, true)
  assert.equal(isConversationRunChangesProjection(result), true)
})

void test('final collection reads only the trace tail and new commits', async () => {
  let active = false
  const queries: ActTraceQuery[] = []
  const old = invocation('old', { transactionId: 'old-tx' })
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async (query) => {
    queries.push(query)
    const result = page(
      's',
      active ? [invocation('old-retry', { transactionId: 'old-tx' }), invocation('new')] : [old]
    )
    return {
      ...result,
      turns: active
        ? []
        : [
            {
              request: { sequence: 101 },
              invocations: [old],
            } as unknown as ActTracePage['turns'][number],
          ],
      sessionActivity: {
        ...result.sessionActivity,
        entries: result.sessionActivity.entries.map((entry) => ({
          ...entry,
          startedSequence: active ? 202 : 201,
        })),
      },
    }
  })
  active = true
  await track.capture()
  assert.equal(queries[1]!.after, 100, '不从头重建历史请求正文')
  assert.equal(queries[1]!.activityAfter, 200, '只重读基线尾活动，保留迟到回执')
  const result = await track.finish('run', true)
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.patches.length, 1)
  assert.match(result!.projects.flatMap((project) => project.files)[0]!.patches![0]!, /\+after/u)
})

void test('cancellation during final collection stops before reading further history pages', async () => {
  const controller = new AbortController()
  let active = false
  let reads = 0
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(controller.signal, async () => {
    const result = page('s', [])
    if (!active) return result
    reads++
    controller.abort()
    return { ...result, sessionActivity: { ...result.sessionActivity, nextAfter: 10 } }
  })
  active = true
  await assert.rejects(track.capture(controller.signal), { name: 'AbortError' })
  assert.equal(reads, 1)
  assert.equal(await track.finish('run', false), null)
})

void test('independent activity pagination never reconstructs already exhausted model pages', async () => {
  const queries: ActTraceQuery[] = []
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async (query) => {
    queries.push(query)
    const result = page('s', [])
    return {
      ...result,
      sessionActivity: { ...result.sessionActivity, nextAfter: query.activityAfter ? null : 10 },
    }
  })
  assert.equal(queries.length, 2)
  assert.equal(queries[1]!.after, Number.MAX_SAFE_INTEGER)
  assert.equal(queries[1]!.activityAfter, 10)
})

void test('late collection excludes a newer run and its activity even when they share the session', async () => {
  let active = false
  const track = createConversationRunChanges().begin('s', Root, Root)
  await track.ready(new AbortController().signal, async () => {
    if (!active) return page('s', [])
    const result = page('s', [invocation('newer')])
    return {
      ...result,
      turns: [
        {
          turnId: 'old',
          request: { sequence: 1 },
          invocations: [invocation('old')],
          executions: [],
          agents: [],
        },
        {
          turnId: 'new',
          request: { sequence: 2 },
          invocations: [invocation('newer')],
          executions: [],
          agents: [],
        },
      ] as unknown as ActTracePage['turns'],
    }
  })
  active = true
  await track.capture(undefined, { turnIds: ['old'] })
  const result = await track.finish('old-run', true)
  assert.equal(result?.projects.flatMap((project) => project.files)[0]?.patches.length, 1)
})
