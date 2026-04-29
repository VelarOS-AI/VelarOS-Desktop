# VelarOS 文档索引

> `docs/` 目录只放项目约束、产品定位和专项手册。
> 所有文档文件名统一使用小写。

## 阅读顺序

1. [rules.md](./rules.md)
   通用硬规则。回答“所有层都必须遵守什么”。
2. [service-rules.md](./service-rules.md)
   服务层硬规则。回答“`main / preload / IPC / shared` 相关修改必须遵守什么”。
3. [renderer-rules.md](./renderer-rules.md)
   渲染层硬规则。回答“`renderer` 修改必须遵守什么”。
4. [engineering.md](./engineering.md)
   工程组织规范。回答“代码应该怎么分层、命名、拆分、装配”。
5. [product.md](./product.md)
   产品定位。回答“VelarOS 作为 AI Agent OS Kernel 要做什么、不做什么、优先级是什么”。
6. [logging.md](./logging.md)
   日志手册。回答“全局 `Log` 怎么用、transport 怎么扩展、当前默认约定是什么”。
7. [kernel-evolution-plan.md](./kernel-evolution-plan.md)
   内核演进计划。回答“Vela 如何先用桌面应用验证系统，再演进为可复用 agent 内核”。
8. [architecture-map.md](./architecture-map.md)
   当前架构地图。回答“从哪里开始读、一次行为经过哪些模块、哪些概念容易混在一起”。
9. [coding-agent-v1-baseline.md](./coding-agent-v1-baseline.md)
   当前封版基线。回答“这次里程碑到底冻结了什么、当时完成度到哪”。该文档是历史基线，不再承担未来路线规划职责。
10. [desktop-runtime.md](./desktop-runtime.md)
    桌面验证产品专项。回答“当前桌面应用和系统能力如何验证内核，并逐步作为 capability 接入内核”。该文档不再承担主路线规划职责。
11. [agent-role-execution.md](./agent-role-execution.md)
    角色与执行架构。回答“角色路由、execution 生命周期、模型偏好和后续团队协作怎么组织”。
12. [hooks.md](./hooks.md)
    渲染层 hooks 清单。回答“前端优先复用什么 hooks”。
13. [gotchas.md](./gotchas.md)
    踩坑记录。回答“做过哪些非直觉修复、以后要避开什么坑”。
14. [webstorm-tailwind-process-storm.md](./webstorm-tailwind-process-storm.md)
    WebStorm Tailwind 进程风暴处置手册。回答“为什么 Tailwind 语言服务会刷爆进程、怎么止血、怎么配置 WebStorm、长期怎么改”。
15. [renderer-dev-productivity.md](./renderer-dev-productivity.md)
    渲染层开发调试提效总结。回答“这套工程优化解决了什么问题、带来了什么效率收益”。
16. [tool-result-compaction.md](./tool-result-compaction.md)
    工具结果压缩手册。回答“工具结果如何裁剪成模型回放串和 UI 展示结果”。
17. [context-compaction.md](./context-compaction.md)
    上下文压缩手册。回答“每轮模型调用前如何估算上下文占用、何时压缩、以及旧历史如何折叠成结构化摘要”。
18. [chat-session-persistence.md](./chat-session-persistence.md)
    聊天会话持久化手册。回答“聊天 state 如何拆分到 localStorage 和 session workspace 文件”。
19. [self-iteration-workbench.md](./self-iteration-workbench.md)
    自我迭代工作台说明。回答“开发模式自我闭环、主机/分身、隔离 worktree、重启恢复和分身对话如何工作”。

## 文档职责

### `rules.md`

- 只放所有层共用的硬性约束
- 内容要短、明确、可执行
- 不展开讲架构设计过程

### `service-rules.md`

- 只放服务层、主进程、preload、IPC、shared 边界相关硬规则
- 负责 `main` 侧运行时、注入、工具链、存储、IPC 边界约束
- 不重复写纯前端样式规范

### `renderer-rules.md`

- 只放渲染层硬规则
- 负责组件、样式、hooks、渲染层边界和页面拆分约束
- 不重复写主进程装配和存储规则

### `engineering.md`

- 只放工程组织与架构规则
- 负责分层、目录职责、命名语义、模块拆分、依赖注入、组合入口
- 不重复写前端样式细则和 Git 提交模板

### `product.md`

- 只放 AI Agent OS Kernel 的定位、范围、优先级、阶段目标
- 不定义代码目录结构
- 不定义实现细节

### `kernel-evolution-plan.md`

- 只放 kernel 化路线、阶段目标和非目标
- 明确桌面应用是当前第一验证产品
- 说明 Runtime Core、Capability Layer、State Layer、Product API Layer 的演进顺序
- 不记录某个具体上层产品的 UI、运营、增长或主动体验闭环

### `architecture-map.md`

