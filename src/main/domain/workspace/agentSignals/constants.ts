/** Debounce batching fs.watch callbacks before merging into the touch accumulator. */
export const WorkspaceFilesystemWatcherDebounceMs = 320

/** Drop Workbench-reported editor snapshots older than this (avoid stale focus hints). */
export const WorkspaceAgentEditorSnapshotTtlMs = 120_000

/**
 * After a successful workspace-edit tool, ignore external FS touches briefly so watcher bursts
 * do not race `newRevisions` merged into {@link CodingSessionTracker}.
 */
export const WorkspaceKernelExternalTouchCooldownMs = 750

/**
 * Editor snapshots without an associated chat session (e.g. Workbench while dev console session is active).
 */
export const WorkspaceAgentEditorSnapshotSessionNoneKey = '__none__'

export { WorkbenchAgentSignalsReportDebounceMs } from '@shared/constants/workspaceAgentSignals'
