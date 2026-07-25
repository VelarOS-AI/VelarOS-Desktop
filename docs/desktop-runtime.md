# VelarOS Desktop 首款产品与系统能力专项

> 本文件是 VelarOS 首款产品、桌面 Shell 和本机系统能力接入说明。
> VelarOS 的主演进路线见 [kernel-evolution-plan.md](./kernel-evolution-plan.md)。本文件不再承担“未来产品路线”职责。

## 当前定位

当前仓库通过 Electron 桌面应用交付个人 AI 操作系统的首款真实产品并验证内核能力。VelarOS
Desktop 是 VelarOS Kernel 的第一款验证产品和 reference product，也是用户当前直接进入 VelarOS
生态的桌面 Shell，因此需要认真建设桌面入口、IPC、preload、renderer 和本机能力接入。

但这些能力的定位已经变化：

- 桌面应用是 VelarOS Kernel 的第一验证产品，也是当前可交付的首款产品
- 桌面 shell 是 Kernel API 的内置调用入口之一
- 系统、工作区、浏览器能力是 capability provider 的候选形态
- 桌面 UI 可以验证产品体验，但不能反向定义内核边界
- 后续 Office、浏览器自动化、桌面应用控制等能力应作为 capability/provider 接入，而不是写成内核主逻辑

## 当前能力域

### 1. 工作区根目录

文件：

- `apps/desktop/src/main/workspace/domain/Roots.ts`

职责：

- 维护当前 session 的工作区根目录
- 支持新增、删除、切换工作区
- 为 workspace tools、system tools、browser 私有目录提供路径边界

关键原则：

- workspace 是一种能力作用域，不是全局进程 cwd
- 不同 session 可以拥有不同 workspace context
- 产品 shell 不应该绕过该服务直接假设当前工作区

### 2. 系统能力域

文件：

- `apps/desktop/src/main/system/domain/Service.ts`
- `apps/desktop/src/main/system/storage/integrations/Registry.ts`
- `apps/desktop/src/main/system/storage/integrations/BuiltIn.ts`
- `apps/desktop/src/main/system/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/storage/commands/ProcessRunner.ts`
- `apps/desktop/src/main/system/storage/commands/BackgroundTasks.ts`
- `apps/desktop/src/main/system/storage/process/ProcessIdentity.ts`

职责：

- 系统环境检查
- 项目发现和活跃项目推断
- 进程、端口、日志、指标读取
- 打开路径、Reveal 路径、打开应用
- 运行系统级命令
- 管理后台任务和命令记录；后台任务用 pid + 进程启动时间识别，避免 pid 复用误判

当前工具分类：

- `system-control`

代表工具：

- `get_system_overview`
- `inspect_system_environment`
- `get_system_metrics`
- `discover_projects`
- `list_recent_projects`
- `infer_active_project`
- `get_project_context`
- `read_recent_logs`
- `list_processes`
- `list_open_ports`
- `global_search`
- `workspace_roots`
- `open_path`
- `reveal_path`
- `open_application`
- `run_command`
- `refresh_shell_environment`
- `list_background_tasks`

### 3. 浏览器能力域

文件：

- `packages/browser-runtime/src/ElectronBrowserRuntime.ts`
- `packages/browser-tools/src/Collection.ts`

职责：

- 为 session 绑定当前 browser site
- 打开 URL
- 读取页面文本、标题、链接和可选 HTML
- 截图并保存到当前网站私有工作区
- 读写当前网站私有产物

当前工具分类：

- `browser`

代表工具：

- `enter_browser_site`
- `leave_browser_site`
- `get_browser_site_context`
- `browser_inspect_page`
- `browser_capture_screenshot`
- `browser_list_files`
- `browser_read_file`
- `browser_write_file`

边界：

- 当前 browser runtime 主要用于页面读取、截图和私有产物管理
- 尚不是完整浏览器自动化 runtime
- 不应让 browser 工具越权读取普通 workspace

### 4. 工作区能力域

文件：

- `apps/desktop/src/main/workspace/domain`
- `apps/desktop/src/main/workspace/storage`
- `apps/desktop/src/main/tools/collections/workspace/Collection.ts`

职责：

- 文件检索和读取
- 符号、引用、import 分析
- Git 状态和 diff
- 文件写入、patch、移动、删除
- 项目验证建议和验证执行

当前工具分类：

- `workspace-inspect`
- `workspace-edit`
- `workspace-execute`

边界：

- workspace 能力必须受当前 session workspace root 约束
- 修改类能力默认需要更严格的权限和执行上下文
- system-control 不应替代 workspace 工具完成代码修改

## 与内核路线的关系

桌面 shell 和系统能力后续不应该继续以“桌面运行时路线”独立膨胀，而应该并入 kernel 的 capability 体系。

对应关系：

- `SystemDomainService` -> system capability provider
- `WorkspaceDomainService` -> workspace capability provider
- `ElectronBrowserRuntime` -> browser capability provider
- `ToolRegistry` -> capability registry 的前身
- `ToolPermission` -> policy engine 的输入之一
- `WorkspaceRootService` -> scope resolver 的一部分

## 下一步收口方向

### 第一阶段：能力 manifest 化

把当前工具和 provider 映射到统一 capability manifest：

- id
- provider kind
- label
- permissions
- scope
- risk
- lifecycle
- diagnostics

### 第二阶段：权限和作用域统一

把 workspace、browser、system 能力都接入 policy engine：

- workspace path scope
- browser origin scope
- system command risk
- one-shot / session / persistent grant
- approval receipt
- audit log

### 第三阶段：外部产品 API

让上层产品通过 Kernel API 使用这些能力：

- list capabilities
- enable / disable provider
- run execution with selected capabilities
- stream execution events
- inspect capability diagnostics

当前桌面应用也应该逐步改为通过同一套 Kernel API 使用这些能力，避免成为一条特殊内部通道。

### 第四阶段：扩展应用连接器

在 capability 体系稳定后，再扩展：

- 文档应用 provider
- 表格应用 provider
- 浏览器自动化 provider
- 设计软件 provider
- 企业应用 provider

这些扩展不应该改变 kernel core，只应新增 provider。

## 明确非目标

本文件不再规划：

- 持续截屏路线
- 把所有桌面自动化产品体验直接塞进 kernel core
- Office 插件的产品 UI
- 主动提醒、日报、画像等上层产品功能
- 单个 shell 的增长和交互闭环

这些能力可以先在桌面验证产品、上层产品或独立 provider 中实现，再按通用性决定是否下沉。

## 结论

桌面能力仍然重要，当前桌面应用也是 VelarOS 必须做好的首款真实产品。但它不是 VelarOS 的
最终边界，不能反向把整个品牌定义成桌面 Agent、AI 工作台或若干工作空间的集合。

它们是内核 capability layer 的一部分：负责把本机工作区、系统、浏览器和应用能力以受控、可审计、可扩展的方式暴露给 agent execution。
