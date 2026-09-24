import {
  isEmpty,
  isNonBlankString,
  isFiniteNumber,
  isRecord,
  isString,
  truncate,
} from '@velaros-ai/core'
import { stringifyPretty } from '@velaros-ai/core/utils/json'
import type { ChatFolderRegistryEntry } from '@velaros-ai/agent/protocol'
import type { ChatPersistedMessageEnvelope, ChatSessionSearchResultGroup } from '@velaros/ipc'
import {
  createSearchSnippet,
  extractSearchTerms,
  normalizeSearchText,
} from '@shared/chat/searchText'
import type {
  HistorySearchQuery,
  HistorySearchSource,
  SearchMessage,
  SearchSession,
} from '../types/HistoryTypes'

/** 产品搜索最多返回 50 个会话，每个会话保留 3 条命中。 */
export const SearchGroupLimit = 50
export const SearchMatchesPerSession = 3
/** 同一存储代次内的缓存有效时间，外部文件改动也可在到期后刷新。 */
export const SearchCacheTtlMs = 5_000

/** 将合法的正数限制在产品结果预算内。 */
export function normalizeSearchLimit(value: LooseOptional<number>): number {
  return isFiniteNumber(value) && value > 0
    ? Math.max(1, Math.min(SearchGroupLimit, Math.floor(value)))
    : 20
}

/** 从完整消息中建立搜索所需的最小文本投影；不缓存运行对象或完整展示块。 */
export function indexHistorySession(
  source: HistorySearchSource,
  folder?: ChatFolderRegistryEntry
): SearchSession {
  const session = source.session
  const title = folder?.title || (isString(session.title) ? session.title : '')
  return {
    sessionId: source.sessionId,
    folderId:
      folder?.id ??
      (isNonBlankString(session.folderId) ? session.folderId.trim() : source.sessionId),
    title,
    createdAt: isFiniteNumber(session.createdAt) ? session.createdAt : (folder?.createdAt ?? 0),
    updatedAt: Math.max(
      isFiniteNumber(session.updatedAt) ? session.updatedAt : 0,
      folder?.updatedAt ?? 0
    ),
    messages: source.messages.map(indexHistoryMessage),
  }
}

/** 提取当前产品正文、工具名和受限参数文本，保持真实消息下标。 */
function indexHistoryMessage(
  message: ChatPersistedMessageEnvelope,
  messageIndex: number
): SearchMessage {
  const blocks = message.blocks.filter(isRecord)
  const text = blocks
    .filter((block) => block.type === 'text' && isString(block.text))
    .map((block) => (block.text as string).trim())
    .filter(Boolean)
    .join('\n')
  const tools = blocks.filter((block) => block.type === 'tool-call')
  const toolNames = [
    ...new Set(tools.flatMap((block) => (isString(block.toolName) ? [block.toolName] : []))),
  ]
  const args = tools.map((block) => {
    const serialized = isString(block.args) ? block.args : stringifyPretty(block.args)
    return isString(serialized) ? truncate(serialized.trim(), 1_000, '...') : ''
  })
  return {
    messageId: message.id,
    messageIndex,
    role: message.role,
    timestamp: message.timestamp,
    text,
    searchableText: [text, message.role, message.id, ...toolNames, ...args].join('\n'),
  }
}

/** 按产品权重搜索并分组；标题命中使用独立的定位标记。 */
export function searchHistorySessions(
  sessions: readonly SearchSession[],
  query: HistorySearchQuery,
  limit: number
): ChatSessionSearchResultGroup[] {
  const groups: ChatSessionSearchResultGroup[] = []
  for (const session of sessions) {
    const { messages, ...metadata } = session
    if (!query.normalized) {
      groups.push({ ...metadata, topScore: 0, matches: [] })
      continue
    }
    const titleBoost = normalizeSearchText(
      `${session.title} ${session.title} ${session.sessionId}`
    ).includes(query.normalized)
      ? 0.35
      : 0
    const matches = messages
      .flatMap((message) => {
        const score = rankHistoryText(
          query,
          message.searchableText,
          message.messageIndex,
          messages.length
        )
        if (score <= 0) return []
        return [
          {
            messageId: message.messageId,
            messageIndex: message.messageIndex,
            role: message.role,
            timestamp: message.timestamp,
            score: score + titleBoost,
            matchType: 'keyword' as const,
            snippet: createSearchSnippet(message.text || message.searchableText, query.terms, 180),
          },
        ]
      })
      .sort((left, right) => right.score - left.score)
      .slice(0, SearchMatchesPerSession)
    if (isEmpty(matches) && titleBoost > 0)
      matches.push({
        messageId: `${session.sessionId}:title`,
        messageIndex: -1,
        role: 'user',
        timestamp: session.updatedAt,
        score: titleBoost,
        matchType: 'keyword',
        snippet: createSearchSnippet(session.title, query.terms, 180),
      })
    if (!isEmpty(matches)) groups.push({ ...metadata, topScore: matches[0].score, matches })
  }
  return groups
    .sort((left, right) => right.topScore - left.topScore || right.updatedAt - left.updatedAt)
    .slice(0, limit)
}

