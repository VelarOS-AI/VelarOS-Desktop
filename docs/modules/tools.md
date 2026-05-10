# 工具系统

## 模块范围

- 代码目录：`src/main/tools/**`
- 上游：`AgentRunner`、`ToolExecutor`、角色策略
- 下游：domain/service/runtime facade
- 相关测试：`src/test/tools/**`

## 职责

- 定义 LLM 可见工具 schema、描述、权限、可用性和并发安全。
- 按分类注册内建工具。
- 将 `VelaTool` 转换成 AI SDK tool。
- 根据角色、配置、session、权限过滤可见工具。

## 不负责

- 工具不持有长期业务状态。
- 工具不直接拼 SQL。
- 工具不实现复杂业务策略。
- 工具不直接越过 domain/storage 边界读写底层状态。

## 入口文件

- `ToolBootstrap.ts`
- `ToolRegistry.ts`
- `ToolTypes.ts`
- `ToolContextTypes.ts`
- `ToolBrowserTypes.ts`
- `ToolCatalog.ts`
- `ToolCollections.ts`
- `providers/BuiltinToolProvider.ts`
- `collections/**`
- `utils/ToolRegistryHelper.ts`
- `utils/ToolAccessPolicy.ts`

## 注册流程

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinToolProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

## 可见性流程

```text
ToolRegistry.toAiTools(ctx, allowList)
  -> ToolRegistryHelper.listAvailableEntries()
  -> category available
  -> system config enabled
  -> role / profile allow list
  -> granted permissions
  -> tool.isAvailable(ctx)
```

## 当前重点

- `BrowserTools.ts` 现在只保留 browser 工具出口映射；`collections/browser/*` 承接 context、target、session、artifact、inspection、interaction、page-data、extraction 和 recipe helper/tool 模块。
- recipe 工具保持 `BrowserRecipeTools.ts` 作为 schema/入口层；generate/read/rerun 入口、artifact path/parser/reader、run orchestration、snapshot 保存、run record 写入、step execution 和 execution plan 已分别拆到专门 helper。
- `ToolTypes.ts` 现在只保留 `VelaTool` / turn state 和兼容导出；`ToolContextTypes.ts` 承接 tool runtime context/API 类型，`ToolBrowserTypes.ts` 承接 browser runtime/tool API 类型。
- `BuiltinTools.ts` 现在只保留 builtin 工具出口映射；`BuiltinToolCategoryTools.ts` 承接 tool category 查询/启用，`BuiltinPlanTools.ts` 承接 plan 读写，`BuiltinSystemUtilityTools.ts` 承接 system tool install suggestion 和 external URL 打开。
- `SystemTools.ts` 现在只保留 system 工具出口映射；`SystemProjectTools.ts` 继续保留 project 工具 key 聚合，`SystemProjectDiscoveryTools.ts` 承接 project discovery/recent/active/context，`SystemProjectRuntimeTools.ts` 承接 logs、process association、dev environment summary 和 runtime diagnosis；`collections/system/*` 继续承接 overview、runtime、workspace/self-iteration 工具族和共享 helper。
- `manage_workspace_roots` 实现仍在 system workspace 工具族，但分类覆盖为 `general`，作为模型管理/申请工作区 root 的默认入口；具体 add/switch 仍由工具内部走用户授权或非阻塞切换建议。
- Shell 环境刷新和长期命令启动不再有独立设置开关，工具上下文默认视为允许；长期/高风险命令本身仍按工具确认流程展示给用户。
- `enable_tool_categories` 仍通过 execution confirmation 申请按需能力；当全局 `allowFullAccess` 自动批准该确认时，工具结果必须带 `capabilityAutoApprovalNotice`，renderer 追加“已自动批准能力请求”卡片作为可见留痕。
- `ToolExecutionApi.awaitConfirmationDecision` 支持 `requireManualApproval`；该选项用于自我迭代主机-分身对话验证，必须由开发者点击确认，不能被 `allowFullAccess` 自动批准。
- `SystemSelfIterationTools` 只在 `developerContext=self-iteration-workbench` 下可见；`chat_with_self_iteration_target` 会先发自我迭代开发确认卡片，批准后才发送给分身。
- `CodingTools.ts` 现在只保留 workspace inspect/edit/execute 出口映射；`CodingInspectTools.ts` 继续保留只读工具 key 聚合，`CodingFileInspectTools.ts`、`CodingCodeGraphTools.ts`、`CodingProjectInspectTools.ts` 分别承接文件读取/搜索、符号/import/reference、项目信息；`collections/coding/*` 继续承接 git、edit、execute 工具族和共享 helper。
- **工具增删原则：删优于藏。** 冠余工具直接删除，不放进隐藏池。已删除的工具和原因：
  - `fuzzy_patch`——`dryRun`+`minScore` 天然诱导模型先试后改；`replace_lines` 更可靠
  - `apply_patch`——`batch_edit` + `write_file` 完全覆盖
  - `insert_code_at`——`edit_file` + `replace_lines` 可替代
  - `move_file`（旧，不更新 import）——`move_file`（含 import 更新）是超集
  - `list_changed_files`——`git_status`/`git_diff` 子集
  - `read_changed_files`——`git_diff` + `read_files` 可替代
  - `analyze_change_impact`——`analyze_symbol_impact` 是超集
  - `suggest_verification`——直接驱动模型进行验证，验证需求应由任务 criteria 承载
  - `run_system_command`——并入统一的 `run_command`（cwd 参数可覆盖）
  - `detect_environment`——`get_system_overview` 已包含
  - `get_machine_stats`、`list_processes`——纯排障工具，从默认集合移出
