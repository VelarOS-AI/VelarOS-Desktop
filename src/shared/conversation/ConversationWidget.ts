import { isFiniteNumber, isPlainObject, isString } from '@velaros-ai/velaros/core'

/** 小部件展示沿用可靠 notice 通道：模型用 `velaros:widget` 的 `show` 交来一个，就在运行消息里画一个。 */
export const ConversationWidgetNotice = 'conversation-widget'

interface ConversationWidgetProjection {
  /** 小部件身份：交来它的那次调用的身份。 */
  id: string
  runId: string
  /** 给用户看的标题。 */
  title: string
  /** 一段 HTML 片段或以 `<svg` 开头的 SVG，Platform 已核过长度。 */
  code: string
  /** 初始高度（像素），Platform 已收进上下限。 */
  height: number
}

/** 标题与代码的上限，与 Platform `velaros:widget` 的约定一致。 */
const ConversationWidgetLimits = Object.freeze({
  titleChars: 200,
  codeChars: 120_000,
  minHeight: 120,
  maxHeight: 900,
})

/** 只接受形状完整、长度与高度都在约定里的小部件。 */
export function isConversationWidgetProjection(
  value: unknown
): value is ConversationWidgetProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.runId) &&
    isString(value.title) &&
    value.title.length <= ConversationWidgetLimits.titleChars &&
    isString(value.code) &&
    value.code.length <= ConversationWidgetLimits.codeChars &&
    isFiniteNumber(value.height) &&
    value.height >= ConversationWidgetLimits.minHeight &&
    value.height <= ConversationWidgetLimits.maxHeight
  )
}
