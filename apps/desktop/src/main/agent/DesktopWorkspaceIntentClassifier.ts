import type {
  CapabilityIntentClassifier,
  CapabilityIntentSignal,
} from '@velaros-ai/agent'
import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import {
  getDefaultSpaceForBinding,
  getSpaceDescriptor,
  type SpaceToolScope,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  parseOptionalWorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import { BrowserBundleMemberIds } from '@shared/capabilities/DesktopToolSpacePolicy'

const ActionPattern =
  /(?:读取|查看|检查|确认|验证|搜索|查找|列出|统计|分析|运行|执行|启动|停止|创建|生成|转换|写入|写明|保存|修改|更新|重命名|移动|复制|删除|导出|下载|上传|打开|点击|输入|滚动|导航|访问|提取|抓取|监控|等待|read|inspect|check|verify|search|find|list|count|analy[sz]e|run|execute|start|stop|create|generate|convert|write|save|edit|update|rename|move|copy|delete|remove|export|download|upload|open|click|type|scroll|navigate|visit|extract|monitor|wait)/i
const MutationPattern =
  /(?:创建|生成|转换|写入|写明|保存|修改|更新|重命名|移动|复制|删除|导出|下载|上传|点击|输入|create|generate|convert|write|save|edit|update|rename|move|copy|delete|remove|export|download|upload|click|type)/i
const ValidationPattern =
  /(?:检查|确认|验证|测试|对比|确保|check|confirm|verify|validate|test|compare|ensure)/i
const ExecutionPattern =
  /(?:命令|脚本|运行|执行|终端|shell|command|script|run|execute|terminal)/i
const ProcessPattern = /(?:进程|端口|服务|后台任务|process|port|service|background job)/i
const FilePattern =
  /(?:文件|目录|路径|日志|输出|输入|文件夹|file|directory|folder|path|log|output|input|\.json|\.txt|\.csv|\.md|\.ya?ml)/i
const CodePattern =
  /(?:代码|符号|定义|引用|类型|依赖|源码|code|symbol|definition|reference|type|dependency|source)/i
const WebPattern = /(?:网页|网站|网址|链接|公开页面|web|website|url|https?:\/\/)/i
const WebActionPattern =
  /(?:打开|访问|导航|点击|输入|滚动|抓取|提取|读取|查看|检查|搜索|监控|open|visit|navigate|click|type|scroll|extract|read|inspect|check|search|monitor)/i
const OfficePattern =
  /(?:文档|表格|演示|幻灯片|PDF|docx|xlsx|pptx|document|spreadsheet|presentation)/i
const OfficeOutputPattern = Object.freeze({
  word: /output\/[^\s，；。]+\.docx\b/i,
  spreadsheet: /output\/[^\s，；。]+\.xlsx\b/i,
  presentation: /output\/[^\s，；。]+\.pptx\b/i,
  pdf: /output\/[^\s，；。]+\.pdf\b/i,
})
const OfficeConversionPattern = Object.freeze({
  wordToPdf: /input\/[^\s，；。]+\.docx\b.*output\/[^\s，；。]+\.pdf\b/i,
  pdfToWord: /input\/[^\s，；。]+\.pdf\b.*output\/[^\s，；。]+\.docx\b/i,
  documentToMarkdown:
    /input\/[^\s，；。]+\.(?:docx|xlsx|pptx|pdf)\b.*output\/[^\s，；。]+\.md\b/i,
})
const OfficePdfEditPattern = /(?:水印|编辑|watermark|edit)/i
const OfficePdfExtractPattern = /(?:提取|extract)/i
const OfficePreviewPattern = /(?:预览|preview)/i
const SchedulingPattern =
  /(?:计划任务|定时任务|定时|调度|提醒|schedule|scheduled|recurr|rrule)/i

const NegativeActionPattern = /(?:不要|不得|禁止|避免|无需|不用|别|never|do not|don't|must not)/i
const FileReadActionPattern = /(?:读取|查看|打开|read|inspect|open)/i
const FileCreateActionPattern =
  /(?:创建|生成|写入|写明|保存(?:到|为)?|输出(?:到|为)|记录到|create|generate|write|save|output to)/i
const FileEditActionPattern =
  /(?:修改|更新|替换|插入|重命名|移动|复制|删除|edit|update|replace|insert|rename|move|copy|delete|remove)/i
const FileWriteActionPattern = new RegExp(
  `${FileCreateActionPattern.source}|${FileEditActionPattern.source}`,
  'i'
)

function positiveClauses(text: string): string[] {
  return text
    .split(/[，,；;。!！?？\n]|(?:\s\.\s)/)
    .map((clause) => clause.trim())
    .filter((clause) => !!clause && !NegativeActionPattern.test(clause))
}

function clauseMatches(clause: string, patterns: readonly RegExp[]): boolean {
  return patterns.every((pattern) => pattern.test(clause))
}

function hasPositiveClause(text: string, ...patterns: RegExp[]): boolean {
  return positiveClauses(text).some((clause) => clauseMatches(clause, patterns))
}

function extractExplicitActionIds(text: string): string[] {
  return [
    ...new Set(
      positiveClauses(text).flatMap(
        (clause) => clause.match(/\b(?:system|project|browser):[a-z][a-z0-9_-]*\b/gi) ?? []
      )
    ),
  ]
}

function minimumWorkspaceActionIds(
  toolScope: SpaceToolScope,
  text: string
): string[] {
  const actionIds = extractExplicitActionIds(text)
  const add = (actionId: string, condition: boolean): void => {
    if (condition && !actionIds.includes(actionId)) actionIds.push(actionId)
  }

  if (toolScope === 'system') {
    add(
      'system:read',
      hasPositiveClause(text, FilePattern, FileReadActionPattern) ||
        hasPositiveClause(text, /(?:\binput\/|源文件)/i, /(?:根据|基于|从|依照|using|from|based on)/i)
    )
    add('system:run', hasPositiveClause(text, ExecutionPattern, ActionPattern))
    add(
      'system:write',
      hasPositiveClause(text, FilePattern, FileWriteActionPattern) &&
        !hasPositiveClause(text, OfficePattern, FileWriteActionPattern)
    )
    const wordToPdf = hasPositiveClause(text, OfficeConversionPattern.wordToPdf)
    const pdfToWord = hasPositiveClause(text, OfficeConversionPattern.pdfToWord)
    const documentToMarkdown = hasPositiveClause(
      text,
      OfficeConversionPattern.documentToMarkdown
    )
    const editPdf = hasPositiveClause(text, OfficeOutputPattern.pdf, OfficePdfEditPattern)
    const extractPdf = hasPositiveClause(text, /\.pdf\b/i, OfficePdfExtractPattern)
    const previewOffice = hasPositiveClause(text, OfficePattern, OfficePreviewPattern)
    add('office:convert_word_to_pdf', wordToPdf)
    add('office:convert_pdf_to_word', pdfToWord)
    add('office:convert_document_to_markdown', documentToMarkdown)
    add('office:edit_pdf_document', editPdf)
    add('office:extract_pdf_text', extractPdf)
    add('office:preview_document', previewOffice)
    add(
      'office:create_word_document',
      hasPositiveClause(text, OfficeOutputPattern.word, FileCreateActionPattern) && !pdfToWord
    )
    add(
      'office:create_spreadsheet',
      hasPositiveClause(text, OfficeOutputPattern.spreadsheet, FileCreateActionPattern)
    )
    add(
      'office:create_presentation',
      hasPositiveClause(text, OfficeOutputPattern.presentation, FileCreateActionPattern)
    )
    add(
      'office:create_latex_pdf',
      hasPositiveClause(text, OfficeOutputPattern.pdf, FileCreateActionPattern) &&
        !wordToPdf &&
        !editPdf
    )
  } else if (toolScope !== 'browser' && toolScope !== 'engine') {
    add('project:read', hasPositiveClause(text, FilePattern, FileReadActionPattern))
    add('project:run', hasPositiveClause(text, ExecutionPattern, ActionPattern))
    add('project:write', hasPositiveClause(text, FilePattern, FileCreateActionPattern))
    add(
      'project:edit',
      hasPositiveClause(text, FileEditActionPattern) &&
        (hasPositiveClause(text, FilePattern, FileEditActionPattern) ||
          hasPositiveClause(text, CodePattern, FileEditActionPattern))
    )
  }

  return actionIds
}

function addCategory(
  categories: ToolCategoryId[],
  categoryId: ToolCategoryId,
  condition = true
): void {
  if (condition && !categories.includes(categoryId)) categories.push(categoryId)
}

function categoriesForScope(
  toolScope: SpaceToolScope,
  text: string,
  mutation: boolean
): ToolCategoryId[] {
  const categories: ToolCategoryId[] = []
  if (toolScope === 'system') {
    addCategory(categories, 'system-files', hasPositiveClause(text, FilePattern, ActionPattern))
    addCategory(
      categories,
      'system-execution',
      hasPositiveClause(text, ExecutionPattern, ActionPattern)
    )
    addCategory(categories, 'system-processes', hasPositiveClause(text, ProcessPattern, ActionPattern))
    addCategory(categories, 'scheduling', hasPositiveClause(text, SchedulingPattern, ActionPattern))
    addCategory(categories, 'web', hasPositiveClause(text, WebPattern, WebActionPattern))
    addCategory(categories, 'office', hasPositiveClause(text, OfficePattern, ActionPattern))
    if (categories.length === 0) categories.push('system-files')
    return categories
  }

  // 浏览器七页职责分类都是该空间的 space-base：意图命中就整套给，虚拟 bundle id 不外泄。
  if (toolScope === 'browser') return [...BrowserBundleMemberIds]

  addCategory(categories, 'project-files', hasPositiveClause(text, FilePattern, ActionPattern) || !mutation)
  addCategory(categories, 'project-changes', mutation)
  addCategory(
    categories,
    'project-execution',
    hasPositiveClause(text, ExecutionPattern, ActionPattern) ||
      hasPositiveClause(text, ValidationPattern)
  )
  addCategory(categories, 'development-code', hasPositiveClause(text, CodePattern, ActionPattern))
  if (categories.length === 0) categories.push('project-files')
  return categories
}

const DesktopWorkspaceIntentClassifier: CapabilityIntentClassifier = {
  id: 'velaros.desktop.workspace-intent',
  classify: (text, context): readonly CapabilityIntentSignal[] => {
    if (!ActionPattern.test(text)) return []
    const scope = parseOptionalWorkspaceSpaceKind(context?.scopeId)
    if (!scope) return []
    const descriptor = getSpaceDescriptor(scope)
    if (descriptor.toolScope === 'engine') return []

    const domainId = getDefaultSpaceForBinding(descriptor.binding)
    const mutation = hasPositiveClause(text, MutationPattern)
    return [
      {
        domainId,
        categoryIds: categoriesForScope(descriptor.toolScope, text, mutation),
        requiresDiscovery: true,
        requiresEvidence: true,
        requiresMutation: mutation,
        requiresValidation: hasPositiveClause(text, ValidationPattern),
        minimumActionIds: minimumWorkspaceActionIds(descriptor.toolScope, text),
      },
    ]
  },
}

export { DesktopWorkspaceIntentClassifier }
