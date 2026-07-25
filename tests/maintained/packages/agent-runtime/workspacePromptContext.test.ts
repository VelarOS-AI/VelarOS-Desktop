import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@velaros-ai/core/constants/workspaceSpaces'
import type { AgentRoleId } from '@velaros-ai/core/types'

import type { RuntimePromptSnapshot } from '../../../../packages/agent-runtime/src/prompts/segments/shared'
import { createRuntimePromptSegments } from '../../../../packages/agent-runtime/src/prompts/segments/runtime'
import { formatAvailableWorkspacePlugins } from '../../../../packages/agent-runtime/src/prompts/segments/task'
import { buildActiveWorkspaceContract } from '../../../../packages/agent-runtime/src/prompts/segments/workspace'
import { AgentSkillRepository } from '../../../../apps/desktop/src/main/agent/skills/AgentSkillRepository'
import {
  createSkillDefinition,
  type AgentSkillProvider,
} from '../../../../apps/desktop/src/main/agent/skills/AgentSkillProvider'

function snapshot(
  activeWorkspaceSpace: RuntimePromptSnapshot['activeWorkspaceSpace'],
  enabledPromptFeatures: RuntimePromptSnapshot['enabledPromptFeatures'] = [],
  contextPhase: RuntimePromptSnapshot['contextPhase'] = 'operational'
): RuntimePromptSnapshot {
  return {
    locale: 'zh-CN',
    roleId: 'primary-agent',
    roleLabel: 'Primary Agent',
    workflowType: 'chat',
    thinkingDepth: 'balanced',
    developerContext: null,
    contextPhase,
    activeWorkspaceSpace,
    activeWorkspaceRoot:
      activeWorkspaceSpace === WorkspaceSpaceKind.Project ? '/workspace/project' : null,
    agentSurfaceId: 'chat',
    browserModeActive: activeWorkspaceSpace === WorkspaceSpaceKind.Browser,
    browserUrl: null,
    browserWorkspaceRoot: null,
    browserIntentHint: null,
    browserAssetSummary: null,
    activeWorkspaceRootSource: null,
    visibleRoots: [],
    hiddenRootCount: 0,
    workspaceCrewInstances: [],
    toolCategories: ['general'],
    toolSurfaceProfile: 'direct',
    runProfile: 'balanced',
    enabledPromptFeatures,
    toolCapabilityCategories: [
      {
        id: 'general',
        label: 'General',
        description: 'General tools',
        enabled: true,
        toolOsDefaultState: 'resident',
        tools: [{ name: 'show_user_action_cards', description: 'request plugin' }],
        hiddenToolCount: 0,
      },
    ],
    requestableToolCapabilityCategories: [],
    systemToolHints: [],
    canRefreshShellEnvironment: false,
    canStartBackgroundCommands: false,
    modifiedCount: 0,
    modifiedCountIsAcknowledged: false,
    verificationStatus: '未运行',
    canUpdatePlan: true,
    userRequestedPlan: false,
    proposalMode: false,
    goalMode: false,
    selectedPromptFeatureLabels: [],
    autoPromptFeatureLabels: [],
    availableSkills: [],
    customSubAgents: [],
    executionPlanPreview: null,
    activeContextArtifacts: [],
    activeContextGovernanceReport: null,
    sessionActiveDirectives: [],
    browserModeProjectActivityCount: null,
    currentExecutionAdvice: null,
    recentToolFailures: [],
    hasCompactedContext: false,
    autoMemoryEnabled: false,
    projectExecutionWorkflow: null,
    projectAiRulesPrompt: null,
    devEnvironmentContext: null,
    workspaceCollaborationHint: null,
  }
}

