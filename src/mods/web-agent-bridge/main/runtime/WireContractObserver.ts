import { Log } from '@velaros-ai/core'
import { ProviderSurfaceToolCallSchema } from '@velaros-ai/surface-protocol'
import type { z } from 'zod'

const log = Log.tag('ExternalAgentWireParity')

/** 同一形状同一组问题只报一次；坏掉的扩展会每次调用都命中，不设上限会把日志淹掉。 */
const MaxReportedSignatures = 32
const reportedSignatures = new Set<string>()

interface WireParityIssue {
  readonly path: string
  readonly code: string
}

interface WireParityReport {
  readonly shape: string
  readonly ok: boolean
  readonly issues: readonly WireParityIssue[]
}

/**
 * 迁移期观察器：用 `@velaros-ai/surface-protocol` 的 zod 校验入站 wire 载荷，**只告警不拒绝**。
 *
 * ## 为什么先只观察
 * 两份 wire 契约要合一（见 `WireContractParity`），但 Desktop 这份是纯类型无校验，Platform 那份
 * 是 zod strictObject。直接切过去等于给一条**已经在线上跑的**扩展链路加运行时拒绝：任何一个字段
 * 的历史宽容行为（扩展发过 `null` 而 schema 写的是 string、多带了一个字段被 strict 拒掉）都会
 * 从"静默通过"变成"当场失败"，而这只有上线后才知道。
 *
 * 先观察一到两周：没有告警就说明可以硬切；有告警就先修 schema 或扩展，再切。**把"上线才知道"
 * 变成可观测**，这就是这个文件存在的全部理由。切换完成后整个文件删除。
 *
 * ## 绝不记录载荷值
 * 工具调用入参里是用户的真实内容（提示词、文件路径、可能的凭据）。这里只报**问题路径与错误码**，
 * 不报值，也不报路径对应的实际数据。新增被观察形状时先问一遍这条。
 */
function observe(
  shape: string,
  schema: z.ZodType,
  value: unknown
): WireParityReport {
  const parsed = schema.safeParse(value)
  if (parsed.success) return { shape, ok: true, issues: [] }

  const issues = parsed.error.issues.map((issue) => ({
    path: issue.path.join('.') || '<root>',
    code: issue.code,
  }))
  const signature = `${shape}:${issues.map((issue) => `${issue.path}|${issue.code}`).sort().join(',')}`
  if (!reportedSignatures.has(signature) && reportedSignatures.size < MaxReportedSignatures) {
    reportedSignatures.add(signature)
    // 只有路径与错误码，没有任何来自载荷的值。
    log.warn('inbound wire payload would fail surface-protocol validation', { shape, issues })
  }
  return { shape, ok: false, issues }
}

/** 入站工具调用信封：扩展写的，是硬切时最可能踩雷的一格。 */
export function observeInboundToolCall(value: unknown): WireParityReport {
  return observe('provider-surface.tool-call', ProviderSurfaceToolCallSchema, value)
}

/** 测试与探针用：清掉去重表，好让同一签名能被再次观察到。 */
export function resetWireParityObservations(): void {
  reportedSignatures.clear()
}
