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
import { browserClickCoordinatesGuidedSchema, browserNavigatePageGuidedSchema, browserPerformTargetActionGuidedSchema, normalizeBrowserClickCoordinatesGuided, normalizeBrowserNavigatePageGuided, normalizeBrowserPerformTargetActionGuided } from './Interaction'
import {
  type BrowserTargetHintInput,
  browserTargetHintSchema,
  normalizeBrowserTargetHint,
} from './Target'
import type { VelaTool } from './Types'

/** 对 inspect/query 得到的 target 执行点击或填充。 */
const browserPerformTargetAction: VelaTool<{
  action: 'click' | 'fill'
  target: BrowserTargetHintInput
  value?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '操作当前页面上的目标元素。',
    suitable: [
      '需要点击或填写已经定位到的页面元素。',
      'target 来自页面检查、元素查询或 recipe 草稿。',
    ],
    forbidden: [
      '不要用它执行任意脚本或跨站点操作。',
      '不要在 target 不稳定时强行操作；先重新查询元素。',
    ],
    usage: ['传 action 和 target；action=fill 时必须传 value。'],
    examples: ['点击按钮：browser_perform_target_action({ action: "click", target: { css: "button[type=submit]" } })。'],
    notes: ['只作用于当前受控页面。'],
  }),
  schema: z
    .object({
      action: z.enum(['click', 'fill']).describe(
        parameterDescription({
          description: '要执行的元素动作。',
          values: ['click：点击目标元素。', 'fill：向目标输入控件写入 value。'],
          usage: ['action=fill 时必须传 value。'],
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
          usage: ['仅 action=fill 时使用。'],
        })
      ),
    })
    .superRefine((input, issueCtx) => {
      // fill 必须有 value，否则页面操作没有明确输入内容。
      if (input.action === 'fill' && !isPresent(input.value)) {
        issueCtx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['value'],
          message: 'fill 动作必须提供 value。',
        })
      }
    }),
  permissions: ['network'],
  capabilities: BrowserControlCapability,
  surfaces: {
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description: '用扁平参数操作页面元素。',
        suitable: ['需要用 css、文本、名称或属性直接定位元素。'],
        forbidden: ['不要在缺少定位线索时调用。'],
        usage: ['传 action 和至少一种定位字段；fill 还要传 value。'],
        examples: ['填写输入框：guided({ action: "fill", css: "input[name=q]", value: "VelarOS" })。'],
        notes: ['normalize 会把扁平字段转换为 target。'],
      }),
      schema: browserPerformTargetActionGuidedSchema,
      normalize: normalizeBrowserPerformTargetActionGuided,
    },
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description: '按 CSS selector 点击页面元素。',
        suitable: ['只需要点击一个 CSS selector 明确的元素。'],
        forbidden: ['不要用于填写输入框或多线索定位。'],
        usage: ['传 css。'],
        examples: ['点击提交按钮：preset({ css: "button[type=submit]" })。'],
        notes: ['需要 fill 时使用 guided 或 direct。'],
      }),
      schema: z.object({
        css: z.string().min(1).max(1000).describe(
          parameterDescription({
            description: '要点击的元素 CSS selector。',
          })
        ),
      }),
      normalize: (input) => ({
        action: 'click',
        target: {
          css: isString(input.css) ? input.css : '',
        },
      }),
    },
  },
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ action, target, value }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // target 先归一化，避免 runtime 同时处理 undefined/null 两套形态。
    return ctx.browser.performTargetAction({
      action,
      target: normalizeBrowserTargetHint(target),
      value,
    })
  },
}

