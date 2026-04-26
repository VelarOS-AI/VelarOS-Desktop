import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentSkillRepository, BuiltInRoleSkillProvider } from '../../../main/agent/skills'
import { SingleModeAgentProfile } from '../../../main/agent/utils/SingleModeAgentProfile'

test('SingleModeAgentProfile keeps workspace and browser tools allowed together', () => {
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
  assert.deepEqual(
    [...resolution.enabledToolCategories].sort(),
    ['browser', 'system-control', 'workspace-edit', 'workspace-execute', 'workspace-inspect']
  )
  assert.match(resolution.systemPrompt, /浏览器页面能力和 session\/项目工作区能力可以同时使用/)
})
