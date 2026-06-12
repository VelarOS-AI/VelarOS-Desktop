import { z } from 'zod'

import { isNumber, isPresent } from '@velaros/core'
import type {
  BrowserPageNavigationOptions,
  BrowserPageScrollOptions,
  BrowserPageZoomOptions,
  BrowserPressKeyOptions,
} from '@velaros/core/types'
import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'

import {
  type BrowserTargetHintInput,
  browserTargetHintSchema,
} from './Target'

const browserActActionSchema = z.enum([
  'target',
  'navigate',
  'scroll',
  'type',
  'press_key',
  'move_mouse',
  'click_coordinates',
  'wait_for_selector',
  'set_viewport',
  'set_page_zoom',
])

const browserActTargetSchema = z
  .object({
    action: z.literal('target'),
    targetAction: z.enum(['click', 'fill']).describe(
      parameterDescription({
        description: '要执行的元素动作。',
        values: ['click：点击目标元素。', 'fill：向目标输入控件写入 value。'],
        usage: ['targetAction=fill 时必须传 value。'],
      })
    ),
    target: browserTargetHintSchema.describe(
      parameterDescription({
        description: '要操作的元素定位线索。',
        usage: ['优先使用 inspect/query 返回的 target。'],
      })
    ),
    value: z.string().optional().describe(
      parameterDescription({
        description: '填充动作的输入文本。',
        usage: ['仅 targetAction=fill 时使用。'],
      })
    ),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.targetAction === 'fill' && !isPresent(input.value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'fill 动作必须提供 value。',
      })
    }
  })

const browserActNavigateSchema = z
  .object({
    action: z.literal('navigate'),
    navigationAction: z.enum(['back', 'forward', 'reload', 'goto']).optional().describe(
      parameterDescription({
        description: '导航动作。',
        values: [
          'back：后退。',
          'forward：前进。',
          'reload：刷新。',
          'goto：跳转到 url。',
        ],
        notes: ['提供 url 且省略 navigationAction 时默认 goto。'],
      })
    ),
    url: z.string().min(1).max(2048).optional().describe(
      parameterDescription({
        description: '跳转目标 URL。',
        usage: ['navigationAction=goto 时必须传 url。'],
      })
    ),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (!input.navigationAction && !input.url?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['navigationAction'],
        message: '必须提供 navigationAction，或提供 url 进行 goto。',
      })
    }
    if (input.navigationAction === 'goto' && !input.url?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['url'],
        message: 'goto 导航必须提供 url。',
      })
    }
  })

const browserActScrollSchema = z
  .object({
    action: z.literal('scroll'),
    direction: z.enum(['up', 'down', 'left', 'right', 'top', 'bottom']).optional().describe(
      parameterDescription({
        description: '滚动方向。',
        values: [
          'up：向上滚动。',
          'down：向下滚动。',
          'left：向左滚动。',
          'right：向右滚动。',
          'top：滚到顶部。',
          'bottom：滚到底部。',
        ],
        notes: ['未提供 x/y 时默认 down。'],
      })
    ),
    amount: z.number().int().positive().max(5000).optional().describe(
      parameterDescription({
        description: '按方向滚动的像素数。',
      })
    ),
    x: z.number().int().min(-10000).max(10000).optional().describe(
      parameterDescription({
        description: '水平滚动偏移像素。',
      })
    ),
    y: z.number().int().min(-10000).max(10000).optional().describe(
      parameterDescription({
        description: '垂直滚动偏移像素。',
      })
    ),
  })
  .strict()

const browserActTypeSchema = z
  .object({
    action: z.literal('type'),
    text: z.string().min(1).max(20000).describe(
      parameterDescription({
        description: '要输入到当前焦点元素的文本。',
      })
    ),
  })
  .strict()

const browserActPressKeySchema = z
  .object({
    action: z.literal('press_key'),
    key: z.string().min(1).max(80).describe(
      parameterDescription({
        description: '要按下的按键。',
        notes: ['例如 Enter、Tab、Escape、ArrowDown、a。'],
      })
    ),
    modifiers: z
      .array(z.enum(['shift', 'control', 'alt', 'meta']))
      .max(4)
      .optional()
      .describe(
        parameterDescription({
          description: '可选修饰键。',
          values: [
            'shift：Shift 键。',
            'control：Control 键。',
            'alt：Alt/Option 键。',
            'meta：Command/Windows 键。',
          ],
        })
      ),
    repeat: z.number().int().positive().max(50).optional().describe(
      parameterDescription({
        description: '重复按键次数。',
        notes: ['默认 1。'],
      })
    ),
    waitForNavigation: z.boolean().optional().describe(
      parameterDescription({
        description: '按键后是否等待可能的页面导航完成。',
        notes: ['默认 false。'],
      })
    ),
  })
  .strict()

const browserActMoveMouseSchema = z
  .object({
    action: z.literal('move_mouse'),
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
  })
  .strict()

