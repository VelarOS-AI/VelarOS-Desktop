import type { ModelMessage } from 'ai'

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

function extractTextFromModelContent(content: ModelMessage['content']): string {
  if (isString(content)) {
    return content
  }

  if (!isArray(content)) {
    return ''
  }

  return content
    .map((part) => {
      if (!part || !isObject(part)) {
        return ''
      }

      const record = part as { type?: unknown; text?: unknown }
      return record.type === 'text' ? String(record.text ?? '') : ''
    })
    .filter(Boolean)
    .join('\n')
}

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

    const text = extractTextFromModelContent(message.content).trim()
    if (!text || isGeneratedUserMessage(text)) {
      continue
    }

    return text
  }

  return null
}

function detectPlanRequest(messages: ModelMessage[]): boolean {
  const text = extractLatestRealUserText(messages)
  if (!text) {
    return false
  }

  return PLAN_REQUEST_PATTERN.test(text) && !PLAN_REQUEST_NEGATION_PATTERN.test(text)
}

export { detectPlanRequest }
export { detectPlanRequest as detectPlanRequestFromMessages }