/** 控制当前页面导航：后退、前进、刷新或 goto。 */
const browserNavigatePage: VelaTool<{
  action: BrowserPageNavigationOptions['action']
  url?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '控制当前页面导航。',
    suitable: ['需要后退、前进、刷新或跳转 URL。'],
    forbidden: ['不要用它进入新站点工作区；新站点用 enter_browser_site。'],
    usage: ['传 action；action=goto 时传 url。'],
    examples: ['跳转页面：browser_navigate_page({ action: "goto", url: "https://example.com" })。'],
    notes: ['导航后会同步当前 browser context。'],
  }),
  schema: z
    .object({
      action: z.enum(['back', 'forward', 'reload', 'goto']).describe(
        parameterDescription({
          description: '导航动作。',
          values: [
            'back：后退。',
            'forward：前进。',
            'reload：刷新。',
            'goto：跳转到 url。',
          ],
          usage: ['action=goto 时必须传 url。'],
        })
      ),
      url: z.string().min(1).max(2048).optional().describe(
        parameterDescription({
          description: '跳转目标 URL。',
          usage: ['仅 action=goto 时使用。'],
        })
      ),
    })
    .superRefine((input, issueCtx) => {
      // goto 没有 URL 时无法执行，提前用 zod 返回结构化错误。
      if (input.action === 'goto' && !input.url?.trim()) {
        issueCtx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['url'],
          message: 'goto 导航必须提供 url。',
        })
      }
    }),
  permissions: ['network'],
  capabilities: BrowserControlCapability,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description: '跳转到指定 URL。',
        suitable: ['需要直接打开当前站点内的某个 URL。'],
        forbidden: ['不要用于后退、前进或刷新。'],
        usage: ['传 url。'],
        examples: ['preset({ url: "https://example.com/search" })。'],
        notes: ['跨主站点切换优先使用 enter_browser_site。'],
      }),
      schema: z.object({
        url: z.string().min(1).max(2048).describe(
          parameterDescription({
            description: '要跳转到的 URL。',
          })
        ),
      }),
      normalize: (input) => {
        const url = input.url
        return {
          action: 'goto',
          url: optionalWhenLazy(isString(url), () => String(url)),
        }
      },
    },
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description: '用紧凑参数控制页面导航。',
        suitable: ['需要 url 默认 goto，或显式 back、forward、reload。'],
        forbidden: ['不要同时表达互相冲突的导航意图。'],
        usage: ['传 url 可省略 action；否则传 action。'],
        examples: ['guided({ url: "https://example.com" })。'],
        notes: ['normalize 会把仅 url 的输入转换为 goto。'],
      }),
      schema: browserNavigatePageGuidedSchema,
      normalize: normalizeBrowserNavigatePageGuided,
    },
  },
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ action, url }, ctx): Promise<BrowserPageNavigationResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // navigatePage 会在 runtime 内等待导航并同步页面状态。
    return ctx.browser.navigatePage({
      action,
      url,
    })
  },
}

/** 滚动当前页面。 */
const browserScrollPage: VelaTool<{
  direction?: BrowserPageScrollOptions['direction']
  amount?: number
  x?: number
  y?: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '滚动当前页面。',
    suitable: ['需要查看页面其他区域或触发懒加载内容。'],
    forbidden: ['不要用滚动替代导航或元素定位。'],
    usage: ['传 direction/amount，或传 x/y 像素偏移。'],
    examples: ['向下滚动：browser_scroll_page({ direction: "down", amount: 800 })。'],
    notes: ['返回滚动后的位置和页面可滚动范围。'],
  }),
  schema: z.object({
    direction: z
      .enum(['up', 'down', 'left', 'right', 'top', 'bottom'])
      .optional()
      .describe(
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
  }),
  permissions: ['network'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ direction, amount, x, y }, ctx): Promise<BrowserPageScrollResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 方向滚动和像素偏移都交给 runtime 统一解释。
    return ctx.browser.scrollPage({
      direction,
      amount,
      x,
      y,
    })
  },
}

/** 向当前焦点输入文本。 */
const browserTypeText: VelaTool<{
  text: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '向当前焦点元素输入文本。',
    suitable: ['需要模拟真实键盘输入。'],
    forbidden: ['不要在未确认焦点位置时输入敏感或破坏性内容。'],
    usage: ['先点击或 Tab 到目标控件，再传 text。'],
    examples: ['输入搜索词：browser_type_text({ text: "VelarOS" })。'],
    notes: ['不会直接修改 DOM value。'],
  }),
  schema: z.object({
    text: z.string().min(1).max(20000).describe(
      parameterDescription({
        description: '要输入到当前焦点元素的文本。',
      })
    ),
  }),
  permissions: ['network', 'input:control'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ text }, ctx): Promise<BrowserTypeTextResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 这里只模拟真实输入，不直接改 DOM value。
    return ctx.browser.typeText({
      text,
    })
  },
}