const browserActClickCoordinatesSchema = z
  .object({
    action: z.literal('click_coordinates'),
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
    button: z.enum(['left', 'middle', 'right']).optional().describe(
      parameterDescription({
        description: '鼠标按钮。',
        values: ['left：左键。', 'middle：中键。', 'right：右键。'],
        notes: ['默认 left。'],
      })
    ),
    clickCount: z.number().int().positive().max(5).optional().describe(
      parameterDescription({
        description: '点击次数。',
        notes: ['默认 1。'],
      })
    ),
    waitForNavigation: z.boolean().optional().describe(
      parameterDescription({
        description: '点击后是否等待可能的页面导航完成。',
        notes: ['默认 true。'],
      })
    ),
  })
  .strict()

const browserActWaitForSelectorSchema = z
  .object({
    action: z.literal('wait_for_selector'),
    selector: z.string().min(1).max(1000).describe(
      parameterDescription({
        description: '要等待的 CSS selector。',
      })
    ),
    visible: z.boolean().optional().describe(
      parameterDescription({
        description: '是否要求匹配元素可见。',
        notes: ['默认 false。'],
      })
    ),
    timeoutMs: z.number().int().positive().max(60000).optional().describe(
      parameterDescription({
        description: '最长等待毫秒数。',
        notes: ['默认 5000。'],
      })
    ),
  })
  .strict()

const browserActSetViewportSchema = z
  .object({
    action: z.literal('set_viewport'),
    width: z.number().int().min(320).max(3840).describe(
      parameterDescription({
        description: '视口宽度。',
      })
    ),
    height: z.number().int().min(240).max(2160).describe(
      parameterDescription({
        description: '视口高度。',
      })
    ),
  })
  .strict()

const browserActSetPageZoomSchema = z
  .object({
    action: z.literal('set_page_zoom'),
    zoomAction: z.enum(['in', 'out', 'reset', 'set']).describe(
      parameterDescription({
        description: '缩放动作。',
        values: [
          'in：放大。',
          'out：缩小。',
          'reset：回到 100%。',
          'set：设置指定比例。',
        ],
        usage: ['zoomAction=set 时必须传 zoomFactor。'],
      })
    ),
    zoomFactor: z.number().min(0.25).max(3).optional().describe(
      parameterDescription({
        description: '要设置的缩放比例。',
        usage: ['仅 zoomAction=set 时使用。'],
        notes: ['1 表示 100%，1.25 表示 125%。'],
      })
    ),
    step: z.number().min(0.05).max(0.5).optional().describe(
      parameterDescription({
        description: '放大或缩小时的步进。',
        notes: ['默认 0.1。'],
      })
    ),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.zoomAction === 'set' && !isNumber(input.zoomFactor)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['zoomFactor'],
        message: 'zoomAction=set 时必须提供 zoomFactor。',
      })
    }
  })

const browserActExactSchema = z.discriminatedUnion('action', [
  browserActTargetSchema,
  browserActNavigateSchema,
  browserActScrollSchema,
  browserActTypeSchema,
  browserActPressKeySchema,
  browserActMoveMouseSchema,
  browserActClickCoordinatesSchema,
  browserActWaitForSelectorSchema,
  browserActSetViewportSchema,
  browserActSetPageZoomSchema,
])

