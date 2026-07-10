import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import type { SkillSummary } from '@velaros/core/types'

import { buildInstalledSkillViewModels } from '../../../src/renderer/src/hooks/settings/useSkillMarketplaceSettings'

function skill(overrides: Partial<SkillSummary> & Pick<SkillSummary, 'id'>): SkillSummary {
  return {
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    description: overrides.description ?? '',
    version: overrides.version ?? null,
    updatedAt: overrides.updatedAt ?? 0,
    sourceKind: overrides.sourceKind,
    userVisible: overrides.userVisible,
    enabled: overrides.enabled,
    deletable: overrides.deletable,
    revealable: overrides.revealable,
    toggleable: overrides.toggleable,
    systemKind: overrides.systemKind,
  }
}

const translate = (key: string, params?: Record<string, string>): string =>
  params?.version ? `${key}:${params.version}` : params?.date ? `${key}:${params.date}` : key

describe('skill marketplace settings view model', () => {
  test('shows optional built-in enhancements while locking system-bound skills', () => {
    const installed = buildInstalledSkillViewModels(
      [
        skill({
          id: 'project-bug-debugging',
          name: 'Project Bug Debugging',
          sourceKind: 'builtin',
          systemKind: 'optional-enhancement',
          userVisible: false,
          enabled: false,
          deletable: false,
          revealable: false,
          toggleable: true,
        }),
        skill({
          id: 'office-file-handling',
          name: 'Office',
          sourceKind: 'builtin',
          systemKind: 'system-bound',
          userVisible: false,
          enabled: false,
          deletable: false,
          revealable: false,
          toggleable: false,
        }),
      ],
      {
        includeHidden: true,
        locale: 'en-US',
        t: translate,
      }
    )

    expect(
      installed.map((skill) => [skill.id, skill.userVisible, skill.enabled, skill.toggleable])
    ).toEqual([
      ['project-bug-debugging', true, false, true],
      ['office-file-handling', false, true, false],
    ])
  })

  test('keeps system-bound built-ins out of the normal settings list', () => {
    const installed = buildInstalledSkillViewModels(
      [
        skill({
          id: 'project-bug-debugging',
          sourceKind: 'builtin',
          systemKind: 'optional-enhancement',
          userVisible: false,
        }),
        skill({
          id: 'office-file-handling',
          sourceKind: 'builtin',
          systemKind: 'system-bound',
          userVisible: false,
        }),
        skill({
          id: 'market-skill',
          sourceKind: 'global',
          userVisible: true,
        }),
      ],
      {
        includeHidden: false,
        locale: 'en-US',
        t: translate,
      }
    )

    expect(installed.map((skill) => skill.id)).toEqual(['project-bug-debugging', 'market-skill'])
  })
})
