/**
 * @test-meta
 * title: 主 Agent 配置档
 * summary: 主进程 · 智能体：验证主 Agent 配置档的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SoloProfile } from '@velaros/agent-runtime'

import { AgentSkillRepository, BuiltinRoleProvider } from '../../../main/agent/skills'
import { getToolCategoryId } from '../../../main/tools/ToolCollections'

test('SoloProfile hides workspace tools once browser mode is active', () => {
  const profile = new SoloProfile(new AgentSkillRepository([new BuiltinRoleProvider()]), {
    getToolCategoryId,
  })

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
  assert.deepEqual(resolution.allowedTools, ['enter_browser_site', 'browser_inspect_page'])
  assert.deepEqual([...resolution.enabledToolCategories].sort(), ['browser'])
  assert.doesNotMatch(resolution.systemPrompt, /插件一旦加载，其具体工具会直接出现在可调用工具里/)
  assert.match(resolution.skillMarkdown, /tool_batch/)
  assert.match(resolution.skillMarkdown, /tool_map/)
  assert.match(resolution.skillMarkdown, /tool_request/)
  assert.match(resolution.skillMarkdown, /tool_replace/)
  assert.doesNotMatch(resolution.skillMarkdown, /tool_reflect/)
})
