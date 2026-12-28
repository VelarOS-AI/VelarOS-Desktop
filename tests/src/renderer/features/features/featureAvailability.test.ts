import { expect, test } from 'bun:test'
import { installedFeature } from '../../fixtures/desktopFeature'
import {
  bindingVisibility,
  DesktopFeatureIds,
  isFeatureInstalled,
} from '../../../../../src/renderer/src/features/features/featureAvailability'

test('project binding follows activation independently of the skill category', () => {
  const project = installedFeature(DesktopFeatureIds.project, { builtin: true })
  expect(bindingVisibility([project]).project).toBe(true)
  expect(bindingVisibility([{ ...project, enabled: false }]).project).toBe(false)
})

test('installation represents the command when present, independently of activation', () => {
  const feature = installedFeature('example', { enabled: false })
  expect(isFeatureInstalled(feature)).toBe(true)
  expect(isFeatureInstalled({ ...feature, installed: false })).toBe(false)
  for (const available of [true, false]) {
    expect(
      isFeatureInstalled({ ...feature, localTool: { available, url: 'https://example.org' } })
    ).toBe(available)
  }
})
