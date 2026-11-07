// 自动记忆的持久合同、提取边界与来源验证；模型只提交候选，宿主决定提交。
import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'

const SecretPatterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk|ghp|github_pat)-?[A-Za-z0-9_-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /((?:api[_-]?key|access[_-]?token|password|密码|令牌)\s*[:=：]\s*)[^\s,;，；]+/gi,
]
const RedactedSecret = '[secret omitted]'

/** 常见凭据在复制进自动记忆账本前去除；语义性隐私仍由提取合同约束。 */
function redactMemorySecrets(text: string): string {
  let redacted = text
  for (const pattern of SecretPatterns) redacted = redacted.replace(pattern, RedactedSecret)
  return redacted
}
const EvidenceSchema = z.object({ quote: z.string().trim().min(1).max(1000) })
const MemoryExtractionSchema = z.object({
  summary: z.string().max(4000),
  memories: z
    .array(
      z.object({
        id: z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,63}$/)
          .refine((id) => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id)),
        type: z.enum(['user', 'feedback', 'work', 'reference']),
        title: z
          .string()
          .min(1)
          .max(100)
          .regex(/^[^\r\n]+$/),
        description: z
          .string()
          .min(1)
          .max(200)
          .regex(/^[^\r\n]+$/),
        content: z.string().min(1).max(8000),
        evidence: EvidenceSchema,
      })
    )
    .max(8),
})
export type MemoryExtraction = z.infer<typeof MemoryExtractionSchema>

const MemoryTaskSchema = z.object({
  sessionId: z.string(),
  taskId: z.string(),
  after: z.number().int(),
  through: z.number().int(),
  completedTurns: z.number().int(),
  inputs: z.array(z.object({ sessionId: z.string(), id: z.string() })),
  dataDir: z.string(),
  workspace: z.string().optional(),
  messageId: z.string(),
})
export const MemoryTaskMinimumTurns = 15

const MemoryCaptureJobSchema = z.object({
  task: MemoryTaskSchema,
  acknowledged: z.boolean(),
  id: z.string(),
  sequence: z.number().int(),
  account: z.string(),
  scope: z.string(),
  sessionId: z.string(),
  timestamp: z.string(),
  attempts: z.number().int(),
  retryAt: z.number(),
  plan: MemoryExtractionSchema.nullable(),
  revisions: z.record(z.string(), z.string()),
})
export type MemoryCaptureJob = z.infer<typeof MemoryCaptureJobSchema>
export interface MemoryCaptureSource {
  task: z.infer<typeof MemoryTaskSchema>
}

export const MemoryCaptureStateSchema = z.object({
  version: z.literal(1),
  sequence: z.number().int(),
  jobs: z.array(MemoryCaptureJobSchema),
  receipts: z.array(z.string()),
  deletedSessions: z.array(z.string()),
  barriers: z.record(z.string(), z.number()),
  tombstones: z.record(z.string(), z.array(z.string())),
  summaries: z.record(
    z.string(),
    z.object({
      account: z.string(),
      scope: z.string(),
      text: z.string(),
      updatedAt: z.string(),
    })
  ),
})
export type MemoryCaptureState = z.infer<typeof MemoryCaptureStateSchema>

/** 原文引用、身份和持久正文都由宿主校验；提取模型只负责提出候选。 */
export function validateMemoryExtraction(value: unknown): MemoryExtraction {
  const plan = MemoryExtractionSchema.parse(value)
  const ids = new Set<string>()
  for (const entry of plan.memories) {
    if (ids.has(entry.id) || entry.id === 'session-context')
      throw new AppError('VALIDATION', 'Memory evidence or identity is invalid')
    ids.add(entry.id)
  }
  return {
    summary: redactMemorySecrets(plan.summary),
    memories: plan.memories
      .filter((entry) => {
        const text = JSON.stringify(entry)
        return !text.includes(RedactedSecret) && redactMemorySecrets(text) === text
      })
      .map((entry) => ({ ...entry, evidence: { quote: entry.evidence.quote.trim() } })),
  }
}
