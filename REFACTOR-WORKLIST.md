# Folder + Session 物理重写 — 执行 worklist（分支 refactor/folder-session-model）

终态：`ChatFolder`(目录) 含多个 `ChatSession`(工作区固定的会话)；删除 `ChatWorkspaceContext` 子分区。
配套计划：`~/.claude/plans/dynamic-sniffing-trinket.md`。Stage 1 地基已提交（a635f0a98，绿）。

## 符号改名映射（renderer 内部）

| 旧 | 新 | 说明 |
|---|---|---|
| `ChatWorkspaceContext`（成员，含全部消息/runtime 字段） | `ChatSession` | 提升为一等会话；`folderId` 改必填 |
| 旧 `ChatSession`（容器） | `ChatFolder`（已建，slim） | 删旧容器接口，用 ChatFolder 取代 |
| `session.workspaceContexts[]` | `folder.memberSessionIds[]` + 扁平 `state.sessions[]` | 成员关系 |
| `session.activeWorkspaceContextId` | `folder.activeMemberSessionId` | 活跃成员 |
| `state.activeSessionId` | `state.activeFolderId` | 活跃 folder |
| `ChatState { sessions, activeSessionId }` | `ChatState { folders, sessions, activeFolderId }` | sessions 现在是“成员会话”的扁平表 |
| `deriveSessionWorkspaceContextView(session, ctxId)` | 删除（成员本身即视图） | — |
| `updateSessionWorkspaceContext(session, ctxId, fn)` | `updateSession(state, sessionId, fn)` | 直接改成员会话 |
| `workspaceContextId`（main/IPC/storage/hooks） | 保留为内部 = sessionId 的别名 | 暂不改名，降风险；终态可再清 |

## 依赖序（每簇做完跑 `tsc -p tsconfig.web.json`，逐簇收敛红→绿）

1. **类型**（1 文件）：`chatTypes.ts` — 删旧 ChatSession 容器、ChatWorkspaceContext→ChatSession(folderId 必填)、ChatState 重塑、ChatFolder 定稿。
2. **工厂 + 状态助手**（~6）：`chatSessionFactories.ts`(createFolder + createSession 成员)、`chatSessionState.ts`(getActiveSession→getActiveFolder/getActiveSession、updateSession、删 derive/updateWorkspaceContext)、`chatSessionListItems.pure.ts`(已半成)、`pure.ts`。
3. **持久化**（~4）：`chatSessionPersistence.ts`、`chatSessionDiskIO.ts`、`chatSessionWorkspacePayloads.ts`、`chatSessionPersistencePolicy.pure.ts`。
4. **会话动作**（~3）：`useChatSessionActions.ts`（selectOrCreate* → createFolderMemberSession+select、允许每类多个、剪枝）、`useChat/index.tsx`、`chatContext.tsx`。
5. **流式/执行/分页**（~8）：`useChatStreaming/*`、`useChatExecutionActions/*`、`useChatMessagePaging.ts`、`chatStreamToolState.ts`、`useChatConversationViewModel.ts`。
6. **侧边栏 UI**（~6）：`Sidebar.tsx`、`SidebarSessionList.tsx`、`SidebarSessionRow.tsx`、`sidebarSessionList.shared.ts`、`SidebarSessionSearchDialog.tsx`（消费 `toChatSessionFolderGroups`，按 folder 折叠）。
7. **右侧切换器**（~4）：`chatSpaceSwitcherModel.ts`、`ChatSpaceSwitcher.tsx`、`useChatPageWorkspaceBrowserSlice.ts`、`useChatPageSurface/index.ts`（读 folder.members、按 space 分组、每类多条、切 activeMember）。
8. **页面/壳**（~4）：`App.tsx`、`ChatPage.tsx`、`ChatConversationPane.tsx`、`useChatPageComposerDraftQueueSubmission.ts`。
9. **main / 存储 / hooks**（~6）：`StateStore.ts`(folder-<id>/session-<id> 新布局 + folders-index)、`Service.ts`(hook 读取去掉 resolveSessionWorkspaceContextScope)、`Composition.ts`、`hooks.ts`。`workspaceContextId` 保留为 sessionId 别名。
10. **测试 + 验证**：补 folder 工厂/剪枝/分组/切换器多条单测；`tsc`(web/node/各 package) 绿；`bun test`；clean-slate `nohup node scripts/devFast.mjs > /tmp/velar-dev.log 2>&1 & disown` 启动验证（新建文件夹→默认 system 成员；加 project/browser/第二个 system → folder 下多成员、隔离；空成员剪枝；重启恢复；hook 按 session 读）。

## 关键决策
- **创建流**：侧边栏 + = 新建 folder(自带默认 system 会话)；folder 内 + = 选工作区类型新建成员（每类可多个）。
- **workspace = 内部保留语义**：UI/类型对外 Folder+Session；main/IPC 的 `workspaceContextId` 暂留作 sessionId 别名，避免一次性动 146 处。
- **clean slate**：会话已清空，无迁移；旧持久化读路径可直接按新布局，不做兼容。
