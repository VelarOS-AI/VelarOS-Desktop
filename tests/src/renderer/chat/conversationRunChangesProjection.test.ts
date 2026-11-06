import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ConversationRunChanges,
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
import {
  buildMessageFileChangeSummaryModel,
  buildRunChangePreview,
} from '@/utils/chat/messageFileChangeSummary.utils'

const Labels = { patchOmitted: 'Too large' }

void test('missing historical line counts display unknown and retain an omitted-patch explanation', () => {
  const model = buildMessageFileChangeSummaryModel(
    {
      ...changes,
      omittedFiles: 0,
      files: [
        {
          ...edited,
          additions: 0,
          deletions: 0,
          patch: '',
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
          patch: '',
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
  patch: [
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
  patchOmitted: false,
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
      patch: '',
      patchOmitted: false,
    },
    {
      path: 'dist/bundle.js',
      status: 'modified',
      additions: 5000,
      deletions: 10,
      binary: false,
      patch: '',
      patchOmitted: true,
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
    { ...changes, runId: 'run-1', files: [{ ...edited, patch: 'x'.repeat(300 * 1024) }] },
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
  for (const asset of assets) assert.equal(buildRunChangePreview(asset, null), null)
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

void test('review rebuilds both sides: new and deleted files from the patch, edits from the file as it is now', () => {
  const added: ConversationRunFileChange = {
    ...edited,
    path: 'src/new.ts',
    status: 'added',
    additions: 2,
    deletions: 0,
    patch:
      '@@ -0,0 +1,2 @@\n+export const a = 1\n+export const b = 2\n\\ No newline at end of file\n',
  }
  assert.deepEqual(
    [
      buildRunChangePreview(added, null)?.beforeContent,
      buildRunChangePreview(added, null)?.afterContent,
    ],
    ['', 'export const a = 1\nexport const b = 2']
  )
  const deleted: ConversationRunFileChange = {
    ...edited,
    path: 'old.md',
    status: 'deleted',
    additions: 0,
    deletions: 1,
    patch: '@@ -1 +0,0 @@\n-# gone\n',
  }
  assert.equal(buildRunChangePreview(deleted, null)?.beforeContent, '# gone\n')
  assert.equal(buildRunChangePreview(deleted, null)?.deleted, true)

  const current = 'const a = 1\nconst b = 20\nconst c = 3\n'
  const preview = buildRunChangePreview(edited, current)
  assert.equal(preview?.beforeContent, 'const a = 1\nconst b = 2\nconst c = 3\n')
  assert.equal(preview?.afterContent, current)
  // 这之后又被改过、对不上补丁的：不给前后全文，舞台只打开它现在的样子。
  assert.equal(buildRunChangePreview(edited, 'const a = 1\nconst b = 21\nconst c = 3\n'), null)
  assert.equal(buildRunChangePreview(edited, null), null)
  assert.equal(buildRunChangePreview(changes.files[1]!, null), null, 'binary files have no text')
})

void test('reverse application keeps the lines between hunks and handles pure insertions and deletions', () => {
  const before = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`)
  const after = [...before]
  after.splice(1, 0, 'inserted') // 第 1 行之后插入一行
  after.splice(10, 1) // 删掉原来的第 10 行
  const file: ConversationRunFileChange = {
    ...edited,
    additions: 1,
    deletions: 1,
    patch: [
      '@@ -1,4 +1,5 @@',
      ' line 1',
      '+inserted',
      ' line 2',
      ' line 3',
      ' line 4',
      '@@ -7,6 +8,5 @@',
      ' line 7',
      ' line 8',
      ' line 9',
      '-line 10',
      ' line 11',
      ' line 12',
      '',
    ].join('\n'),
  }
  const preview = buildRunChangePreview(file, `${after.join('\n')}\n`)
  assert.equal(preview?.beforeContent, `${before.join('\n')}\n`)

  // CRLF 文件的补丁行带着 \r，与按 \n 切开的文件内容同一口径。
  const crlf: ConversationRunFileChange = {
    ...edited,
    patch: '@@ -1,2 +1,2 @@\n a\r\n-b\r\n+b2\r\n',
  }
  assert.equal(buildRunChangePreview(crlf, 'a\r\nb2\r\n')?.beforeContent, 'a\r\nb\r\n')
})

void test('lockfiles do not enter historical change counts or review previews', () => {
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
  for (const file of locks) assert.equal(buildRunChangePreview(file, 'content'), null)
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
    source: 'controlled',
    omittedFiles: 0,
    files: [{ ...edited, patch: '', patches: [first, second], additions: 2, deletions: 2 }],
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
  for (const patches of [[42], ['x'.repeat(256 * 1024 + 1)], Array(201).fill('x')]) {
    const updated = applyNoticeToSession(
      started,
      changesNotice({
        ...changes,
        source: 'controlled',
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
