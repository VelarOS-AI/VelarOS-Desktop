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

- `system`

模型工具面由 `@velaros-ai/system` 的 Mod 贡献，固定为文件、命令和进程三组原语：

- `system:read` / `system:write` / `system:edit` / `system:list` / `system:search`
- `system:run` / `system:open` / `system:refresh-environment`
- `system:processes` / `system:list-tasks` / `system:terminate-task`

项目发现、指标拼装和环境摘要是 Desktop 内部产品服务，不再各自包装成模型工具。

### 3. 浏览器能力域

文件：

- `@velaros-ai/browser/runtime`
- `@velaros-ai/browser/composition`

职责：

- 为 session 绑定当前 browser site
- 打开 URL
- 读取页面文本、标题、链接和可选 HTML
- 截图并保存到当前网站私有工作区
- 读写当前网站私有产物

当前工具分类（2026-08-05 起由一个巨类拆成七页，一页 = 一个使用场景，声明在
`@velaros-ai/browser` 的 `composition/mod.ts`；`browser` 保留为展开成七页的虚拟 bundle）：

- `browser-core`（常驻集：看—动—取—等）
- `browser-session`
- `browser-observe`
- `browser-network`
- `browser-events`
- `browser-files`
- `browser-advanced`

代表工具：

- `enter_browser_site`
- `leave_browser_site`
- `get_browser_site_context`
- `browser:inspect_page`
- `browser:capture_screenshot`
- `browser:files`
- `browser:files`
- `browser:files`

边界：

- 当前 browser runtime 主要用于页面读取、截图和私有产物管理
- 尚不是完整浏览器自动化 runtime
- 不应让 browser 工具越权读取普通 workspace

### 4. Project 能力域

文件：

- `apps/desktop/src/main/workspace/domain`
- `apps/desktop/src/main/workspace/storage`
- `../VelarOS-Platform/packages/project`
- `../VelarOS-Platform/packages/development`

职责：

- 文件检索和读取
- 原子文件编辑与回滚
- 受治理的项目命令执行
- 代码符号、引用、依赖和诊断查询（Development 职责）

当前工具分类：

- `project-files`
- `project-changes`
- `project-execution`

边界：

- Project 能力必须受当前 session project root 约束
- 修改类能力默认需要更严格的权限和执行上下文
- System 不应替代 Project 工具完成项目修改
- Git 状态与普通 CLI 操作由产品服务或命令完成，不复制成模型工具

## 与内核路线的关系

桌面 shell 和系统能力后续不应该继续以“桌面运行时路线”独立膨胀，而应该并入 kernel 的 capability 体系。

对应关系：

- `SystemDomainService` -> system capability provider
- `WorkspaceDomainService` -> Project 宿主端口
- `ElectronBrowserRuntime` -> browser capability provider
- `ToolRegistry` -> Mod surface 的 Desktop 执行注册表
- `ToolPermission` -> policy engine 的输入之一
- `WorkspaceRootService` -> scope resolver 的一部分

## 当前组合边界

Project、Development、System、Browser 与 Game 通过各自 Mod manifest 贡献工具；Agent Mod Loader
为每个回合生成原子 surface snapshot，Desktop 不维护平行的能力清单。空间作用域、工具类别、
权限决策、审批回执与审计仍由各自 owner 提供窄合同，再汇入共同执行管线。

未来新增文档、设计软件或企业应用能力时，应增加独立职责包和 Mod 贡献，不扩张 Project、System
或 Kernel core，也不在 Desktop 复制一套工具实现。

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

它们是 capability layer 的一部分：负责把本机项目、系统、浏览器和应用能力以受控、可审计、可扩展的方式暴露给 agent execution。
