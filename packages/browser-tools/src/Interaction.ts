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

const browserPerformTargetActionGuidedSchema = z
  .object({
    action: z.enum(['click', 'fill']).describe('要执行的动作'),
    css: z.string().min(1).max(1000).optional().describe('优先使用的 CSS selector'),
    text: z.string().min(1).max(500).optional().describe('元素可见文本'),
    name: z.string().min(1).max(500).optional().describe('元素可访问性名称'),
    role: z.string().min(1).max(80).optional().describe('元素可访问性角色'),
    attributes: z.record(z.string(), z.string()).optional().describe('data-testid、aria-* 等属性'),
    value: z.string().optional().describe('fill 动作要写入的值'),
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

type BrowserPerformTargetActionGuidedInput = z.infer<typeof browserPerformTargetActionGuidedSchema>

function normalizeBrowserPerformTargetActionGuided(input: BrowserPerformTargetActionGuidedInput): {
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

const browserNavigatePageGuidedSchema = z
  .object({
    action: z.enum(['back', 'forward', 'reload', 'goto']).optional().describe('导航动作'),
    url: z.string().min(1).max(2048).optional().describe('要跳转的 URL；提供后默认 action=goto'),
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

type BrowserNavigatePageGuidedInput = z.infer<typeof browserNavigatePageGuidedSchema>

function normalizeBrowserNavigatePageGuided(input: BrowserNavigatePageGuidedInput): {
  action: BrowserPageNavigationOptions['action']
  url?: string
} {
  return {
    action: input.action ?? 'goto',
    url: input.url,
  }
}

const browserClickCoordinatesGuidedSchema = z.object({
  x: z.number().int().min(0).max(10000).describe('视口内横向坐标'),
  y: z.number().int().min(0).max(10000).describe('视口内纵向坐标'),
  waitForNavigation: z.boolean().optional().describe('点击后是否等待可能的页面导航完成'),
})

type BrowserClickCoordinatesGuidedInput = z.infer<typeof browserClickCoordinatesGuidedSchema>

function normalizeBrowserClickCoordinatesGuided(input: BrowserClickCoordinatesGuidedInput): {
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

/** 对 inspect/query 得到的 target 执行点击或填充。 */
const browserPerformTargetAction: VelaTool<{
  action: 'click' | 'fill'
  target: BrowserTargetHintInput
  value?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '对当前浏览器页面上的受控 target 执行动作。' +
      'target 通常来自 browser_inspect_page 或 recipe skeleton；只能操作当前页面，不暴露任意脚本执行。',
  }),
  schema: z
    .object({
      action: z.enum(['click', 'fill']).describe('要执行的动作'),
      target: browserTargetHintSchema.describe('要操作的页面元素 target hint'),
      value: z.string().optional().describe('fill 动作要写入的值'),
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
        description:
          '用紧凑参数点击或填充当前页面元素；直接传 css/text/name/attributes，不需要嵌套 target。',
      }),
      schema: browserPerformTargetActionGuidedSchema,
      normalize: normalizeBrowserPerformTargetActionGuided,
    },
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description:
          '点击当前页面元素，直接传 CSS selector；需要 fill 或多线索定位时切到 guided/direct。',
      }),
      schema: z.object({
        css: z.string().min(1).max(1000).describe('要点击的元素 CSS selector'),
      }),
      normalize: (input) => ({
        action: 'click',
        target: {
          css: input.css,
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
    description:
      '控制当前浏览器页面导航。' +
      '支持后退、前进、刷新，或跳转到指定 URL；执行后会同步当前 browser context 到最终页面。',
  }),
  schema: z
    .object({
      action: z.enum(['back', 'forward', 'reload', 'goto']).describe('要执行的导航动作'),
      url: z.string().min(1).max(2048).optional().describe('action=goto 时要跳转到的 URL'),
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
      }),
      schema: z.object({
        url: z.string().min(1).max(2048).describe('要跳转到的 URL'),
      }),
      normalize: (input) => ({
        action: 'goto',
        url: input.url,
      }),
    },
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description: '控制页面导航；提供 url 时默认 goto，也可传 back/forward/reload。',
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
    description:
      '滚动当前浏览器页面。' +
      '可按方向滚动，也可传入 x/y 像素偏移；返回滚动后的位置和页面可滚动范围。',
  }),
  schema: z.object({
    direction: z
      .enum(['up', 'down', 'left', 'right', 'top', 'bottom'])
      .optional()
      .describe('滚动方向；未提供 x/y 时默认 down'),
    amount: z.number().int().positive().max(5000).optional().describe('按方向滚动的像素数'),
    x: z.number().int().min(-10000).max(10000).optional().describe('水平滚动偏移像素'),
    y: z.number().int().min(-10000).max(10000).optional().describe('垂直滚动偏移像素'),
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
    description:
      '向当前浏览器页面的焦点元素输入文本。' +
      '适合配合点击、Tab 或页面已有焦点完成真实键盘输入；不会直接修改普通 workspace。',
  }),
  schema: z.object({
    text: z.string().min(1).max(20000).describe('要输入到当前焦点元素的文本'),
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
    description:
      '向当前浏览器页面发送键盘按键。' +
      '支持 Enter、Escape、Tab、ArrowDown、Backspace 等 keyCode，也支持 shift/control/alt/meta 修饰键。',
  }),
  schema: z.object({
    key: z.string().min(1).max(80).describe('要按下的按键，例如 Enter、Tab、Escape、ArrowDown、a'),
    modifiers: z
      .array(z.enum(['shift', 'control', 'alt', 'meta']))
      .max(4)
      .optional()
      .describe('可选修饰键'),
    repeat: z.number().int().positive().max(50).optional().describe('重复按键次数，默认 1'),
    waitForNavigation: z
      .boolean()
      .optional()
      .describe('按键后是否等待可能的页面导航完成；默认 false'),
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
    description:
      '把虚拟鼠标移动到当前浏览器视口坐标，并在页面上显示可见光标。' +
      '适合截图定位、悬停触发菜单，或在坐标点击前让页面进入接近真人操作的状态；只移动不点击。',
  }),
  schema: z.object({
    x: z.number().int().min(0).max(10000).describe('视口内横向坐标'),
    y: z.number().int().min(0).max(10000).describe('视口内纵向坐标'),
  }),
  permissions: ['network', 'input:control'],
  capabilities: BrowserControlCapability,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'browser',
        description: '按当前浏览器视口坐标单击页面。',
      }),
      schema: z.object({
        x: z.number().int().min(0).max(10000).describe('视口内横向坐标'),
        y: z.number().int().min(0).max(10000).describe('视口内纵向坐标'),
      }),
      normalize: (input) => ({
        x: input.x,
        y: input.y,
      }),
    },
    guided: {
      description: toolDescription({
        categoryId: 'browser',
        description:
          '按当前浏览器视口坐标点击页面；保留 waitForNavigation，隐藏按钮和多击等低频字段。',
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
    description:
      '按当前浏览器视口坐标点击页面。' +
      '适合截图定位后的兜底操作；优先使用 target action，只有无法稳定定位元素时再用坐标。',
  }),
  schema: z.object({
    x: z.number().int().min(0).max(10000).describe('视口内横向坐标'),
    y: z.number().int().min(0).max(10000).describe('视口内纵向坐标'),
    button: z.enum(['left', 'middle', 'right']).optional().describe('鼠标按钮，默认 left'),
    clickCount: z.number().int().positive().max(5).optional().describe('点击次数，默认 1'),
    waitForNavigation: z
      .boolean()
      .optional()
      .describe('点击后是否等待可能的页面导航完成；默认 true'),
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
    description:
      '等待当前页面出现匹配 CSS selector 的元素。' +
      '适合点击、跳转、输入或异步加载后等待页面稳定，可选择要求元素可见。',
  }),
  schema: z.object({
    selector: z.string().min(1).max(1000).describe('要等待的 CSS selector'),
    visible: z.boolean().optional().describe('是否要求匹配元素可见；默认 false'),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(60000)
      .optional()
      .describe('最长等待毫秒数，默认 5000'),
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
    description:
      '设置当前浏览器页面视口尺寸。' +
      '适合复现移动端/桌面端布局、截图前定尺寸，或配合坐标点击控制视口。',
  }),
  schema: z.object({
    width: z.number().int().min(320).max(3840).describe('视口宽度'),
    height: z.number().int().min(240).max(2160).describe('视口高度'),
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
    description:
      '调整当前浏览器页面缩放比例。' +
      '适合页面在侧边聊天布局下文字过小、坐标点击困难，或需要缩小以看完整页面宽度时使用。',
  }),
  schema: z
    .object({
      action: z
        .enum(['in', 'out', 'reset', 'set'])
        .describe('缩放动作：in 放大，out 缩小，reset 回到 100%，set 设置指定比例'),
      zoomFactor: z
        .number()
        .min(0.25)
        .max(3)
        .optional()
        .describe('action=set 时的缩放比例，例如 1 表示 100%，1.25 表示 125%'),
      step: z.number().min(0.05).max(0.5).optional().describe('放大/缩小时的步进，默认 0.1'),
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
