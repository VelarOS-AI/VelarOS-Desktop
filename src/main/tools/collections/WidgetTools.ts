import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../ToolTypes'
import {
  getWidgetGuidelines,
  WidgetGuidelineModules,
  type WidgetGuidelineModule,
} from './WidgetGuidelines'

const widgetGuidelineModuleSchema = z.enum(WidgetGuidelineModules)

type VisualizeReadMeInput = {
  modules: WidgetGuidelineModule[]
}

type ShowWidgetInput = {
  i_have_seen_read_me: boolean
  title: string
  display_title?: {
    'zh-CN'?: string
    'en-US'?: string
  }
  widget_code: string
  width?: number
  height?: number
}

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
  execute: async ({ modules }) => ({
    modules,
    content: getWidgetGuidelines(modules),
  }),
}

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

    if (!i_have_seen_read_me) {
      throw new AppError(
        'VALIDATION',
        'Call visualize_read_me before show_widget, then set i_have_seen_read_me to true.'
      )
    }

    return {
      rendered: true,
      title: title.replaceAll('_', ' '),
      displayTitle: display_title ?? null,
      width: width ?? 800,
      height: height ?? 400,
    }
  },
}

export const widgetTools = {
  visualize_read_me: visualizeReadMe,
  show_widget: showWidget,
}
