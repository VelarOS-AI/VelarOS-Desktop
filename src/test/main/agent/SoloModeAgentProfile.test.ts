import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentSkillRepository, BuiltinRoleProvider } from '../../../main/agent/skills'
import { SoloProfile } from '@velaros/agent-runtime'
import { getToolCategoryId } from '../../../main/tools/ToolCollections'

test('SoloProfile keeps all tools once browser mode is active', () => {
  const profile = new SoloProfile(
    new AgentSkillRepository([new BuiltinRoleProvider()]),
    { getToolCategoryId }
  )

  const resolution = profile.resolve({
    browserModeActive: true,
    hasWorkspaceRoot: true,
    knownToolNames: [
      'enter_browser_site',
      'browser_inspect_page',
      'velaros_workspace_read',
      'velaros_workspace_apply_edit',
      'run_command',
      'get_system_overview',
    ],
  })

  assert.equal(resolution.id, 'solo-agent')
  // solo-agent 不再有独立的角色 prompt，身份已由 identity + skill 覆盖
  assert.equal(resolution.systemPrompt, '')
  assert.deepEqual(resolution.allowedTools, [
    'enter_browser_site',
    'browser_inspect_page',
    'velaros_workspace_read',
    'velaros_workspace_apply_edit',
    'run_command',
    'get_system_overview',
  ])
  assert.deepEqual([...resolution.enabledToolCategories].sort(), [
    'browser',
    'system-control',
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ])
  assert.doesNotMatch(resolution.systemPrompt, /插件一旦加载，其具体工具会直接出现在可调用工具里/)
  assert.match(resolution.skillMarkdown, /view_tool_map/)
})
