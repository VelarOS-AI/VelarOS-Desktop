import { isEmpty } from '@velaros-ai/core'

import type {
  ProjectCheckpointPathRef,
  ProjectCheckpointPathRestore,
  ProjectCheckpointTreeEntry,
} from '@velaros/ipc'

import type {
  ConversationCheckpoint,
  ConversationCheckpointRunFile,
} from '@hooks/chat/runtime/models/chatTypes'

/**
 * 回溯的文件撤回计划（纯函数，零 IO）：被移除的各轮里，哪些文件撤回成什么样、哪些文件保留不动。
 *
 * 只撤回 Agent 的改动。一个文件只在这几轮里都只被 Agent 改过、此后也没被别人动过时才撤回：逐轮核对它
 * 这一轮开跑前的样子正是上一次 Agent 留下的样子（轮次之间没被别人改过），再由主进程核对它此刻仍是
 * Agent 最后留下的样子，然后写回 Agent 第一次动它之前的样子——删掉的重建、新建的删除。混改的、轮次之间
 * 被 AI 之外改过的文件保留当前内容，写进回溯说明；Agent 没碰过的文件一概不碰。
 *
 * 有早于改动归属的旧检查点（没有归属记录）时分不出这几轮里谁改了什么：照旧把整个项目根还原到回溯到的
 * 那一轮开跑前的快照。
 */

/** 子模块（gitlink）：按路径撤回写不回它的内容，回溯不碰。 */
const GitlinkMode = '160000'

type RewindFilePlan =
  | { kind: 'checkpoint' }
  | {
      kind: 'agent-changes'
      restores: ProjectCheckpointPathRestore[]
      /** Agent 改过、但 AI 之外也改过（混改或轮次之间被改过）而保留当前内容的文件。 */
      kept: ProjectCheckpointPathRef[]
    }

/** `rounds`：被移除各轮开跑前的检查点，时间线顺序（最早的在前）。 */
export function planRewindFileRestore(rounds: readonly ConversationCheckpoint[]): RewindFilePlan {
  // 没拍到快照的轮次（不是 git 仓库、捕获失败）没有文件可撤回，也不算旧检查点。
  const snapshotted = rounds.filter((round) => !isEmpty(round.workspaceSnapshot.roots))
  if (snapshotted.some((round) => !round.runChanges)) return { kind: 'checkpoint' }

  const chains = new Map<string, ConversationCheckpointRunFile[]>()
  for (const round of snapshotted) {
    // 还没收尾采集的轮次（采集失败、应用中途重启）认不出 Agent 改了什么：不撤回它的改动。
    if (round.runChanges?.status !== 'captured') continue
    for (const file of round.runChanges.files) {
      const key = `${file.root}\0${file.path}`
      const chain = chains.get(key)
      if (chain) chain.push(file)
      else chains.set(key, [file])
    }
  }

  const restores: ProjectCheckpointPathRestore[] = []
  const kept: ProjectCheckpointPathRef[] = []
  for (const chain of chains.values()) {
    const first = chain[0]!
    const latest = chain.at(-1)!
    if (chain.some((file) => file.before?.mode === GitlinkMode || file.after?.mode === GitlinkMode))
      continue
    const agentOnly = chain.every(
      (file, index) =>
        file.attribution === 'agent' &&
        (index === 0 || isSameTreeEntry(chain[index - 1]!.after, file.before))
    )
    if (!agentOnly) {
      kept.push({ root: first.root, path: first.path })
      continue
    }
    restores.push({
      root: first.root,
      path: first.path,
      expected: latest.after,
      target: first.before,
    })
  }
  return { kind: 'agent-changes', restores, kept }
}

/** 被移除各轮里 Agent 改过的文件（相对项目根，去重）：回溯预览的文件数与回溯说明的文件清单用它。 */
export function collectRewindRoundChangedPaths(
  rounds: readonly ConversationCheckpoint[]
): string[] {
  const paths = new Set<string>()
  for (const round of rounds)
    if (round.runChanges?.status === 'captured')
      for (const file of round.runChanges.files) paths.add(file.path)
  return [...paths]
}

function isSameTreeEntry(
  left: Nullable<ProjectCheckpointTreeEntry>,
  right: Nullable<ProjectCheckpointTreeEntry>
): boolean {
  if (!left || !right) return left === right
  return left.mode === right.mode && left.oid === right.oid
}
