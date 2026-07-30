/**
 * 域：`agent-engines` wing 的对外门面。
 *
 * 宿主 surface（engine 空间 / workbench / game / 派工）**只经此处消费**：拿 service 与描述符，
 * 不直接 new driver、不直接碰 dialect、不直接写 WAL——那三样各自有单一 owner，绕过去就会
 * 出现「每个 surface 一条执行路」。
 */
export { CLAUDE_CODE_ENGINE, CODEX_ENGINE, ENGINE_DESCRIPTORS, getEngineDescriptor, isImplementedEngineId } from './descriptors'
export { EngineDriver } from './EngineDriver'
export type { EngineTurnWalPatch, EngineTurnWalStore } from './EngineSessionLedger'
export { EngineSessionLedger, getEngineSessionLedger } from './EngineSessionLedger'
export type { EngineSessionRunRequest } from './EngineSessionService'
export { EngineSessionService, getEngineSessionService } from './EngineSessionService'
export type {
  EngineApprovalKind,
  EngineApprovalRequestItem,
  EngineApprovalVerdict,
  EngineCapabilities,
  EngineConnectorDefinition,
  EngineDescriptor,
  EngineDialectAdapter,
  EngineDialectAdapterFactory,
  EngineDialectId,
  EngineId,
  EngineInvocationTemplate,
  EnginePendingApproval,
  EngineProbeReport,
  EngineReadinessStatus,
  EngineSandboxProfileId,
  EngineSetupCommand,
  EngineSetupGuidance,
  EngineStreamAgentEvent,
  EngineStreamItem,
  EngineTurnRequest,
  EngineTurnState,
  EngineTurnWalRecord,
} from './types'
export {
  ENGINE_SESSION_ID_PLACEHOLDER,
  ENGINE_WORKSPACE_ROOT_PLACEHOLDER,
} from './types'
