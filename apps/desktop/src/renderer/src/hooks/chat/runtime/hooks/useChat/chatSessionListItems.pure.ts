import { isEmpty, isPresent } from '@velaros-ai/core'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { ClosedSpaceRuntimeGate } from '@shared/capabilities/DesktopSpaceRuntimeGates'
import { resolveMemberExecutionBinding } from '@shared/chat/folderExecutionBinding'

import {
  findArchivedFolderMember,
  getVisibleFolderMemberSessionIds,
} from '../../../state/session/chatFolderArchiveState.pure'
import { deriveSessionTitle } from '../../../state/session/chatSessionMessageState'
import { resolveChatSessionInteractionState } from '../../models/chatRuntimeLifecycle'
import type { ChatFolder, ChatSession, ChatWorkspaceContext } from '../../models/chatTypes'

import type { ChatSessionListItem } from './chatContext'

export function resolveChatSessionListItemId(folderId: string, memberSessionId: string): string {
  return `${folderId}:member:${memberSessionId}`
}

function hasWorkspaceContextMessages(context: ChatWorkspaceContext): boolean {
  return !isEmpty(context.messages) || (context.messagePaging?.totalCount ?? 0) > 0
}

function resolveWorkspaceContextUpdatedAt(context: ChatWorkspaceContext): number {
  if (!context.isStreaming) return context.updatedAt

  return context.runtime.lastRunStartedAt ?? context.updatedAt
}

/**
 * 一个成员会话 → 一个列表项。`id` = folderId（分组/会话维度），`memberSessionId` = 成员会话 id
 * （选择维度，selectSession(folderId, memberId) 用）。同 folder 的成员项共享 id，天然可按 folder 分组。
 *
 * `folder` 是**可选的显示补充**：成员级执行体绑定记在注册表（成员会话对象上没有这个字段），
 * 给得出 folder 就把该成员的引擎 id 投影进列表项，侧边栏据此画执行体的真 logo；给不出就是
 * null，画通用图形。
 */
export function toChatSessionListItems(
  session: ChatSession,
  folder?: LooseOptional<ChatFolder>
): ChatSessionListItem[] {
  return [
    {
      id: session.folderId,
      itemId: resolveChatSessionListItemId(session.folderId, session.id),
      memberSessionId: session.id,
      workspaceTitle: session.title,
      workspaceSpace: session.space as WorkspaceSpaceKind,
      workspaceRoot: session.rootPath,
      browserSiteUrl: session.browserSiteUrl,
      engineId: folder ? (resolveMemberExecutionBinding(folder, session.id)?.engineId ?? null) : null,
      isMemberPinned: session.isMemberPinned,
      kind: 'chat',
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: resolveWorkspaceContextUpdatedAt(session),
      isStreaming: session.isStreaming,
      interactionState: resolveChatSessionInteractionState(session),
      runtimeStatus: session.runtime.status,
      lastRunStartedAt: session.runtime.lastRunStartedAt,
      lastRunFinishedAt: session.runtime.lastRunFinishedAt,
      isEmpty: !hasWorkspaceContextMessages(session),
    },
  ]
}

/**
 * 每个 folder 在侧边栏折叠成一行：把同 folderId 的成员项收敛为「活跃成员」那一项
 * （无活跃标记则取首个）。切换工作区只更新该 folder 的行，而不再多冒一行。
 */
export function aggregateFolderListItems(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[]
): ChatSessionListItem[] {
  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  const activeMemberByFolder = new Map(
    folders.map((folder) => [folder.id, folder.activeMemberSessionId])
  )
  const items: ChatSessionListItem[] = []
  const indexByFolder = new Map<string, number>()
  for (const item of sessions.flatMap((session) =>
    toChatSessionListItems(session, folderById.get(session.folderId))
  )) {
    const folder = folderById.get(item.id)
    if (folder && findArchivedFolderMember(folder, item.memberSessionId)) continue
    const existingIndex = indexByFolder.get(item.id)
    if (!isPresent(existingIndex)) {
      indexByFolder.set(item.id, items.length)
      items.push(item)
    } else if (activeMemberByFolder.get(item.id) === item.memberSessionId) {
      items[existingIndex] = item
    }
  }
  return items
}

/**
 * 侧边栏 folder 分组视图：一个 folder（目录/对话）一行，可折叠，展开后是它的各工作区成员行。
 * 这是「切浏览器在侧边栏多冒一行」的修复：工作区不再平铺为顶层独立行，而是嵌套在其 folder 下。
 */
