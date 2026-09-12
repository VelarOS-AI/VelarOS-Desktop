import { isConversationTurnInputMessage, isSystemNoticeMessage } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent } from '@velaros-ai/core'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isRootBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import type { ChatMessage, ConversationCheckpoint } from '@hooks/chat/runtime/models/chatTypes'

import { collectRewindRoundChangedPaths } from './chatRewindFilePlan.utils'
import {
  extractMessageChangedFilePaths,
  extractMessageToolCallNames,
} from './messageFileChangeSummary.utils'

/**
 * 回溯的判据层（纯函数，零 IO）。
 *
 * 这里回答三个问题，且**只**回答这三个：
 * ① 这次回溯会移除什么（预览，喂弹窗）；
 * ② 文件能不能跟着回（能力档，弹窗据此决定问不问）；
 * ③ 回完之后世界和对话对不对得上（保真度，决定要不要给模型留说明）。
 *
 * 判据全部建立在**能证明的东西**上：被移除消息里的工具调用、工具真实产出的 changedFiles、
 * 被移除各轮收尾时认定的 Agent 改动、检查点的存在性、还原的实际结果。不查工具名单、不猜工具语义——
 * 协议里的 `effectKind` 全仓几乎没人填，任何基于它或基于硬编码只读工具表的分类都会在下一个新工具上
 * 悄悄失准。
 */

/** 被移除区间的世界改动清点。 */
export interface RewindRemovalSurvey {
  /** 被移除的消息条数（含目标消息）。 */
  removedMessageCount: number
  /** 被移除的用户轮次数。 */
  removedTurnCount: number
  /** 被移除区间里的工具调用次数。 */
  toolCallCount: number
  /** 调用过的工具名（去重、按首次出现序）。 */
  toolNames: string[]
  /**
   * 被改动过的文件路径（去重、按首次出现序）：写文件工具产出的 changedFiles，加上被移除各轮收尾时认定的
   * Agent 改动（含命令改出来的文件）。AI 之外的改动不在里面。
   */
  changedFilePaths: string[]
  /**
   * 被一并移除的**上一次回退说明**条数。
   *
   * 这本身就是「世界曾经和对话对不上」的证据：把它删掉而不接着说，等于把错位记录悄悄抹了。
   * 典型翻车路径：第 2 轮改了 a.ts → 回退留下说明 N1 → 再回退到第 1 轮（纯对话），
   * 被移除区间里只有 N1、零工具调用 → 判成 clean → 不留说明，N1 也没了 → a.ts 还改着，
   * 而会话里再无任何痕迹。
   */
  removedNoticeCount: number
}

export function surveyRewindRemoval(
  removedMessages: readonly ChatMessage[],
  removedRounds: readonly ConversationCheckpoint[] = []
): RewindRemovalSurvey {
  const toolNames = new Set<string>()
  const changedFilePaths = new Set<string>()
  let toolCallCount = 0
  let removedTurnCount = 0
  let removedNoticeCount = 0

  for (const message of removedMessages) {
    if (isConversationTurnInputMessage(message)) removedTurnCount += 1
    if (isSystemNoticeMessage(message)) removedNoticeCount += 1
    for (const name of extractMessageToolCallNames(message)) {
      toolNames.add(name)
      toolCallCount += 1
    }
    for (const path of extractMessageChangedFilePaths(message)) changedFilePaths.add(path)
  }
  for (const path of collectRewindRoundChangedPaths(removedRounds)) changedFilePaths.add(path)

  return {
    removedMessageCount: removedMessages.length,
    removedTurnCount,
    toolCallCount,
    toolNames: [...toolNames],
    changedFilePaths: [...changedFilePaths],
    removedNoticeCount,
  }
}

/** 回退文件的能力档；`restorable` 之外一律不给用户「同时回退文件」这个选项。 */
type RewindFileCapability = ConversationRewindPlan['files']

