# VelarOS Desktop Coding Agent V1 基线

> 基线日期：2026-04-18
> 基线范围：`velaros-desktop` 后端 `coding-agent` 基础能力
>
> 这是历史基线冻结文档，不再承担未来路线规划职责。新的主路线见 [kernel-evolution-plan.md](./kernel-evolution-plan.md)。

## 目标

这份基线文档冻结的是 `VelarOS Desktop` 第一版可用的后端 `coding-agent` 底座。

这一版的目标还不是完整的 AI OS，而是先把一条稳定的主链搭起来：

`Agent -> Tools -> Workspace -> Memory`

让 agent 至少具备这些能力：

- 理解本地代码工作区
- 通过受控工具读写和修改代码
- 感知 Git 状态、项目结构和验证脚本
- 执行验证命令
- 沉淀经过验证的编码经验
- 在后续任务开始前召回项目级和任务级记忆

## 本次基线包含什么

### 1. Agent Runtime

当前 agent 运行时已经具备：

- 基于 ReAct 的主循环，入口在 [AgentRunner.ts](/Users/mac/vela/src/main/agent/AgentRunner.ts)
- `stream/query` 两种 turn 执行路径，核心在 [AgentTurnHelper.ts](/Users/mac/vela/src/main/agent/utils/AgentTurnHelper.ts)
- 长会话下的工具结果裁剪与上下文压缩
- 历史清洗、上下文占用估算和自动 compact

这意味着它已经不是“调用几个工具的聊天壳子”，而是一套可以持续运行的本地 agent runtime。

### 2. Coding Workspace Tools

这一版 agent 已经能直接在工作区里完成一整套编码动作：

- 列文件、找文件、读单文件、批量读文件
- 全文搜索
- 查 symbol、export、reference、import、importer
- 分析改动影响面
- 写文件、替换、patch、移动、删除
- 查看 Git status 和 diff
- 执行命令
- 读取项目脚本并生成验证建议
- 直接执行验证计划

核心模块：

- [domain/workspace](/Users/mac/vela/src/main/domain/workspace)
- [storage/workspace](/Users/mac/vela/src/main/storage/workspace)
- [CodingTools.ts](/Users/mac/vela/src/main/tools/collections/CodingTools.ts)

### 3. Memory System

后端已经具备本地分层记忆系统：

- SQLite：结构化记忆、FTS 文本检索、元数据
- LanceDB：向量索引与语义召回
- 混合召回：覆盖 `SESSION`、`TASK`、`PROJECT` 三层记忆

当前记忆链路是：

- 一次通过验证的 coding session 会沉淀成 `SESSION`
- 同类任务会聚合成 `TASK`
- 项目级编码习惯会聚合成 `PROJECT`
- 后续 agent 开始工作前会先召回这些记忆

核心模块：

- [domain/memory](/Users/mac/vela/src/main/domain/memory)
- [storage/memory](/Users/mac/vela/src/main/storage/memory)
- [MemoryService.ts](/Users/mac/vela/src/main/services/memory/MemoryService.ts)

### 4. Strategy 与 Recovery 护栏

这版不是裸 ReAct，它已经带有轻量策略前置和恢复机制：

- coding memory 会在主循环开始前先注入上下文
- 会根据任务、路径、symbol、结构信号生成初始 coding strategy
- 会生成执行护栏，推动 agent 先做真实 workspace inspection
- 改完代码后会提醒继续看 diff 和跑验证
- 验证失败后会提醒继续检查、修复并重跑验证
- 连续空转时会触发 stalled reminder，避免静默提前结束

核心模块：

- [CodingSessionTracker.ts](/Users/mac/vela/src/main/agent/CodingSessionTracker.ts)
- [AgentMemoryHelper.ts](/Users/mac/vela/src/main/agent/utils/AgentMemoryHelper.ts)
- [ContextBuilderHelper.ts](/Users/mac/vela/src/main/agent/utils/ContextBuilderHelper.ts)

### 5. 工程化底座

这一版同时冻结了第一套正式工程规则，并已经在代码里落地：

