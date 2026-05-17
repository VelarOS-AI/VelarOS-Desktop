/**
 * 话题偏移检测（renderer-only 启发式）。
 *
 * 设计目标：在用户点击发送、但模型还没看到该消息时，判断「这条新问题是否
 * 与当前会话已在做的事情明显无关」。如果是，应让用户决定是否新开 session
 * 而不是把无关问题混进当前会话历史污染上下文。
 *
 * 设计原则：
 *
 * 1. 纯 renderer / 无 IPC：发送前路径要稳，不能引入网络/模型调用延迟。
 * 2. 保守触发：宁可漏报也不要误报。除非明显新话题，否则不打扰用户。
 * 3. 可解释：返回原因码，便于 UI 显示和后续单测覆盖。
 *
 * 启发式：
 *
 * - 从最近 N 条用户/助手消息中抽取「显著 token」（去掉中英文常见停用词、
 *   保留长度 ≥2 的字母/汉字片段、保留 path/标识符样式串），构成上下文集合。
 * - 从草稿中抽出同样形态的 token。
 * - 计算「containment score」：草稿 token 中有多少出现在上下文 token 集合里。
 * - 同时识别明确的「换话题」短语（中英文白名单）。
 * - 仅在草稿足够长（足以承载新话题语义）且上下文非空时才考虑触发。
 */

const ZH_PUNCT = /[\u3000-\u303F\uFF00-\uFFEF]/g
// 故意保留 `.`、`/`、`-`、`_`、`@`、`:`：它们是 path / identifier / scoped-package
// 中常见的连接符，剥掉会把 `src/foo.ts`、`@scope/pkg` 这类高信息量 token 切成噪音。
const EN_PUNCT = /[!"#$%&'()*+,;<=>?[\\\]^`{|}~]/g

/** 明显在切换话题的短语；命中即倾向于报 shift。 */
const TOPIC_SWITCH_PHRASES_ZH = [
  '另外问',
  '另外一个问题',
  '另一个问题',
  '换个问题',
  '换个话题',
  '新的问题',
  '新问题',
  '顺便问',
  '顺便问下',
  '再问一个',
  '不相关的问题',
  '不相关的另一个',
  '帮我看下别的',
  '换个事',
  '换件事',
]

const TOPIC_SWITCH_PHRASES_EN = [
  'different question',
  'unrelated question',
  'another question',
  'separate question',
  'switch topic',
  'switching topics',
  'change topic',
  'changing topics',
  'by the way',
  'btw,',
  'on a different note',
  'unrelated topic',
]

const ZH_STOPWORDS = new Set([
  '的', '了', '是', '我', '你', '他', '她', '它', '我们', '你们', '他们', '这', '那', '这个',
  '那个', '一个', '一下', '一些', '什么', '怎么', '为什么', '哪里', '哪个', '能否', '可以',
  '请', '帮', '帮我', '帮忙', '一起', '现在', '然后', '但是', '不过', '所以', '因为', '如果',
  '或者', '以及', '还是', '已经', '正在', '刚才', '刚刚', '不要', '不能', '需要', '想要',
  '应该', '可能', '会', '不会', '没有', '没', '有', '在', '上', '下', '里', '外', '前',
  '后', '和', '与', '或', '把', '被', '让', '使', '给', '从', '到', '对', '对于', '关于',
  '一', '二', '三', '问', '说', '看', '做', '要', '吧', '吗', '呢', '啊', '哦', '嗯', '嘛',
])

const EN_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'so', 'because', 'if', 'then', 'than', 'as', 'at', 'by',
  'for', 'from', 'in', 'into', 'of', 'on', 'onto', 'to', 'with', 'without', 'about', 'over',
  'under', 'between', 'through', 'after', 'before', 'while', 'during', 'this', 'that',
  'these', 'those', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does',
  'did', 'doing', 'have', 'has', 'had', 'having', 'will', 'would', 'shall', 'should', 'can',
  'could', 'may', 'might', 'must', 'i', 'me', 'my', 'we', 'us', 'our', 'you', 'your', 'he',
  'him', 'his', 'she', 'her', 'it', 'its', 'they', 'them', 'their', 'what', 'which', 'who',
  'whom', 'whose', 'how', 'when', 'where', 'why', 'just', 'only', 'also', 'too', 'very',
  'really', 'still', 'now', 'then', 'here', 'there', 'please', 'thanks', 'thank',
  'no', 'not', 'yes', 'ok', 'okay', 'some', 'any', 'all', 'every', 'each', 'one', 'two',
  'three', 'first', 'last', 'next', 'previous',
])

