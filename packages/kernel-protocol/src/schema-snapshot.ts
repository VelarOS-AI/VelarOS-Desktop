// 域：wire schema 注册表——schema 快照产物（dist/schema-snapshot.json）的单一来源，
// 也是将来跨仓契约锁的载体。新增任何 wire 形状必须在此登记，否则不进快照。
import {
  BindWorkspaceRequestSchema,
  BindWorkspaceResponseSchema,
  DescribeToolSchemaRequestSchema,
  DescribeToolSchemaResponseSchema,
  HostProjectionSchema,
  ResolveCatalogRequestSchema,
  RunTurnOptionsSchema,
  RunTurnRequestSchema,
  RunTurnResponseSchema,
} from './execution'
import { CapabilityDescriptorSchema, KernelHandshakeSchema } from './handshake'
import {
  ContractLeaseSchema,
  LeaseDeniedResponseSchema,
  ToolCatalogSnapshotSchema,
  ToolDescriptorSchema,
  VelarToolCallEnvelopeSchema,
  VelarToolResultEnvelopeSchema,
} from './lease'
import { ModelMessagePartSchema, ModelMessageSchema } from './message'
import {
  ExecutionSpanMetricsSchema,
  ExecutionSpanSchema,
  MemorySpanSchema,
  ModelSpanSchema,
  PolicySpanSchema,
  RunSpanSchema,
  ToolSpanSchema,
  TurnSpanSchema,
} from './observability'
import {
  AdmitReceiptSchema,
  AdmitRequestSchema,
  AnswerRequestSchema,
  ApproveRequestSchema,
  CancelResultSchema,
  RuntimeStatusResponseSchema,
  SessionEntrySchema,
  SessionEventEnvelopeSchema,
  SessionEventPayloadSchema,
  SessionTargetSchema,
  SteerRequestSchema,
} from './session'

// 握手与能力协商域的 schema 分片。
const handshakeWireSchemas = {
  KernelHandshake: KernelHandshakeSchema,
  CapabilityDescriptor: CapabilityDescriptorSchema,
}

// 转录 wire 形状域的 schema 分片。
const messageWireSchemas = {
  ModelMessage: ModelMessageSchema,
  ModelMessagePart: ModelMessagePartSchema,
}

// 契约租约域的 schema 分片。
const leaseWireSchemas = {
  ToolDescriptor: ToolDescriptorSchema,
  ToolCatalogSnapshot: ToolCatalogSnapshotSchema,
  ContractLease: ContractLeaseSchema,
  VelarToolCallEnvelope: VelarToolCallEnvelopeSchema,
  VelarToolResultEnvelope: VelarToolResultEnvelopeSchema,
  LeaseDeniedResponse: LeaseDeniedResponseSchema,
}

// 执行层动词域的 schema 分片（`resolveCatalog` 响应 = ToolCatalogSnapshot，见 lease 分片，不另立 RPC 响应型）。
const executionWireSchemas = {
  HostProjection: HostProjectionSchema,
  ResolveCatalogRequest: ResolveCatalogRequestSchema,
  DescribeToolSchemaRequest: DescribeToolSchemaRequestSchema,
  DescribeToolSchemaResponse: DescribeToolSchemaResponseSchema,
  BindWorkspaceRequest: BindWorkspaceRequestSchema,
  BindWorkspaceResponse: BindWorkspaceResponseSchema,
  RunTurnOptions: RunTurnOptionsSchema,
  RunTurnRequest: RunTurnRequestSchema,
  RunTurnResponse: RunTurnResponseSchema,
}

// 执行观测域的 schema 分片（span 判别联合 + 各类别变体 + 度量四元组；与会话 entry 类型学并列独立）。
const observabilityWireSchemas = {
  ExecutionSpan: ExecutionSpanSchema,
  ExecutionSpanMetrics: ExecutionSpanMetricsSchema,
  RunSpan: RunSpanSchema,
  TurnSpan: TurnSpanSchema,
  ModelSpan: ModelSpanSchema,
  ToolSpan: ToolSpanSchema,
  MemorySpan: MemorySpanSchema,
  PolicySpan: PolicySpanSchema,
}

// 会话层域的 schema 分片（entry 类型学 + 六动词 + runtimeStatus 读动词响应 + subscribe 信封）。
// runtimeStatus 请求 = SessionTarget（贴 wake/cancel 复用 target 惯例，不另列）。
const sessionWireSchemas = {
  SessionEntry: SessionEntrySchema,
  SessionTarget: SessionTargetSchema,
  AdmitRequest: AdmitRequestSchema,
  AdmitReceipt: AdmitReceiptSchema,
  SteerRequest: SteerRequestSchema,
  AnswerRequest: AnswerRequestSchema,
  ApproveRequest: ApproveRequestSchema,
  CancelResult: CancelResultSchema,
  RuntimeStatusResponse: RuntimeStatusResponseSchema,
  SessionEventPayload: SessionEventPayloadSchema,
  SessionEventEnvelope: SessionEventEnvelopeSchema,
}

/**
 * 全部协议 wire schema 的命名注册表，按域分片组装（§12.8 对象按域分片，不按时间生长）。
 *
 * 键为契约名，值为该契约的严格 zod 校验器；构建期逐个序列化进 dist/schema-snapshot.json。
 */
export const KernelProtocolWireSchemas = {
  ...handshakeWireSchemas,
  ...messageWireSchemas,
  ...leaseWireSchemas,
  ...executionWireSchemas,
  ...observabilityWireSchemas,
  ...sessionWireSchemas,
}
