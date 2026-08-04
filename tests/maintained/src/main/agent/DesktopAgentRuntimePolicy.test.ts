import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { AgentModSurfaceSnapshot } from '@velaros-ai/agent'

import {
  expandDesktopAgentSurfaceAllowedCategories,
  filterDesktopAgentSurfaceCategories,
} from '../../../../../apps/desktop/src/main/agent/DesktopAgentSurfaceCategories'
import { resolveDesktopToolResidency } from '../../../../../apps/desktop/src/main/agent/DesktopToolResidency'

function modSurface(): AgentModSurfaceSnapshot {
  return {
    generation: 1,
    tools: {
      'project:write': {} as never,
      'system:write': {} as never,
      'tooling:map': {} as never,
    },
    toolCategoryByName: {
      'project:write': 'project-changes',
      'system:write': 'system-files',
    },
    toolCategories: {
      'project-changes': {
        id: 'project-changes',
        label: 'Project changes',
        description: 'Project changes',
        toolOs: { domain: 'project', defaultState: 'resident' },
      },
      'system-files': {
        id: 'system-files',
        label: 'System files',
        description: 'System files',
        toolOs: { domain: 'system', defaultState: 'resident' },
      },
    },
    promptSegments: [],
    skills: [],
    spaces: [
      {
        id: 'project',
        descriptor: { label: 'Project' },
        identityStrategy: 'path',
        toolCategoryIds: ['project-changes'],
        residentToolNames: [],
      },
    ],
    subAgentTypes: [],
    turnContextSources: [],
    executionModes: [],
    hooks: [],
  }
}

void describe('Desktop agent tool residency', () => {
  void test('keeps available mod tools pageable instead of excluding or pinning them', () => {
    const residency = resolveDesktopToolResidency({
      scope: 'project',
      isGameModActive: false,
      modSurface: modSurface(),
      getToolNamesForCategories: (categoryIds) =>
        categoryIds.flatMap((categoryId) =>
          categoryId === 'project'
            ? ['project:write']
            : categoryId === 'system'
              ? ['system:write']
              : categoryId === 'project-changes'
                ? ['project:write']
                : categoryId === 'system-files'
                  ? ['system:write']
                  : []
        ),
    })

    assert.equal(residency.residentToolNames.includes('project:write'), false)
    assert.equal(residency.excludedToolNames.includes('project:write'), false)
    assert.equal(residency.excludedToolNames.includes('system:write'), true)
    assert.equal(residency.excludedToolNames.includes('tooling:map'), false)
  })

  void test('expands virtual system bundles in scheduled-task surface allow-lists', () => {
    assert.deepEqual(expandDesktopAgentSurfaceAllowedCategories(['general', 'system']), [
      'general',
      'system-files',
      'system-execution',
      'system-processes',
      'system-desktop',
    ])
    assert.deepEqual(
      filterDesktopAgentSurfaceCategories({
        categories: ['system'],
        scope: 'system',
        allowedCategories: ['general', 'system'],
        isGameModActive: false,
      }),
      ['system-files', 'system-execution', 'system-processes', 'system-desktop']
    )
  })
})
