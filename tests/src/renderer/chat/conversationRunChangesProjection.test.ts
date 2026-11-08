import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ConversationRunChanges,
  ConversationRunChangesLimits as Limits,
  ConversationRunChangesNotice,
  type ConversationRunFileChange,
} from '@shared/conversation/ConversationRunChanges'
import { ConversationScriptNotice } from '@shared/conversation/ConversationScript'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import {
  conversationMessageRunChanges,
  projectProductConversationMessageForUi,
} from '@/runtime/conversation/projectProductConversationForUi'
import { buildMessageFileChangeSummaryModel } from '@/utils/chat/messageFileChangeSummary.utils'

const Labels = { patchOmitted: 'Too large' }

void test('missing controlled line counts display unknown and retain an omitted-patch explanation', () => {
  const model = buildMessageFileChangeSummaryModel(
    {
      ...changes,
      omittedFiles: 0,
      files: [
        {
          ...edited,
          additions: 0,
          deletions: 0,
          statsOmitted: true,
          patches: [],
          patchOmitted: true,
        },
      ],
    },
    Labels
  )
  assert.equal(model.statsOmitted, true)
  assert.equal(model.entries[0]?.addedLabel, '+?')
  assert.equal(model.entries[0]?.removedLabel, '-?')
  assert.equal(model.entries[0]?.diffSummaries[0]?.rows[0]?.text, Labels.patchOmitted)
})

void test('complete counts remain available when large patch text is omitted', () => {
  const model = buildMessageFileChangeSummaryModel(
    {
      ...changes,
      omittedFiles: 0,
      files: [
        {
          ...edited,
          additions: 61,
          deletions: 7,
          patches: [],
          patchOmitted: true,
          statsOmitted: false,
        },
      ],
    },
    Labels
  )
  assert.equal(model.statsOmitted, false)
  assert.equal(model.totalAdded, 61)
  assert.equal(model.totalRemoved, 7)
  assert.equal(model.entries[0]?.addedLabel, undefined)
})

const edited: ConversationRunFileChange = {
  path: 'src/edited.ts',
  status: 'modified',
  additions: 1,
  deletions: 1,
  binary: false,
  patchOmitted: false,
  patches: [
    [
      'diff --git a/src/edited.ts b/src/edited.ts',
      'index 1111111..2222222 100644',
      '--- a/src/edited.ts',
      '+++ b/src/edited.ts',
      '@@ -1,3 +1,3 @@',
      ' const a = 1',
      '-const b = 2',
      '+const b = 20',
      ' const c = 3',
      '',
    ].join('\n'),
  ],
  root: '/project',
  statsOmitted: false,
}

const changes: ConversationRunChanges = {
  root: '/project',
  capturedAt: 100,
  files: [
    edited,
    {
      path: 'logo.png',
      status: 'added',
      additions: 0,
      deletions: 0,
      binary: true,
      patchOmitted: false,
      patches: [],
      root: '/project',
      statsOmitted: false,
    },
    {
      path: 'dist/bundle.js',
      status: 'modified',
      additions: 5000,
      deletions: 10,
      binary: false,
      patchOmitted: true,
      patches: [],
      root: '/project',
      statsOmitted: false,
    },
  ],
  omittedFiles: 2,
  error: null,
}

const scriptNotice = {
  type: 'notice' as const,
  kind: ConversationScriptNotice,
  payload: {
    id: 'conversation:script:run-1:1',
    runId: 'run-1',
    turnId: 'turn-1',
    kind: 'execute',
    status: 'succeeded',
    source: "import { edit } from 'velaros:project'",
    sourceTruncated: false,
    calls: [],
    error: null,
    durationMs: 5,
  },
}

const changesNotice = (payload: unknown) => ({
  type: 'notice' as const,
  kind: ConversationRunChangesNotice,
  payload,
})

void test('run changes land on the run message once; a replay of the same capture changes nothing', () => {
  const started = applyNoticeToSession(createSession({ id: 's' }), scriptNotice)
  const withChanges = applyNoticeToSession(started, changesNotice({ ...changes, runId: 'run-1' }))
  const message = withChanges.messages.find((item) => item.id === 'conversation:run:run-1')
  assert.deepEqual(message?.runChanges, changes)
  assert.equal('runId' in (message?.runChanges ?? {}), false)
  assert.equal(
    applyNoticeToSession(withChanges, changesNotice({ ...changes, runId: 'run-1' })),
    withChanges
  )
  // 运行消息不在就不记；形状不对、超出上限的载荷不改会话。
  assert.equal(
    applyNoticeToSession(started, changesNotice({ ...changes, runId: 'other' })),
    started
  )
  for (const payload of [
    { ...changes },
    { ...changes, runId: 'run-1', files: [{ ...edited, status: 'renamed' }] },
    { ...changes, runId: 'run-1', files: [{ ...edited, patches: ['x'.repeat(300 * 1024)] }] },
    { ...changes, runId: 'run-1', error: 7 },
  ])
    assert.equal(applyNoticeToSession(started, changesNotice(payload)), started)
})

