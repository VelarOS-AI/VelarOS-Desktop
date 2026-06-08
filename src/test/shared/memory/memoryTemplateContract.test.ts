/**
 * @test-meta
 * title: 模板契约
 * summary: 共享 · 记忆：验证模板契约的核心行为与回归场景。
 * area: shared
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildMemoryTemplateMetadata,
  MemoryTemplateCategories,
  MemoryTemplateSensitivityLevels,
  MemoryTemplateSubtypes,
  normalizeMemoryTemplateConfidence,
  normalizeMemoryTemplateEvidence,
} from '@velaros/core/memory/memoryTemplateContract'

import { MemoryKinds } from '@velaros/core/constants/storage'

test('buildMemoryTemplateMetadata infers qa template fields and evidence', () => {
  const metadata = buildMemoryTemplateMetadata({
    metadata: {
      sessionId: 'session-1',
    },
    kind: MemoryKinds.SESSION,
    title: '保存记忆摘要',
    source: 'chat:session-1',
    tags: ['chat-qa-summary'],
    evidence: [
      {
        type: 'chat-message',
        sessionId: 'session-1',
        messageIds: ['user-1', 'assistant-1'],
        content: '这段原文不应进入 evidence。',
      },
    ],
  })

  assert.equal(metadata.memoryTemplateVersion, 1)
  assert.equal(metadata.memoryCategory, MemoryTemplateCategories.SEMANTIC)
  assert.equal(metadata.memorySubtype, MemoryTemplateSubtypes.QA_SUMMARY)
  assert.equal(metadata.sensitivity, MemoryTemplateSensitivityLevels.INTERNAL)
  assert.equal(metadata.confidence, 0.82)
  assert.equal(metadata.mergeKey, 'session:保存记忆摘要')
  assert.deepEqual(metadata.evidence, [
    {
      type: 'chat-message',
      sessionId: 'session-1',
      messageIds: ['user-1', 'assistant-1'],
    },
  ])
})

test('buildMemoryTemplateMetadata preserves explicit fields and normalizes bounds', () => {
  const metadata = buildMemoryTemplateMetadata({
    metadata: {
      workspaceRoot: '/repo/app',
      confidence: 3,
      sensitivity: 'personal',
      memoryCategory: 'procedural',
      memorySubtype: 'procedure',
    },
    kind: MemoryKinds.PROJECT,
    title: '项目验证流程',
    source: 'manual',
    tags: ['workflow'],
    reviewAfter: '2030-01-01T00:00:00.000Z',
  })

  assert.equal(metadata.memoryCategory, MemoryTemplateCategories.PROCEDURAL)
  assert.equal(metadata.memorySubtype, MemoryTemplateSubtypes.PROCEDURE)
  assert.equal(metadata.confidence, 1)
  assert.equal(metadata.sensitivity, MemoryTemplateSensitivityLevels.PERSONAL)
  assert.equal(metadata.reviewAfter, 1893456000000)
  assert.equal(metadata.mergeKey, 'project:/repo/app:项目验证流程')
})

test('normalizeMemoryTemplateEvidence drops raw text and invalid items', () => {
  assert.deepEqual(
    normalizeMemoryTemplateEvidence([
      {
        type: 'manual-input',
        raw: 'secret raw text',
        path: '/repo/app/README.md',
        lineNumbers: [1, 2, '3'],
      },
      {
        path: '/missing-type',
      },
    ]),
    [
      {
        type: 'manual-input',
        path: '/repo/app/README.md',
        lineNumbers: ['3'],
      },
    ]
  )
})

test('normalizeMemoryTemplateConfidence clamps invalid values', () => {
  assert.equal(normalizeMemoryTemplateConfidence(1.5), 1)
  assert.equal(normalizeMemoryTemplateConfidence('-2'), 0)
  assert.equal(normalizeMemoryTemplateConfidence('0.7369'), 0.737)
  assert.equal(normalizeMemoryTemplateConfidence('bad', 0.42), 0.42)
})