/** 发送键盘按键。 */
const browserPressKey: VelaTool<{
  key: string
  modifiers?: BrowserPressKeyOptions['modifiers']
  repeat?: number
  waitForNavigation?: boolean
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '向当前页面发送键盘按键。',
    suitable: ['需要提交表单、切换焦点或触发键盘快捷键。'],
    forbidden: ['不要在不清楚焦点位置时发送破坏性快捷键。'],
    usage: ['传 key；需要组合键时传 modifiers。'],
    examples: ['按 Enter：browser_press_key({ key: "Enter" })。'],
    notes: ['按键作用于当前页面焦点。'],
  }),
  schema: z.object({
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
    waitForNavigation: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '按键后是否等待可能的页面导航完成。',
          notes: ['默认 false。'],
        })
      ),
  }),
  permissions: ['network', 'input:control'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { key, modifiers, repeat, waitForNavigation },
    ctx
  ): Promise<BrowserPressKeyResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // waitForNavigation 由调用者显式控制，避免普通按键误等导航。
    return ctx.browser.pressKey({
      key,
      modifiers,
      repeat,
      waitForNavigation,
    })
  },
}

/** 移动虚拟鼠标。 */
const browserMoveMouse: VelaTool<{
  x: number
  y: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '移动当前页面的虚拟鼠标。',
    suitable: ['需要悬停触发 UI，或在坐标点击前移动光标。'],
    forbidden: ['不要用它点击；点击用 browser_click_coordinates。'],
    usage: ['传视口坐标 x 和 y。'],
    examples: ['移动到按钮中心：browser_move_mouse({ x: 120, y: 240 })。'],
    notes: ['坐标基于当前 viewport。'],
  }),
  schema: z.object({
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
  }),
  permissions: ['network', 'input:control'],
  capabilities: BrowserControlCapability,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description: '按视口坐标移动鼠标。',
        suitable: ['需要用简化参数移动光标。'],
        forbidden: ['不要用于点击页面。'],
        usage: ['传 x 和 y。'],
        examples: ['preset({ x: 80, y: 160 })。'],
        notes: ['坐标基于当前 viewport。'],
      }),
      schema: z.object({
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
      }),
      normalize: (input) => ({
        x: isNumber(input.x) ? input.x : 0,
        y: isNumber(input.y) ? input.y : 0,
      }),
    },
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description: '用紧凑参数移动鼠标。',
        suitable: ['截图定位后需要把鼠标移到固定坐标。'],
        forbidden: ['不要用它点击页面。'],
        usage: ['传 x 和 y。'],
        examples: ['guided({ x: 120, y: 240 })。'],
        notes: ['坐标基于当前 viewport。'],
      }),
      schema: browserClickCoordinatesGuidedSchema,
      normalize: normalizeBrowserClickCoordinatesGuided,
    },
  },
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ x, y }, ctx): Promise<BrowserMoveMouseResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 鼠标坐标基于当前 viewport，而不是整个页面文档坐标。
    return ctx.browser.moveMouse({
      x,
      y,
    })
  },
}

/** 以 viewport 坐标点击页面。 */
const browserClickCoordinates: VelaTool<{
  x: number
  y: number
  button?: BrowserClickCoordinatesOptions['button']
  clickCount?: number
  waitForNavigation?: boolean
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '按视口坐标点击页面。',
    suitable: ['无法稳定定位元素，只能按截图坐标点击。'],
    forbidden: ['不要优先使用坐标点击；能定位元素时用 target action。'],
    usage: ['传 x、y；按需传 button、clickCount 和 waitForNavigation。'],
    examples: ['点击坐标：browser_click_coordinates({ x: 200, y: 320 })。'],
    notes: ['坐标基于当前 viewport。'],
  }),
  schema: z.object({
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
    waitForNavigation: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '点击后是否等待可能的页面导航完成。',
          notes: ['默认 true。'],
        })
      ),
  }),
  permissions: ['network', 'input:control'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (
    { x, y, button, clickCount, waitForNavigation },
    ctx
  ): Promise<BrowserClickCoordinatesResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 坐标点击是兜底方案，runtime 可根据 waitForNavigation 决定是否等待加载。
    return ctx.browser.clickCoordinates({
      x,
      y,
      button,
      clickCount,
      waitForNavigation,
    })
  },
}

