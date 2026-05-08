import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../ToolTypes'
import {
  getWidgetGuidelines,
  WidgetGuidelineModules,
  type WidgetGuidelineModule,
} from './WidgetGuidelines'

/** visualize_read_me 支持的模块枚举。 */
const widgetGuidelineModuleSchema = z.enum(WidgetGuidelineModules)

/** visualize_read_me 入参。 */
type VisualizeReadMeInput = {
  /** 需要加载的说明模块。 */
  modules: WidgetGuidelineModule[]
}

/** show_widget 入参。 */
type ShowWidgetInput = {
  /** 防止模型跳过指南直接渲染复杂 widget。 */
  i_have_seen_read_me: boolean
  /** 内部标题，通常用 snake_case。 */
  title: string
  /** 展示在 widget 工具栏上的本地化标题。 */
  display_title?: {
    'zh-CN'?: string
    'en-US'?: string
  }
  /** HTML/SVG 片段，由前端通过工具调用 payload 渲染。 */
  widget_code: string
  /** 建议初始宽度。 */
  width?: number
  /** 建议初始高度。 */
  height?: number
}

/** 返回 show_widget 设计/实现指南的内部准备工具。 */
const visualizeReadMe: VelaTool<VisualizeReadMeInput> = {
  description:
    'Returns design and implementation guidelines for show_widget. ' +
    'Call once before the first show_widget call in a conversation. ' +
    'This is an internal setup step; do not mention it to the user.',
  schema: z.object({
    modules: z
      .array(widgetGuidelineModuleSchema)
      .min(1)
      .max(5)
      .describe('Guideline modules to load: diagram, mockup, interactive, chart, or art.'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  // 只返回指南文本，无副作用，可并发。
  execute: async ({ modules }) => ({
    modules,
    content: getWidgetGuidelines(modules),
  }),
}

/** 在对话中渲染一个 sandboxed widget。 */
const showWidget: VelaTool<ShowWidgetInput> = {
  description:
    'Show visual content inline in the conversation: SVG graphics, diagrams, charts, dashboards, forms, calculators, games, canvas demos, or interactive HTML widgets. ' +
    'The widget is rendered in a sandboxed iframe with CSS/JS support and CDN access for cdnjs.cloudflare.com, esm.sh, cdn.jsdelivr.net, and unpkg.com. ' +
    'IMPORTANT: call visualize_read_me once before the first show_widget call.',
  schema: z.object({
    i_have_seen_read_me: z
      .boolean()
      .describe('Set true only after calling visualize_read_me in this conversation.'),
    title: z
      .string()
      .min(1)
      .max(80)
      .describe('Short snake_case identifier for this widget. This is not shown to the user.'),
    display_title: z
      .object({
        'zh-CN': z.string().min(1).max(80).optional().describe('Chinese display title.'),
        'en-US': z.string().min(1).max(80).optional().describe('English display title.'),
      })
      .optional()
      .describe(
        'Localized title shown in the widget toolbar. Provide both zh-CN and en-US when possible.'
      ),
    widget_code: z
      .string()
      .min(1)
      .max(120_000)
      .describe(
        'HTML or SVG fragment to render. SVG starts with <svg>. HTML is raw content only: no DOCTYPE/html/head/body.'
      ),
    width: z.number().int().positive().max(1400).optional().describe('Suggested width in pixels.'),
    height: z
      .number()
      .int()
      .positive()
      .max(1000)
      .optional()
      .describe('Suggested initial height in pixels.'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => false,
  execute: async ({ i_have_seen_read_me, title, display_title, width, height }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    // 强制先读指南，避免模型生成不符合宿主约束的 HTML/SVG。
    if (!i_have_seen_read_me) {
      throw new AppError(
        'VALIDATION',
        'Call visualize_read_me before show_widget, then set i_have_seen_read_me to true.'
      )
    }

    // widget_code 本身由工具调用内容携带给前端，这里返回渲染元数据即可。
    return {
      rendered: true,
      title: title.replaceAll('_', ' '),
      displayTitle: display_title ?? null,
      width: width ?? 800,
      height: height ?? 400,
    }
  },
}

/** general 类别下的 widget 工具集合。 */
export const widgetTools = {
  visualize_read_me: visualizeReadMe,
  show_widget: showWidget,
}
