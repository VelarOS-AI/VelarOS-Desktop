import type { ModelMessage } from 'ai'

import { parseOptionalThinkingDepth } from '@velaros/core/constants/typedFieldAsserts'
import type { AgentDeveloperContext, SessionLineageContext, ThinkingDepth } from '@velaros/core/types'

import { extractTextFromMessageContent } from './IntentSignals'

type CodingContextMemoryMode = 'auto' | 'off' | 'scoped' | 'standard' | 'deep'

interface CodingContextCollectOptions {
  /** auto 会按任务特征决定是否做深度记忆/知识召回。 */
  memoryMode?: CodingContextMemoryMode
  /** 调用来源，用于识别内部工作台探针/短任务。 */
  developerContext?: LooseOptional<AgentDeveloperContext>
  /** 当前会话运行策略；auto 召回会跟随策略收窄或放大。 */
  thinkingDepth?: LooseOptional<ThinkingDepth>
  /** 当前可见 session 历史的分支/检查点血缘。 */
  sessionLineage?: LooseOptional<SessionLineageContext>
}

type ResolvedCodingContextMemoryMode = Exclude<CodingContextMemoryMode, 'auto'>

interface CodingContextRecallBudget {
  sessionSearchLimit: number
  sessionReturnLimit: number
  sessionMinScore: number
  knowledgeSearchLimit: number
  knowledgeReturnLimit: number
  codeKnowledgeSearchLimit: number
  codeKnowledgeReturnLimit: number
}

interface CodingContextCollectionPolicy {
  memoryMode: ResolvedCodingContextMemoryMode
  reason: string
  recallBudget: CodingContextRecallBudget
  projectMemory: boolean
  taskMemory: boolean
  structuralPaths: boolean
  sessionMemory: boolean
  knowledge: boolean
  codeKnowledge: boolean
  verificationPlan: boolean
}

interface ResolveCodingContextCollectionPolicyInput {
  messages: readonly ModelMessage[]
  options: CodingContextCollectOptions
  taskPathHints: readonly string[]
  symbolHints: readonly string[]
}

function collectRecentCodingContextUserText(messages: readonly ModelMessage[]): string {
  return messages
    .filter((message) => message.role === 'user')
    .slice(-3)
    .map((message) => extractTextFromMessageContent(message.content))
    .join('\n')
}

function resolveCodingContextCollectionPolicy(
  input: ResolveCodingContextCollectionPolicyInput
): CodingContextCollectionPolicy {
  const promptText = collectRecentCodingContextUserText(input.messages)
  const wantsMemory = hasMemoryRecallIntent(promptText)
  const wantsBroadContext = hasBroadContextIntent(promptText)
  const requestedMode = input.options.memoryMode ?? 'auto'
  const thinkingDepthPolicy = resolveThinkingDepthPolicy(input.options.thinkingDepth)
  if (requestedMode !== 'auto') return createCollectionPolicy(
      requestedMode,
      'explicit',
      resolveRecallBudget(promptText, requestedMode, wantsMemory, wantsBroadContext)
    )

  const isTrivialInput = hasTrivialInput(promptText)
  const hasTaskHints = !input.taskPathHints.isEmpty
  const isLightTask = hasLightweightIntent(promptText)
  const isInternalWorkbench = input.options.developerContext === 'dev-workbench'

  const createPolicy = (memoryMode: ResolvedCodingContextMemoryMode, reason: string) =>
    createCollectionPolicy(
      memoryMode,
      reason,
      resolveRecallBudget(promptText, memoryMode, wantsMemory, wantsBroadContext)
    )
  const createProjectOnlyPolicy = (reason: string) => ({
    ...createPolicy('off', reason),
    projectMemory: true,
  })

  switch (thinkingDepthPolicy) {
    case 'off':
      return createProjectOnlyPolicy('run-strategy-fast')
    case 'deep':
      return createPolicy('deep', 'run-strategy-deep')
    default:
      break
  }

  if (!wantsMemory && !wantsBroadContext && isTrivialInput) return createProjectOnlyPolicy('trivial-input')

  if (!wantsMemory && !wantsBroadContext && isInternalWorkbench && isLightTask) return createProjectOnlyPolicy('internal-light-task')

  if (!wantsMemory && !wantsBroadContext && hasTaskHints && isLightTask) return createPolicy('scoped', 'path-scoped-task')

  if (!wantsMemory && !wantsBroadContext && input.symbolHints.isEmpty && isLightTask) return createPolicy('scoped', 'light-task')

  return createPolicy(wantsMemory || wantsBroadContext ? 'deep' : 'standard', 'default')
}