const MIN_DRAFT_SIGNIFICANT_TOKENS = 4
const MIN_CONTEXT_SIGNIFICANT_TOKENS = 6
const MAX_CONTEXT_MESSAGES = 12
/**
 * 草稿 token 与上下文重合度低于此阈值时判为偏移；保守起见调到较低数值，
 * 避免误报打扰用户（漏报最多就是不弹卡片，代价小）。
 */
const SHIFT_CONTAINMENT_THRESHOLD = 0.14
/** ASCII 标识符（含路径、scoped 包名、变量名）相对 CJK 2-gram 的权重倍数。 */
const ASCII_IDENTIFIER_WEIGHT = 3

export interface TopicShiftMessage {
  role: 'user' | 'assistant'
  text: string
}

export type TopicShiftReason =
  | 'context-too-thin'
  | 'draft-too-thin'
  | 'low-overlap'
  | 'explicit-phrase'

export interface TopicShiftDetectionResult {
  /** 是否判定为「与当前会话不相关的问题」。 */
  isShift: boolean
  /** 草稿与上下文的 token containment score（0 表示完全无重合，1 表示完全包含于上下文）。 */
  overlapScore: number
  /** 触发判定的原因；UI 可据此选择文案。 */
  reason: TopicShiftReason
  /** 命中的中英文换话题短语（若有），主要用于调试和测试。 */
  matchedPhrase: LooseOptional<string>
  /** 用于调试展示的统计信息。 */
  stats: {
    draftTokens: number
    contextTokens: number
  }
}

function stripPunctuation(text: string): string {
  return text.replace(ZH_PUNCT, ' ').replace(EN_PUNCT, ' ')
}

function isAsciiLetterDigit(ch: string): boolean {
  const code = ch.charCodeAt(0)
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f /* _ */ ||
    code === 0x2d /* - */ ||
    code === 0x2e /* . */ ||
    code === 0x2f /* / */ ||
    code === 0x40 /* @ */ ||
    code === 0x3a /* : */
  )
}

function isCjkChar(ch: string): boolean {
  const code = ch.charCodeAt(0)
  // CJK Unified Ideographs + Extension A 主区段，足够覆盖常见中文。
  return (code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)
}

/**
 * 把一段文本切成「显著 token」：
 * - ASCII 串（标识符、路径、英文单词），保持原样并 toLowerCase；
 * - 连续 CJK 字符切成 2-gram（更利于跨同义短语对齐）。
 *
 * 返回 token 数组（含重复）；调用方按需做集合化。
 */
export function tokenizeSignificantTokens(input: string): string[] {
  if (!input || input.isBlank) return []

  const cleaned = stripPunctuation(input.toLowerCase())
  const tokens: string[] = []

  let asciiBuffer = ''
  let cjkBuffer = ''

  const flushAscii = (): void => {
    if (asciiBuffer.length >= 2 && !EN_STOPWORDS.has(asciiBuffer)) {
      tokens.push(asciiBuffer)
    }
    asciiBuffer = ''
  }

  const flushCjk = (): void => {
    if (cjkBuffer.length >= 2) {
      // 2-gram 化，但若整段已是停用词整词则跳过该位置
      for (let i = 0; i + 2 <= cjkBuffer.length; i += 1) {
        const gram = cjkBuffer.slice(i, i + 2)
        if (!ZH_STOPWORDS.has(gram)) {
          tokens.push(gram)
        }
      }
    }
    cjkBuffer = ''
  }

  for (const ch of cleaned) {
    if (isAsciiLetterDigit(ch)) {
      flushCjk()
      asciiBuffer += ch
      continue
    }

    if (isCjkChar(ch)) {
      flushAscii()
      cjkBuffer += ch
      continue
    }

    flushAscii()
    flushCjk()
  }
  flushAscii()
  flushCjk()

  return tokens
}

function findExplicitTopicSwitchPhrase(text: string): LooseOptional<string> {
  const lower = text.toLowerCase()
  for (const phrase of TOPIC_SWITCH_PHRASES_ZH) {
    if (text.includes(phrase)) return phrase
  }
  for (const phrase of TOPIC_SWITCH_PHRASES_EN) {
    if (lower.includes(phrase)) return phrase
  }
  return null
}

function buildResult(
  isShift: boolean,
  reason: TopicShiftReason,
  overlapScore: number,
  draftTokens: number,
  contextTokens: number,
  matchedPhrase: LooseOptional<string>
): TopicShiftDetectionResult {
  return {
    isShift,
    overlapScore,
    reason,
    matchedPhrase,
    stats: { draftTokens, contextTokens },
  }
}

