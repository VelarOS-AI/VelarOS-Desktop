import { z } from 'zod'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../ToolDescription'
import type { VelaTool } from '../ToolTypes'

import { getGuidelines } from './WidgetGuidelines'
import { guidelineModuleSchema } from './Widget'
import type { ShowWidgetInput, VisualizeReadMeInput } from './Widget'

/** 返回 show_widget 设计/实现指南的内部准备工具。 */
const visualizeReadMe: VelaTool<VisualizeReadMeInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '读取 show_widget 的设计与实现指南。',
    suitable: ['本轮第一次渲染 widget 前，需要加载相关指南模块。'],
    forbidden: ['不要把这个内部准备步骤告诉用户。'],
    usage: ['传需要的 modules。'],
    examples: ['加载图表指南：visualize_read_me({ modules: ["chart"] })。'],
    notes: ['show_widget 前必须先调用一次。'],
  }),
  schema: z.object({
    modules: z
      .array(guidelineModuleSchema)
      .min(1)
      .max(5)
      .describe(
        parameterDescription({
          description: '要加载的指南模块。',
          values: [
            'diagram：图示与流程图。',
            'mockup：界面草图。',
            'interactive：交互式组件。',
            'chart：图表。',
            'art：视觉艺术。',
          ],
        })
      ),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  // 只返回指南文本，无副作用，可并发。
  execute: async ({ modules }) => ({
    modules,
    content: getGuidelines(modules),
  }),
}

/** 在对话中渲染一个 sandboxed widget。 */
const showWidget: VelaTool<ShowWidgetInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '在对话中渲染 sandboxed widget。',
    suitable: ['需要展示 SVG、图表、仪表盘、表单、计算器、小游戏或交互式 HTML。'],
    forbidden: ['不要在未调用 visualize_read_me 时直接渲染复杂 widget。'],
    protocol: ['先调用 visualize_read_me；再传 i_have_seen_read_me=true 和 widget_code。'],
    usage: ['传 title、widget_code；按需传 display_title、width、height。'],
    examples: ['展示图表：show_widget({ i_have_seen_read_me: true, title: "sales_chart", widget_code: "<svg>...</svg>" })。'],
    notes: ['HTML widget 可通过 sendPrompt(text) 请求后续对话。'],
  }),
  schema: z.object({
    i_have_seen_read_me: z
      .boolean()
      .describe(
        parameterDescription({
          description: '是否已在本对话调用 visualize_read_me。',
          usage: ['只有调用后才传 true。'],
        })
      ),
    title: z
      .string()
      .min(1)
      .max(80)
      .describe(
        parameterDescription({
          description: 'widget 的短 snake_case 标识。',
          notes: ['不展示给用户。'],
        })
      ),
    display_title: z
      .object({
        'zh-CN': z.string().min(1).max(80).optional().describe(
          parameterDescription({
            description: '中文展示标题。',
          })
        ),
        'en-US': z.string().min(1).max(80).optional().describe(
          parameterDescription({
            description: '英文展示标题。',
          })
        ),
      })
      .optional()
      .describe(
        parameterDescription({
          description: '显示在 widget 工具栏的本地化标题。',
          usage: ['尽量同时提供 zh-CN 和 en-US。'],
        })
      ),
    widget_code: z
      .string()
      .min(1)
      .max(120_000)
      .describe(
        parameterDescription({
          description: '要渲染的 HTML 或 SVG 片段。',
          notes: ['SVG 以 <svg> 开头；HTML 不包含 DOCTYPE/html/head/body。'],
        })
      ),
    width: z.number().int().positive().max(1400).optional().describe(
      parameterDescription({
        description: '建议初始宽度，单位像素。',
      })
    ),
    height: z
      .number()
      .int()
      .positive()
      .max(1000)
      .optional()
      .describe(
        parameterDescription({
          description: '建议初始高度，单位像素。',
        })
      ),
  }),
  // 'network' 权限对应 sandboxed iframe 加载 CDN 的能力，execute 本身并不发起网络请求。
  // 这里把权限挂在工具声明上是为了让 ToolRegistry 在缺少 network 授权时不暴露 show_widget。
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

    // 注意：widget_code 不在这里返回。renderer 端会从原始 tool call 入参中读取
    // widget_code 来渲染 iframe，本 execute 只返回展示元数据，避免重复占用 token。
    // 这也意味着 widget_code 永远不会出现在模型可见的工具结果中。
    return {
      rendered: true,
      // title 用 snake_case，这里替换下划线得到用户可读形式；display_title 已是
      // 本地化文案，保留原样以免误改用户提供的标题。
      title: title.replaceAll('_', ' '),
      displayTitle: toNullable(display_title),
      width: width ?? 800,
      height: height ?? 400,
    }
  },
}

/** general 类别下的 widget 工具集合。 */
const widgetTools = {
  visualize_read_me: visualizeReadMe,
  show_widget: showWidget,
}
export { widgetTools }
