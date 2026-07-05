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
      createToolBlock('ws_edit', {
        status: 'applied',
        transactionId: 'change-a',
        changedFiles: ['/repo/a.ts'],
        oldRevisions: {},
        newRevisions: {},
      }),
      createToolBlock('ws_edit', {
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
      { changeId: 'change-a', path: '/repo/a.ts', toolCallId: 'ws_edit' },
      { changeId: 'change-bc', path: '/repo/b.ts', toolCallId: 'ws_edit' },
      { changeId: 'change-bc', path: '/repo/c.ts', toolCallId: 'ws_edit' },
    ]
  )
})

test('message file change summary maps each file to its own transaction for multi-file ws_edit', () => {
  // 多文件 ws_edit：顶层只有 transactionIds(复数) + 并列的 transactions[]，每个事务对应一个文件。
  // 必须按事务逐一映射 changeId，不能把所有文件都键到第一个事务（否则汇总卡只显示第一个文件）。
  const descriptors = extractMessageFileChangeDescriptors(
    createMessage([
      createToolBlock('ws_edit', {
        transactionIds: ['tx-html', 'tx-css', 'tx-js'],
        changedFiles: ['index.html', 'style.css', 'app.js'],
        newRevisions: { 'index.html': 'r1', 'style.css': 'r1', 'app.js': 'r1' },
        oldRevisions: {},
        transactions: [
          { transactionId: 'tx-html', changedFiles: ['index.html'] },
          { transactionId: 'tx-css', changedFiles: ['style.css'] },
          { transactionId: 'tx-js', changedFiles: ['app.js'] },
        ],
      }),
    ])
  )

  assert.deepEqual(
    descriptors.map((descriptor) => ({ changeId: descriptor.changeId, path: descriptor.path })),
    [
      { changeId: 'tx-html', path: 'index.html' },
      { changeId: 'tx-css', path: 'style.css' },
      { changeId: 'tx-js', path: 'app.js' },
    ]
  )
  // 空目录新建：oldRevisions 为空 → 三个都识别为「新建」。
  assert.deepEqual(
    descriptors.map((descriptor) => descriptor.created),
    [true, true, true]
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

test('message file change summary collapses sequential previews into one net file diff', () => {
  const model = buildMessageFileChangeSummaryModel([
    createPreview({
      changeId: 'change-a1',
      rootPath: '/repo',
      path: '/repo/a.ts',
      beforeContent: '',
      afterContent: 'a\nb\n',
    }),
    createPreview({
      changeId: 'change-a2',
      rootPath: '/repo',
      path: '/repo/a.ts',
      beforeContent: 'a\nb\n',
      afterContent: 'a\nc\n',
    }),
    createPreview({
      changeId: 'change-a3',
      rootPath: '/repo',
      path: '/repo/a.ts',
      beforeContent: 'a\nc\n',
      afterContent: 'header\na\nc\n',
    }),
  ])

  assert.equal(model.entries.length, 1)
  assert.deepEqual(model.changeIds, ['change-a1', 'change-a2', 'change-a3'])
  assert.deepEqual(
    {
      path: model.entries[0]?.path,
      added: model.entries[0]?.added,
      removed: model.entries[0]?.removed,
      changeIds: model.entries[0]?.changeIds,
      summaryCount: model.entries[0]?.diffSummaries.length,
      rows: model.entries[0]?.diffSummaries[0]?.rows.map((row) => ({
        kind: row.kind,
        text: row.text,
      })),
    },
    {
      path: '/repo/a.ts',
      added: 4,
      removed: 0,
      changeIds: ['change-a1', 'change-a2', 'change-a3'],
      summaryCount: 1,
      rows: [
        { kind: 'add', text: 'header' },
        { kind: 'add', text: 'a' },
        { kind: 'add', text: 'c' },
        { kind: 'add', text: '' },
      ],
    }
  )
  assert.equal(model.totalAdded, 4)
  assert.equal(model.totalRemoved, 0)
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

test('message file change summary prefers checkpoint diff display for paths with live previews', () => {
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
        rootPath: '/repo',
        path: '/repo/src/generated.ts',
        beforeContent: 'old\n',
        afterContent: 'intermediate\n',
      }),
    ],
    checkpointDiffs
  )

  assert.equal(model.entries.length, 1)
  assert.deepEqual(model.changeIds, ['change-live'])
  assert.deepEqual(
    {
      path: model.entries[0]?.path,
      rootPath: model.entries[0]?.rootPath,
      changeIds: model.entries[0]?.changeIds,
      added: model.entries[0]?.added,
      removed: model.entries[0]?.removed,
      summaryCount: model.entries[0]?.diffSummaries.length,
      diffKinds: model.entries[0]?.diffSummaries.flatMap((summary) =>
        summary.rows.map((row) => row.kind)
      ),
    },
    {
      path: '/repo/src/generated.ts',
      rootPath: '/repo',
      changeIds: ['change-live'],
      added: 2,
      removed: 1,
      summaryCount: 1,
      diffKinds: ['context', 'remove', 'add', 'add', 'context'],
    }
  )
  assert.equal(model.totalAdded, 2)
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
