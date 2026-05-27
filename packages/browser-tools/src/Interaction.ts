import { z } from 'zod'

import type {
  BrowserClickCoordinatesOptions,
  BrowserClickCoordinatesResult,
  BrowserMoveMouseResult,
  BrowserPageNavigationOptions,
  BrowserPageNavigationResult,
  BrowserPageScrollOptions,
  BrowserPageScrollResult,
  BrowserPageZoomOptions,
  BrowserPageZoomResult,
  BrowserPressKeyOptions,
  BrowserPressKeyResult,
  BrowserTypeTextResult,
  BrowserViewportResult,
  BrowserWaitForSelectorResult,
} from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { BrowserControlCapability, BrowserObserveCapability } from './Capabilities'
import { requireActiveBrowserSite } from './Context'
import {
  type BrowserTargetHintInput,
  browserTargetHintSchema,
  normalizeBrowserTargetHint,
} from './Target'
import type { VelaTool } from './Types'

export const browserPerformTargetActionGuidedSchema = z
  .object({
    action: z.enum(['click', 'fill']).describe(
      parameterDescription({
        description: '要执行的动作。',
        values: ['click：点击目标元素。', 'fill：向目标输入控件写入 value。'],
        usage: ['action=fill 时必须传 value。'],
      })
    ),
    css: z.string().min(1).max(1000).optional().describe(
      parameterDescription({
        description: '优先使用的 CSS selector。',
      })
    ),
    text: z.string().min(1).max(500).optional().describe(
      parameterDescription({
        description: '元素可见文本。',
      })
    ),
    name: z.string().min(1).max(500).optional().describe(
      parameterDescription({
        description: '元素可访问性名称。',
      })
    ),
    role: z.string().min(1).max(80).optional().describe(
      parameterDescription({
        description: '元素可访问性角色。',
      })
    ),
    attributes: z.record(z.string(), z.string()).optional().describe(
      parameterDescription({
        description: '用于定位元素的属性。',
        notes: ['适合 data-testid、aria-* 等稳定属性。'],
      })
    ),
    value: z.string().optional().describe(
      parameterDescription({
        description: 'fill 动作要写入的值。',
        usage: ['仅 action=fill 时使用。'],
      })
    ),
  })
  .superRefine((input, issueCtx) => {
    const hasTarget =
      !!input.css || !!input.text || !!input.name || !Object.keys(input.attributes ?? {}).isEmpty
    if (!hasTarget) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['css'],
        message: '至少提供 css、text、name 或 attributes 中的一项。',
      })
    }
    if (input.action === 'fill' && !isPresent(input.value)) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'fill 动作必须提供 value。',
      })
    }
  })

export type BrowserPerformTargetActionGuidedInput = z.infer<typeof browserPerformTargetActionGuidedSchema>

export function normalizeBrowserPerformTargetActionGuided(input: BrowserPerformTargetActionGuidedInput): {
  action: 'click' | 'fill'
  target: BrowserTargetHintInput
  value?: string
} {
  return {
    action: input.action,
    value: input.value,
    target: {
      css: input.css,
      text: input.text,
      name: input.name,
      role: input.role,
      attributes: input.attributes,
    },
  }
}

export const browserNavigatePageGuidedSchema = z
  .object({
    action: z.enum(['back', 'forward', 'reload', 'goto']).optional().describe(
      parameterDescription({
        description: '导航动作。',
        values: [
          'back：后退。',
          'forward：前进。',
          'reload：刷新。',
          'goto：跳转到 url。',
        ],
        notes: ['提供 url 且省略 action 时默认 goto。'],
      })
    ),
    url: z.string().min(1).max(2048).optional().describe(
      parameterDescription({
        description: '要跳转的 URL。',
        usage: ['action=goto 时必须提供。'],
      })
    ),
  })
  .superRefine((input, issueCtx) => {
    if (!input.action && !input.url?.trim()) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['action'],
        message: '必须提供 action，或提供 url 进行 goto。',
      })
    }
    if (input.action === 'goto' && !input.url?.trim()) {
      issueCtx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['url'],
        message: 'goto 导航必须提供 url。',
      })
    }
  })

export type BrowserNavigatePageGuidedInput = z.infer<typeof browserNavigatePageGuidedSchema>

export function normalizeBrowserNavigatePageGuided(input: BrowserNavigatePageGuidedInput): {
  action: BrowserPageNavigationOptions['action']
  url?: string
} {
  return {
    action: input.action ?? 'goto',
    url: input.url,
  }
}

export const browserClickCoordinatesGuidedSchema = z.object({
  x: z.number().int().min(0).max(10000).describe(
    parameterDescription({
      description: '视口内横向坐标。',
    })
  ),
  y: z.number().int().min(0).max(10000).describe(
    parameterDescription({
      description: '视口内纵向坐标。',
    })
  ),
  waitForNavigation: z.boolean().optional().describe(
    parameterDescription({
      description: '点击后是否等待可能的页面导航完成。',
    })
  ),
})

export type BrowserClickCoordinatesGuidedInput = z.infer<typeof browserClickCoordinatesGuidedSchema>

export function normalizeBrowserClickCoordinatesGuided(input: BrowserClickCoordinatesGuidedInput): {
  x: number
  y: number
  waitForNavigation?: boolean
} {
  return {
    x: input.x,
    y: input.y,
    waitForNavigation: input.waitForNavigation,
  }
}
