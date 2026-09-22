import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { SubAgentTypeDescriptor } from '@velaros-ai/agent'
import ts from 'typescript'

// 每个条目对应实际注入入口；能力包正文由包自己的门禁负责，宿主仍检查最终组装结果。
export const DesktopPromptSourceFiles = {
  role: [
    'src/main/agent/DesktopAgentRoles.ts',
    'src/main/agent/DesktopAgentRuntimePolicy.ts',
    'src/main/agent/DesktopWorkspacePromptContributor.ts',
    'src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts',
  ],
  conversation: [
    'src/main/chat/pureChatSystemPrompt.ts',
    'src/main/chat/ChatAuxiliaryModelTasks.ts',
    'src/main/agent/context/ContextDistillerWiring.ts',
    'src/main/agent/SubAgentGuidanceRelayService.ts',
  ],
  engine: [
    'src/agent-engines/main/runtime/engineModeInstructions.ts',
    'src/agent-engines/main/runtime/AgentEngineExtensionTools.ts',
  ],
  runtimeContext: [
    'src/main/agent/context/ToolContext.ts',
    'src/mods/project/main/domain/signals/Store.ts',
    'src/mods/project/main/project/ProjectGitMessage.ts',
  ],
  mod: [
    'src/mods/project/manifest.ts',
    'src/mods/memory/manifest.ts',
    'src/mods/web-search/manifest.ts',
    'src/mods/image-generation/manifest.ts',
    'src/mods/video-generation/manifest.ts',
    'src/mods/scheduled-tasks/main/skills/ScheduledTasks.skill.ts',
    'src/mods/scheduled-tasks/main/runtime/AgentTaskRunner.ts',
    'src/mods/scheduled-tasks/main/runtime/ScheduledTaskLedger.ts',
    'src/mods/scheduled-tasks/main/runtime/ScheduledTaskLedgerSummarizer.ts',
    'src/mods/scheduled-tasks/main/runtime/ScheduleRuleGenerator.ts',
  ],
} as const

const RetiredProjectInstructions =
  /project(?::|__)query-code|project(?::|__)write|project(?::|__)rollback|baseRevision|selectionRef|expectedMatches|occurrence|replace_text|replace_lines|insert_before|insert_after|\d+\|源码/u

export function assertCurrentProjectPrompt(text: string, source: string): void {
  assert.doesNotMatch(text, RetiredProjectInstructions, `${source}: obsolete Project guidance`)
}

export function readPromptSourceLiterals(path: string): string {
  const file = ts.createSourceFile(
    path,
    readFileSync(resolve(path), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const literals: string[] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    )
      literals.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return literals.join('\n')
}

export function assertReadonlyProjectRole(role: SubAgentTypeDescriptor): void {
  if (!role.readonlyDefault) return
  assert.ok(
    !role.toolCategories.includes('project-changes'),
    `${role.id}: readonly role exposes Project mutations`
  )
  assert.ok(
    !role.toolNames.some((name) =>
      ['project:file', 'project:edit', 'project:change'].includes(name)
    ),
    `${role.id}: readonly role exposes a Project write tool`
  )
  assert.match(
    role.promptAppend ?? '',
    /不得创建、修改、删除或移动项目文件/u,
    `${role.id}: missing readonly guidance`
  )
}
