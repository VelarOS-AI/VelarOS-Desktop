import { expect, test } from 'bun:test'
import { installedFeature } from '../../fixtures/desktopFeature'
import {
  featureViewUrl,
  getFeaturePages,
  matchesFeatureContext,
} from '../../../../../src/renderer/src/features/features/featureViews'

const id = '@org/dependency.one'
const generation = 'e7c26bf8-b5b5-466f-b090-b38b67689701'
const feature = installedFeature(id, { generation, delivery: 'external' })

test('matches the two Platform context keys against active dependencies and bound projects', () => {
  const key = `dependency.${id}.enabled`
  expect(matchesFeatureContext(key, [feature], false)).toBe(true)
  expect(matchesFeatureContext(key, [{ ...feature, enabled: false }], true)).toBe(false)
  expect(matchesFeatureContext(key, [{ ...feature, installed: false }], true)).toBe(false)
  expect(matchesFeatureContext('project.bound', [], true)).toBe(true)
  expect(matchesFeatureContext('project.bound', [feature], false)).toBe(false)
  expect(matchesFeatureContext(`feature.${id}.enabled`, [feature], true)).toBe(false)
  expect(matchesFeatureContext('unknown', [feature], true)).toBe(false)
})
test('uses local path segments, installation identity and the active sidebar slot', () => {
  for (const view of [
    '',
    '/ui/a.html',
    'a//b',
    '../index.html',
    'x/./a',
    'C:/a',
    'x\\a',
    'https://example.com/a',
  ])
    expect(featureViewUrl(generation, view)).toBeNull()
  expect(featureViewUrl('other', 'a.html')).toBeNull()
  expect(featureViewUrl(generation, '目录/a #%.html')).toBe(
    `velaros-feature://${generation}/${encodeURIComponent('目录')}/${encodeURIComponent('a #%.html')}`
  )
  const page = {
    id: 'summary',
    label: 'Overview',
    slot: 'sidebar' as const,
    view: 'ui/view.html',
    when: 'project.bound' as const,
  }
  const installed = { ...feature, contributes: { pages: [page] } }
  expect(getFeaturePages([installed], false)).toEqual([])
  expect(getFeaturePages([{ ...installed, enabled: false }], true)).toEqual([])
  expect(getFeaturePages([installed], true)[0]?.path).toBe(
    `/features/${encodeURIComponent(id)}/summary/${generation}`
  )
})
