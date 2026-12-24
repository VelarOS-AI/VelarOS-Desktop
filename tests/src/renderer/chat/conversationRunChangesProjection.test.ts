import { ConversationScriptNotice } from '@velaros-ai/host-runtime/ConversationContracts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ConversationRunChanges,
  ConversationRunChangesNotice,
  type ConversationRunFileChange,
} from '@shared/conversation/ConversationRunChanges'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'
import {
  conversationMessageRunChanges,
  projectProductConversationMessageForUi,
} from '@/runtime/conversation/projectProductConversationForUi'
import {
  buildDeferredFileDiffSummaries,
  buildMessageFileChangeSummaryModel,
} from '@/utils/chat/messageFileChangeSummary.utils'

const Labels = { patchOmitted: 'Too large', patchLoading: 'Loading' }
const edited: ConversationRunFileChange = {
  root: '/project',
  path: 'src/edited.ts',
  status: 'modified',
  additions: 1,
  deletions: 1,
  binary: false,
  patchOmitted: false,
  patches: ['--- a/src/edited.ts\n+++ b/src/edited.ts\n@@ -1 +1 @@\n-before\n+after\n'],
  statsOmitted: false,
}
const changes: ConversationRunChanges = {
  capturedAt: 100,
  projects: [
    {
      root: '/project',
      files: [edited],
      omittedFiles: 0,
      error: null,
    },
  ],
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
    source: 'code',
    sourceTruncated: false,
    calls: [],
    error: null,
    durationMs: 5,
  },
}
const notice = (payload: unknown) => ({
  type: 'notice' as const,
  kind: ConversationRunChangesNotice,
  payload,
})

void test('提交补丁投递至原运行，重放不重复写入', () => {
  const started = applyNoticeToSession(createSession({ id: 's' }), scriptNotice)
  const updated = applyNoticeToSession(started, notice({ ...changes, runId: 'run-1' }))
  const product = updated.messages.find((item) => item.id === 'conversation:run:run-1')!
  assert.deepEqual(product.runChanges, changes)
  assert.equal(applyNoticeToSession(updated, notice({ ...changes, runId: 'run-1' })), updated)
  assert.equal(applyNoticeToSession(started, notice({ ...changes, runId: 'other' })), started)
  const restored = conversationMessageRunChanges(
    projectProductConversationMessageForUi(JSON.parse(JSON.stringify(product)))
  )!
  const model = buildMessageFileChangeSummaryModel(restored.projects[0]!, Labels)
  assert.equal(model.totalAdded, 1)
  assert.equal(model.entries[0]?.rootPath, '/project')
  assert.deepEqual(
    model.entries[0]?.diffSummaries[0]?.rows.map((row) => row.text),
    ['before', 'after']
  )
  for (const invalid of [
    { ...changes, projects: 'bad' },
    { root: '/project', capturedAt: 100, files: [edited] },
    // 补丁既内联又给了盘上引用：两种来源并存不认。
    {
      ...changes,
      projects: [{ ...changes.projects[0]!, files: [{ ...edited, patchRef: 'session-1/run-1' }] }],
    },
  ])
    assert.equal(applyNoticeToSession(started, notice({ ...invalid, runId: 'run-1' })), started)
})

void test('多个项目相同路径独立路由，资产与锁文件保留可见身份', () => {
  const groups = ['/a', '/b'].map((root) => ({
    ...changes.projects[0]!,
    root,
    files: [
      { ...edited, root },
      {
        ...edited,
        root,
        path: 'logo.png',
        binary: true,
        patches: [],
        patchOmitted: true,
        statsOmitted: true,
      },
      { ...edited, root, path: 'bun.lock' },
    ],
  }))
  const entries = groups.flatMap(
    (project) => buildMessageFileChangeSummaryModel(project, Labels).entries
  )
  assert.equal(entries.length, 6)
  assert.equal(new Set(entries.map((entry) => entry.key)).size, 6)
  assert.deepEqual(
    entries.map((entry) => entry.rootPath),
    ['/a', '/a', '/a', '/b', '/b', '/b']
  )
})

void test('正文和统计的缺席分别显示', () => {
  const model = buildMessageFileChangeSummaryModel(
    {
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
      omittedFiles: 2,
      error: null,
    },
    Labels
  )
  assert.equal(model.fileCount, 3)
  assert.equal(model.statsOmitted, true)
  assert.equal(model.entries[0]?.addedLabel, '+?')
  assert.equal(model.entries[0]?.diffSummaries[0]?.rows[0]?.text, Labels.patchOmitted)
  assert.deepEqual(buildMessageFileChangeSummaryModel(null, Labels).entries, [])
})

void test('补丁另存到盘上时先给占位，展开再按引用取回', () => {
  const stored: ConversationRunFileChange = { ...edited, patches: [], patchRef: 'session-1/run-1' }
  const model = buildMessageFileChangeSummaryModel(
    { files: [stored], omittedFiles: 0, error: null },
    Labels
  )
  assert.deepEqual(model.deferred, [
    {
      key: JSON.stringify(['/project', 'src/edited.ts']),
      ref: 'session-1/run-1',
      root: '/project',
      path: 'src/edited.ts',
      additions: 1,
      deletions: 1,
      binary: false,
    },
  ])
  assert.equal(model.entries[0]?.diffSummaries[0]?.rows[0]?.text, Labels.patchLoading)
  assert.equal(model.totalAdded, 1)
  const summaries = buildDeferredFileDiffSummaries(model.deferred[0]!, [
    '--- a/src/edited.ts\n+++ b/src/edited.ts\n@@ -1 +1 @@\n-before\n+after\n',
  ])
  assert.deepEqual(
    summaries[0]?.rows.map((row) => row.text),
    ['before', 'after']
  )
})