export function resolveRewindFileCapability(input: {
  space?: WorkspaceSpaceKind
  checkpoint: Nullable<ConversationCheckpoint>
  changedFilePaths: readonly string[]
  toolCallCount: number
}): RewindFileCapability {
  // 文件轴只属于绑定项目根的空间（binding=root，查 descriptor）。系统 / 浏览器工作区没有这一轴，
  // 弹窗里连提都不该提。
  if (!isRootBoundSpace(input.space ?? WorkspaceSpaceKind.System)) return { kind: 'out-of-scope' }

  // 闸门是「有没有跑过工具」，**不是**「有没有 changedFiles 证据」。changedFiles 只有 project 内核的
  // 编辑工具会产出；模型用 project:run 跑 `sed -i` / 代码生成脚本改一堆文件时一条证据都没有。
  // 拿证据当闸门 = 那种场景下用户连「同时回退文件」这个选项都看不到，而快照明明就在手上。
  if (input.toolCallCount === 0) return { kind: 'nothing-to-restore' }

  const rootCount = input.checkpoint?.workspaceSnapshot.roots.length ?? 0
  // 没有可用快照（项目不是 git 仓库、快照被 80 条上限淘汰、或捕获时就退化成空）——
  // 如实说回不了，而不是给一个点了等于没点的开关。
  if (!isPresent(input.checkpoint) || rootCount === 0)
    return { kind: 'no-snapshot', changedFileCount: input.changedFilePaths.length }

  return {
    kind: 'restorable',
    changedFileCount: input.changedFilePaths.length,
    rootCount,
  }
}

export function buildRewindPlan(input: {
  survey: RewindRemovalSurvey
  files: RewindFileCapability
}): ConversationRewindPlan {
  return {
    removedMessageCount: input.survey.removedMessageCount,
    removedTurnCount: input.survey.removedTurnCount,
    toolCallCount: input.survey.toolCallCount,
    files: input.files,
  }
}

/** 文件回退的实际结果（不是意图）。永不抛错——回退失败也必须能如实写进说明。 */
export interface RewindFileOutcome {
  attempted: boolean
  restoredRootCount: number
  /** 还原失败的根；非空 = 这些根的状态未知。 */
  failedRoots: string[]
  /**
   * `agent-changes`：只撤回了这几轮里 Agent 的改动，AI 之外的改动原样保留；`checkpoint`：被移除的轮次里
   * 有早于改动归属的旧检查点，照旧把整个项目根还原到了检查点。
   */
  scope: 'agent-changes' | 'checkpoint'
  /** Agent 改过、但 AI 之外也改过而没有回退的文件（相对项目根）。 */
  keptPaths: string[]
}

export const NoRewindFileOutcome: RewindFileOutcome = {
  attempted: false,
  restoredRootCount: 0,
  failedRoots: [],
  scope: 'agent-changes',
  keptPaths: [],
}

/**
 * 回溯保真度。
 *
 * - `clean`：被移除的区间里一次工具都没调过——世界压根没被动过，回溯就是干净的时光倒流，
 *   不留任何痕迹。
 * - `files-restored`：文件已还原成功（这几轮里 Agent 的改动撤回了；旧检查点照旧整根还原）。
 *   **仍然不等于世界回到了过去**：命令行执行、网络请求、git 提交、浏览器操作、写进记忆的东西都不在
 *   快照里，AI 之外也改过的文件保留了当前内容。
 * - `diverged`：对话回到了 T，世界停在 T+n（用户选择不回文件、没有快照，或还原部分失败）。
 *
 * 只有 `clean` 不需要给模型留说明。这条判据故意保守：宁可多说一句「这几轮调用过 read_file」，
 * 也不能让模型拿着一段被删掉的历史去改一个已经变了的工作区。
 */
export type RewindFidelity = 'clean' | 'files-restored' | 'diverged'

export function resolveRewindFidelity(input: {
  survey: RewindRemovalSurvey
  fileOutcome: RewindFileOutcome
}): RewindFidelity {
  // 被移除区间里带着上一次回退说明 = 那次错位还没被处理，这次回退不可能是干净的时光倒流。
  const hadPriorDivergence = input.survey.removedNoticeCount > 0
  if (input.survey.toolCallCount === 0 && !hadPriorDivergence) return 'clean'
  if (input.fileOutcome.attempted && isEmpty(input.fileOutcome.failedRoots) && !hadPriorDivergence)
    return 'files-restored'
  return 'diverged'
}
