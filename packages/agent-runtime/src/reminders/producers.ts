import { hasRelevantVerificationPaths } from '../coding/paths'

import {
  renderFailedVerificationReminder,
  renderMemoryFinishingReminder,
  renderPostEditReminder,
  renderVerificationReminder,
} from './renderers'
import { shouldSuppressRuntimeReminder } from './policy'
import type { RuntimeReminderProducer } from './types'

/** 内置 coding producer id，供调度消费后与 CodingSessionTracker 旁路状态对齐。 */
export const BUILT_IN_CODING_REMINDER_PRODUCER_IDS = {
  postEditFinishing: 'coding.post-edit-finishing',
  failedVerification: 'coding.failed-verification',
  verificationRemindMode: 'coding.verification-remind-mode',
  memoryFinishing: 'coding.memory-finishing',
} as const

/**
 * 内置 coding 类提醒 producer 集合。
 *
 * 这些 producer 是声明式的：
 * - 自己声明触发器（finishing / post-tool / verification-failed）。
 * - 自己声明优先级（数字越小越靠前）。
 * - 自己声明 scope（per-edit-version 表示每批新编辑可触发一次）。
 * - render 内部完全从 CodingSessionSnapshot 派生文案，不直接 import 工具名。
 *
 * 接入新提醒只需 push 到这里。
 */
export function createCodingReminderProducers(): RuntimeReminderProducer[] {
  const postEditFinishing: RuntimeReminderProducer = {
    id: BUILT_IN_CODING_REMINDER_PRODUCER_IDS.postEditFinishing,
    triggers: ['finishing'],
    priority: 200,
    scope: 'per-edit-version',
    capabilities: ['workspace-edit', 'workspace-inspect', 'workspace-execute'],
    when: (input) => {
      if (shouldSuppressRuntimeReminder(input)) {
        return false
      }

      const { snapshot, autoVerificationMode } = input
      if (!snapshot.hasWorkspaceEdits) {
        return false
      }

      if (snapshot.reminderIssuedForCurrentEdits) {
        return false
      }

      // remind 模式下「仅缺验证」的场景由 verification-remind-mode producer 独占（否则 post-edit 优先级 200 会先于 300 被选中）。
      if (
        autoVerificationMode === 'remind' &&
        snapshot.needsVerificationCommand &&
        !snapshot.verificationReminderIssuedForCurrentEdits &&
        hasRelevantVerificationPaths(snapshot.modifiedPaths)
      ) {
        return false
      }

      return snapshot.needsChangeInspection || snapshot.needsVerificationCommand
    },
    render: ({ snapshot, capabilityToolNames }) =>
      renderPostEditReminder({ snapshot, capabilityToolNames }),
  }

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

  const verificationRemindMode: RuntimeReminderProducer = {
    id: BUILT_IN_CODING_REMINDER_PRODUCER_IDS.verificationRemindMode,
    triggers: ['finishing'],
    priority: 300,
    scope: 'per-edit-version',
    capabilities: ['workspace-execute'],
    when: (input) => {
      if (shouldSuppressRuntimeReminder(input)) {
        return false
      }

      const { snapshot, autoVerificationMode } = input
      if (autoVerificationMode !== 'remind') {
        return false
      }

      if (!snapshot.hasWorkspaceEdits || !snapshot.needsVerificationCommand) {
        return false
      }

      if (snapshot.verificationReminderIssuedForCurrentEdits) {
        return false
      }

      return hasRelevantVerificationPaths(snapshot.modifiedPaths)
    },
    render: ({ snapshot, capabilityToolNames }) =>
      renderVerificationReminder({ snapshot, capabilityToolNames }),
  }

  const memoryFinishing: RuntimeReminderProducer = {
    id: BUILT_IN_CODING_REMINDER_PRODUCER_IDS.memoryFinishing,
    triggers: ['finishing'],
    priority: 900,
    scope: 'one-shot',
    capabilities: ['memory'],
    when: (input) => {
      if (shouldSuppressRuntimeReminder(input)) {
        return false
      }

      const { enabledToolCategories = [], memoryAutonomyEnabled, snapshot } = input
      if (!memoryAutonomyEnabled || !enabledToolCategories.includes('memory')) {
        return false
      }

      if (snapshot.activeVerificationFailure) {
        return false
      }

      return !snapshot.needsChangeInspection && !snapshot.needsVerificationCommand
    },
    render: ({ capabilityToolNames }) => renderMemoryFinishingReminder({ capabilityToolNames }),
  }

  return [failedVerification, postEditFinishing, verificationRemindMode, memoryFinishing]
}
export { createCodingReminderProducers as createBuiltInCodingReminderProducers }
