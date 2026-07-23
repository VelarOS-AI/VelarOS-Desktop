import type { ModelMessage } from 'ai'

import { isArray, isObject,isString } from '@velaros/core'
import type { ToolCategoryId } from '@velaros/core/types'
import { stripTurnContextBlocks } from '@velaros/core/utils/TurnContextFormat'

const GreetingOnlyPattern =
  /^(你好|您好|嗨|哈喽|hello|hi|hey|早上好|晚上好|下午好)[!！。.\s]*$/i
const ContinuationOnlyPattern =
  /^(继续|继续吧|继续一下|接着|接着来|往下|往下做|go on|continue|keep going)[!！。.\s]*$/i
const WorkspaceInspectPattern =
  /(读代码|看代码|去读|源码|当前实现|系统实现|代码|文件|仓库|repo|repository|source|implementation|read\s+code|inspect\s+code)/i
const WorkspaceEditPattern =
  /(修一下|修复|改一下|修改|实现一下|帮我实现|重构|补一下|bug|保存到项目|保存到工作区|写入项目|写入工作区|fix|change|implement|refactor|patch)/i
const WorkspaceExecutePattern =
  /(跑测试|验证|执行命令|命令|终端|typecheck|test|verify|run\s+test|command)/i
const BrowserPattern =
  /(localhost|https?:\/\/|网页|网站|浏览器|页面|截图|点击|打开链接|访问|browser|webpage|website|screenshot|click|visit|open\s+.+url)/i
const OfficePattern =
  /(ppt|powerpoint|演示文稿|word|docx|excel|xlsx|表格|pdf|幻灯片|presentation|spreadsheet|document)/i
const WebKnowledgePattern =
  /(联网|网页搜索|网上|最新|新闻|资料|web\s*search|latest|news|search\s+the\s+web)/i
const MemoryOrKnowledgePattern = /(记忆|知识库|知识|memory|knowledge)/i
const CapabilityUncertaintyPattern =
  /(不确定.*(怎么|如何|工具|能力|处理|修|实现|改|查|做)|不知道.*(怎么|如何|工具|能力|处理|修|实现|改|查|做)|需要哪个工具|用什么工具|哪些工具|复杂(任务|问题|场景|bug|缺陷|错误|issue)|意外情况|异常情况|uncertain|not\s+sure|which\s+tool|what\s+tool|complex\s+(task|problem|bug|issue)|unexpected|edge\s+case)/i

export type AgentIntentSignalDomain =
  | 'workspace'
  | 'browser'
  | 'office'
  | 'web'
  | 'memory'
  | 'unknown'

export interface AgentIntentDomainSignal {
  id: AgentIntentSignalDomain
  categories: ToolCategoryId[]
  requiresDiscovery: boolean
}

export interface AgentIntentSignals {
  domains: AgentIntentDomainSignal[]
  requiresWorkspaceRead: boolean
  requiresMutation: boolean
  requiresVerification: boolean
  hasCapabilityUncertainty: boolean
}

function normalizeIntentText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function extractTextFromMessageContent(content: ModelMessage['content']): string {
  if (isString(content)) return content.trim()

  if (!isArray(content)) return ''

  return content
    .map((part) => {
      if (!part || !isObject(part) ) return ''

      const record = part as { type?: unknown; text?: unknown }
      return record.type === 'text' && isString(record.text)
        ? record.text.trim()
        : ''
    })
    .filter(Boolean)
    .join('\n')
}

function extractLatestUserTextFromMessages(
  messages: readonly ModelMessage[]
): Nullable<string> {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'user') {
      continue
    }

    // <environment-context> 由宿主以 user role 附加，但明确不是用户输入。
    // 若不在意图入口剔除，其中的「记忆/页面/文件」会把单一工作区任务
    // 误判为多域任务，进而强制 tool_map 起手。
    const text = stripTurnContextBlocks(extractTextFromMessageContent(message.content))
    if (text) return text
  }

  return null
}

function isLowSignalIntentText(text: string): boolean {
  const normalized = normalizeIntentText(text)
  return (
    !normalized ||
    GreetingOnlyPattern.test(normalized) ||
    ContinuationOnlyPattern.test(normalized)
  )
}

function hasCategoryAccess(
  categoryId: ToolCategoryId,
  allowedToolCategories?: readonly ToolCategoryId[]
): boolean {
  return !allowedToolCategories || allowedToolCategories.includes(categoryId)
}

function addCategory(
  categories: Set<ToolCategoryId>,
  categoryId: ToolCategoryId,
  allowedToolCategories?: readonly ToolCategoryId[]
): void {
  if (hasCategoryAccess(categoryId, allowedToolCategories)) {
    categories.add(categoryId)
  }
}

function pushDomain(
  domains: AgentIntentDomainSignal[],
  domain: AgentIntentDomainSignal
): void {
  if (!domains.some((entry) => entry.id === domain.id)) {
    domains.push(domain)
  }
}

function detectAgentIntentSignals(
  text: string,
  allowedToolCategories?: readonly ToolCategoryId[]
): AgentIntentSignals {
  const workspaceCategories = new Set<ToolCategoryId>()
  const domains: AgentIntentDomainSignal[] = []
  const requiresWorkspaceRead = WorkspaceInspectPattern.test(text)
  const requiresMutation = WorkspaceEditPattern.test(text)
  const requiresVerification = WorkspaceExecutePattern.test(text) || requiresMutation
  const hasCapabilityUncertainty = CapabilityUncertaintyPattern.test(text)

  if (requiresWorkspaceRead) {
    addCategory(workspaceCategories, 'workspace-inspect', allowedToolCategories)
  }
  if (requiresMutation) {
    addCategory(workspaceCategories, 'workspace-inspect', allowedToolCategories)
    addCategory(workspaceCategories, 'workspace-edit', allowedToolCategories)
  }
  if (requiresVerification) {
    addCategory(workspaceCategories, 'workspace-inspect', allowedToolCategories)
    addCategory(workspaceCategories, 'workspace-execute', allowedToolCategories)
  }
  if (workspaceCategories.size > 0) {
    pushDomain(domains, {
      id: 'workspace',
      categories: [...workspaceCategories],
      requiresDiscovery: true,
    })
  }

  if (BrowserPattern.test(text)) {
    pushDomain(domains, { id: 'browser', categories: [], requiresDiscovery: true })
  }
  if (OfficePattern.test(text)) {
    pushDomain(domains, { id: 'office', categories: [], requiresDiscovery: true })
  }
  if (WebKnowledgePattern.test(text)) {
    pushDomain(domains, { id: 'web', categories: [], requiresDiscovery: true })
  }
  if (MemoryOrKnowledgePattern.test(text)) {
    pushDomain(domains, { id: 'memory', categories: [], requiresDiscovery: true })
  }
  if (hasCapabilityUncertainty) {
    pushDomain(domains, { id: 'unknown', categories: [], requiresDiscovery: true })
  }

  return {
    domains,
    requiresWorkspaceRead,
    requiresMutation,
    requiresVerification,
    hasCapabilityUncertainty,
  }
}

export {
  detectAgentIntentSignals,
  extractLatestUserTextFromMessages,
  extractTextFromMessageContent,
  isLowSignalIntentText,
  normalizeIntentText,
}
