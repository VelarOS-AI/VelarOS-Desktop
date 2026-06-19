/**
 * @test-meta
 * title: 编辑渲染模型
 * summary: 渲染层 · 组件：验证编辑渲染模型的核心行为与回归场景。
 * area: renderer
 */
import '@shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { SystemFileChangePreviewResult, ToolCallBlock } from '@velaros/core/types'

import {
  type BatchEditFileRow,
  buildBatchEditModel,
  buildFileChangePreviewKey,
  buildFileChangeSummaryEntries,
  buildPreviewChangeIdKey,
  buildPreviewSummaryMap,
  buildSummaryParts,
  getErrorMessage,
} from '@/components/debug/toolRenders/fileChange/batchEditRenderModel'

function echoTranslate(key: string, params?: Record<string, string | number>): string {
  return params ? `${key}:${JSON.stringify(params)}` : key
}

function toolBlock(partial: Partial<ToolCallBlock> & Pick<ToolCallBlock, 'toolCallId' | 'toolName'>): ToolCallBlock {
  return {
    type: 'tool-call',
    args: {},
    ...partial,
  }
}

test('buildBatchEditModel groups args edits by path when result.files is empty', () => {
  const block = toolBlock({
    toolCallId: '1',
    toolName: 'batch_edit',
    args: {
      edits: [
        { kind: 'replace', path: 'src/a.ts' },
        { kind: 'replace', path: 'src/b.ts' },
        { kind: 'replace', path: 'src/a.ts' },
      ],
    },
    result: { editCount: 3, dryRun: false, changedFiles: 2 },
  })

  const model = buildBatchEditModel(block)

  assert.equal(model.dryRun, false)
  assert.equal(model.editCount, 3)
  assert.equal(model.changedFiles, 2)
  assert.equal(model.files.length, 2)

  const byPath = new Map<string, BatchEditFileRow>(model.files.map((f) => [f.path, f]))
  assert.equal(byPath.get('src/a.ts')?.edits, 2)
  assert.equal(byPath.get('src/b.ts')?.edits, 1)
  assert.equal(byPath.get('src/a.ts')?.changeId, null)
})

test('buildBatchEditModel maps result.files with change metadata and matches edits to file path', () => {
  const block = toolBlock({
    toolCallId: '2',
    toolName: 'batch_edit',
    args: {
      edits: [{ kind: 'replace', path: 'foo.ts' }],
    },
    result: {
      editCount: 1,
      files: [
        {
          path: '/abs/foo.ts',
          edits: 1,
          replacements: 2,
          bytes: 10,
          changed: true,
          change: { changeId: 'chg-1' },
        },
      ],
    },
  })

  const model = buildBatchEditModel(block)

  assert.equal(model.files.length, 1)
  const row = model.files[0]
  assert.equal(row?.path, '/abs/foo.ts')
  assert.equal(row?.changeId, 'chg-1')
  assert.equal(row?.replacements, 2)
  assert.equal(row?.bytes, 10)
  assert.equal(row?.changed, true)
  assert.equal(row?.entries.length, 1)
})

test('buildPreviewChangeIdKey preserves order of file-scoped change ids from model rows', () => {
  assert.equal(
    buildPreviewChangeIdKey([
      { changeId: 'a', path: 'src/a.ts', displayPath: 'src/a.ts', edits: 0, replacements: null, bytes: null, changed: null, entries: [] },
      { changeId: null, path: 'p', displayPath: 'p', edits: 0, replacements: null, bytes: null, changed: null, entries: [] },
      { changeId: 'a', path: 'src/b.ts', displayPath: 'src/b.ts', edits: 0, replacements: null, bytes: null, changed: null, entries: [] },
    ]),
    'a\u0000src/a.ts\na\u0000src/b.ts'
  )
})

test('buildPreviewSummaryMap derives diff summaries keyed by changeId', () => {
  const previews = new Map<string, SystemFileChangePreviewResult>([
    [
      'c1',
      {
        changeId: 'c1',
        path: '/x',
        created: false,
        rolledBack: false,
        beforeContent: 'a\n',
        afterContent: 'a\nb\n',
      },
    ],
  ])

  const map = buildPreviewSummaryMap(previews)
  const summary = map.get('c1')

  assert.ok(summary)
  assert.equal(summary.added, 1)
  assert.equal(summary.removed, 0)
})

test('buildFileChangeSummaryEntries matches loading and rollback semantics', () => {
  const model = buildBatchEditModel(
    toolBlock({
      toolCallId: '3',
      toolName: 'batch_edit',
      args: {},
      result: {
        files: [
          {
            path: 'x.ts',
            change: { changeId: 'id-x' },
          },
        ],
      },
    })
  )

  const previewKey = buildFileChangePreviewKey('id-x', 'x.ts')
  const diffSummaries = new Map([
    [previewKey, { added: 2, removed: 1, rows: [] }],
  ])
  const previews = new Map<string, SystemFileChangePreviewResult>([
    [previewKey, { changeId: 'id-x', path: 'x.ts', created: false, beforeContent: '', afterContent: '', rolledBack: true }],
  ])

  const entries = buildFileChangeSummaryEntries(model, {
    diffSummaries,
    previews,
    isLoadingPreviews: false,
    togglingEntryKey: previewKey,
  })

  assert.equal(entries.length, 1)
  assert.equal(entries[0]?.key, previewKey)
  assert.equal(entries[0]?.rolledBack, true)
  assert.equal(entries[0]?.isToggling, true)
  assert.equal(entries[0]?.disabled, false)

  const loadingEntries = buildFileChangeSummaryEntries(model, {
    diffSummaries: new Map(),
    previews: new Map(),
    isLoadingPreviews: true,
    togglingEntryKey: null,
  })

  assert.equal(loadingEntries[0]?.addedLabel, '+…')
  assert.equal(loadingEntries[0]?.removedLabel, '-…')
  assert.equal(loadingEntries[0]?.disabled, true)
})

test('buildSummaryParts includes dry-run and changed file segments', () => {
  const dry = echoTranslate
  const partsDry = buildSummaryParts(
    { dryRun: true, editCount: 2, changedFiles: 0, files: [{ path: 'a', displayPath: 'a', changeId: null, edits: 1, replacements: null, bytes: null, changed: null, entries: [] }] },
    dry
  )
  assert.ok(partsDry.some((p) => p.includes('chat.fileChangeBatchDryRun')))

  const changed = buildSummaryParts(
    { dryRun: false, editCount: 1, changedFiles: 3, files: [] },
    dry
  )
  assert.ok(changed.some((p) => p.includes('chat.fileChangeBatchChangedFileCountMany')))
})

test('getErrorMessage extracts string and Error message', () => {
  assert.equal(getErrorMessage('  hi  ', 'fb'), '  hi  ')
  assert.equal(getErrorMessage(new Error('oops'), 'fb'), 'oops')
  assert.equal(getErrorMessage({}, 'fb'), 'fb')
})
