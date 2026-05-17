import { z } from 'zod'

import type { BrowserElementTargetHint } from '@velaros/core/types'

/**
 * 页面目标元素提示 schema。
 *
 * target 通常来自 inspect/query 返回结果，后续交互工具用它定位元素。
 */
const browserTargetHintSchema = z
  .object({
    /** 优先使用的 CSS selector。 */
    css: z.string().min(1).nullable().optional(),
    /** 可访问性角色，作为辅助定位信息。 */
    role: z.string().min(1).nullable().optional(),
    /** 元素可见文本。 */
    text: z.string().nullable().optional(),
    /** 可访问性名称。 */
    name: z.string().nullable().optional(),
    /** data-testid、aria-* 等属性定位信息。 */
    attributes: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((value, issueCtx) => {
    // 至少要有一种定位线索，否则 runtime 无法可靠找到目标元素。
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

/** 把可选/nullable 输入归一化成 runtime 统一使用的 target hint。 */
function normalizeBrowserTargetHint(target: BrowserTargetHintInput): BrowserElementTargetHint {
  return {
    css: (isPresent(target.css) ? target.css : null),
    role: (isPresent(target.role) ? target.role : null),
    text: (isPresent(target.text) ? target.text : null),
    name: (isPresent(target.name) ? target.name : null),
    attributes: target.attributes ?? {},
  }
}

export { browserTargetHintSchema, normalizeBrowserTargetHint }
export type { BrowserTargetHintInput }