function resolveThinkingDepthPolicy(
  thinkingDepth?: LooseOptional<ThinkingDepth>
): 'normal' | 'off' | 'deep' {
  switch (parseOptionalThinkingDepth(thinkingDepth, 'options.thinkingDepth') ?? 'balanced') {
    case 'fast':
      return 'off'
    case 'deep':
      return 'deep'
    case 'balanced':
      return 'normal'
  }
}

function createCollectionPolicy(
  memoryMode: ResolvedCodingContextMemoryMode,
  reason: string,
  recallBudget: CodingContextRecallBudget
): CodingContextCollectionPolicy {
  switch (memoryMode) {
    case 'off':
      return {
        memoryMode,
        reason,
        recallBudget,
        projectMemory: false,
        taskMemory: false,
        structuralPaths: false,
        sessionMemory: false,
        knowledge: false,
        codeKnowledge: false,
        verificationPlan: true,
      }
    case 'scoped':
      return {
        memoryMode,
        reason,
        recallBudget,
        projectMemory: true,
        taskMemory: true,
        structuralPaths: true,
        sessionMemory: false,
        knowledge: false,
        codeKnowledge: false,
        verificationPlan: true,
      }
    default:
      return {
        memoryMode,
        reason,
        recallBudget,
        projectMemory: true,
        taskMemory: true,
        structuralPaths: true,
        sessionMemory: true,
        knowledge: true,
        codeKnowledge: true,
        verificationPlan: true,
      }
  }
}

function resolveRecallBudget(
  promptText: string,
  memoryMode: ResolvedCodingContextMemoryMode,
  wantsMemory: boolean,
  wantsBroadContext: boolean
): CodingContextRecallBudget {
  const complexity = getRecallComplexity(promptText)
  const isDeep = memoryMode === 'deep' || wantsMemory || wantsBroadContext
  const baseSessionSearchLimit = complexity === 'small' ? 3 : complexity === 'medium' ? 5 : 8
  const baseSessionReturnLimit = complexity === 'small' ? 2 : complexity === 'medium' ? 3 : 4

  return {
    sessionSearchLimit: isDeep ? Math.max(baseSessionSearchLimit, 8) : baseSessionSearchLimit,
    sessionReturnLimit: isDeep ? Math.max(baseSessionReturnLimit, 4) : baseSessionReturnLimit,
    sessionMinScore: 0.005,
    knowledgeSearchLimit: isDeep ? 6 : complexity === 'small' ? 3 : 4,
    knowledgeReturnLimit: isDeep ? 4 : complexity === 'small' ? 2 : 3,
    codeKnowledgeSearchLimit: isDeep ? 7 : complexity === 'small' ? 4 : 5,
    codeKnowledgeReturnLimit: isDeep ? 5 : complexity === 'small' ? 3 : 4,
  }
}

function getRecallComplexity(promptText: string): 'small' | 'medium' | 'large' {
  const trimmed = promptText.trim()
  const wordCount = trimmed.split(/\s+/).filter((part) => !part.isBlank).length
  const charCount = trimmed.length

  if (charCount <= 30 || wordCount <= 5) return 'small'

  if (charCount <= 120 || wordCount <= 20) return 'medium'

  return 'large'
}

function hasMemoryRecallIntent(text: string): boolean {
  return /记忆|回忆|召回|历史|上次|之前|以前|继续|偏好|约定|经验|近期|最近|memory|recall|remember|previous|last\s+time|history|preference/i.test(
    text
  )
}

function hasTrivialInput(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.isBlank) return true

  return (
    trimmed.length <= 12 &&
    /^(hi|hello|hey|你好|您好|嗨|在吗|在不在|ok|okay|好的|谢谢|thanks|help|帮助|测试|test|\/|\.)[!！。.\s]*$/i.test(
      trimmed
    )
  )
}

function hasBroadContextIntent(text: string): boolean {
  return /架构|设计|全局|整体|模块|影响面|排查|根因|分析|重构|方案|上下文|背景|复杂|architecture|design|global|overall|module|impact|investigate|debug|root\s+cause|refactor|context/i.test(
    text
  )
}

function hasLightweightIntent(text: string): boolean {
  return /探针|冒烟|只读|不要修改|不修改|检查一下|看一下|验证一下|试试看|发个任务|probe|smoke|read[-\s]?only|do\s+not\s+(edit|modify)|no\s+changes/i.test(
    text
  )
}

export { collectRecentCodingContextUserText, resolveCodingContextCollectionPolicy }
export type {
  CodingContextCollectionPolicy,
  CodingContextCollectOptions,
  CodingContextMemoryMode,
  CodingContextRecallBudget,
  ResolveCodingContextCollectionPolicyInput,
  ResolvedCodingContextMemoryMode,
}
