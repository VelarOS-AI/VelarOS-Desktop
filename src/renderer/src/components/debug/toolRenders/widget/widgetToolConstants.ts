/** Sandbox policy for blob HTML widget iframe (embedded preview). */
export const WIDGET_IFRAME_SANDBOX = 'allow-scripts allow-same-origin'

export const DEFAULT_WIDGET_HEIGHT = 400
export const MIN_WIDGET_HEIGHT = 120
export const MAX_WIDGET_HEIGHT = 900

/** postMessage types: widget iframe → host */
export const WIDGET_MSG_RESIZE = 'velaros-widget-resize'
export const WIDGET_MSG_SEND_PROMPT = 'velaros-widget-send-prompt'
export const WIDGET_MSG_OPEN_LINK = 'velaros-widget-open-link'
export const WIDGET_MSG_GENERIC = 'velaros-widget-message'
export const WIDGET_MSG_ERROR = 'velaros-widget-error'
