/** 嵌入预览用 HTML 组件沙箱权限：只允许运行脚本，通过 postMessage 和宿主通信。 */
export const WIDGET_IFRAME_SANDBOX = 'allow-scripts'

export const DEFAULT_WIDGET_HEIGHT = 400
export const MIN_WIDGET_HEIGHT = 120
export const MAX_WIDGET_HEIGHT = 900

/** 组件沙箱发往宿主的消息类型。 */
export const WIDGET_MSG_RESIZE = 'velaros-widget-resize'
export const WIDGET_MSG_SEND_PROMPT = 'velaros-widget-send-prompt'
export const WIDGET_MSG_OPEN_LINK = 'velaros-widget-open-link'
export const WIDGET_MSG_GENERIC = 'velaros-widget-message'
export const WIDGET_MSG_ERROR = 'velaros-widget-error'
export const WIDGET_MSG_RENDER = 'velaros-widget-render'
export const WIDGET_MSG_PATCH = 'velaros-widget-patch'
