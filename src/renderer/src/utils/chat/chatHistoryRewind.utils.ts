import { isConversationTurnInputMessage, isSystemNoticeMessage } from '@velaros/ipc/protocol'
import { isArray, isNonBlankString, isPresent, isRecord, isTrue } from '@velaros-ai/core'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isRootBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'

/**
 * 回溯的判据层（纯函数，零 IO）。
 *
 * 这里回答三个问题，且**只**回答这三个：
 * ① 这次回溯会移除什么（预览，喂弹窗）；
 * ② 弹窗要不要提文件（回溯只撤回对话，文件保持现状；改过文件时如实告诉用户）；
 * ③ 回完之后世界和对话对不对得上（保真度，决定要不要给模型留说明）。
 *
 * 判据全部建立在**能证明的东西**上：被移除消息里的工具调用与工具真实产出的 changedFiles。不查工具
 * 名单、不猜工具语义——协议里的 `effectKind` 全仓几乎没人填，任何基于它或基于硬编码只读工具表的分类
 * 都会在下一个新工具上悄悄失准。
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
  /** 被改动过的文件路径（去重、按首次出现序）：写文件工具产出的 changedFiles。 */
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

export function surveyRewindRemoval(removedMessages: readonly ChatMessage[]): RewindRemovalSurvey {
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

  return {
    removedMessageCount: removedMessages.length,
    removedTurnCount,
    toolCallCount,
    toolNames: [...toolNames],
    changedFilePaths: [...changedFilePaths],
    removedNoticeCount,
  }
}

/** 回溯的文件档：回溯只撤回对话，从不给出 `restorable`。 */
type RewindFileCapability = ConversationRewindPlan['files']

export function resolveRewindFileCapability(input: {
  space?: WorkspaceSpaceKind
  changedFilePaths: readonly string[]
  toolCallCount: number
}): RewindFileCapability {
  // 文件轴只属于绑定项目根的空间（binding=root，查 descriptor）。系统 / 浏览器工作区没有这一轴，
  // 弹窗里连提都不该提。
  if (!isRootBoundSpace(input.space ?? WorkspaceSpaceKind.System)) return { kind: 'out-of-scope' }

  // 闸门是「有没有跑过工具」，**不是**「有没有 changedFiles 证据」：模型用命令改文件时一条证据都
  // 没有，照样要告诉用户文件不会跟着回。
  if (input.toolCallCount === 0) return { kind: 'nothing-to-restore' }

  return { kind: 'no-snapshot', changedFileCount: input.changedFilePaths.length }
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

/**
 * 回溯保真度。
 *
 * - `clean`：被移除的区间里一次工具都没调过——世界压根没被动过，回溯就是干净的时光倒流，
 *   不留任何痕迹。
 * - `diverged`：对话回到了 T，世界停在 T+n：文件、命令行执行、网络请求、git 提交、浏览器操作、写进
 *   记忆的东西都保持现状。
 *
 * 只有 `clean` 不需要给模型留说明。这条判据故意保守：宁可多说一句「这几轮调用过 read_file」，
 * 也不能让模型拿着一段被删掉的历史去改一个已经变了的工作区。
 */
export type RewindFidelity = 'clean' | 'diverged'

export function resolveRewindFidelity(survey: RewindRemovalSurvey): RewindFidelity {
  // 被移除区间里带着上一次回退说明 = 那次错位还没被处理，这次回退不可能是干净的时光倒流。
  return survey.toolCallCount === 0 && survey.removedNoticeCount === 0 ? 'clean' : 'diverged'
}

/**
 * 一条消息里工具改动过的文件路径：只读当前 `project:*` 工具真实产出的 `changedFiles`。回溯预览与回溯
 * 说明靠它，所以它必须在工具没有更丰富的返回时仍然可靠，否则弹窗会告诉用户「没有文件改动」而实际改了
 * 一堆。
 */
function extractMessageChangedFilePaths(message: Pick<ChatMessage, 'blocks'>): string[] {
  const paths = new Set<string>()

  for (const block of message.blocks) {
    if (block.type !== 'tool-call' || !isRecord(block.result)) continue

    const changedFiles = block.result.changedFiles
    if (isArray(changedFiles))
      for (const path of changedFiles) if (isNonBlankString(path)) paths.add(path)

    const transactions = block.result.transactions
    if (isArray(transactions))
      for (const entry of transactions) {
        if (!isRecord(entry) || !isArray(entry.changedFiles)) continue
        for (const path of entry.changedFiles) if (isNonBlankString(path)) paths.add(path)
      }
  }

  return [...paths]
}

/**
 * 一条消息里**已完成**的工具调用名（按出现序，不去重——回溯说明要报次数）。
 *
 * 只数已完成的：中止运行会留下 isRunning 且无结果的 block，把它算成「执行过」会让回溯说明
 * 向模型陈述一次根本没跑到底的调用。判据与 `serializeMessages` 的回放过滤保持同一条口径。
 */
function extractMessageToolCallNames(message: Pick<ChatMessage, 'blocks'>): string[] {
  const names: string[] = []

  for (const block of message.blocks) {
    if (block.type !== 'tool-call' || isTrue(block.isRunning)) continue
    if (!isPresent(block.result) && !block.serializedResult && !block.error) continue
    const name = block.toolName?.trim()
    if (name) names.push(name)
  }

  return names
}
