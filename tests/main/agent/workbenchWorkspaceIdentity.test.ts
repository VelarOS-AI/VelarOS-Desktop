import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import {
  getToolSpaceCategoriesByScope,
  isToolCategoryOwnedBySpace,
} from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { CodingSessionTracker } from '../../../packages/agent-runtime/src/agent/CodingSessionTracker'
import { SoloProfile } from '../../../packages/agent-runtime/src/agent/SoloProfile'
import { resolveToolResultMeta } from '../../../packages/agent-runtime/src/tools/result-effects'
import { AgentSurfaceRegistry } from '../../../src/main/agent/AgentSurfaceProfile'

describe('Workbench Agent workspace identity', () => {
  test('defaults to Project while hiding sub-agent dispatch from the surface', () => {
    const profile = AgentSurfaceRegistry.profiles['workbench-ai']
    const policy = AgentSurfaceRegistry.deriveRunPolicy({
      profile,
      hasProjectWorkspace: true,
      browserModeActive: false,
      declaredSpace: WorkspaceSpaceKind.Project,
      promptFeatures: [],
      previousApprovedCategories: [],
      autoMemoryEnabled: false,
    })

    expect(policy.activeSpace).toBe(WorkspaceSpaceKind.Project)
    expect(profile.toolPolicy.allowRuntimeWorkspaceSwitching).toBe(true)
    expect(profile.toolPolicy.hiddenToolNames).toContain('dispatch_agent')
    expect(policy.allowedToolCategories).toContain('system-control')
    expect(policy.allowedToolCategories).toContain('browser')
    expect(policy.allowedToolCategories).toContain('workspace-edit')
  })

  test('removes dispatch from the model allow-list without freezing tools to Project', () => {
    const toolCategories = new Map([
      ['dispatch_agent', 'general'],
      ['workbench_switch_workspace', 'general'],
      ['ws_read', 'workspace-inspect'],
      ['bash', 'system-control'],
      ['browser_inspect', 'browser'],
    ] as const)
    const soloProfile = new SoloProfile(
      {
        getSkillMarkdownForRole: () => 'base role',
        listSkillsForRole: () => [],
      },
      {
        getToolCategoryId: (toolName) => toolCategories.get(toolName) ?? 'general',
      }
    )
    const resolution = soloProfile.resolve({
      browserModeActive: false,
      hasWorkspaceRoot: true,
      activeWorkspaceSpace: WorkspaceSpaceKind.Project,
      allowRuntimeWorkspaceSwitching: true,
      hiddenToolNames: ['dispatch_agent'],
      knownToolNames: [...toolCategories.keys()],
    })

    expect(resolution.allowedTools).not.toContain('dispatch_agent')
    expect(resolution.allowedTools).toContain('workbench_switch_workspace')
    expect(resolution.allowedTools).toContain('ws_read')
    expect(resolution.allowedTools).toContain('bash')
    expect(resolution.allowedTools).toContain('browser_inspect')
  })

  test('refreshes the renderer after entering Browser so the controlled tab can attach', () => {
    expect(
      resolveToolResultMeta('workbench_switch_workspace', {
        activeSpace: WorkspaceSpaceKind.Browser,
      }).effects
    ).toEqual({ workspaceRefresh: true, browserContextChanged: true })
    expect(
      resolveToolResultMeta('workbench_switch_workspace', {
        activeSpace: WorkspaceSpaceKind.System,
      }).effects
    ).toEqual({})
  })

  test('keeps Project, System, and Browser category owners mutually exclusive while switching', () => {
    const profile = AgentSurfaceRegistry.profiles['workbench-ai']
    const policy = AgentSurfaceRegistry.deriveRunPolicy({
      profile,
      hasProjectWorkspace: true,
      browserModeActive: false,
      declaredSpace: WorkspaceSpaceKind.Project,
      promptFeatures: [],
      previousApprovedCategories: [],
      autoMemoryEnabled: false,
    })
    const tracker = new CodingSessionTracker(
      policy.initialToolCategories,
      policy.initialPromptFeatures,
      policy.restoredApprovedCategories,
      [],
      {
        allowedToolCategories: policy.allowedToolCategories,
        activeToolCategories: policy.initialActiveToolCategories,
        activeWorkspaceSpace: policy.activeSpace,
      }
    )

    const expectOnlySpaceOwner = (space: WorkspaceSpaceKind): void => {
      const enabled = tracker.getEnabledToolCategories()
      for (const candidate of [
        WorkspaceSpaceKind.Project,
        WorkspaceSpaceKind.System,
        WorkspaceSpaceKind.Browser,
      ]) {
        const owned = enabled.filter((categoryId) =>
          isToolCategoryOwnedBySpace(categoryId, candidate)
        )
        expect(owned.length > 0).toBe(candidate === space)
      }
    }

    expect(tracker.getActiveWorkspaceSpace()).toBe(WorkspaceSpaceKind.Project)
    expectOnlySpaceOwner(WorkspaceSpaceKind.Project)

    tracker.enterSystemWorkspaceToolMode()
    tracker.enableToolCategories(getToolSpaceCategoriesByScope('system'))
    expect(tracker.getActiveWorkspaceSpace()).toBe(WorkspaceSpaceKind.System)
    expectOnlySpaceOwner(WorkspaceSpaceKind.System)
    expect(tracker.getEnabledToolCategories()).toContain('office')
    expect(tracker.getEnabledToolCategories()).toContain('computer-control')

    tracker.enterBrowserToolMode()
    expect(tracker.getActiveWorkspaceSpace()).toBe(WorkspaceSpaceKind.Browser)
    expectOnlySpaceOwner(WorkspaceSpaceKind.Browser)

    tracker.enterProjectWorkspaceToolMode()
    tracker.enableToolCategories(getToolSpaceCategoriesByScope('project'))
    expect(tracker.getActiveWorkspaceSpace()).toBe(WorkspaceSpaceKind.Project)
    expectOnlySpaceOwner(WorkspaceSpaceKind.Project)
    expect(tracker.getEnabledToolCategories()).toContain('code-intelligence')
  })
})
