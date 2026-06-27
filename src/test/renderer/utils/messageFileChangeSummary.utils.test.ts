/**
 * @test-meta
 * title: 文件摘要工具函数
 * summary: 渲染层 · 工具函数工具函数：文件摘要的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  ChatMessage,
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceCheckpointFileDiff,
} from '@velaros/core/types'

import {
  buildInlineWriteFileChangePreview,
  buildMessageFileChangeSummaryModel,
  extractMessageFileChangeDescriptors,
  visitFileChangeIdsInToggleOrder,
} from '../../../renderer/src/utils/chat/messageFileChangeSummary.utils'

function createMessage(blocks: ToolCallBlock[]): ChatMessage {
  return {
    id: 'message-1',
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

function createToolBlock(
  toolName: string,
  result: Record<string, unknown>,
  id = toolName,
  args: Record<string, unknown> = {}
): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args,
    result,
  }
}

function createPreview(
  input: Partial<SystemFileChangePreviewResult> &
    Pick<SystemFileChangePreviewResult, 'changeId' | 'path' | 'beforeContent' | 'afterContent'>
): SystemFileChangePreviewResult {
  return {
    created: false,
    rolledBack: false,
    ...input,
  }
}

test('message file change summary extracts primary and per-file descriptors', () => {
  const descriptors = extractMessageFileChangeDescriptors(
    createMessage([
      createToolBlock('ws_apply_edit', {
        status: 'applied',
        transactionId: 'change-a',
        changedFiles: ['/repo/a.ts'],
        oldRevisions: {},
        newRevisions: {},
      }),
      createToolBlock('ws_apply_edit', {
        status: 'applied',
        transactionId: 'change-bc',
        changedFiles: ['/repo/b.ts', '/repo/c.ts'],
        oldRevisions: {},
        newRevisions: {},
      }),
      createToolBlock('read_file', {
        path: '/repo/a.ts',
      }),
    ])
  )

  assert.deepEqual(
    descriptors.map((descriptor) => ({
      changeId: descriptor.changeId,
      path: descriptor.path,
      toolCallId: descriptor.toolCallId,
    })),
    [
      { changeId: 'change-a', path: '/repo/a.ts', toolCallId: 'ws_apply_edit' },
      { changeId: 'change-bc', path: '/repo/b.ts', toolCallId: 'ws_apply_edit' },
      { changeId: 'change-bc', path: '/repo/c.ts', toolCallId: 'ws_apply_edit' },
    ]
  )
})

test('message file change summary builds display-only diff for system write file creates', () => {
  const block = createToolBlock(
    'write',
    {
      path: '/tmp/velar-test-proj/hello.txt',
      bytes: 2,
      created: true,
      changed: true,
    },
    'write-1',
    {
      path: '/tmp/velar-test-proj/hello.txt',
      content: 'hi',
    }
  )
  const descriptors = extractMessageFileChangeDescriptors(createMessage([block]))
  const preview = buildInlineWriteFileChangePreview(block)

  assert.equal(descriptors.length, 1)
  assert.equal(descriptors[0]?.path, '/tmp/velar-test-proj/hello.txt')
  assert.equal(descriptors[0]?.preview?.afterContent, 'hi')
  assert.equal(preview?.revertAvailable, false)

  const model = buildMessageFileChangeSummaryModel([descriptors[0]!.preview!])

  assert.equal(model.entries.length, 1)
  assert.equal(model.entries[0]?.added, 1)
  assert.equal(model.entries[0]?.removed, 0)
  assert.deepEqual(model.entries[0]?.changeIds, [])
  assert.equal(model.totalAdded, 1)
  assert.equal(model.totalRemoved, 0)
})

test('message file change summary aggregates line stats by path', () => {
  const model = buildMessageFileChangeSummaryModel([
    createPreview({
      changeId: 'change-a1',
      path: '/repo/a.ts',
      beforeContent: 'one\n',
      afterContent: 'one\ntwo\n',
    }),
    createPreview({
      changeId: 'change-b',
      path: '/repo/b.ts',
      beforeContent: 'old\nkeep\n',
      afterContent: 'new\nkeep\nnext\n',
    }),
    createPreview({
      changeId: 'change-a2',
      path: '/repo/a.ts',
      beforeContent: 'one\ntwo\n',
      afterContent: 'one\ntwo\nthree\n',
      rolledBack: true,
    }),
    createPreview({
      changeId: 'change-noop',
      path: '/repo/noop.ts',
      beforeContent: 'same\n',
      afterContent: 'same\n',
    }),
  ])

  assert.equal(model.entries.length, 2)
  assert.deepEqual(model.changeIds, ['change-a1', 'change-b', 'change-a2'])
  assert.deepEqual(
    model.entries.map((entry) => ({
      path: entry.path,
      added: entry.added,
      removed: entry.removed,
      rolledBack: entry.rolledBack,
      changeIds: entry.changeIds,
    })),
    [
      {
        path: '/repo/a.ts',
        added: 2,
        removed: 0,
        rolledBack: false,
        changeIds: ['change-a1', 'change-a2'],
      },
      {
        path: '/repo/b.ts',
        added: 2,
        removed: 1,
        rolledBack: false,
        changeIds: ['change-b'],
      },
    ]
  )
  assert.equal(model.totalAdded, 4)
  assert.equal(model.totalRemoved, 1)
})

test('message file change summary keeps display-only snapshots but excludes them from undo', () => {
  const model = buildMessageFileChangeSummaryModel([
    createPreview({
      changeId: 'change-live',
      path: '/repo/live.ts',
      beforeContent: 'one\n',
      afterContent: 'one\ntwo\n',
    }),
    createPreview({
      changeId: 'change-snapshot',
      path: '/repo/snapshot.ts',
      beforeContent: 'old\n',
      afterContent: 'new\n',
      revertAvailable: false,
    }),
  ])

  assert.equal(model.entries.length, 2)
  assert.deepEqual(model.changeIds, ['change-live'])
  assert.deepEqual(
    model.entries.map((entry) => ({
      path: entry.path,
      changeIds: entry.changeIds,
    })),
    [
      { path: '/repo/live.ts', changeIds: ['change-live'] },
      { path: '/repo/snapshot.ts', changeIds: [] },
    ]
  )
})

test('message file change summary includes workspace checkpoint diffs as display-only entries', () => {
  const checkpointDiffs: WorkspaceCheckpointFileDiff[] = [
    {
      root: '/repo',
      path: 'src/generated.ts',
      status: 'modified',
      additions: 2,
      deletions: 1,
      binary: false,
      patch: [
        'diff --git a/src/generated.ts b/src/generated.ts',
        'index 1111111..2222222 100644',
        '--- a/src/generated.ts',
        '+++ b/src/generated.ts',
        '@@ -1,3 +1,4 @@',
        ' keep',
        '-old',
        '+new',
        '+next',
        ' tail',
      ].join('\n'),
    },
  ]

  const model = buildMessageFileChangeSummaryModel(
    [
      createPreview({
        changeId: 'change-live',
        path: '/repo/live.ts',
        beforeContent: 'one\n',
        afterContent: 'one\ntwo\n',
      }),
    ],
    checkpointDiffs
  )

  assert.deepEqual(model.changeIds, ['change-live'])
  assert.equal(model.entries.length, 2)
  assert.deepEqual(
    model.entries.map((entry) => ({
      path: entry.path,
      rootPath: entry.rootPath,
      changeIds: entry.changeIds,
      added: entry.added,
      removed: entry.removed,
      created: entry.created,
      rolledBack: entry.rolledBack,
      diffKinds: entry.diffSummaries.flatMap((summary) => summary.rows.map((row) => row.kind)),
    })),
    [
      {
        path: '/repo/live.ts',
        rootPath: null,
        changeIds: ['change-live'],
        added: 1,
        removed: 0,
        created: false,
        rolledBack: false,
        diffKinds: ['context', 'add', 'context'],
      },
      {
        path: '/repo/src/generated.ts',
        rootPath: '/repo',
        changeIds: [],
        added: 2,
        removed: 1,
        created: false,
        rolledBack: false,
        diffKinds: ['context', 'remove', 'add', 'add', 'context'],
      },
    ]
  )
  assert.equal(model.totalAdded, 3)
  assert.equal(model.totalRemoved, 1)
})

test('file change toggle order restores forward and rolls back backward without mutating ids', async () => {
  const changeIds = ['change-a', 'change-b', 'change-c']
  const restored: string[] = []
  const rolledBack: string[] = []

  await visitFileChangeIdsInToggleOrder(changeIds, true, async (changeId) => {
    restored.push(changeId)
  })
  await visitFileChangeIdsInToggleOrder(changeIds, false, async (changeId) => {
    rolledBack.push(changeId)
  })

  assert.deepEqual(restored, ['change-a', 'change-b', 'change-c'])
  assert.deepEqual(rolledBack, ['change-c', 'change-b', 'change-a'])
  assert.deepEqual(changeIds, ['change-a', 'change-b', 'change-c'])
})
