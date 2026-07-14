/**
 * 从思考块文本里提取「当前阶段名」。
 *
 * 底部运行状态在模型思考时默认只显示一个静态「思考中」。为了让用户看到思考推进到哪一步，
 * 这里从**当前思考块**的文本里抽出首句 / 小标题当阶段名（纯文本提取，不调模型）。
 *
 * 粒度 = 一个思考块一个阶段：思考块内首行稳定不闪；模型走完一次工具、开出新的思考块时，
 * 新块的首行就是下一个阶段名，状态随之推进。取「首行」而非「最新行」是为了避免流式过程中
 * 阶段名逐字抖动。
 */

/** 阶段名最长展示长度，超出截断加省略号。 */
const MaxStageLabelLength = 48

/** 句子终止符（中英文）：首句提取在此处截断。 */
const SentenceTerminators = ['。', '！', '？', '.', '!', '?', '；', ';']

/** 去掉行内 markdown 标记（标题井号、列表/引用前缀、强调、行内代码反引号）。 */
function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^#{1,6}\s+/u, '')
    .replace(/^[-*+>]\s+/u, '')
    .replace(/[*_`~]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

/** 截到第一句：遇到最靠前的句子终止符即断，末尾终止符与冒号一并去掉。 */
function clampToFirstSentence(text: string): string {
  let cutIndex = -1
  for (const terminator of SentenceTerminators) {
    const index = text.indexOf(terminator)
    if (index > 0 && (cutIndex === -1 || index < cutIndex)) {
      cutIndex = index
    }
  }

  const sentence = cutIndex === -1 ? text : text.slice(0, cutIndex)
  return sentence.replace(/[:：\s]+$/u, '').trim()
}

function truncateStageLabel(text: string): string {
  if (text.length <= MaxStageLabelLength) return text
  return `${text.slice(0, MaxStageLabelLength - 1).trimEnd()}…`
}

/**
 * 取思考块文本的首句 / 小标题作为阶段名。无有意义内容时返回 null（调用方回退到默认「思考中」）。
 */
export function getThinkingStageLabel(thinkingText: string): Nullable<string> {
  if (!thinkingText) return null

  let firstLine = ''
  for (const line of thinkingText.split('\n')) {
    const trimmed = line.trim()
    if (trimmed) {
      firstLine = trimmed
      break
    }
  }
  if (!firstLine) return null

  const sentence = clampToFirstSentence(stripInlineMarkdown(firstLine))
  if (sentence.length < 2) return null

  return truncateStageLabel(sentence)
}
