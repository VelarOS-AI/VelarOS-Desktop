/**
 * @test-meta
 * title: 设置视图
 * summary: 渲染层 · 功能：验证设置视图的核心行为与回归场景。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createMemoryRecordDetailProps,
  createMemoryRecordListView,
} from '../../../../renderer/src/hooks/settings/memory/memorySettingsViewModels'
import type { MessageKey } from '../../../../renderer/src/i18n/messages'
import { MemoryKinds } from '../../../../shared/constants/storage'
import type { MemoryRecord } from '../../../../shared/types'

function t(key: MessageKey, params?: Record<string, string | number>): string {
  if (params?.value) {
    return `${key}:${params.value}`
  }

  return key
}

function createMemoryRecord(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.UTC(2030, 0, 1)

  return {
    id: 'memory-1',
    kind: MemoryKinds.PROJECT,
    title: '项目验证流程',
    summary: '项目变更后需要先跑类型检查。',
    content: '- 结论：项目变更后先运行类型检查。',
    source: 'manual',
    tags: ['workflow'],
    metadata: {
      workspaceRoot: '/repo/app',
      memoryTemplateVersion: 1,
      memoryCategory: 'procedural',
      memorySubtype: 'procedure',
      confidence: 0.93,
      sensitivity: 'personal',
      mergeKey: 'project:/repo/app:verification-workflow',
      reviewAfter: Date.UTC(2030, 1, 1),
      evidence: [
        {
          type: 'manual-input',
          path: 'README.md',
        },
      ],
    },
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    ...overrides,
  }
}

test('createMemoryRecordListView exposes template badges and confidence footer', () => {
  const view = createMemoryRecordListView({
    memories: [createMemoryRecord()],
    selectedId: null,
    loading: false,
    emptyLabel: 'empty',
    locale: 'en-US',
    t,
    onSelect: () => undefined,
  })
  const item = view.records.items[0]

  assert.ok(item)
  assert.deepEqual(
    item.badges?.map((badge) => [badge.id, badge.label]),
    [
      ['kind', 'memory.kindProject'],
      ['template-category', 'memory.templateCategoryProcedural'],
      ['template-subtype', 'memory.templateSubtypeProcedure'],
      ['template-sensitivity', 'memory.templateSensitivityPersonal'],
    ]
  )
  assert.equal(item.footerItems?.at(-1), 'memory.templateConfidenceShort:93%')
})

test('createMemoryRecordDetailProps adds template detail section', () => {
  const detail = createMemoryRecordDetailProps({
    memory: createMemoryRecord(),
    submitting: false,
    t,
    onEdit: () => undefined,
    onReindex: async () => undefined,
    onToggleArchive: async () => undefined,
    onApproveCandidate: async () => undefined,
    onDelete: () => undefined,
  })

  const templateSection = detail.value?.sections.find((section) => section.id === 'template')
  assert.ok(templateSection)
  assert.equal(templateSection.tone, 'code')
  assert.match(
    String(templateSection.content),
    /memory.templateCategory: memory.templateCategoryProcedural/
  )
  assert.match(
    String(templateSection.content),
    /memory.templateSubtype: memory.templateSubtypeProcedure/
  )
  assert.match(String(templateSection.content), /memory.templateConfidence: 93%/)
  assert.match(
    String(templateSection.content),
    /memory.templateSensitivity: memory.templateSensitivityPersonal/
  )
  assert.match(
    String(templateSection.content),
    /memory.templateMergeKey: project:\/repo\/app:verification-workflow/
  )
  assert.match(String(templateSection.content), /memory.templateEvidence: 1/)
})
