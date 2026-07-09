import type { AppLocale } from '@velaros/core/types'

const COMMENT_SNIPPET_LIMIT = 2000

export interface BuildWorkbenchCommentHandoffInput {
  locale: AppLocale
  /** 形如 `src/foo.ts:12` 或 `src/foo.ts:12-20` 的文件+行号定位。 */
  location: string
  /** 选中的代码块；没有选区时为当前行内容。 */
  snippet: string
  /** 代码围栏用的语言标识，如 `ts`。 */
  language: string
}

function truncateSnippet(snippet: string): string {
  if (snippet.length <= COMMENT_SNIPPET_LIMIT) return snippet
  return `${snippet.slice(0, COMMENT_SNIPPET_LIMIT)}\n…`
}

/**
 * 把「评论位置 + 代码片段」组装成一条预填进聊天输入框的消息，末尾留出用户书写评论的位置。
 * 用户在聊天框补全评论正文后再确认发送，模型即可消费该位置与代码上下文。
 */
export function buildWorkbenchCommentHandoffPrompt(
  input: BuildWorkbenchCommentHandoffInput
): string {
  const fence = (input.language || 'text').toLowerCase()
  const snippet = truncateSnippet(input.snippet.replace(/\s+$/, ''))

  if (input.locale === 'zh-CN') return `针对以下位置的评论 \`${input.location}\`：

\`\`\`${fence}
${snippet}
\`\`\`

我的评论：
`

  return `Comment on \`${input.location}\`:

\`\`\`${fence}
${snippet}
\`\`\`

My comment:
`
}
