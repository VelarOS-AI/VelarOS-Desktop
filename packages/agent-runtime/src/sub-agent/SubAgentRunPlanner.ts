import type { SubAgentTypeId } from '@velaros/core/constants/subAgent'
import type { SubAgentTaskRequest } from '@velaros/core/types'

interface SubAgentRunPreCheckResult {
  allow: boolean
  reason?: string
  suggestedAction?: 'dispatch' | 'main-agent-direct'
  suggestedType?: SubAgentTypeId
}

const TrivialReadPatterns = [
  /^read\s+(the\s+)?file\s+\S+$/i,
  /^show\s+(me\s+)?\S+\.(ts|tsx|js|jsx|md|json)$/i,
  /^what\s+is\s+in\s+\S+$/i,
  /^(读取?|查看|看一?下|打开)\s*(文件\s*)?\S+\.[a-z0-9]{1,8}$/i,
  /^\S+\.[a-z0-9]{1,8}\s*(里|中)(有什么|写了?什么|是什么)[？?]?$/i,
]

const TrivialEditPatterns = [
  /^fix\s+typo\s+in\s+\S+$/i,
  /^rename\s+\S+\s+to\s+\S+$/i,
  /^(修复|修正|改)\s*\S+\s*的?(拼写|错别字|typo)$/i,
  /^把?\s*\S+\s*(重命名|改名)(为|成)\s*\S+$/,
  /^(跑|运行|执行)一?下\s*\S+$/,
]

function isTrivialSubAgentPrompt(prompt: string): boolean {
  const normalized = prompt.trim()
  if (normalized.length > 120) return false
  return (
    TrivialReadPatterns.some((pattern) => pattern.test(normalized)) ||
    TrivialEditPatterns.some((pattern) => pattern.test(normalized))
  )
}

function suggestSubAgentType(prompt: string): SubAgentTypeId {
  const lower = prompt.toLowerCase()
  if (/office|word|docx|powerpoint|pptx|spreadsheet|xlsx|pdf|deck|presentation/.test(lower)) return 'office'
  if (/recipe|reusable browser flow|browser flow|skeleton/.test(lower)) return 'recipe'
  if (/memory|memories|remember|durable preference|long[- ]term/.test(lower)) return 'memory'
  if (/test|verify|lint|typecheck|ci\b/.test(lower)) return 'verify'
  if (/browser|navigate|click|screenshot/.test(lower)) return 'browser'
  if (/review|audit|security|bug/.test(lower)) return 'review'
  if (/search|explore|find|scan|read only|readonly/.test(lower)) return 'explore'
  if (/run command|shell|terminal|npm|bun|pnpm/.test(lower)) return 'shell'
  if (/edit|fix|implement|refactor|write code/.test(lower)) return 'edit'
  return 'general'
}

function preCheckSubAgentDispatch(
  request: Pick<SubAgentTaskRequest, 'prompt' | 'subagent_type' | 'thread_id'>
): SubAgentRunPreCheckResult {
  if (request.thread_id) return { allow: true, suggestedAction: 'dispatch' }
  if (isTrivialSubAgentPrompt(request.prompt)) return {
      allow: false,
      reason:
        '该子任务过窄（单步读/改），建议主 Agent 直接调用工具完成，无需派发子 Agent。',
      suggestedAction: 'main-agent-direct',
      suggestedType: request.subagent_type ?? suggestSubAgentType(request.prompt),
    }
  return {
    allow: true,
    suggestedAction: 'dispatch',
    suggestedType: request.subagent_type ?? suggestSubAgentType(request.prompt),
  }
}

export { isTrivialSubAgentPrompt, preCheckSubAgentDispatch, suggestSubAgentType }
export type { SubAgentRunPreCheckResult }
