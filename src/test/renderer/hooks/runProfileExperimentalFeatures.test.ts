/**
 * @test-meta
 * title: 实验功能运行档位门禁
 * summary: 验证 composer 仅在选择 expanded 运行档位时解锁实验能力
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveCanUseExperimentalFeatures } from '../../../renderer/src/hooks/chat/composer/runProfileComposerDefaults'

test('resolveCanUseExperimentalFeatures allows only explicit expanded run profile', () => {
  assert.equal(resolveCanUseExperimentalFeatures('expanded'), true)
  assert.equal(resolveCanUseExperimentalFeatures('auto'), false)
  assert.equal(resolveCanUseExperimentalFeatures('balanced'), false)
  assert.equal(resolveCanUseExperimentalFeatures('compact'), false)
  assert.equal(resolveCanUseExperimentalFeatures('tiny'), false)
})
