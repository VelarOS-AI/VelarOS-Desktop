import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { SkillSummary } from '@velaros/core/types'

import { buildUserSelectableSkillOptions } from '../../../src/renderer/src/hooks/chat/composer/useChatComposerOptions'

function skill(overrides: Partial<SkillSummary> & Pick<SkillSummary, 'id'>): SkillSummary {
  return {
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    description: overrides.description ?? '',
    version: overrides.version ?? null,
    updatedAt: overrides.updatedAt ?? 0,
    sourceKind: overrides.sourceKind,
    systemKind: overrides.systemKind,
    userVisible: overrides.userVisible,
    enabled: overrides.enabled,
    toggleable: overrides.toggleable,
    deletable: overrides.deletable,
    revealable: overrides.revealable,
    workspaceSpaces: overrides.workspaceSpaces,
  }
}

describe('buildUserSelectableSkillOptions', () => {
  test('keeps official optional enhancements selectable while excluding system-bound skills', () => {
    const result = buildUserSelectableSkillOptions(
      [
        skill({
          id: 'system-bound',
          sourceKind: 'builtin',
          systemKind: 'system-bound',
          name: 'System bound',
        }),
        skill({
          id: 'official-enhancement',
          sourceKind: 'builtin',
          systemKind: 'optional-enhancement',
          name: 'Official enhancement',
        }),
        skill({ id: 'downloaded', sourceKind: 'global', name: 'Downloaded' }),
        skill({ id: 'project-local', sourceKind: 'project', name: 'Project local' }),
        skill({ id: 'legacy-external', name: 'Legacy external' }),
      ],
      WorkspaceSpaceKind.System
    )

    expect(result.enabledSkillIds).toEqual([
      'official-enhancement',
      'downloaded',
      'project-local',
      'legacy-external',
    ])
    expect(result.availableSkillOptions).toEqual([
      {
        id: 'official-enhancement',
        label: 'Official enhancement',
        description: '',
        builtIn: true,
      },
      { id: 'downloaded', label: 'Downloaded', description: '', builtIn: false },
      { id: 'project-local', label: 'Project local', description: '', builtIn: false },
      { id: 'legacy-external', label: 'Legacy external', description: '', builtIn: false },
    ])
  })

  test('filters workspace-scoped skills out of mismatched chat workspaces', () => {
    const skills = [
      skill({
        id: 'project-bug-debugging',
        sourceKind: 'builtin',
        systemKind: 'optional-enhancement',
        name: 'Project bug debugging',
        workspaceSpaces: [WorkspaceSpaceKind.Project],
      }),
      skill({
        id: 'browser-workspace-tasks',
        sourceKind: 'builtin',
        systemKind: 'optional-enhancement',
        name: 'Browser workspace tasks',
        workspaceSpaces: [WorkspaceSpaceKind.Browser],
      }),
      skill({
        id: 'unscoped-official',
        sourceKind: 'builtin',
        systemKind: 'optional-enhancement',
        name: 'Unscoped official',
      }),
      skill({ id: 'downloaded', sourceKind: 'global', name: 'Downloaded' }),
    ]

    expect(
      buildUserSelectableSkillOptions(skills, WorkspaceSpaceKind.System).enabledSkillIds
    ).toEqual(['unscoped-official', 'downloaded'])
    expect(
      buildUserSelectableSkillOptions(skills, WorkspaceSpaceKind.Project).enabledSkillIds
    ).toEqual(['project-bug-debugging', 'unscoped-official', 'downloaded'])
    expect(
      buildUserSelectableSkillOptions(skills, WorkspaceSpaceKind.Browser).enabledSkillIds
    ).toEqual(['browser-workspace-tasks', 'unscoped-official', 'downloaded'])
  })
})