export interface SidebarFolderGroup {
  folderId: string
  folderTitle: string
  title: string
  /** 侧边栏分组判别子；单一值 —— 仅剩聊天会话（开发工作台已随该轴一并移除）。 */
  kind: 'chat'
  isPinned: boolean
  archivedAt: Nullable<number>
  createdAt: number
  updatedAt: number
  /** 该 folder 的工作区成员行（系统/项目/浏览器各一行）。 */
  members: ChatSessionListItem[]
  /** 单独归档的工作区成员，仅供归档管理页消费。 */
  archivedMembers: Array<{
    member: ChatSessionListItem
    archivedAt: number
  }>
  /**
   * 该 folder 此刻被哪道空间运行门挡着；无门/门开着为 null。
   *
   * **它不是过滤条件**，是展示位：卡片据此打 disabled 徽标并指路。判定由装配层传入
   * （纯函数不认识 mod 装载器与配置），成员空间里第一条关着的门即结论——一个 folder 里
   * 只要有一个成员跑不起来，这条对话就已经不是「照常能用」了。
   */
  runtimeGate: Nullable<ClosedSpaceRuntimeGate>
  /** 活跃成员的 itemId（折叠态显示它、展开态高亮它）。 */
  activeMemberItemId: string
}

/** 装配层注入的门查询器；纯函数默认无门（测试与纯投影场景不必装配探针）。 */
export type SidebarFolderRuntimeGateResolver = (
  space: WorkspaceSpaceKind
) => Nullable<ClosedSpaceRuntimeGate>

function orderFolderMemberSessions(
  folder: ChatFolder,
  sessions: readonly ChatSession[]
): ChatSession[] {
  const indexByMemberId = new Map(
    folder.memberSessionIds.map((memberId, index) => [memberId, index])
  )

  return [...sessions].sort((left, right) => {
    if (left.isMemberPinned !== right.isMemberPinned) return left.isMemberPinned ? -1 : 1
    return (indexByMemberId.get(left.id) ?? 0) - (indexByMemberId.get(right.id) ?? 0)
  })
}

/**
 * 按 folder 分组：置顶优先，其次手动 sidebarOrder，最后按 createdAt 新到旧。
 * 成员顺序取自 folder.memberSessionIds。空 folder 仍显示为 folder 行，等待用户显式添加工作区。
 */
export function toSidebarFolderGroups(
  sessions: readonly ChatSession[],
  folders: readonly ChatFolder[],
  resolveSpaceRuntimeGate: SidebarFolderRuntimeGateResolver = () => null
): SidebarFolderGroup[] {
  const sessionById = new Map(sessions.map((session) => [session.id, session]))
  const orderedFolders = [...folders].sort((left, right) => {
    if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1

    const leftSidebarOrder = left.sidebarOrder
    const rightSidebarOrder = right.sidebarOrder
    const leftHasSidebarOrder = isPresent(leftSidebarOrder)
    const rightHasSidebarOrder = isPresent(rightSidebarOrder)
    if (leftHasSidebarOrder && rightHasSidebarOrder) {
      const orderDelta = leftSidebarOrder - rightSidebarOrder
      if (orderDelta !== 0) return orderDelta
    }
    if (leftHasSidebarOrder) return -1
    if (rightHasSidebarOrder) return 1

    const createdDelta = right.createdAt - left.createdAt
    if (createdDelta !== 0) return createdDelta
    return left.id.localeCompare(right.id)
  })

  return orderedFolders.flatMap((folder) => {
    const allMemberSessions = orderFolderMemberSessions(
      folder,
      folder.memberSessionIds
        .map((memberId) => sessionById.get(memberId))
        .filter((session): session is ChatSession => !!session && session.folderId === folder.id)
    )
    const visibleMemberSessionIds = new Set(getVisibleFolderMemberSessionIds(folder))
    const memberSessions = allMemberSessions.filter((session) =>
      visibleMemberSessionIds.has(session.id)
    )
    const members = memberSessions.flatMap((session) => toChatSessionListItems(session, folder))
    const archivedMembers = allMemberSessions.flatMap((session) => {
      const archived = findArchivedFolderMember(folder, session.id)
      return archived
        ? [{ member: toChatSessionListItems(session, folder)[0], archivedAt: archived.archivedAt }]
        : []
    })
    // 对话名（侧边栏一行）= 活跃成员对话内容派生的主题；为空（新会话）时交由侧边栏兜底文案。
    // 与 member.title（工作区身份名）解耦：成员行/切换器仍显示工作区自己的名称。
    const activeMemberSession =
      memberSessions.find((session) => session.id === folder.activeMemberSessionId) ??
      memberSessions[0]
    const conversationTitle = deriveSessionTitle(activeMemberSession?.messages ?? [])
    // 归档成员一并参与门判定：一条全员归档的引擎对话在归档页仍要挂徽标说明它为什么跑不了。
    const runtimeGate =
      allMemberSessions
        .map((session) => resolveSpaceRuntimeGate(session.space as WorkspaceSpaceKind))
        .find(isPresent) ?? null
    return [
      {
        folderId: folder.id,
        folderTitle: folder.title,
        title: conversationTitle,
        kind: 'chat',
        isPinned: folder.isPinned,
        archivedAt: folder.archivedAt,
        createdAt: folder.createdAt,
        updatedAt: folder.updatedAt,
        members,
        archivedMembers,
        runtimeGate,
        activeMemberItemId: resolveChatSessionListItemId(folder.id, folder.activeMemberSessionId),
      },
    ]
  })
}

