/** 每个智能体轮次由工作区信号生成的提示线索。 */
export interface WorkspaceAgentTurnHints {
  workspaceFilesystemTouchHint: Nullable<string>
  workspaceActiveEditorHint: Nullable<string>
  workspaceCollaborationHint: Nullable<string>
}

/** 协调器使用的最小编码会话钩子，让领域层保持独立。 */
export interface WorkspaceAgentCodingSessionSink {
  notifyExternalFilesystemTouches: (relativePaths: readonly string[]) => void
}
