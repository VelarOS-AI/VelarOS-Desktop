export const AutoMemoryShortConversationTurnLimit = 10
export const AutoMemoryExtractionMinimumTurnCount = 4
export const AutoMemoryExtractionTurnInterval = 4
export const AutoMemoryExtractionScoreThreshold = 6

export type AutoMemoryValueReason =
  | 'explicit-memory-request'
  | 'stable-profile-or-preference'
  | 'behavior-rule'
  | 'task-or-domain-state'
  | 'decision-or-correction'
  | 'procedure-or-command'
  | 'concrete-artifact'

export type AutoMemorySkipReason = 'explicit-no-memory' | 'sensitive-secret' | 'low-value'

export interface AutoMemoryValueAnalysis {
  shouldAttempt: boolean
  score: number
  reasons: AutoMemoryValueReason[]
  skipReason?: AutoMemorySkipReason
}

interface WeightedPattern {
  reason: AutoMemoryValueReason
  score: number
  pattern: RegExp
}

const ExplicitNoMemoryPatterns = [
  /(?:不要|别|不用|无需|不需要).{0,12}(?:记住|保存.*记忆|写入.*记忆|记录到记忆)/,
  /(?:don'?t|do not|no need to).{0,16}(?:remember|save.*memory|store.*memory)/i,
]

const SensitiveCredentialPatterns = [
  /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|密钥|令牌|密码)\s*[:=：]\s*['"]?[a-z0-9_./+=-]{8,}/i,
  /\b(?:sk|ghp|github_pat)_[a-z0-9_]{16,}\b/i,
  /\bsk-[a-z0-9]{16,}\b/i,
]

const QuestionValuePatterns: WeightedPattern[] = [
  {
    reason: 'explicit-memory-request',
    score: 5,
    pattern: /记住|保存.*记忆|写入.*记忆|记录到记忆|remember this|save this|store this/i,
  },
  {
    reason: 'stable-profile-or-preference',
    score: 4,
    pattern:
      /以后|下次|偏好|喜欢|不喜欢|我的名字|我叫|请叫我|我是|我的习惯|默认|prefer|preference|my name is|call me|default to/i,
  },
]

const CombinedValuePatterns: WeightedPattern[] = [
  {
    reason: 'behavior-rule',
    score: 3,
    pattern:
      /规则|约定|习惯|总是|永远|不要|优先|固定用|以后都|规范|标准|风格|语气|回复格式|代码风格|always|never|rule|convention|style|tone|format/i,
  },
  {
    reason: 'task-or-domain-state',
    score: 2,
    pattern:
      /任务|目标|计划|安排|会议|文档|报告|写作|翻译|调研|分析|客户|用户|产品|设计|业务|数据|指标|里程碑|项目|仓库|需求|方案|架构|接口|协议|配置|依赖|环境|版本|数据库|表结构|端口|脚本|工作流|构建|部署|task|goal|plan|meeting|document|report|research|analysis|customer|product|design|business|metric|deadline|project|requirement|architecture|schema|workflow|deploy/i,
  },
  {
    reason: 'decision-or-correction',
    score: 3,
    pattern:
      /结论|决策|决定|采用|选型|约束|纠错|更正|复盘|根因|原因|定位|修复|已修复|验证|测试|通过|失败|不是.*而是|应该改成|准确说|decision|constraint|correction|root cause|fixed|verified|validated|regression/i,
  },
  {
    reason: 'procedure-or-command',
    score: 3,
    pattern:
      /步骤|流程|命令|运行|执行|复现|验证方式|操作|调用|工具|接口|procedure|steps|command|run|execute|reproduce|playbook/i,
  },
  {
    reason: 'concrete-artifact',
    score: 3,
    pattern:
      /\b(?:src|app|packages|components|pages|lib|test|tests|docs|scripts|config|electron|public)\/[a-z0-9._/-]+/i,
  },
  {
    reason: 'concrete-artifact',
    score: 3,
    pattern: /\b(?:npm|pnpm|bun|yarn|node|python|pytest|cargo|go test|make)\s+[^\n]{2,}/i,
  },
]

const GreetingQuestionPatterns = [
  /^(?:你好|您好|嗨|哈喽|在吗|谢谢|感谢|好的|好|嗯|哦|收到|ok|hi|hello|hey|thanks|thank you)[。！？!?.\s]*$/i,
]

const LowValueQuestionPatterns = [
  ...GreetingQuestionPatterns,
  /^(?:继续|再来|说说|解释一下|什么意思)[。！？!?.\s]*$/i,
]

const GenericAssistantAnswerPattern =
  /有什么.*帮|可以帮你|需要我.*做|how can i help|what can i help|happy to help|不客气/i

const ImmediateExtractionReasons = new Set<AutoMemoryValueReason>([
  'explicit-memory-request',
  'stable-profile-or-preference',
  'behavior-rule',
])

export function analyzeAutoMemoryValue(question: string, answer: string): AutoMemoryValueAnalysis {
  const normalizedQuestion = normalizeText(question)
  const normalizedAnswer = normalizeText(answer)
  const combinedText = `${normalizedQuestion}\n${normalizedAnswer}`.trim()

  if (!combinedText) {
    return {
      shouldAttempt: false,
      score: 0,
      reasons: [],
      skipReason: 'low-value',
    }
  }

  if (matchesAny(ExplicitNoMemoryPatterns, normalizedQuestion)) {
    return {
      shouldAttempt: false,
      score: 0,
      reasons: [],
      skipReason: 'explicit-no-memory',
    }
  }

  if (matchesAny(SensitiveCredentialPatterns, combinedText)) {
    return {
      shouldAttempt: false,
      score: 0,
      reasons: [],
      skipReason: 'sensitive-secret',
    }
  }

  let score = 0
  const reasons: AutoMemoryValueReason[] = []
  const seenReasons = new Set<AutoMemoryValueReason>()
  const addValueSignals = (patterns: WeightedPattern[], text: string): void => {
    for (const item of patterns) {
      if (!item.pattern.test(text) || seenReasons.has(item.reason)) {
        continue
      }

      seenReasons.add(item.reason)
      reasons.push(item.reason)
      score += item.score
    }
  }

  addValueSignals(QuestionValuePatterns, normalizedQuestion)

  if (matchesAny(GreetingQuestionPatterns, normalizedQuestion) && reasons.isEmpty) {
    return {
      shouldAttempt: false,
      score: 0,
      reasons: [],
      skipReason: 'low-value',
    }
  }

  addValueSignals(CombinedValuePatterns, combinedText)

  const likelySmallTalk =
    matchesAny(LowValueQuestionPatterns, normalizedQuestion) &&
    (normalizedAnswer.length < 160 || GenericAssistantAnswerPattern.test(normalizedAnswer))
  const threshold = likelySmallTalk ? 4 : 3
  const shouldAttempt = score >= threshold

  return {
    shouldAttempt,
    score,
    reasons,
    skipReason: optionalWhenLazy(!shouldAttempt, () => 'low-value'),
  }
}

export function shouldAttemptAutoMemoryForShortConversation(
  question: string,
  answer: string
): boolean {
  return analyzeAutoMemoryValue(question, answer).shouldAttempt
}

export function shouldTriggerAutoMemoryExtraction(
  analysis: AutoMemoryValueAnalysis,
  conversationTurnCount?: number
): boolean {
  if (!analysis.shouldAttempt) {
    return false
  }

  if (analysis.reasons.some((reason) => ImmediateExtractionReasons.has(reason))) {
    return true
  }

  if (!Number.isFinite(conversationTurnCount)) {
    return true
  }

  const completedTurns = Math.max(0, Math.floor(conversationTurnCount ?? 0))
  if (completedTurns < AutoMemoryExtractionMinimumTurnCount) {
    return false
  }

  return (
    analysis.score >= AutoMemoryExtractionScoreThreshold &&
    completedTurns % AutoMemoryExtractionTurnInterval === 0
  )
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase()
}

function matchesAny(patterns: RegExp[], value: string): boolean {
  return patterns.some((pattern) => pattern.test(value))
}
