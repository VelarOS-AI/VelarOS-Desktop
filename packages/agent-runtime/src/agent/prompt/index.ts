import type { ModelMessage } from 'ai'

import { extractTextFromMessageContent } from '../IntentSignals'

import { extractLatestUserText } from './browser-intent'

export { renderBrowserUserActivityNote } from './browser-activity'
export type {
  BrowserWorkspaceAssetFileApi,
  BrowserWorkspaceAssetGroup,
  BrowserWorkspaceAssetSummary,
} from './browser-assets'
export { summarizeBrowserAssets, summarizeBrowserWorkspaceAssets } from './browser-assets'
export type { BrowserIntentHint } from './browser-intent'
export {
  detectBrowserIntent,
  detectBrowserIntentHint,
  extractLatestUserText,
  extractTargetUrl,
} from './browser-intent'
export type {
  DevEnvironmentPromptRoleResolution,
  DevEnvironmentPromptState,
  DevEnvironmentPromptToolContext,
} from './dev-env'
export {
  AgentDevEnvironmentPromptHelper,
  AgentDevEnvironmentPromptHelper as DevEnvPrompt,
} from './dev-env'
export type {
  ProjectAiRulesContext,
  ProjectAiRulesFile,
  ProjectAiRulesScanOptions,
  ProjectAiRulesSourceKind,
} from './project-ai-rules'
export {
  AgentProjectAiRulesPromptHelper,
  ProjectAiRulesPrompt,
  ProjectAiRulesSourceLabels,
  scanProjectAiRules,
} from './project-ai-rules'

const PLAN_REQUEST_PATTERN = /计划|规划|\bplans?\b|\bplanning\b/i
const PLAN_REQUEST_NEGATION_PATTERN =
  /(不要|别|无需|不需要|不用|别用|不要用).{0,12}(计划|规划)|\b(no|without|dont|don't|do not|skip|avoid)\b.{0,24}\b(plans?|planning)\b/i
const GENERATED_USER_MESSAGE_PREFIXES = [
  '当前任务中你已经修改了工作区文件',
  '当前任务已经进入收尾检查',
  '自动验证未能运行',
  '自动验证运行失败',
  '验证未通过',
  '继续处理刚才的任务',
  '继续处理当前任务',
]
const VisualWidgetIntentPattern =
  /(可视化|图表|图形|流程图|架构图|时序图|关系图|脑图|甘特图|仪表盘|交互组件|小组件|画一?个|绘制|生成.*图|widget|visuali[sz]e|diagram|flowchart|chart|dashboard|canvas|svg|draw|plot)/i
const VisualWidgetNegationPattern =
  /(不要|不用|无需|别).{0,12}(图|图表|可视化|widget|组件)|\b(no|without|skip|avoid)\b.{0,24}\b(widget|diagram|chart|visual)/i

function isGeneratedUserMessage(text: string): boolean {
  const normalized = text.trim()
  return GENERATED_USER_MESSAGE_PREFIXES.some((prefix) => normalized.startsWith(prefix))
}

function extractLatestRealUserText(messages: ModelMessage[]): Nullable<string> {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'user') {
      continue
    }

    const text = extractTextFromMessageContent(message.content).trim()
    if (!text || isGeneratedUserMessage(text)) {
      continue
    }

    return text
  }

  return null
}

function detectPlanRequest(messages: ModelMessage[]): boolean {
  const text = extractLatestRealUserText(messages)
  if (!text) return false

  return PLAN_REQUEST_PATTERN.test(text) && !PLAN_REQUEST_NEGATION_PATTERN.test(text)
}

function detectWidgetRequest(messages: ModelMessage[]): boolean {
  const latestUserText = extractLatestUserText(messages)
  if (!latestUserText) return false

  return (
    VisualWidgetIntentPattern.test(latestUserText) &&
    !VisualWidgetNegationPattern.test(latestUserText)
  )
}

export { detectPlanRequest, detectPlanRequest as detectPlanRequestFromMessages }
export { detectWidgetRequest, detectWidgetRequest as detectWidgetRequestFromMessages }