- `src/main/**` 下非 `index.*` 文件统一使用 `PascalCase`
- 主进程核心模块优先使用 `class`
- 默认使用构造注入，不依赖隐式单例和惰性 `getXxx()` 工厂
- `bootstrap / services / domain / storage / tools` 职责分层明确
- `bootstrap` 是主进程对象图的唯一组合入口
- migration 和架构边界检查已接入
- 前后端共用一套 logger
- 工具链和主进程代码风格开始统一收敛

这一阶段的关键组合入口：

- [MainProcessComposition.ts](/Users/mac/vela/src/main/bootstrap/MainProcessComposition.ts)
- [MainProcessServices.ts](/Users/mac/vela/src/main/bootstrap/MainProcessServices.ts)

参考文档：

- [rules.md](/Users/mac/vela/docs/rules.md)
- [service-rules.md](/Users/mac/vela/docs/service-rules.md)
- [renderer-rules.md](/Users/mac/vela/docs/renderer-rules.md)
- [engineering.md](/Users/mac/vela/docs/engineering.md)
- [logging.md](/Users/mac/vela/docs/logging.md)

## 当前运行模式

当前执行流程可以概括为：

1. 从 workspace、Git、任务文本、结构信息和 memory 收集 coding signals
2. 构建包含 recalled context、strategy 和 execution guardrail 的 system prompt
3. 进入 ReAct 工具循环
4. 通过工具完成 inspect、edit、diff、verify
5. 当 agent 空转、跳过 inspection 或验证失败时，进入提醒与恢复链路
6. 将成功的编码经验继续写回 memory

更准确地说，当前这套模式是：

- `memory-informed ReAct`
- 加上 `strategy priming`
- 再加上 `rule-based recovery`

它还不是完整的 `planner-executor-critic` 多阶段架构。

## 当前项目状态补充

在基线冻结之后，主干又做了一轮必要的工程化收口，这些更新已经纳入当前基线文档：

- 主进程对象图进一步收口到 `bootstrap`
- `ToolRegistry`、数据库、memory/workspace 基础设施的全局味道显著减少
- `CodingTools` 的结果裁剪样板进一步统一
- workspace 项目信息识别支持了 `packageManager` 字段和 `bun`
- 项目元数据里明确了当前使用的包管理器声明
- 一批同大版本内的低风险依赖已经升级到较新的稳定版本

这些变化没有改变基线边界，但提升了当前基线的可维护性和一致性。

## 验证状态

当前基线已经通过：

- `npm run check`
- `npm run build`

## 明确不在本次基线范围内

这几项仍然不属于 `v1` 基线完成范围：

- 面向 URL 的完整浏览器 / 页面 runtime
- 超出 coding + memory 底座之外的通用桌面 OS 编排
- 正式的 planner-executor-critic 多阶段架构
- 大规模 automation orchestration
- 与最终 AI OS 方向完全对齐的全量产品和 UI 改造

## 下一阶段

`v1` 基线到这里已经是一个完整停点，后续不再按“继续扩展 coding-agent 产品功能”的方式扩大基线定义。

历史上曾建议优先级：

1. 浏览器 / 页面 runtime，支持用户给 URL 后由 agent 操作页面
2. 在当前 ReAct 之上补更强的 planner / orchestration 层
3. 提升长任务场景下的 observability 和 diagnostics
4. 在 memory 和 workspace runtime 之上继续做 automation 与主动执行

这些方向现在需要重新归入 VelarOS Kernel 路线：

- 浏览器 / 页面 runtime 属于 `Capability Layer`
- planner / orchestration 属于 `Runtime Core`
- observability 和 diagnostics 属于 `State Layer` 与 `Observability`
- automation 与主动执行属于上层 product shell 或 plan graph 模板，不直接进入 kernel core

## 基线说明

这份文档标记的是这样一个时间点：

`VelarOS` 第一次拥有了一套连贯的后端 coding-agent 基础设施，而不再只是 agent、memory、tools 各自分散的实验集合。