/** 产品搜索用于识别文件名的扩展名。 */
const PathExtensions = new Set([
  'cjs',
  'css',
  'cts',
  'go',
  'html',
  'java',
  'js',
  'json',
  'jsx',
  'kt',
  'log',
  'md',
  'mjs',
  'mts',
  'py',
  'rs',
  'scss',
  'sh',
  'sql',
  'swift',
  'toml',
  'ts',
  'tsx',
  'txt',
  'xml',
  'yaml',
  'yml',
])
/** 错误主题相关性加成。 */
const ErrorTerms = [
  'base_revision_mismatch',
  'denied',
  'error',
  'exception',
  'failed',
  'failure',
  'fatal',
  'mismatch',
  'panic',
  'stack',
  'timeout',
  'trace',
  '异常',
  '报错',
  '失败',
  '错误',
  '超时',
]
/** 计划主题相关性加成。 */
const PlanTerms = [
  'blocked',
  'next',
  'open issue',
  'pending',
  'plan',
  'remaining',
  'todo',
  'unresolved',
  '下一步',
  '待办',
  '未完成',
  '计划',
  '阻塞',
]
/** 产品搜索不作为代码符号加权的常见词。 */
const SymbolStopWords = new Set([
  'about',
  'after',
  'before',
  'context',
  'could',
  'error',
  'failed',
  'from',
  'handle',
  'history',
  'message',
  'need',
  'please',
  'result',
  'search',
  'session',
  'should',
  'that',
  'this',
  'tool',
  'with',
])

/** 查询线索只计算一次，复用于每条消息。 */
export function prepareHistoryQuery(query: string): HistorySearchQuery {
  return {
    text: query,
    normalized: normalizeSearchText(query),
    terms: extractSearchTerms(query),
    paths: collectPathHints(query),
    symbols: collectSymbolHints(query),
  }
}

/** 保持产品已有的词项、短语、路径、符号和主题权重；近期消息仅为已命中的消息加分。 */
export function rankHistoryText(
  query: HistorySearchQuery,
  text: string,
  index: number,
  total: number
): number {
  const lower = text.toLowerCase()
  const phrase = query.text.toLowerCase()
  const terms = !isEmpty(query.terms)
    ? query.terms.filter((term) => lower.includes(term)).length / query.terms.length
    : 0
  const paths = !isEmpty(query.paths)
    ? query.paths.filter(
        (hint) => lower.includes(hint) || lower.includes(hint.split('/').pop() ?? hint)
      ).length / query.paths.length
    : 0
  const symbols = !isEmpty(query.symbols)
    ? query.symbols.filter((hint) => lower.includes(hint.toLowerCase())).length /
      query.symbols.length
    : 0
  const error =
    ErrorTerms.some((term) => phrase.includes(term)) &&
    ErrorTerms.some((term) => lower.includes(term))
  const plan =
    PlanTerms.some((term) => phrase.includes(term)) &&
    PlanTerms.some((term) => lower.includes(term))
  const semantic =
    terms * 0.48 +
    (phrase.length >= 4 && lower.includes(phrase) ? 0.18 : 0) +
    paths * 0.22 +
    symbols * 0.18 +
    (error ? 0.16 : 0) +
    (plan ? 0.1 : 0)
  return semantic > 0 ? semantic + (total <= 1 ? 1 : Math.max(0, index) / (total - 1)) * 0.12 : 0
}

/** 路径 token 允许的 ASCII 字符。 */
function isPathCharacter(value: string): boolean {
  return /^[A-Za-z0-9_.-]$/u.test(value)
}

/** 去除紧跟路径的标点。 */
function trimPathPunctuation(value: string): string {
  let end = value.length
  while (end > 0 && '),.;:\'"`]'.includes(value[end - 1])) end -= 1
  return value.slice(0, end)
}

/** 识别含目录的完整路径，保留主目录与绝对路径前缀。 */
function isCompletePath(value: string): boolean {
  const start = value.startsWith('~/') ? 2 : value.startsWith('/') ? 1 : 0
  let segment = 0
  let separator = false
  for (let index = start; index < value.length; index += 1) {
    const character = value[index]
    if (character === '/') {
      if (!segment) return false
      separator = true
      segment = 0
    } else {
      if (!isPathCharacter(character)) return false
      segment += 1
    }
  }
  return separator && segment > 0
}

/** 按原始顺序收集至多 16 个路径或文件名线索。 */
function collectPathHints(text: string): string[] {
  const hints = new Set<string>()
  for (let index = 0; index < text.length && hints.size < 16;) {
    const home = text[index] === '~' && text[index + 1] === '/'
    if (!home && text[index] !== '/' && !isPathCharacter(text[index])) {
      index += 1
      continue
    }
    const start = index
    if (home) index += 2
    while (index < text.length) {
      const character = text[index]
      if (character === '/' && text[index + 1] === '/') break
      if (character !== '/' && !isPathCharacter(character)) break
      index += 1
    }
    let end = index
    while (end > start && text[end - 1] === '/') end -= 1
    const token = text.slice(start, end)
    const file = trimPathPunctuation(token.slice(token.lastIndexOf('/') + 1))
    const dot = file.lastIndexOf('.')
    const candidate = isCompletePath(token)
      ? token
      : dot > 0 && PathExtensions.has(file.slice(dot + 1).toLowerCase())
        ? file
        : ''
    const hint = trimPathPunctuation(candidate).toLowerCase()
    if (hint.length >= 4) hints.add(hint)
    if (index === start) index += 1
    else if (text[index] === '/' && text[index + 1] === '/') index += 2
  }
  return [...hints]
}

/** 收集具有代码符号形态的查询词，至多 16 个。 */
function collectSymbolHints(text: string): string[] {
  const hints = new Set<string>()
  for (const match of text.matchAll(/\b[A-Za-z_$][\w$]{2,}\b/gu)) {
    const value = match[0]
    if (SymbolStopWords.has(value.toLowerCase())) continue
    if (
      value.includes('_') ||
      value.includes('$') ||
      /[A-Z]/u.test(value.slice(1)) ||
      value.length >= 6
    )
      hints.add(value)
    if (hints.size >= 16) break
  }
  return [...hints]
}
