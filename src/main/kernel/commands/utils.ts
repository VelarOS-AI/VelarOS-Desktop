import { Log } from '@velaros-ai/core'
import type { SystemCommandRunRecord } from '@velaros-ai/system'
import { z } from 'zod'

const executionMetadata = z.object({
  capture: z
    .object({
      status: z.enum(['complete', 'truncated', 'failed']),
      encoding: z.literal('utf-8'),
      totalBytes: z.number().int().nonnegative(),
      storedBytes: z.number().int().nonnegative(),
      omittedBytes: z.number().int().nonnegative(),
      decodeErrors: z.number().int().nonnegative(),
      error: z.string().optional(),
    })
    .optional(),
  aborted: z.boolean().optional(),
  cleanupIncomplete: z.boolean().optional(),
  ownership: z
    .object({
      backend: z.enum(['windows-job', 'process-tree']),
      parentDeathCleanup: z.boolean(),
      reason: z.string(),
    })
    .optional(),
  confinement: z
    .object({
      mode: z.enum(['read-only', 'workspace-write', 'danger-full-access']),
      enforcement: z.enum(['none', 'partial', 'full']),
      backend: z.enum(['none', 'bubblewrap', 'seatbelt', 'host']),
      reason: z.string(),
      writableRoots: z.array(z.string()),
    })
    .optional(),
})

type ExecutionMetadata = Pick<
  SystemCommandRunRecord,
  'capture' | 'aborted' | 'cleanupIncomplete' | 'ownership' | 'confinement'
>

/** 从历史流水恢复已校验的执行证据，损坏条目返回未知状态。 */
export function parseCommandExecutionMetadata(value?: string): ExecutionMetadata {
  if (!value) return {}
  try {
    const result = executionMetadata.safeParse(JSON.parse(value))
    return result.success ? result.data : {}
  } catch {
    Log.tag('CommandJournal').debug('命令执行元数据无法解析，返回未知状态')
    return {}
  }
}

/** 识别命令 token 间的空白。 */
function isWhitespace(char: string): boolean {
  return char === ' ' || char === '\n' || char === '\r' || char === '\t'
}

/** 识别需要单独成 token 的 shell 运算符。 */
function isOperatorStart(char: string): boolean {
  return ['&', '|', ';', '(', ')', '>', '<'].includes(char)
}

/** System capability 私有的 shell 分词器，只用于识别待检查的可执行命令。 */
function tokenizeShellCommand(command: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: Nullable<'"' | "'"> = null
  let escaping = false

  const pushCurrent = (): void => {
    if (current === '') return
    tokens.push(current)
    current = ''
  }

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]
    if (escaping) {
      current += char
      escaping = false
      continue
    }
    if (quote) {
      if (char === quote) {
        quote = null
        continue
      }
      if (quote === '"' && char === '\\') {
        const nextChar = command[index + 1] ?? ''
        if (['"', '\\', '$', '`'].includes(nextChar)) escaping = true
        else current += char
        continue
      }
      current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '\\') {
      const nextChar = command[index + 1] ?? ''
      if (
        nextChar &&
        (isWhitespace(nextChar) || isOperatorStart(nextChar) || ['"', "'", '\\'].includes(nextChar))
      ) {
        escaping = true
      } else {
        current += char
      }
      continue
    }
    if (isWhitespace(char)) {
      pushCurrent()
      continue
    }
    if (isOperatorStart(char)) {
      pushCurrent()
      const nextChar = command[index + 1] ?? ''
      if ((char === '&' || char === '|' || char === '>') && nextChar === char) {
        tokens.push(`${char}${char}`)
        index += 1
      } else {
        tokens.push(char)
      }
      continue
    }
    current += char
  }

  pushCurrent()
  return tokens
}

export { tokenizeShellCommand }