void describe('workspace prompt context', () => {
  void test('describes only the active workspace responsibility', () => {
    const system = buildActiveWorkspaceContract(snapshot(WorkspaceSpaceKind.System))
    const project = buildActiveWorkspaceContract(snapshot(WorkspaceSpaceKind.Project))
    const browser = buildActiveWorkspaceContract(snapshot(WorkspaceSpaceKind.Browser))

    assert.match(system, /当前工作区：系统/)
    assert.doesNotMatch(system, /项目工作区|浏览器工作区/)

    assert.match(project, /当前工作区：项目/)
    assert.match(project, /\/workspace\/project/)
    assert.doesNotMatch(project, /系统工作区|浏览器工作区/)

    assert.match(browser, /当前工作区：浏览器/)
    assert.doesNotMatch(browser, /系统工作区|项目工作区/)
  })

  void test('lists requestable plugins for the current workspace without claiming they are enabled', () => {
    const system = formatAvailableWorkspacePlugins(snapshot(WorkspaceSpaceKind.System))
    const project = formatAvailableWorkspacePlugins(
      snapshot(WorkspaceSpaceKind.Project, ['widget'])
    )
    const browser = formatAvailableWorkspacePlugins(snapshot(WorkspaceSpaceKind.Browser))

    assert.match(system, /office · Office \[可申请\]/)
    assert.match(system, /computer-use · Computer Use \[可申请\]/)
    assert.match(system, /html-artifact · HTML Live Preview \[可申请\]/)
    assert.match(system, /widget · Widget \[可申请\]/)

    assert.doesNotMatch(project, /office ·|computer-use ·/)
    assert.match(project, /widget · Widget \[已启用\]/)
    assert.match(project, /html-artifact · HTML Live Preview \[可申请\]/)

    assert.doesNotMatch(browser, /office ·|computer-use ·/)
    assert.match(browser, /html-artifact · HTML Live Preview \[可申请\]/)
    assert.match(browser, /show_user_action_cards/)
  })

  void test('keeps bootstrap prompt focused on orientation and the active workspace', () => {
    const segments = createRuntimePromptSegments(
      snapshot(WorkspaceSpaceKind.Project, [], 'bootstrap')
    )
    const ids = segments.map((segment) => segment.id)

    assert.ok(ids.includes('runtime.session'))
    assert.ok(ids.includes('runtime.app-self-knowledge'))
    assert.ok(ids.includes('runtime.available-workspace-plugins'))
    assert.ok(ids.includes('runtime.active-workspace-contract'))
    assert.ok(ids.includes('runtime.bootstrap-context'))
    assert.ok(!ids.includes('runtime.tool-capability-map'))
    assert.ok(!ids.includes('runtime.available-skill-pages'))
    assert.ok(!ids.includes('runtime.sub-agent-dispatch'))
    assert.ok(!ids.includes('runtime.run-profile'))
  })
})

void describe('plugin-backed Skill visibility', () => {
  const provider: AgentSkillProvider = {
    id: 'test-provider',
    kind: 'builtin',
    label: 'Test provider',
    listSkills: () => [
      createSkillDefinition({
        id: 'office-playbook',
        label: 'Office playbook',
        description: 'Office workflow',
        provider,
        roleIds: ['primary-agent' satisfies AgentRoleId],
        markdown: '# Office playbook',
        autoInjectPromptFeatures: ['office'],
        workspaceSpaces: [WorkspaceSpaceKind.System],
      }),
    ],
  }

  void test('keeps the playbook hidden until its plugin is enabled', () => {
    const repository = new AgentSkillRepository([provider])

    assert.deepEqual(
      repository.listSkillsForRole('primary-agent', [], WorkspaceSpaceKind.System, null, []),
      []
    )
    assert.deepEqual(
      repository
        .listSkillsForRole('primary-agent', [], WorkspaceSpaceKind.System, null, ['office'])
        .map((skill) => skill.id),
      ['office-playbook']
    )
    assert.deepEqual(
      repository.listSkillsForRole(
        'primary-agent',
        [],
        WorkspaceSpaceKind.Project,
        '/workspace/project',
        ['office']
      ),
      []
    )
  })
})