void test('the change card reads the run changes through the projected message it is given', () => {
  const session = applyNoticeToSession(
    applyNoticeToSession(createSession({ id: 's' }), scriptNotice),
    changesNotice({ ...changes, runId: 'run-1' })
  )
  const product = session.messages.find((item) => item.id === 'conversation:run:run-1')!
  const projected = projectProductConversationMessageForUi(product)
  assert.equal('runChanges' in projected, false, 'run changes stay out of the UI contract')
  assert.equal(conversationMessageRunChanges(projected), product.runChanges)
  // 从盘上读回来的坏记录不画。
  const broken = projectProductConversationMessageForUi({
    ...product,
    runChanges: { ...changes, files: 'oops' } as unknown as ConversationRunChanges,
  })
  assert.equal(conversationMessageRunChanges(broken), null)
})

void test('the card lists reviewable text files only and keeps oversized text counts', () => {
  const model = buildMessageFileChangeSummaryModel(changes, Labels)
  assert.equal(model.fileCount, 4, 'hidden binary files do not count')
  assert.equal(model.omittedFiles, 2)
  assert.equal(model.totalAdded, 5001)
  assert.equal(model.totalRemoved, 11)
  const [editedEntry, oversizedEntry] = model.entries
  assert.equal(editedEntry?.path, 'src/edited.ts')
  assert.equal(editedEntry?.rootPath, '/project', 'the project stage uses the recorded root')
  assert.deepEqual(
    editedEntry?.diffSummaries[0]?.rows.map((row) => [row.kind, row.text]),
    [
      ['context', 'const a = 1'],
      ['remove', 'const b = 2'],
      ['add', 'const b = 20'],
      ['context', 'const c = 3'],
    ]
  )
  assert.equal(oversizedEntry?.diffSummaries[0]?.rows[0]?.text, Labels.patchOmitted)
  assert.equal(oversizedEntry?.added, 5000)
  assert.deepEqual(buildMessageFileChangeSummaryModel(null, Labels).entries, [])
})

void test('historical image and document changes are excluded even when Git marked them as text', () => {
  const assets = [
    'shot.PNG',
    'diagram.svg',
    'report.pdf',
    'slides.pptx',
    'data.xlsx',
    'clip.mp4',
  ].map((path) => ({ ...edited, path }))
  const onlyAssets = { ...changes, files: assets, omittedFiles: 0 }
  const hidden = buildMessageFileChangeSummaryModel(onlyAssets, Labels)
  assert.deepEqual(hidden.entries, [])
  assert.equal(hidden.fileCount, 0)
  assert.equal(hidden.totalAdded, 0)
  const mixed = buildMessageFileChangeSummaryModel(
    {
      ...onlyAssets,
      files: [
        assets[0]!,
        edited,
        assets[1]!,
        { ...edited, path: 'README.md' },
        { ...edited, path: 'Dockerfile' },
      ],
    },
    Labels
  )
  assert.deepEqual(
    mixed.entries.map((entry) => entry.path),
    ['src/edited.ts', 'README.md', 'Dockerfile']
  )
  assert.equal(mixed.fileCount, 3)
  assert.equal(mixed.totalAdded, 3)
})

void test('lockfiles do not enter historical change counts', () => {
  const locks = [
    'bun.lock',
    'bun.lockb',
    'nested/yarn.lock',
    'Cargo.lock',
    'poetry.lock',
    'package-lock.json',
    'npm-shrinkwrap.json',
    'nested/pnpm-lock.yaml',
    'nested\\BUN.LOCK',
  ].map((path) => ({ ...edited, path, additions: 3000, deletions: 16000 }))
  const model = buildMessageFileChangeSummaryModel(
    {
      ...changes,
      files: [
        ...locks,
        edited,
        { ...edited, path: 'package.json' },
        { ...edited, path: 'src/lock.ts' },
      ],
      omittedFiles: 0,
    },
    Labels
  )
  assert.deepEqual(
    model.entries.map((entry) => entry.path),
    ['src/edited.ts', 'package.json', 'src/lock.ts']
  )
  assert.equal(model.fileCount, 3)
  assert.equal(model.totalAdded, 3)
  assert.equal(model.totalRemoved, 3)
  assert.equal(
    buildMessageFileChangeSummaryModel({ ...changes, files: locks, omittedFiles: 0 }, Labels)
      .fileCount,
    0
  )
})

