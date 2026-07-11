/**
 * 每个智能体轮次由工作区信号生成的提示线索。
 * 编辑器焦点/文件触达已迁到环境回合上下文（turn-context 双投递点），不再走 prompt 段。
 */
export interface WorkspaceAgentTurnHints {
  workspaceCollaborationHint: Nullable<string>
}

/** 协调器使用的最小编码会话钩子，让领域层保持独立。 */
export interface WorkspaceAgentCodingSessionSink {
  notifyExternalFilesystemTouches: (relativePaths: readonly string[]) => void
}
