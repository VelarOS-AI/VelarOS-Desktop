import { expect, test } from 'bun:test'
import { installedFeature } from '../../fixtures/desktopFeature'
import {
  bindingVisibility,
  DesktopFeatureIds,
  featureKind,
} from '../../../../../src/renderer/src/features/features/featureAvailability'

test('guided workflows remain skills regardless of their host grants and activation', () => {
  for (const id of [
    DesktopFeatureIds.feedback,
    DesktopFeatureIds.project,
    DesktopFeatureIds.development,
  ]) {
    const feature = installedFeature(id, { builtin: true })
    expect(featureKind(feature)).toBe('skill')
    expect(featureKind({ ...feature, enabled: false, grants: ['velaros:project'] })).toBe('skill')
  }
})

test('project binding follows activation independently of the skill category', () => {
  const project = installedFeature(DesktopFeatureIds.project, { builtin: true })
  expect(bindingVisibility([project]).project).toBe(true)
  expect(bindingVisibility([{ ...project, enabled: false }]).project).toBe(false)
})

test('CLI tools, extensions and imported features keep their own categories', () => {
  expect(
    featureKind(
      installedFeature('@velaros-ai/skill-tool-gh', { builtin: true, toolDependencies: ['gh'] })
    )
  ).toBe('tool')
  expect(featureKind(installedFeature(DesktopFeatureIds.tasks, { builtin: true }))).toBe(
    'extension'
  )
  expect(
    featureKind(installedFeature(DesktopFeatureIds.project, { grants: ['velaros:project'] }))
  ).toBe('tool')
  expect(featureKind(installedFeature('local-guide', { fileSkill: true }))).toBe('skill')
})
