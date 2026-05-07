import { z } from 'zod'
import type { BrowserElementTargetHint } from '@shared/types'

const browserTargetHintSchema = z
  .object({
    css: z.string().min(1).nullable().optional(),
    role: z.string().min(1).nullable().optional(),
    text: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    attributes: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((value, issueCtx) => {
    const hasTarget =
      !!value.css || !!value.text || !!value.name || Object.keys(value.attributes ?? {}).length > 0

    if (!hasTarget) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'target 至少需要提供 css、text、name 或 attributes 中的一项。',
      })
    }
  })

type BrowserTargetHintInput = z.infer<typeof browserTargetHintSchema>

function normalizeBrowserTargetHint(target: BrowserTargetHintInput): BrowserElementTargetHint {
  return {
    css: target.css ?? null,
    role: target.role ?? null,
    text: target.text ?? null,
    name: target.name ?? null,
    attributes: target.attributes ?? {},
  }
}

export { browserTargetHintSchema, normalizeBrowserTargetHint }
export type { BrowserTargetHintInput }
