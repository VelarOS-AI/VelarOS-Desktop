/** ui:show_widget 入参。 */
export type ShowWidgetInput = {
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
