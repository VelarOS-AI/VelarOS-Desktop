// 域：工具审批的**判定策略**（纯函数，零 IO、零 this）。
//
// 「这次确认要不要弹卡 / 能不能复用上一次的答案 / 批准后要不要记进会话」是安全边界上的判据，
// 从 ToolContext 的装配代码里抽出来单独住一个文件：判据必须能被逐条读、逐条测，而不是埋在
// 一个几百行的上下文构建器中间。ToolContext 只做接线，规则在这里。
import type {
  PermissionConfirmationMode,
  ToolApprovalRiskLevel,
  ToolConfirmationDecisionOptions,
} from '@velaros-ai/agent/protocol'
import { isEmpty, isFalse, isPresent } from '@velaros-ai/core'

/** 缺省风险按高算：漏标的新工具应当更谨慎，不是更宽松。 */
function resolveApprovalRisk(options?: ToolConfirmationDecisionOptions): ToolApprovalRiskLevel {
  return options?.approvalRisk === 'low' ? 'low' : 'high'
}

/** 风险类别标识；空白视作缺席。 */
export function resolveConfirmationRiskScope(
  options?: ToolConfirmationDecisionOptions
): Nullable<string> {
  const scope = options?.riskScope?.trim()
  return scope ? scope : null
}

/**
 * 同一轮内可以合并等待的确认键（同类请求共用一张卡）。
 * 人工硬门与带用户动作卡的确认永不合并——它们的答案是一次性的。
 */
export function resolveReusableConfirmationKey(
  options?: ToolConfirmationDecisionOptions
): Nullable<string> {
  if (options?.requireManualApproval) return null
  if (options?.userActionCards && !isEmpty(options.userActionCards)) return null
  return resolveConfirmationRiskScope(options)
}

/** 破坏性风险类别的约定：riskScope 以 `:dangerous` 结尾（system/project 两条 run 都用它）。 */
function isDangerousRiskScope(options?: ToolConfirmationDecisionOptions): boolean {
  return !!resolveConfirmationRiskScope(options)?.endsWith(':dangerous')
}

/**
 * 本次确认能否按策略自动放行。
 *
 * @param input.hasConfirmedRiskScope 本会话是否已授权过该风险类别（会话级 Set，永不清空）。
 */
export function shouldAutoApproveToolConfirmation(input: {
  permissionConfirmationMode: PermissionConfirmationMode
  unattended: boolean
  hasConfirmedRiskScope: (riskScope: string) => boolean
  options?: ToolConfirmationDecisionOptions
}): boolean {
  const { options } = input

  // 显式要求人工确认（计划执行/浏览器动作/阻塞式用户动作卡等硬门禁）在任何权限模式下都不自动放行，
  // 包括 never-ask。否则「实施此计划？」这类确认会被一律放行，门禁形同虚设。
  if (options?.requireManualApproval) return false

  // 破坏性 shell 命令（rm -rf / mkfs / dd / sudo 等）在**所有**交互模式下每次硬门。
  // 这条此前只在 never-ask 生效，于是默认的「标准开放」反而比红色警示的「完全访问」更松：
  // standard-open 会落到下面的 hasConfirmedRiskScope，首次批准把 `system-command:dangerous`
  // 整个类别记进会话级 Set，此后同会话所有危险命令静默放行——用户点头的是
  // `rm -rf ./node_modules`，之后跑的可能是 `rm -rf ~/Documents`。名义最安全的档对最危险的
  // 操作最宽松，读设置页文案绝对猜不到。
  // 无人值守的高风险请求已在调用方（awaitConfirmation 包装）直接拒绝，不会挂起到这里。
  if (!input.unattended && isDangerousRiskScope(options)) return false

  switch (input.permissionConfirmationMode) {
    case 'never-ask':
      return true
    case 'ask-every-time':
      return false
    default:
      break
  }

  if (resolveApprovalRisk(options) === 'low') return true

  const riskScope = resolveConfirmationRiskScope(options)
  return isPresent(riskScope) && input.hasConfirmedRiskScope(riskScope)
}

/** 批准后是否把该风险类别记进会话（人工硬门与显式 rememberRiskScope:false 一律不记）。 */
export function resolveRiskScopeToRemember(
  options?: ToolConfirmationDecisionOptions
): Nullable<string> {
  if (options?.requireManualApproval || isFalse(options?.rememberRiskScope)) return null
  return resolveConfirmationRiskScope(options)
}