function isAsciiIdentifierToken(token: string): boolean {
  // tokenizer 已经把 CJK 切成 2-gram，剩下凡是含 ASCII 字母的都视作 identifier。
  return /[a-z0-9]/.test(token)
}

/**
 * 计算 draft token 加权 containment：
 *
 *   numerator   = Σ weight(t)  for t ∈ unique(draft) ∩ context
 *   denominator = Σ weight(t)  for t ∈ unique(draft)
 *
 * ASCII 标识符权重高于 CJK 2-gram，让「共享同一 hook / 文件路径 / 类名」
 * 这类强信号显著抬高分数，避免被大量 CJK 噪音 2-gram 稀释。
 */
function computeWeightedContainment(draftTokens: string[], contextSet: Set<string>): number {
  const uniqueDraft = new Set(draftTokens)
  if (uniqueDraft.size === 0) return 1

  let hitWeight = 0
  let totalWeight = 0
  for (const token of uniqueDraft) {
    const weight = isAsciiIdentifierToken(token) ? ASCII_IDENTIFIER_WEIGHT : 1
    totalWeight += weight
    if (contextSet.has(token)) {
      hitWeight += weight
    }
  }
  return totalWeight === 0 ? 1 : hitWeight / totalWeight
}

export interface DetectTopicShiftOptions {
  /** 用户当前在 composer 里输入的文本。 */
  draftText: string
  /** 当前会话已经显示的历史消息（按时间顺序），调用方传纯文本投影即可。 */
  recentMessages: readonly TopicShiftMessage[]
  /**
   * 可选：跳过检测的标识。比如会话内已被用户「不再提醒」，或上一轮还在
   * 等待输入/确认。命中时直接返回非 shift。
   */
  skip?: boolean
}

/**
 * 启发式判断当前 draft 是否与会话上下文严重不相关。
 *
 * 触发条件（任一）：
 * - 草稿命中明确的换话题短语（如「另外问个不相关的」/ "by the way" 等）。
 * - 草稿和上下文都足够长，且草稿中显著 token 与上下文集合的重合度低于阈值。
 */
export function detectTopicShift(options: DetectTopicShiftOptions): TopicShiftDetectionResult {
  const { draftText, recentMessages, skip = false } = options

  if (skip) {
    return buildResult(false, 'context-too-thin', 1, 0, 0, null)
  }

  if (!draftText || draftText.trim().isBlank) {
    return buildResult(false, 'draft-too-thin', 1, 0, 0, null)
  }

  const draftTokens = tokenizeSignificantTokens(draftText)
  if (draftTokens.length < MIN_DRAFT_SIGNIFICANT_TOKENS) {
    // 太短的草稿（"再来一个"/"继续" 等）不足以判定话题，避免误报。
    // 但显式短语仍然可以触发（例如 "switch topic" 本身就是 explicit）。
    const matchedPhrase = findExplicitTopicSwitchPhrase(draftText)
    if (matchedPhrase) {
      return buildResult(true, 'explicit-phrase', 0, draftTokens.length, 0, matchedPhrase)
    }
    return buildResult(false, 'draft-too-thin', 1, draftTokens.length, 0, null)
  }

  const matchedPhrase = findExplicitTopicSwitchPhrase(draftText)

  // 取最近 N 条消息组成上下文 token 集合。
  const sliced = recentMessages.slice(-MAX_CONTEXT_MESSAGES)
  const contextSet = new Set<string>()
  for (const message of sliced) {
    for (const token of tokenizeSignificantTokens(message.text)) {
      contextSet.add(token)
    }
  }

  if (contextSet.size < MIN_CONTEXT_SIGNIFICANT_TOKENS) {
    // 历史几乎是空的，没必要劝退用户。即便命中 explicit phrase 也不需要
    // 提示（用户尚未在某个话题上投入足够多上下文）。
    return buildResult(
      false,
      'context-too-thin',
      1,
      draftTokens.length,
      contextSet.size,
      matchedPhrase
    )
  }

  const overlapScore = computeWeightedContainment(draftTokens, contextSet)

  if (matchedPhrase && overlapScore < 0.6) {
    // 显式短语 + 重合度并非完全一致，强信号判 shift。
    return buildResult(
      true,
      'explicit-phrase',
      overlapScore,
      draftTokens.length,
      contextSet.size,
      matchedPhrase
    )
  }

  if (overlapScore < SHIFT_CONTAINMENT_THRESHOLD) {
    return buildResult(
      true,
      'low-overlap',
      overlapScore,
      draftTokens.length,
      contextSet.size,
      matchedPhrase
    )
  }

  return buildResult(
    false,
    'low-overlap',
    overlapScore,
    draftTokens.length,
    contextSet.size,
    matchedPhrase
  )
}