- 只记录当前代码真实主路径和接管阅读顺序
- 说明启动装配、chat execution、agent loop、team-agent、tool registry、workspace edit 如何串起来
- 不替代硬规则文档，也不承诺未来路线

### `logging.md`

- 只记录日志系统的用法和扩展方式
- 说明全局 `Log`、transport、文件日志和上下文约定
- 不重复写通用工程分层

### `coding-agent-v1-baseline.md`

- 只记录当前 coding-agent 后端基线冻结点
- 说明这次封版包含什么、不包含什么、运行模式是什么
- 作为历史基线参考，不再作为未来主演进路线

### `desktop-runtime.md`

- 只记录当前桌面验证产品和系统能力接入的专项说明
- 说明工作区根目录、系统能力、浏览器能力如何先支撑桌面产品，再作为 capability 接入内核
- 不再作为 VelarOS 的主演进路线；主路线见 [kernel-evolution-plan.md](./kernel-evolution-plan.md)

### `agent-role-execution.md`

- 只记录角色路由与 execution 生命周期架构
- 说明角色、工具边界、升级路线、模型偏好和执行状态机
- 作为后续多角色协作与并行执行的锚点

### `hooks.md`

- 只记录 renderer 侧 hook 选择顺序和现有 hook 清单
- 不写主进程规范

### `gotchas.md`

- 只记录已经踩过并确认过的坑
- 不写政策性规则
- 不写尚未发生的“可能问题”

### `webstorm-tailwind-process-storm.md`

- 只记录 WebStorm + Tailwind CSS 4 + CSS Modules + `@apply` 组合导致的进程风暴
- 说明短期止血命令、WebStorm 配置、排查命令和长期治理方向
- 不替代渲染层样式规范；样式规范仍见 [renderer-rules.md](./renderer-rules.md)

### `renderer-dev-productivity.md`

- 只记录渲染层开发调试提效相关的专项总结
- 面向管理者、负责人和评审场景，强调问题、方案、收益和前后对比
- 不替代具体规则文档和实现文档

### `tool-result-compaction.md`

- 只记录工具结果压缩算法
- 说明模型回放和 UI 展示两套阈值与调用点
- 不展开写完整聊天持久化流程

### `context-compaction.md`

- 只记录每轮模型调用前的上下文估算与历史压缩算法
- 说明触发阈值、recent turn 保留策略、结构化摘要与日志字段
- 不重复展开工具结果单条压缩和持久化文件格式

### `chat-session-persistence.md`

- 只记录聊天会话的持久化与恢复流程
- 说明 localStorage、session workspace payload、hydration 和模型回放链路
- 不重复展开压缩算法细节

### `self-iteration-workbench.md`

- 只记录自我迭代工作台当前版本的真实能力
- 说明一次闭环、监督闭环、主机/分身、隔离 worktree、后台分身和重启恢复
- 不把未来规划写成已完成能力

## 更新规则

- 新增通用硬性约束：更新 [rules.md](./rules.md)
- 新增服务层硬性约束：更新 [service-rules.md](./service-rules.md)
- 新增渲染层硬性约束：更新 [renderer-rules.md](./renderer-rules.md)
- 新增工程组织规则：更新 [engineering.md](./engineering.md)
- 产品方向变化：更新 [product.md](./product.md)
- 内核演进路线变化：更新 [kernel-evolution-plan.md](./kernel-evolution-plan.md)
- 当前行为链或接管阅读顺序变化：更新 [architecture-map.md](./architecture-map.md)
- 日志系统用法或约定变化：更新 [logging.md](./logging.md)
- 当前基线冻结或阶段封版：更新 [coding-agent-v1-baseline.md](./coding-agent-v1-baseline.md)
- 桌面运行时架构变化：更新 [desktop-runtime.md](./desktop-runtime.md)
- 角色路由或 execution 架构变化：更新 [agent-role-execution.md](./agent-role-execution.md)
- 前端可复用 hook 变化：更新 [hooks.md](./hooks.md)
- 遇到已解决的非直觉问题：更新 [gotchas.md](./gotchas.md)
- WebStorm Tailwind 进程风暴处理策略变化：更新 [webstorm-tailwind-process-storm.md](./webstorm-tailwind-process-storm.md)
- 需要对外总结渲染层提效成果：更新 [renderer-dev-productivity.md](./renderer-dev-productivity.md)
- 工具结果压缩策略变化：更新 [tool-result-compaction.md](./tool-result-compaction.md)
- 上下文估算或历史压缩策略变化：更新 [context-compaction.md](./context-compaction.md)
- 聊天会话持久化链路变化：更新 [chat-session-persistence.md](./chat-session-persistence.md)
- 自我迭代闭环、主机/分身、分身运行隔离或重启恢复变化：更新 [self-iteration-workbench.md](./self-iteration-workbench.md)