const browserActSchema = z
  .object({
    action: browserActActionSchema.describe(
      parameterDescription({
        description: '要执行的浏览器页面动作。',
        values: [
          'target：点击或填写定位到的元素。',
          'navigate：后退、前进、刷新或跳转 URL。',
          'scroll：滚动当前页面。',
          'type：向当前焦点输入文本。',
          'press_key：发送键盘按键。',
          'move_mouse：移动虚拟鼠标。',
          'click_coordinates：按视口坐标点击。',
          'wait_for_selector：等待 CSS selector。',
          'set_viewport：设置页面 viewport。',
          'set_page_zoom：调整页面缩放。',
        ],
      })
    ),
    targetAction: z.enum(['click', 'fill']).optional().describe(
      parameterDescription({
        description: 'target 动作下的元素操作。',
      })
    ),
    target: browserTargetHintSchema.optional().describe(
      parameterDescription({
        description: 'target 动作要操作的元素定位线索。',
      })
    ),
    value: z.string().optional().describe(
      parameterDescription({
        description: 'targetAction=fill 时的输入文本。',
      })
    ),
    navigationAction: z.enum(['back', 'forward', 'reload', 'goto']).optional().describe(
      parameterDescription({
        description: 'navigate 动作下的导航类型。',
      })
    ),
    url: z.string().min(1).max(2048).optional().describe(
      parameterDescription({
        description: 'navigate/goto 的跳转目标 URL。',
      })
    ),
    direction: z.enum(['up', 'down', 'left', 'right', 'top', 'bottom']).optional().describe(
      parameterDescription({
        description: 'scroll 动作的方向。',
      })
    ),
    amount: z.number().int().positive().max(5000).optional().describe(
      parameterDescription({
        description: 'scroll 动作的方向滚动像素数。',
      })
    ),
    x: z.number().int().min(-10000).max(10000).optional().describe(
      parameterDescription({
        description: 'scroll/move/click 动作的横向坐标或偏移。',
      })
    ),
    y: z.number().int().min(-10000).max(10000).optional().describe(
      parameterDescription({
        description: 'scroll/move/click 动作的纵向坐标或偏移。',
      })
    ),
    text: z.string().min(1).max(20000).optional().describe(
      parameterDescription({
        description: 'type 动作要输入的文本。',
      })
    ),
    key: z.string().min(1).max(80).optional().describe(
      parameterDescription({
        description: 'press_key 动作要按下的按键。',
      })
    ),
    modifiers: z.array(z.enum(['shift', 'control', 'alt', 'meta'])).max(4).optional().describe(
      parameterDescription({
        description: 'press_key 动作的可选修饰键。',
      })
    ),
    repeat: z.number().int().positive().max(50).optional().describe(
      parameterDescription({
        description: 'press_key 动作的重复次数。',
      })
    ),
    button: z.enum(['left', 'middle', 'right']).optional().describe(
      parameterDescription({
        description: 'click_coordinates 动作的鼠标按钮。',
      })
    ),
    clickCount: z.number().int().positive().max(5).optional().describe(
      parameterDescription({
        description: 'click_coordinates 动作的点击次数。',
      })
    ),
    waitForNavigation: z.boolean().optional().describe(
      parameterDescription({
        description: '按键或点击后是否等待可能的页面导航完成。',
      })
    ),
    selector: z.string().min(1).max(1000).optional().describe(
      parameterDescription({
        description: 'wait_for_selector 动作要等待的 CSS selector。',
      })
    ),
    visible: z.boolean().optional().describe(
      parameterDescription({
        description: 'wait_for_selector 是否要求匹配元素可见。',
      })
    ),
    timeoutMs: z.number().int().positive().max(60000).optional().describe(
      parameterDescription({
        description: 'wait_for_selector 最长等待毫秒数。',
      })
    ),
    width: z.number().int().min(320).max(3840).optional().describe(
      parameterDescription({
        description: 'set_viewport 动作的视口宽度。',
      })
    ),
    height: z.number().int().min(240).max(2160).optional().describe(
      parameterDescription({
        description: 'set_viewport 动作的视口高度。',
      })
    ),
    zoomAction: z.enum(['in', 'out', 'reset', 'set']).optional().describe(
      parameterDescription({
        description: 'set_page_zoom 动作的缩放类型。',
      })
    ),
    zoomFactor: z.number().min(0.25).max(3).optional().describe(
      parameterDescription({
        description: 'set_page_zoom 动作设置的缩放比例。',
      })
    ),
    step: z.number().min(0.05).max(0.5).optional().describe(
      parameterDescription({
        description: 'set_page_zoom 放大或缩小时的步进。',
      })
    ),
  })
  .strict()
  .superRefine((input, ctx) => {
    const exactParseResult = browserActExactSchema.safeParse(input)
    if (exactParseResult.success) return

    for (const issue of exactParseResult.error.issues) {
      ctx.addIssue({
        code: 'custom',
        message: issue.message,
        path: issue.path,
      })
    }
  })

type BrowserActExactInput = z.output<typeof browserActExactSchema>

type ParsedBrowserActInput =
  | {
      action: 'target'
      targetAction: 'click' | 'fill'
      target: BrowserTargetHintInput
      value?: string
    }
  | {
      action: 'navigate'
      navigationAction: BrowserPageNavigationOptions['action']
      url?: string
    }
  | {
      action: 'scroll'
      direction?: BrowserPageScrollOptions['direction']
      amount?: number
      x?: number
      y?: number
    }
  | { action: 'type'; text: string }
  | {
      action: 'press_key'
      key: string
      modifiers?: BrowserPressKeyOptions['modifiers']
      repeat?: number
      waitForNavigation?: boolean
    }
  | { action: 'move_mouse'; x: number; y: number }
  | {
      action: 'click_coordinates'
      x: number
      y: number
      button?: 'left' | 'middle' | 'right'
      clickCount?: number
      waitForNavigation?: boolean
    }
  | {
      action: 'wait_for_selector'
      selector: string
      visible?: boolean
      timeoutMs?: number
    }
  | { action: 'set_viewport'; width: number; height: number }
  | {
      action: 'set_page_zoom'
      zoomAction: BrowserPageZoomOptions['action']
      zoomFactor?: number
      step?: number
    }

function normalizeBrowserActInput(input: BrowserActExactInput): ParsedBrowserActInput {
  if (input.action === 'navigate') return {
      action: input.action,
      navigationAction: input.navigationAction ?? 'goto',
      url: input.url,
    }

  return input
}

function parseBrowserActInput(input: unknown): ParsedBrowserActInput {
  const parsed = browserActSchema.parse(input)
  const exactParseResult = browserActExactSchema.safeParse(parsed)
  if (!exactParseResult.success) throw exactParseResult.error

  return normalizeBrowserActInput(exactParseResult.data)
}

export {
  browserActSchema,
  parseBrowserActInput,
}
export type {
  ParsedBrowserActInput,
}
