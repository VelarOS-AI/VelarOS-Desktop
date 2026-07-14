import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { AgentSurfaceRegistry } from './AgentSurfaceProfile'

function deriveCollaboration(
  agentSurfaceId: 'chat' | 'workbench-ai' | 'browser-control',
  space: WorkspaceSpaceKind
) {
  return AgentSurfaceRegistry.deriveRunPolicy({
    profile: AgentSurfaceRegistry.resolve({ agentSurfaceId }),
    hasProjectWorkspace: space === WorkspaceSpaceKind.Project,
    browserModeActive: space === WorkspaceSpaceKind.Browser,
    declaredSpace: space,
    promptFeatures: [],
    previousApprovedCategories: [],
    autoMemoryEnabled: false,
  })
}

void describe('project-only agent collaboration', () => {
  void test('enables Workbench dispatch in Project and removes the old hidden-tool gate', () => {
    const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'workbench-ai' })
    const policy = deriveCollaboration('workbench-ai', WorkspaceSpaceKind.Project)

    assert.equal(profile.toolPolicy.hiddenToolNames?.includes('dispatch_agent') ?? false, false)
    assert.equal(policy.allowSubAgents, true)
    assert.equal(policy.allowWorkspaceCrew, true)
  })

  void test('disables dispatch from System and Browser identities', () => {
    for (const surface of ['chat', 'workbench-ai'] as const) {
      for (const space of [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Browser]) {
        const policy = deriveCollaboration(surface, space)
        assert.equal(policy.allowSubAgents, false)
        assert.equal(policy.allowWorkspaceCrew, false)
      }
    }

    const browserProfile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'browser-control' })
    assert.ok(browserProfile.toolPolicy.hiddenToolNames?.includes('dispatch_agent'))
    assert.equal(
      deriveCollaboration('browser-control', WorkspaceSpaceKind.Browser).allowSubAgents,
      false
    )
  })
})

void describe('scheduled task agent surface', () => {
  void test('disables collaboration, memory autonomy and unrestricted categories', () => {
    const profile = AgentSurfaceRegistry.resolve({ agentSurfaceId: 'scheduled-task' })

    assert.deepEqual(profile.collaborationPolicy, {
      allowSubAgents: false,
      allowWorkspaceCrew: false,
    })
    assert.equal(profile.memoryPolicy.allowAutoRecall, false)
    assert.equal(profile.memoryPolicy.allowAutoWrite, false)
    assert.ok(profile.toolPolicy.hiddenToolNames?.includes('dispatch_agent'))
    assert.equal(profile.toolPolicy.allowedCategories?.includes('computer-control'), false)
    assert.equal(profile.toolPolicy.allowedCategories?.includes('scheduling'), false)
    assert.equal(profile.toolPolicy.allowedCategories?.includes('memory'), false)
  })
})
