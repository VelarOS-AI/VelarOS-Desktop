export const CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY = 'velaros.chat.debugPanel.open.v1'

const log = Log.tag('chat-debug-panel-storage')

export function getChatDebugPanelOpen(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  try {
    return window.localStorage.getItem(CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY) === 'true'
  } catch (error) {
    log.warn('chat debug panel localStorage read failed', {
      key: CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY,
      operation: 'get',
      error,
    })
    return false
  }
}

export function setChatDebugPanelOpen(open: boolean): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY, open ? 'true' : 'false')
  } catch (error) {
    log.warn('chat debug panel localStorage write failed', {
      key: CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY,
      operation: 'set',
      error,
    })
  }
}