void test('multi-project changes survive notice projection and route identical paths to their own roots', () => {
  const multi = {
    ...changes,
    files: [
      { ...edited, root: '/a' },
      { ...edited, root: '/b' },
    ],
  }
  const started = applyNoticeToSession(createSession({ id: 's' }), scriptNotice)
  const updated = applyNoticeToSession(started, changesNotice({ ...multi, runId: 'run-1' }))
  const saved = updated.messages.find((item) => item.id === 'conversation:run:run-1')!
  assert.deepEqual(saved.runChanges, multi)
  const restored = JSON.parse(JSON.stringify(saved))
  const projected = conversationMessageRunChanges(projectProductConversationMessageForUi(restored))
  const model = buildMessageFileChangeSummaryModel(projected, Labels)
  assert.deepEqual(
    model.entries.map((entry) => entry.rootPath),
    ['/a', '/b']
  )
  assert.equal(new Set(model.entries.map((entry) => entry.key)).size, 2)
  assert.equal(buildMessageFileChangeSummaryModel(changes, Labels).entries[0]?.rootPath, '/project')
})

void test('controlled changes persist independent patches without inventing a cross-session net diff', () => {
  const first = '@@ -1 +1 @@\n-own before\n+own after\n'
  const second = '@@ -8 +8 @@\n-later before\n+later after\n'
  const controlled: ConversationRunChanges = {
    ...changes,
    omittedFiles: 0,
    files: [{ ...edited, patches: [first, second], additions: 2, deletions: 2 }],
  }
  const started = applyNoticeToSession(createSession({ id: 's' }), scriptNotice)
  const updated = applyNoticeToSession(started, changesNotice({ ...controlled, runId: 'run-1' }))
  const saved = updated.messages.find((item) => item.id === 'conversation:run:run-1')!
  const restored = JSON.parse(JSON.stringify(saved))
  const projected = conversationMessageRunChanges(projectProductConversationMessageForUi(restored))
  assert.deepEqual(projected, controlled)
  const model = buildMessageFileChangeSummaryModel(projected, Labels)
  assert.equal(model.entries.length, 1)
  assert.equal(model.entries[0]?.diffSummaries?.length, 2)
  assert.equal(model.totalAdded, 2)
  const rows = model.entries[0]!.diffSummaries!.map((summary) =>
    summary.rows.map((row) => row.text)
  )
  assert.deepEqual(rows, [
    ['own before', 'own after'],
    ['later before', 'later after'],
  ])
})

void test('malformed controlled patch arrays do not enter saved messages', () => {
  const started = applyNoticeToSession(createSession({ id: 's' }), scriptNotice)
  for (const patches of [
    [42],
    ['x'.repeat(Limits.patchCharsPerFile + 1)],
    Array(2).fill('x'.repeat(Math.floor(Limits.patchCharsPerFile / 2) + 1)),
  ]) {
    const updated = applyNoticeToSession(
      started,
      changesNotice({
        ...changes,
        runId: 'run-1',
        files: [{ ...edited, patches }],
      })
    )
    assert.equal(
      updated.messages.find((item) => item.id === 'conversation:run:run-1')?.runChanges,
      undefined
    )
  }
})

void test('one file may persist more patch segments than the patched-file count limit', () => {
  const count = Limits.patchFiles + 1
  const patches = Array<string>(count).fill('@@ -1 +1 @@\n-before\n+after\n')
  const started = applyNoticeToSession(createSession({ id: 's' }), scriptNotice)
  const updated = applyNoticeToSession(
    started,
    changesNotice({
      ...changes,
      runId: 'run-1',
      files: [{ ...edited, patches, additions: count, deletions: count }],
    })
  )
  assert.deepEqual(
    updated.messages.find((item) => item.id === 'conversation:run:run-1')?.runChanges?.files[0]
      ?.patches,
    patches
  )
})

void test('incomplete file-change records cannot use directory roots or inferred statistics', () => {
  const started = applyNoticeToSession(createSession({ id: 's' }), scriptNotice)
  for (const file of [
    { ...edited, root: undefined },
    { ...edited, statsOmitted: undefined },
    { ...edited, patches: undefined },
  ]) {
    const updated = applyNoticeToSession(
      started,
      changesNotice({ ...changes, runId: 'run-1', files: [file] })
    )
    assert.equal(
      updated.messages.find((item) => item.id === 'conversation:run:run-1')?.runChanges,
      undefined
    )
  }
})
