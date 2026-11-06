import type { DesktopFeature } from '@velaros/ipc'
import { expect, test } from 'bun:test'

import { resolveFeatureSelection } from '../../../../../src/renderer/src/features/features/featureSelection.utils'
import { restoreFeatureSelections } from '../../../../../src/renderer/src/features/features/featureSelectionSnapshot.pure'

const generation = '00000000-0000-4000-8000-000000000001'
const feature: DesktopFeature = {
  schemaVersion: 1,
  id: 'visualization',
  name: '可视化',
  description: '',
  version: '1.0.0',
  prompt: '',
  implicit: true,
  source: 'native',
  diagnostics: [],
  toolDependencies: [],
  generation,
  installed: true,
  enabled: true,
  builtin: true,
  grants: ['feature:visualization', 'velaros:widget'],
}

test('只选择已安装启用的能力，固定版本与声明授权', () => {
  expect(resolveFeatureSelection([feature], [], [generation])).toEqual([
    { id: feature.id, generation, grants: feature.grants },
  ])
  expect(resolveFeatureSelection([{ ...feature, enabled: false }], [], [generation])).toEqual([])
  expect(resolveFeatureSelection([{ ...feature, installed: false }], [], [generation])).toEqual([])
})

test('列表刷新不替换旧选择或扩大授权，新勾选才取得新代次', () => {
  const old = { id: feature.id, generation: 'old', grants: ['feature:visualization'] }
  expect(resolveFeatureSelection([feature], [old], ['old'])).toEqual([old])
  expect(resolveFeatureSelection([feature], [old], [generation])[0]?.generation).toBe(generation)
})

test('旧 Skill 快照只转换身份字段，代次和授权不变，新空选择覆盖旧值', () => {
  const old = { name: feature.id, generation, grants: ['feature:visualization'] }
  expect(restoreFeatureSelections({ skills: [old] })).toEqual([
    { id: old.name, generation, grants: old.grants },
  ])
  expect(restoreFeatureSelections({ features: [], skills: [old] })).toEqual([])
})
