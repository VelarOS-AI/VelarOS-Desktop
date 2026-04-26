function getWindowSessionId(windowId?: number): string {
  return `window:${windowId ?? 0}`
}

function resolveWindowSessionId(windowId?: number, sessionId?: string | null): string {
  if (typeof sessionId === 'string' && sessionId.trim().length > 0) {
    return sessionId
  }

  return getWindowSessionId(windowId)
}

export {
  getWindowSessionId,
  resolveWindowSessionId,
}