/** 等待页面中某个 selector 达到期望状态。 */
const browserWaitForSelector: VelaTool<{
  selector: string
  visible?: boolean
  timeoutMs?: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '等待页面元素出现。',
    suitable: ['点击、跳转、输入或异步加载后等待页面稳定。'],
    forbidden: ['不要用它等待任意文本；文本检查用页面查询或检查工具。'],
    usage: ['传 selector；需要可见元素时传 visible=true。'],
    examples: ['等待结果列表：browser_wait_for_selector({ selector: ".results", visible: true })。'],
    notes: ['等待期间不应并发执行其他页面操作。'],
  }),
  schema: z.object({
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
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(60000)
      .optional()
      .describe(
        parameterDescription({
          description: '最长等待毫秒数。',
          notes: ['默认 5000。'],
        })
      ),
  }),
  permissions: ['network'],
  capabilities: BrowserObserveCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ selector, visible, timeoutMs }, ctx): Promise<BrowserWaitForSelectorResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // 等待工具有时间副作用，不能与其他页面操作并发。
    return ctx.browser.waitForSelector({
      selector,
      visible,
      timeoutMs,
    })
  },
}

/** 设置当前页面 viewport 尺寸。 */
const browserSetViewport: VelaTool<{
  width: number
  height: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '设置当前页面视口尺寸。',
    suitable: ['复现移动端或桌面端布局，或截图前固定尺寸。'],
    forbidden: ['不要用它缩放页面内容；缩放用 browser_set_page_zoom。'],
    usage: ['传 width 和 height。'],
    examples: ['设置桌面视口：browser_set_viewport({ width: 1440, height: 900 })。'],
    notes: ['会影响后续截图和坐标操作。'],
  }),
  schema: z.object({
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
  }),
  permissions: ['network'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ width, height }, ctx): Promise<BrowserViewportResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    // viewport 改变会影响后续截图、坐标点击和响应式布局。
    return ctx.browser.setViewport({
      width,
      height,
    })
  },
}

/** 设置当前页面缩放比例。 */
const browserSetPageZoom: VelaTool<{
  action: BrowserPageZoomOptions['action']
  zoomFactor?: number
  step?: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '调整当前页面缩放比例。',
    suitable: ['文字过小、坐标点击困难，或需要缩小查看页面宽度。'],
    forbidden: ['不要用它改变 viewport 尺寸；视口尺寸用 browser_set_viewport。'],
    usage: ['传 action；action=set 时传 zoomFactor。'],
    examples: ['重置缩放：browser_set_page_zoom({ action: "reset" })。'],
    notes: ['缩放影响视觉呈现和坐标映射。'],
  }),
  schema: z
    .object({
      action: z
        .enum(['in', 'out', 'reset', 'set'])
        .describe(
          parameterDescription({
            description: '缩放动作。',
            values: [
              'in：放大。',
              'out：缩小。',
              'reset：回到 100%。',
              'set：设置指定比例。',
            ],
            usage: ['action=set 时必须传 zoomFactor。'],
          })
        ),
      zoomFactor: z
        .number()
        .min(0.25)
        .max(3)
        .optional()
        .describe(
          parameterDescription({
            description: '要设置的缩放比例。',
            usage: ['仅 action=set 时使用。'],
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
    .superRefine((input, issueCtx) => {
      if (input.action === 'set' && !isNumber(input.zoomFactor)) {
        issueCtx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['zoomFactor'],
          message: 'action=set 时必须提供 zoomFactor。',
        })
      }
    }),
  permissions: ['network'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async ({ action, zoomFactor, step }, ctx): Promise<BrowserPageZoomResult> => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.setPageZoom({
      action,
      zoomFactor: toOptional(numberOrNull(zoomFactor)),
      step: toOptional(numberOrNull(step)),
    })
  },
}

/** 页面交互类工具出口。 */
const browserInteractionTools = {
  browser_perform_target_action: browserPerformTargetAction,
  browser_navigate_page: browserNavigatePage,
  browser_scroll_page: browserScrollPage,
  browser_type_text: browserTypeText,
  browser_press_key: browserPressKey,
  browser_move_mouse: browserMoveMouse,
  browser_click_coordinates: browserClickCoordinates,
  browser_wait_for_selector: browserWaitForSelector,
  browser_set_viewport: browserSetViewport,
  browser_set_page_zoom: browserSetPageZoom,
}
export { browserInteractionTools }
