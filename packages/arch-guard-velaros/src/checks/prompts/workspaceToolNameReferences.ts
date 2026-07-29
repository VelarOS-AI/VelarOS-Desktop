import { type CheckReportSection, defineCheck } from '@velaros-ai/arch-guard'
import ts from 'typescript'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, walk } from '../code-style/_shared'

const WorkspaceToolPromptFiles = new Set([
  'apps/desktop/src/main/tools/collections/workspace/KernelToolShared.ts',
  'apps/desktop/src/main/tools/collections/workspace/Kernel.tool.ts',
  'apps/desktop/src/main/tools/collections/workspace/Collection.ts',
])

const ForbiddenModelVisibleToolNamePatterns: Array<{
  pattern: RegExp
  reason: string
}> = [
  {
    pattern: /\bvelaros_workspace_[a-z_]+\b/g,
    reason: 'canonical workspace tool ids must be injected from WorkspaceKernelToolNames',
  },
  {
    pattern: /\b(?:read_file|list_files|resolve_target|build_evidence|prepare_edit|apply_edit)\b/g,
    reason: 'legacy or short workspace tool aliases are not registered tool names',
  },
]

/**
 * Workspace tool descriptions are model-facing prompt text.
 *
 * Tool ids drift quickly when descriptions or registration maps hard-code names or mention retired
 * aliases such as `list_files`. Workspace tool files must inject names from
 * `WorkspaceKernelToolNames`, keeping the prompt surface coupled to the registry's single source of
 * truth.
 */
const workspaceToolNameReferences = defineCheck({
  id: 'velaros/prompts/workspace-tool-name-references',
  title: 'Workspace tool names are injected from constants',
  description:
    'Workspace kernel tool descriptions must not hard-code canonical ids or retired aliases.',
  verifies: [
    '扫描 workspace kernel tool 共享层、桌面工具层和分类集合中的字符串字面量。',
    '禁止在模型可见描述里硬编码 velaros_workspace_* 或 list_files/prepare_edit 等旧短名。',
    '要求通过 WorkspaceKernelToolNames 动态注入真实工具名。',
  ],
  tags: ['prompts', 'tools', 'architecture'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Workspace tool name references')
    const targets = collectCodeStyleFiles(context, {
      runtimeOnly: false,
      excludePortableLibraries: false,
    }).filter((info) => WorkspaceToolPromptFiles.has(info.relativePath))

    for (const target of targets) {
      const sourceFile = getCachedSourceFile(context, target)
      walk(sourceFile, (node) => {
        for (const literal of readStringLiteralSegments(node)) {
          addForbiddenMatches(section, target.relativePath, literal)
        }
      })
    }
  },
})

function readStringLiteralSegments(node: ts.Node): Array<{ text: string; node: ts.Node }> {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [{ text: node.text, node }]

  if (!ts.isTemplateExpression(node)) return []

  const segments: Array<{ text: string; node: ts.Node }> = [
    { text: node.head.text, node: node.head },
  ]
  for (const span of node.templateSpans) {
    segments.push({ text: span.literal.text, node: span.literal })
  }
  return segments.filter((segment) => segment.text.length > 0)
}

function addForbiddenMatches(
  section: CheckReportSection,
  relativePath: string,
  literal: { text: string; node: ts.Node }
): void {
  for (const entry of ForbiddenModelVisibleToolNamePatterns) {
    entry.pattern.lastIndex = 0
    for (const match of literal.text.matchAll(entry.pattern)) {
      const token = match[0]
      const line = lineOf(literal.node.getSourceFile(), literal.node)
      section.add({
        ruleId: 'hard-coded-workspace-tool-name',
        file: relativePath,
        line,
        message: `${relativePath}:${line}: model-facing workspace tool text contains "${token}"; ${entry.reason}.`,
        fingerprintInput: `${relativePath}::${line}::${token}::${literal.text}`,
        suggestion:
          'Reference WorkspaceKernelToolNames through the description helper/template interpolation instead of writing tool names directly in strings.',
      })
    }
  }
}

export { workspaceToolNameReferences }
