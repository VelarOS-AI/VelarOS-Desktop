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
  source: 'native',
  diagnostics: [],
  toolDependencies: [],
  generation,
  installed: true,
  builtin: true,
  grants: ['feature:visualization', 'velaros:widget'],
}

test('初始引用只选择已安装能力并固定安装代次', () => {
  expect(resolveFeatureSelection([feature], [], [generation])).toEqual([
    { id: feature.id, generation },
  ])
  const previous = [{ id: feature.id, generation }]
  expect(resolveFeatureSelection([{ ...feature, enabled: false }], previous, [generation])).toEqual(
    []
  )
  expect(resolveFeatureSelection([{ ...feature, installed: false }], [], [generation])).toEqual([])
})

test('列表刷新不替换旧引用，新勾选才取得新安装代次', () => {
  const old = { id: feature.id, generation: 'old' }
  expect(resolveFeatureSelection([feature], [old], ['old'])).toEqual([old])
  expect(resolveFeatureSelection([feature], [old], [generation])[0]?.generation).toBe(generation)
})

test('当前能力选择按提交快照恢复，未提供选择时为空', () => {
  const selected = { id: feature.id, generation }
  expect(restoreFeatureSelections({ features: [selected] })).toEqual([selected])
  expect(restoreFeatureSelections({ features: [] })).toEqual([])
  expect(restoreFeatureSelections({})).toEqual([])
  expect(() => restoreFeatureSelections({ features: [{ ...selected, grants: [] }] })).toThrow()
})
