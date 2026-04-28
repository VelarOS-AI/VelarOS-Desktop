import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentSkillRepository, BuiltInRoleSkillProvider } from '../../../main/agent/skills'
import { SingleModeAgentProfile } from '../../../main/agent/utils/SingleModeAgentProfile'

test('SingleModeAgentProfile hides workspace tools once browser mode is active', () => {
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
  ])
  assert.deepEqual([...resolution.enabledToolCategories].sort(), ['browser'])
  assert.doesNotMatch(resolution.systemPrompt, /可以同时使用/)
})
