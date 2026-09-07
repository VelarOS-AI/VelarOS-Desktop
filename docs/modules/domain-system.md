# System Domain

## 模块范围

- Platform 聚合包：`../VelarOS-Platform/packages/system/**`
- Desktop 系统宿主：`src/main/system/**`
- Desktop 系统上下文适配：`src/main/agent/context/SystemTools.ts`

`@velaros-ai/system` 通过 `files`、`execution`、`processes`、`desktop`、`contracts` 与
`composition` 子路径组织单一职责。它拥有系统级任意路径、Shell/进程、桌面应用和环境刷新，
不与 Project 的根目录约束、项目事务或项目验证混合。

## 模型工具合同

System 空间只暴露以下 canonical 工具：

- 文件：`system:read`、`system:write`、`system:edit`、`system:list`、`system:search`
- 执行：`system:run`
- 进程：`system:processes`、`system:list-tasks`、`system:terminate-task`
- 桌面：`system:open`、`system:refresh-environment`

通知是 Desktop 宿主独有能力 `system:notify`，不进入通用 System 包。Git、项目发现、端口探测等
可由稳定命令或已有产品服务完成的操作不再复制为模型工具。

## 职责

- 提供系统路径内的文件操作与受治理 Shell 执行。
- 管理后台任务、进程枚举和显式终止。
- 打开文件/目录/URL，并刷新宿主环境快照。
- 向 renderer、worker 与 Kernel RPC 提供可移植系统合同。
- 通过 System Mod 声明工具类别和 System 空间，不由 Desktop 维护第二份工具名单。

## 不负责

- 不处理 Project 根内的原子编辑、回滚与项目命令；这些属于 `@velaros-ai/project`。
- 不实现浏览器会话或 Office 文档语义。
- 不决定 Agent 角色、模型路由或主提示词。

## 主流程

```text
System Mod manifest
  -> Agent Mod Loader surface snapshot
  -> Desktop ToolRegistry
  -> SystemToolContext
  -> LocalSystemKernel / Desktop system services
  -> filesystem / shell / process / desktop integration
```

## 验证锚点

Windows Shell 检测、健康检查、环境刷新和原生 argv 适配由 Platform
`@velaros-ai/system/execution` 统一提供。Git Bash 优先，依次降级到本机可用 Shell，并返回安装建议。
健康检查失败可以选择下一候选；用户命令执行一次，执行结果保持原始退出码。

前台和后台进程共享有界生命周期管理。Windows 安装包携带 Job Object 宿主，以单次运行为单位
管理后代进程和父进程退出回收；其他可用环境使用进程树清理并报告实际能力。
输出日志、内存预览和 IPC 各自有容量限制，采集失败与命令退出分别记录。
详细约束见 [Windows 执行](../windows-execution.md)。

- Platform：`bun run --cwd packages/system test`
- Desktop：`bun run typecheck`、`bun run scripts:run check:architecture`
