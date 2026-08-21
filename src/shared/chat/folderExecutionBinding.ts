import type { ChatFolderRegistryEntry } from '@velaros-ai/agent/protocol'

/**
 * 域：**执行体绑定的解析规则**——「这个工作区归谁执行」的唯一算法，主进程与 renderer 共用一份。
 *
 * ## 判决（2026-08-07）：绑定属于工作区，不属于文件夹
 * 文件夹只是虚拟承载方。上一版把 `executionBinding` 挂在 folder 上，于是「在当前对话里加一个
 * 外部 agent 工作区」根本表达不出来——只能另开一个 folder，用户看到的是「我明明在这个文件夹里
 * 点的加号，它却新建了一个文件夹」。现在绑定落在**成员**（`memberExecutionBindings`），
 * 一个 folder 里可以 system / project / browser / 外部 agent 并列。
 *
 * ## 解析顺序（两处实现必须逐字一致，所以只写这一份）
 *  1. 成员级绑定命中 → 就是它（**写入面唯一权威**，新数据只往这里写）；
 *  2. 否则回落 folder 级 `executionBinding`（**存量读取源**：老 folders.json 里全员共用一个绑定，
 *     那时的语义就是「本 folder 全部成员都归它执行」，如实照旧解释）。
 *
 * 不做落盘迁移：老数据按老语义读得对，新数据按新语义写，少一次「迁移脚本写坏用户会话」的机会。
 */
export type ChatFolderExecutionBindingRecord = NonNullable<
  ChatFolderRegistryEntry['executionBinding']
>

type FolderLike = Pick<ChatFolderRegistryEntry, 'memberSessionIds'> & {
  executionBinding?: ChatFolderRegistryEntry['executionBinding']
  memberExecutionBindings?: ChatFolderRegistryEntry['memberExecutionBindings']
}

/** 某个成员会话归谁执行；没有绑定 = Velar 自己跑。 */
export function resolveMemberExecutionBinding(
  folder: FolderLike,
  memberSessionId: string
): Nullable<ChatFolderExecutionBindingRecord> {
  const member = folder.memberExecutionBindings?.find(
    (entry) => entry.memberSessionId === memberSessionId
  )
  if (member) return { kind: member.kind, engineId: member.engineId, workspaceRoot: member.workspaceRoot }
  return folder.executionBinding ?? null
}

/**
 * 这个 folder 里有哪些成员由外部引擎执行。
 *
 * 存量 folder（只有 folder 级绑定）= 全部成员——关门清场、WAL 收敛都按这一份枚举，
 * 少算一个成员就会留下一条「执行中」僵尸。
 */
export function listFolderEngineMemberSessionIds(folder: FolderLike): string[] {
  if (folder.executionBinding) return [...folder.memberSessionIds]
  return (folder.memberExecutionBindings ?? [])
    .map((entry) => entry.memberSessionId)
    .filter((memberSessionId) => folder.memberSessionIds.includes(memberSessionId))
}

/** 这个 folder 里至少有一个成员归外部引擎执行（侧边栏/归档页的展示判断用）。 */
export function hasFolderEngineMember(folder: FolderLike): boolean {
  return !!folder.executionBinding || !!folder.memberExecutionBindings?.length
}
