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
