import type { ChatFolderRegistryEntry } from '@velaros-ai/agent/protocol'

/**
 * 域：**执行体绑定的解析规则**——「这个工作区归谁执行」的唯一算法，主进程与 renderer 共用一份。
 *
 * 绑定属于工作区成员，不属于虚拟文件夹；一个 folder 可同时容纳多种执行体。
 */
export type ChatFolderExecutionBindingRecord = Omit<
  NonNullable<ChatFolderRegistryEntry['memberExecutionBindings']>[number],
  'memberSessionId'
>

type FolderLike = Pick<ChatFolderRegistryEntry, 'memberSessionIds'> & {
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
  if (member)
    return { kind: member.kind, engineId: member.engineId, workspaceRoot: member.workspaceRoot }
  return null
}

/**
 * 这个 folder 里有哪些成员由外部引擎执行。
 *
 * 关门清场、WAL 收敛都按成员绑定枚举。
 */
export function listFolderEngineMemberSessionIds(folder: FolderLike): string[] {
  return (folder.memberExecutionBindings ?? [])
    .map((entry) => entry.memberSessionId)
    .filter((memberSessionId) => folder.memberSessionIds.includes(memberSessionId))
}

/** 这个 folder 里至少有一个成员归外部引擎执行（侧边栏/归档页的展示判断用）。 */
export function hasFolderEngineMember(folder: FolderLike): boolean {
  return !!folder.memberExecutionBindings?.length
}
