import { renderFailedVerificationReminder } from './renderers'
import type { RuntimeReminderInput, RuntimeReminderProducer } from './types'

function shouldSuppressRuntimeReminder(input: RuntimeReminderInput): boolean {
  return input.thinkingDepth === 'fast'
}

/** 内置 coding producer id，供调度消费后与 CodingSessionTracker 旁路状态对齐。 */
export const BUILT_IN_CODING_REMINDER_PRODUCER_IDS = {
  postEditFinishing: 'coding.post-edit-finishing',
  failedVerification: 'coding.failed-verification',
  verificationRemindMode: 'coding.verification-remind-mode',
} as const

/**
 * 内置编码类提醒生产器集合。
 *
 * 这些生产器是声明式的：
 * - 自己声明触发器。
 * - 自己声明优先级，数字越小越靠前。
 * - 自己声明范围，每批新编辑可触发一次。
 * - 渲染逻辑完全从编码会话快照派生文案，不直接导入工具名。
 *
 * 接入新提醒只需追加到这里。
 */
export function createCodingReminderProducers(): RuntimeReminderProducer[] {
  // 注：曾有一条 post-edit「收尾工作流」提醒（"继续批量推进、验证放到收尾"）挂在 finishing 触发点上。
  // 但它恰好在模型想收尾时触发、内容却是"别急着结束"，模型已经干完就只能回一句"我已经完成了"，
  // 每轮末尾都多出一段无意义的收尾思考。已移除——收尾阶段只保留「缺验证」提醒和「验证失败」提醒。
  const failedVerification: RuntimeReminderProducer = {
    id: BUILT_IN_CODING_REMINDER_PRODUCER_IDS.failedVerification,
    // 失败提醒既可以在收尾轮注入，也可以在 tool 调用后立即注入（紧急通道）。
    triggers: ['finishing', 'post-tool', 'verification-failed'],
    // 优先级更高，确保失败提醒先于一般 post-edit 提醒被消费。
    priority: 100,
    scope: 'per-edit-version',
    capabilities: ['workspace-inspect', 'workspace-execute'],
    when: (input) =>
      !shouldSuppressRuntimeReminder(input) &&
      !!input.snapshot.activeVerificationFailure &&
      input.snapshot.hasWorkspaceEdits,
    render: ({ snapshot, capabilityToolNames }) =>
      renderFailedVerificationReminder({ snapshot, capabilityToolNames }),
  }

  // 注：曾有一条 verification-remind 收尾提醒（"你改了文件但还没验证，去验证一下"）。
  // 但模型本就会自己跑验证（node --check / test 等，提示词也已引导），它在收尾又催一次，
  // 且在模型已验证后仍会重复催 → 模型只能回"我已经验证过了"，每轮末尾都多一段无意义收尾思考。
  // 按用户决策整条移除。收尾只保留「验证**失败**」告警（failedVerification）——那是真问题，不是催促。
  return [failedVerification]
}

export { createCodingReminderProducers as createBuiltInCodingReminderProducers, shouldSuppressRuntimeReminder }
