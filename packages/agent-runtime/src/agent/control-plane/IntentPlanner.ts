import type { ModelMessage } from 'ai'

import type { AgentIntentDomain, AgentIntentPlan, AgentRunPlanLedgerEntry } from './AgentRunPlan'
import { createAgentRunPlanLedgerEntry } from './AgentRunPlanLedger'

const GreetingOnlyPattern =
  /^(你好|您好|嗨|哈喽|hello|hi|hey|早上好|晚上好|下午好)[!！。.\s]*$/i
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
const MemoryKnowledgePattern = /(记忆|知识库|知识|memory|knowledge)/i
const CapabilityUncertaintyPattern =
  /(不确定.*(工具|能力)|不知道.*(工具|能力)|需要哪个工具|用什么工具|哪些工具|复杂(任务|问题|场景)|意外情况|异常情况|uncertain|not\s+sure|which\s+tool|what\s+tool|complex\s+(task|problem)|unexpected|edge\s+case)/i

export interface PlanAgentIntentInput {
  messages: ModelMessage[]
}

function normalizeIntentText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function extractLatestUserText(messages: readonly ModelMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'user') {
      continue
    }

    if (typeof message.content === 'string') {
      return message.content
    }

    if (Array.isArray(message.content)) {
      return message.content
        .map((part) =>
          part && typeof part === 'object' && 'text' in part && typeof part.text === 'string'
            ? part.text
            : ''
        )
        .join('\n')
    }
  }

  return ''
}

function pushDomain(domains: AgentIntentDomain[], domain: AgentIntentDomain): void {
  if (!domains.includes(domain)) {
    domains.push(domain)
  }
}

function createLowSignalIntent(latestUserText: string): AgentIntentPlan {
  return {
    latestUserText,
    domains: [],
    complexity: 'low',
    confidence: 'low',
    requiresEvidence: false,
    requiresWorkspaceRead: false,
    requiresToolDiscovery: false,
    requiresMutation: false,
    requiresVerification: false,
  }
}

function resolveComplexity(domains: readonly AgentIntentDomain[]): AgentIntentPlan['complexity'] {
  if (domains.length === 0) {
    return 'low'
  }
  return domains.length === 1 ? 'single-domain' : 'multi-domain'
}

function planAgentIntent(input: PlanAgentIntentInput): AgentIntentPlan {
  const latestUserText = normalizeIntentText(extractLatestUserText(input.messages))
  if (!latestUserText || GreetingOnlyPattern.test(latestUserText)) {
    return createLowSignalIntent(latestUserText)
  }

  const domains: AgentIntentDomain[] = []
  const requiresWorkspaceRead = WorkspaceInspectPattern.test(latestUserText)
  const requiresMutation = WorkspaceEditPattern.test(latestUserText)
  const requiresVerification = WorkspaceExecutePattern.test(latestUserText) || requiresMutation

  if (requiresWorkspaceRead || requiresMutation || requiresVerification) {
    pushDomain(domains, 'workspace')
  }
  if (BrowserPattern.test(latestUserText)) {
    pushDomain(domains, 'browser')
  }
  if (OfficePattern.test(latestUserText)) {
    pushDomain(domains, 'office')
  }
  if (WebKnowledgePattern.test(latestUserText)) {
    pushDomain(domains, 'web')
  }
  if (MemoryKnowledgePattern.test(latestUserText)) {
    pushDomain(domains, 'memory')
  }
  if (domains.length === 0 && CapabilityUncertaintyPattern.test(latestUserText)) {
    pushDomain(domains, 'unknown')
  }

  const requiresWorkspaceEvidence = requiresWorkspaceRead || requiresMutation || requiresVerification

  return {
    latestUserText,
    domains,
    complexity: resolveComplexity(domains),
    confidence: domains.includes('unknown') || domains.length === 0 ? 'low' : 'medium',
    requiresEvidence: requiresWorkspaceEvidence,
    requiresWorkspaceRead: requiresWorkspaceEvidence,
    requiresToolDiscovery: domains.length > 0,
    requiresMutation,
    requiresVerification,
  }
}

function buildIntentLedger(intent: AgentIntentPlan): AgentRunPlanLedgerEntry[] {
  return [
    createAgentRunPlanLedgerEntry({
      source: 'intent',
      action: 'classify',
      reason: intent.requiresToolDiscovery
        ? 'latest user request requires capability planning'
        : 'latest user request does not require tool discovery',
      details: {
        domains: intent.domains,
        complexity: intent.complexity,
        confidence: intent.confidence,
      },
    }),
  ]
}

export { buildIntentLedger, planAgentIntent }
