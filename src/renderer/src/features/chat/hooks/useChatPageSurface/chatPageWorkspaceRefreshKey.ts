/**
 * Pure key for `useSessionWorkspace` so overview reloads when session workspace layout
 * or conversation generation changes; must stay aligned with persisted workspace state.
 */

export function chatPageWorkspaceRefreshKey(
  sessionWorkspaceVersion: number,
  conversationVersion: number
): number {
  return sessionWorkspaceVersion + conversationVersion
}
