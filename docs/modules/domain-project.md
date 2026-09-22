# Project Domain

## 模块范围

- Platform 聚合包：`../VelarOS-Platform/packages/project/**`
- Desktop 项目宿主：`src/main/workspace/domain/**`
- 项目存储与 Git：`src/main/workspace/storage/**`
- 聊天页项目服务：`src/main/workspace/project/**`
- 代码理解与 CodeGraph 适配：`src/mods/project/main/code/**`

`@velaros-ai/project` 是品牌作用域下的 Project 聚合包。公开职责按子路径拆分为
`files`、`changes`、`execution`、`agent`、`composition`、`contracts` 与 `kernel`。代码理解工具
直接由 Project Mod 贡献；`@velaros-ai/development` 只保留可复用的内置语言服务运行时。
Desktop 的 `workspace/` 目录是多种产品空间共用的宿主基础设施，不再代表模型工具包名称。

## 模型工具合同

Project 空间由八个核心 canonical 工具组成，按任务加载：

- `project:read`、`project:list`、`project:search`、`project:code`
- `project:file`、`project:edit`、`project:change`
- `project:run`

`project:read` 和搜索结果把行号与原始源码分开呈现，只为模型实际看到的窗口签发 `fileRef`。
`project:edit` 使用该引用及 `replace` / `insert` 编辑；`range` 可写为 `51`、`[51]` 或 `[42,45]`，
与唯一字面 `match` 组合定位。批次统一使用原版本坐标，未展示区域、重叠和版本冲突会在写入前拒绝。
歧义与空白差异返回候选供模型补充精确定位，失败重试可用 `reuse` + `changes` 保留原始正文。

`project:file` 负责 create、overwrite、move、delete；`project:change` 用 apply 组合文件动作与编辑，
并用回执的 `changeRef` inspect 或 undo。同一次请求在包内完成准备、整组校验、原子应用和失败恢复，
结果返回实际差异、变更摘要及 `changeRef`。修改后的旧源码快照归档，新版本按可见窗口进入上下文；
历史原文与参数保留召回入口。

`project:code` 默认由内置语言服务提供符号、引用与诊断，CodeGraph 安装并启用后增强依赖和调用链。
此时按需工具 `project:code-analysis` 提供图谱分析和索引管理。普通文本搜索归 `project:search`，
Git 与简单 CLI 操作使用 `project:run`。

## 职责

- 解析项目 root、会话上下文和路径边界。
- 提供项目文件读取、列举、搜索、原子编辑、回滚和受治理命令执行。
- 维护 revision、transaction、文件锁与外部变更检测。
- 为 renderer、worker、Kernel RPC 和测试提供可移植合同。
- 由 Project Mod 一次性声明文件、代码理解、变更与执行能力。

## 不负责

- 不拥有系统任意路径、系统进程或桌面应用集成；这些属于 `@velaros-ai/system`。
- 不拥有浏览器会话；这些属于 `@velaros-ai/browser`。
- 不决定 Agent 角色、模型路由或提示词主干。
- 不为普通命令、Git 或领域 CLI 再造重复模型工具。

## 主流程

```text
Project Mod manifest
  -> Agent Mod Loader surface snapshot
  -> Desktop ToolRegistry
  -> ProjectToolContext
  -> built-in language runtime / optional CodeGraph / ProjectKernelRegistry / project storage
  -> filesystem / git-backed transaction / governed command runner
```

同一回合使用同一份 Mod surface generation。工具名、类别和空间配方来自同一 manifest；
Desktop 不维护第二份 Project 工具白名单，也不提供旧名兼容映射。

## 验证锚点

控制台和 `project:run` 共享进程执行器、取消契约与有界输出。Windows 优先 Git Bash，
依次使用可用的 PowerShell 7、Windows PowerShell、CMD；模型根据实际 Shell 生成命令。
项目能力声明的 `workspace-write` 仍需要宿主提供对应隔离后端，起始目录校验与进程回收各自独立。
stdout/stderr 分别流式解码；实时控制台通过带序号和接收确认的有限快照更新，并可恢复运行状态。
完整执行策略和 Windows 实机验证项见 [Windows 执行](../windows-execution.md)。

- Platform：`bun run build`、`bun run check:capabilities-arch`、`bun run check:capabilities-schemas`
- Project：`bun run --cwd packages/project check`
- Desktop：`bun run typecheck`、`bun run scripts:run check:architecture`
