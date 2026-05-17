/** Prompt-facing hints produced once per agent turn from workspace signals. */
export interface WorkspaceAgentTurnHints {
  workspaceFilesystemTouchHint: Nullable<string>
  workspaceActiveEditorHint: Nullable<string>
}

/** Minimal coding-session hook used by coordinator (domain layer stays independent of ToolTypes). */
export interface WorkspaceAgentCodingSessionSink {
  notifyExternalFilesystemTouches?: (relativePaths: readonly string[]) => void
}
