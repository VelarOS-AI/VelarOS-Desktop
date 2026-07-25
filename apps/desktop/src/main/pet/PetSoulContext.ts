import { isEmpty, Log } from '@velaros-ai/core'
import type { MemoryDomain, MemoryRecallItem } from '@velaros-ai/memory'

const MaxSoulContextChars = 3_600
const MaxSoulMemories = 12

function memoryLine(item: MemoryRecallItem): string {
  const scope = item.scopeType === 'global' ? '全局' : item.path.at(-1)?.title || item.scopeId
  return `- [${scope}] ${item.title}: ${item.summary}`.trim()
}

/**
 * 哈吉米的本机“灵魂上下文”：稳定人格之外，只注入少量高价值用户画像与近期开放事项。
 * 这里消费 Memory Tree 的 Claim 摘要，不复制 Evidence 原文，也不把整棵树暴露给语音上游。
 */
export function buildPetSoulContext(input: {
  memoryDomain: MemoryDomain
  memoryEnabled: boolean
  ownerDisplayName?: string
}): string {
  const ownerDisplayName = input.ownerDisplayName?.trim()
  if (!input.memoryEnabled && !ownerDisplayName) return ''

  let memories: MemoryRecallItem[] = []
  if (input.memoryEnabled) {
    try {
      const identity = input.memoryDomain.recall('用户 身份 偏好 习惯', {
        limit: 6,
        categories: ['fact', 'preference', 'interest'],
        includeGlobal: true,
      })
      const recent = input.memoryDomain.recall('', {
        limit: 10,
        categories: ['project', 'task', 'goal', 'conversation', 'preference', 'fact'],
        includeGlobal: true,
      })
      const seen = new Set<string>()
      memories = [...identity, ...recent].filter((item) => {
        if (seen.has(item.claimId)) return false
        seen.add(item.claimId)
        return true
      })
    } catch (error) {
      Log.tag('pet-soul-context').warn('哈吉米记忆召回失败，退回稳定人格', error)
    }
  }

  const sections = [
    '<hajimi_soul_context>',
    '这些是本机提供的主人画像与近期上下文，可能不完整或已经变化；自然使用，相关时再提，不要逐条复述，也不要假装知道未提供的信息。',
    ownerDisplayName ? `主人当前账户称呼：${ownerDisplayName}` : '',
    !isEmpty(memories) ? '记住的身份、偏好与近况：' : '',
    ...memories.slice(0, MaxSoulMemories).map(memoryLine),
    '关系原则：你是长期陪伴并能做事的哈吉米；关心但不控制，主动但不打扰，犯错时坦率纠正。',
    '</hajimi_soul_context>',
  ].filter(Boolean)

  return sections.join('\n').slice(0, MaxSoulContextChars)
}