export function areSidebarFolderGroupsEqual(
  left: readonly SidebarFolderGroup[],
  right: readonly SidebarFolderGroup[]
): boolean {
  if (left.length !== right.length) return false

  return left.every((group, index) => {
    const next = right[index]
    return (
      !!next &&
      group.folderId === next.folderId &&
      group.folderTitle === next.folderTitle &&
      group.title === next.title &&
      group.kind === next.kind &&
      group.isPinned === next.isPinned &&
      group.archivedAt === next.archivedAt &&
      group.createdAt === next.createdAt &&
      group.updatedAt === next.updatedAt &&
      group.runtimeGate?.space === next.runtimeGate?.space &&
      group.runtimeGate?.reasonCode === next.runtimeGate?.reasonCode &&
      group.activeMemberItemId === next.activeMemberItemId &&
      areChatSessionListItemsEqual(group.members, next.members) &&
      group.archivedMembers.length === next.archivedMembers.length &&
      group.archivedMembers.every((entry, archivedIndex) => {
        const nextEntry = next.archivedMembers[archivedIndex]
        return (
          !!nextEntry &&
          entry.archivedAt === nextEntry.archivedAt &&
          areChatSessionListItemsEqual([entry.member], [nextEntry.member])
        )
      })
    )
  })
}

/** 侧边栏会话列表低频切片：仅列表结构/标题/流式标记变化时更新，隔离消息级高频重渲染。 */
export interface ChatSessionListStateSlice {
  sessions: ChatSessionListItem[]
  folderGroups: SidebarFolderGroup[]
  archivedFolderGroups: SidebarFolderGroup[]
  archivedWorkspaceGroups: SidebarFolderGroup[]
  activeSessionId: string
  activeMemberSessionId: string
  diskSessionHydrated: boolean
  isStreaming: boolean
}

export function areChatSessionListStateSlicesEqual(
  left: ChatSessionListStateSlice,
  right: ChatSessionListStateSlice
): boolean {
  return (
    left.activeSessionId === right.activeSessionId &&
    left.activeMemberSessionId === right.activeMemberSessionId &&
    left.diskSessionHydrated === right.diskSessionHydrated &&
    left.isStreaming === right.isStreaming &&
    areChatSessionListItemsEqual(left.sessions, right.sessions) &&
    areSidebarFolderGroupsEqual(left.folderGroups, right.folderGroups) &&
    areSidebarFolderGroupsEqual(left.archivedFolderGroups, right.archivedFolderGroups) &&
    areSidebarFolderGroupsEqual(left.archivedWorkspaceGroups, right.archivedWorkspaceGroups)
  )
}

export function areChatSessionListItemsEqual(
  left: readonly ChatSessionListItem[],
  right: readonly ChatSessionListItem[]
): boolean {
  if (left.length !== right.length) return false

  return left.every((item, index) => {
    const next = right[index]
    return (
      !!next &&
      item.id === next.id &&
      item.itemId === next.itemId &&
      item.memberSessionId === next.memberSessionId &&
      item.workspaceTitle === next.workspaceTitle &&
      item.workspaceSpace === next.workspaceSpace &&
      item.workspaceRoot === next.workspaceRoot &&
      item.browserSiteUrl === next.browserSiteUrl &&
      item.engineId === next.engineId &&
      item.isMemberPinned === next.isMemberPinned &&
      item.kind === next.kind &&
      item.title === next.title &&
      item.createdAt === next.createdAt &&
      item.updatedAt === next.updatedAt &&
      item.isStreaming === next.isStreaming &&
      item.interactionState === next.interactionState &&
      item.runtimeStatus === next.runtimeStatus &&
      item.lastRunStartedAt === next.lastRunStartedAt &&
      item.lastRunFinishedAt === next.lastRunFinishedAt &&
      item.isEmpty === next.isEmpty
    )
  })
}