- **写入类工具必须在 description 末尾加信任声明**：`返回 changed: true 即确认写入完成，无需再次读取验证。` 这条比任何结构性限制都更直接。不要在 description 里提及 `dryRun` 作为主要使用路径。
- `RichOutputTools.ts` 现在只保留 rich output 和 memory recall 出口；`WebSearchTools.ts` 保留 `web_search`/`web_read` 工具入口，`WebSourceCache.ts` 承接 source_id cache，`WebReadContentHelper.ts` 承接网页读取、HTML 清洗和 chunk 分页；`collections/rich-output/*` 继续承接 artifact、memory recall、git history 工具族和共享 helper。
- `CodeEditTools.ts` 现在只保留 code edit 工具出口；`collections/code-edit/*` 承接 symbol 读取/编辑、fuzzy patch 和共享算法 helper。
- Office 工具直接从 `collections/office` 聚合，不再保留旧 `OfficeTools.ts` barrel；PDF 文本提取使用 `pdfjs-dist/build/pdf.mjs`，Node/Electron 主进程所需 DOMMatrix/ImageData/Path2D 由 `@napi-rs/canvas` 按需提供。
- 工具迁移时保留 `ToolCollectionsByCategory` 作为外部注册契约。

## 扩展点

- 新增工具：定义 schema、权限、category、renderer rendering、角色可见性和测试。
- 新增分类：改 `ToolCatalog`、`ToolCollections`、角色策略和可见性测试。
- 新增权限：同步 `ToolTypes`、permission policy、UI 展示。

## 测试锚点

- `src/test/tools/ToolCollections.test.ts`
- `src/test/tools/ToolRegistry.test.ts`
- `src/test/tools/utils/ToolRegistryHelper.test.ts`
- `src/test/tools/utils/ToolAccessPolicy.test.ts`
- `src/test/tools/collections/**`

## 常见风险

- 只新增工具但忘记角色白名单，导致模型看不到工具。
- 改工具名但忘记 renderer tool rendering。
- 把可复用业务逻辑写进 `execute`，后续 team-agent、IPC 或 UI 无法复用。
- 新增工具的 description 里提到 `dryRun` 作为主要使用路径，或者没有对写入类工具加信任声明，会增加模型不必要验证的概率。
- 增加与已有工具 80% 重叠的新工具，导致模型选择焦虑。先判断能否删掌其中较弱的那个。

## 文档同步触发点

新增、删除、重命名工具、分类、权限、可见性规则或工具集合拆分时，同步本文档和 [../architecture-map.md](../architecture-map.md)。
