import { z } from 'zod'

import { type GuidelineModule, GuidelineModules } from './WidgetGuidelines'

/** visualize_read_me 支持的模块枚举。 */
export const guidelineModuleSchema = z.enum(GuidelineModules)

/** visualize_read_me 入参。 */
export type VisualizeReadMeInput = {
  /** 需要加载的说明模块。 */
  modules: GuidelineModule[]
}

/** show_widget 入参。 */
export type ShowWidgetInput = {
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
