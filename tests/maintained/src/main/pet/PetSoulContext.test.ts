import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { MemoryRecallItem } from '@velaros-ai/memory'

import { buildPetSoulContext } from '../../../../../apps/desktop/src/main/pet/PetSoulContext'

function memory(claimId: string, title: string): MemoryRecallItem {
  return {
    id: claimId,
    claimId,
    conceptId: `concept:${claimId}`,
    conceptType: 'project',
    predicate: 'fact_about',
    title,
    summary: `${title} 的摘要`,
    value: { privateEvidence: '不应进入上下文' },
    scopeType: 'global',
    scopeId: 'global',
    confidence: 0.9,
    salience: 0.9,
    activation: 0.9,
    updatedAt: 1,
    snapshotVersion: 1,
    retrievalReason: 'recent',
    evidenceIds: ['evidence-secret'],
    path: [],
  }
}

void test('builds a bounded, deduplicated Hajimi soul context from claim summaries only', () => {
  const shared = memory('claim-shared', '偏好简洁的发布报告')
  const context = buildPetSoulContext({
    ownerDisplayName: 'Mac',
    memoryEnabled: true,
    memoryDomain: {
      recall: (query: string) =>
        query ? [shared, memory('claim-identity', 'VelarOS 创作者')] : [shared, memory('claim-task', '主动陪伴系统待发布')],
    } as never,
  })

  assert.match(context, /主人当前账户称呼：Mac/u)
  assert.match(context, /VelarOS 创作者/u)
  assert.match(context, /主动陪伴系统待发布/u)
  assert.equal(context.split('\n').filter((line) => line.includes('偏好简洁的发布报告')).length, 1)
  assert.doesNotMatch(context, /privateEvidence|evidence-secret/u)
  assert.ok(context.length <= 3_600)
})
