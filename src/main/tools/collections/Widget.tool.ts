import { toNullable } from '@velaros-ai/core'
import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../ToolDescription'
import { defineVelaTool } from '../ToolTypes'

import type { ShowWidgetInput } from './Widget'

/** 在对话中渲染一个 sandboxed widget。 */
const showWidget = defineVelaTool<ShowWidgetInput>({
  name: 'ui:show_widget',
  role: 'control',
  category: 'interaction',
  summary: '在对话中渲染 sandboxed widget。',
  suitable: ['需要展示复杂图表、数据驱动界面、多状态交互、Canvas/WebGL、仪表盘、计算器或小游戏。'],
  forbidden: ['不要用 Markdown 代码块触发 widget 预览。'],
  protocol: [
    '传 title、widget_code 和可选尺寸；复杂 widget 在当前技能目录可读取 skill:widget-visual-output 时先读该技能。',
  ],
  usage: ['传 title、widget_code；按需传 display_title、width、height。'],
  examples: [{ title: 'sales_chart', widget_code: '<svg>...</svg>' }],
  notes: ['HTML widget 可通过 sendPrompt(text) 请求后续对话。'],
  schema: z.object({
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
        'zh-CN': z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe(
            parameterDescription({
              description: '中文展示标题。',
            })
          ),
        'en-US': z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe(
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
          notes: [
            'SVG 以 <svg> 开头；HTML 不包含 DOCTYPE/html/head/body。',
            'HTML widget 按 <style>、可见内容、<script> 的顺序组织，方便流式展示和后续修改。',
            '直接传原始片段：不要用 <![CDATA[ ]]>、markdown 代码围栏或额外转义包裹。',
          ],
        })
      ),
    width: z
      .number()
      .int()
      .positive()
      .max(1400)
      .optional()
      .describe(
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
  // 这里把权限挂在工具声明上是为了让 ToolRegistry 在缺少 network 授权时不暴露 ui:show_widget。
  permissions: ['network'],
  isConcurrencySafe: () => false,
  execute: async ({ title, display_title, width, height }, ctx) => {
    ctx.abortSignal.throwIfAborted()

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
})

/** general 类别下的 widget 工具集合。 */
const widgetTools = {
  'ui:show_widget': showWidget,
}
export { widgetTools }
