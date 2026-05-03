import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentSkillRepository, BuiltInRoleSkillProvider } from '../../../main/agent/skills'
import { SingleModeAgentProfile } from '../../../main/agent/utils/SingleModeAgentProfile'

test('SingleModeAgentProfile keeps all tools once browser mode is active', () => {
  const profile = new SingleModeAgentProfile(
    new AgentSkillRepository([new BuiltInRoleSkillProvider()])
  )

  const resolution = profile.resolve({
    browserModeActive: true,
    hasWorkspaceRoot: true,
    knownToolNames: [
      'enter_browser_site',
      'browser_inspect_page',
      'read_file',
      'write_file',
      'run_command',
      'inspect_system_environment',
    ],
  })

  assert.equal(resolution.id, 'single-model-agent')
  assert.deepEqual(resolution.allowedTools, [
    'enter_browser_site',
    'browser_inspect_page',
    'read_file',
    'write_file',
    'run_command',
    'inspect_system_environment',
  ])
  assert.deepEqual([...resolution.enabledToolCategories].sort(), [
    'browser',
    'system-control',
    'workspace-edit',
    'workspace-execute',
    'workspace-inspect',
  ])
  assert.match(resolution.systemPrompt, /插件一旦加载，其具体工具会直接出现在可调用工具里/)
})
