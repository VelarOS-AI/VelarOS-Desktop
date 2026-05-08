# Workspace Domain

## 模块范围

- 代码目录：`src/main/domain/workspace/**`
- 基础设施：`src/main/storage/workspace/**`
- 上游：tools、agent context、system service、workbench
- 相关测试：`src/test/domain/workspace/**`、`src/test/storage/workspace/**`

## 职责

- 管理 session workspace root、active root、browser site workspace。
- 提供安全的 workspace 文件读写、patch、预览、回退、恢复。
- 维护文件 change snapshot。
- 提供 verification 相关 domain 能力。

## 不负责

- 不注册 IPC。
- 不决定 renderer 如何展示 diff。
- 不直接构建 LLM tool schema。
- 不把路径安全交给调用方自己保证。

## 入口文件

- `WorkspaceRootService.ts`
- `WorkspaceDomainService.ts`
- `WorkspaceFileMutationService.ts`
- `WorkspaceFileChangeStore.ts`
- `WorkspaceVerificationService.ts`
- `storage/workspace/WorkspaceFileStore.ts`
- `storage/workspace/WorkspaceFileSearchService.ts`
- `storage/workspace/WorkspaceFileEditService.ts`
- `storage/workspace/WorkspaceGitStore.ts`
- `storage/workspace/utils/**`

## 主流程

```text
workspace tool
  -> ToolContext.workspace facade
  -> WorkspaceDomainService
  -> WorkspacePathHelper / WorkspaceFileStore
  -> WorkspaceFileChangeStore.capture()
```

```text
system rollback IPC
  -> WorkspaceDomainService.getFileChangePreview()
  -> rollbackFileChange() / restoreFileChange()
  -> WorkspaceFileChangeStore snapshot
```

## 关键边界

- `WorkspaceRootService` 管 session root 和 active root。
- 加入未登记 workspace root 默认必须通过用户确认卡片批准；开启全局 `allowFullAccess` 时可以自动批准，但必须向聊天界面追加“已自动批准”的可见记录。
- 已加入 workspace root 的主动切换由非阻塞建议卡触发，模型只发送建议，不直接切换。
- `WorkspacePathHelper` 保证路径限制在允许 root 内。
- `WorkspaceFileStore` 做底层文件 façade，保留 list/read/write/delete/move/search/edit 对外 API。
- `WorkspaceFileSearchService` 承接 find/search 遍历、glob、路径打分和内容匹配。
- `WorkspaceFileEditService` 承接 patch、replace text/lines、batch edits、dry-run 和行尾/BOM 恢复。
- `WorkspaceDomainService` 保留 workspace domain façade。
- `WorkspaceFileMutationService` 承接业务级 change descriptor、patch/write/replace/apply edits 预览，以及回退/恢复语义。

## 扩展点

- 新增文件操作：先补 storage helper，再在 domain 暴露安全方法。
- 新增回退能力：优先改 `WorkspaceFileMutationService`，必须更新 change snapshot 和 preview。
- 新增 Git 能力：优先放 `WorkspaceGitStore` / helper，service 或 tool 只薄调用。

## 测试锚点

- `src/test/domain/workspace/WorkspaceDomainService.test.ts`
- `src/test/domain/workspace/WorkspaceRootService.test.ts`
- `src/test/storage/workspace/WorkspaceFileStore.test.ts`
- `src/test/storage/workspace/utils/WorkspacePathHelper.test.ts`
- `src/test/storage/workspace/utils/WorkspaceEditHelper.test.ts`
- `src/test/storage/workspace/utils/WorkspaceGitHelper.test.ts`

## 常见风险

- browser workspace 和普通 workspace 是不同作用域。
- patch 结果、change descriptor、实际写入路径必须一致。
- 命令验证会影响 coding reminder 和自动验证。

## 文档同步触发点

修改 root 选择、路径安全、文件写入、patch、change snapshot、rollback、Git 或 verification 行为时，同步本文档和相关工具文档。
