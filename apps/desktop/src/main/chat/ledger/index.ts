// 门面：WS2 阶段 B 会话账本影子镜像子域（投影权威 + 旁路观察者 + 压缩产物入账本端口）。
export {
  type ChatCompactionLedgerSink,
  ChatLedgerMirror,
  type ChatLedgerMirrorTelemetry,
  chatSaveSnapshotToProjectionSource,
} from './ChatLedgerMirror'
export {
  type ChatLedgerProjection,
  type ChatLedgerProjectionSource,
  type ChatMessageProjection,
  collectSessionLevelGaps,
  type LedgerShapeGap,
  type OffloadedToolResultResolver,
  type ProjectableChatMessage,
  projectChatMessageToDrafts,
  projectChatSessionToLedgerDrafts,
} from './chatSessionLedgerProjection'
export {
  deriveSidecarPath,
  type MirrorSidecarMessage,
  type MirrorSidecarSnapshot,
  type MirrorSidecarStore,
  MutableMirrorSidecar,
  parseSidecarSnapshot,
} from './mirrorSidecar'
export {
  chatSessionRecordToProjectionSnapshot,
  SessionLedgerReadAssembler,
  type SessionLedgerReadDecision,
  type SessionLedgerReadDrift,
  type SessionLedgerReadLog,
  type SessionLedgerReadOutcome,
  type SessionLedgerReadSource,
  type SessionLedgerReadTelemetry,
  type SessionLedgerSnapshot,
} from './SessionLedgerReadAssembler'
