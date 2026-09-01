# Memory / Knowledge

> 包位置提醒：`@velaros-ai/memory`（含 `./knowledge`、`./adapter-kernel` subpath 分区）住
> **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/memory`）；下文 `packages/memory/**` 路径指该仓内结构，
> 本仓 `packages/` 下不含其源码。本文只描述 Desktop 宿主接入，产品愿景与冻结规范见
> [Memory 产品接入](../memory-product.md)。
>
> **后端与插件定位**：本文描述的记忆树链路属于**未来后端档 `memory-tree`**；
> 默认后端是 `memory-files`（bundled 恒装、权威层），语义向量索引由 `lancedb` 资源插件按需注入。
> 本文正文（Evidence / Dream / Recall / 存储表）**不因判决重写**——改的是后端住在哪、怎么装，
> 不是记忆树自身的模型。判决见 [kernel-contract §15.7](../kernel-contract.md#157-记忆后端-mod-化2026-07-29)
> 与 [mod 蓝图 §九](../mod-architecture-blueprint.md#九记忆后端-mod2026-07-29-判决)。

## 模块边界

- 记忆树内核：`packages/memory/src/memory-tree/**`
- 记忆工具：`packages/memory/src/tools/memory/**`
- Desktop Mod 接入：`src/mods/memory/main/**`
- Desktop 设置贡献：`src/mods/memory/renderer/**`
- LanceDB 插件运行时与设置贡献：`src/plugins/lancedb/**`
- 数据 schema：`packages/memory/src/memory-tree/schema/MemoryTreeSchema.ts`（由 v1 存储基线通过公开包导出引用）
- Knowledge：`packages/memory/src/knowledge/**` 与 `src/main/knowledge/**`
- Kernel 接线：`packages/memory/src/adapter-kernel/**`

记忆与 Knowledge 共用宿主数据库，但领域模型彼此独立。Knowledge 继续使用 `knowledgeEmbedding` 配置检索工作区文档、代码和配置；记忆第一版只使用 SQLite FTS 与树路径召回，不再依赖 embedding，也不再复用旧的扁平 `MemoryRecord`、memory vector store 或 curation pipeline。

## 当前记忆链路

```text
Chat / Execution / Workspace / Computer Use / memory tool
  -> Evidence（不可变来源）
  -> Dream 增量整理
  -> Concept / Episode / Claim / Relation
  -> Identity Epoch
  -> 版本化 Memory Tree 投影
  -> Claim + 树路径召回
```

### Evidence

- `Evidence` 是所有可追溯事实的根，保存来源、发生时间、信任等级、敏感等级和正文。
- 写入以 `source_type + source_id` 幂等，避免一次会话快照或工具事件被重复沉淀。
- `processed_at` 是 Dream 待处理队列的权威状态；frontier 只做运行账本，不会让恢复后的旧 Evidence 被跳过。
- 会话源删除、来源排除只改变 eligibility 并向上回算 Claim/Relation/Concept/Episode 支持度，不物理删除 Evidence。
- 第一版为本地明文存储；加密外置、云端备份和物理擦除暂缓实现。

### Dream

- Dream 从未处理 Evidence 队列增量读取，不反复全库重算。
- 整理结果包含概念、片段、声明、关系、AI 身份阶段和树版本。
- 每次成功提交都会推进 dream/tree frontier，并生成可追踪的 snapshot/diff。
- 提交前校验树的根/主干唯一性、父链和环；取消或失败会让整次意义层与树投影事务回滚。
- 启动会恢复中断 run；即时整理只跑小批次，剩余积压由空闲/前台/电源门控的专用调度器续跑，也可由后端手动触发。
- 同主题不同值保留为 `contradicts`；用户明确修订生成 `supersedes`，旧 Claim 进入 dormant，不再静默覆盖。
- 用户画像、兴趣与偏好保留在意义层作为身份演进的“营养”，不投影为默认可见大枝。
- 当前先实现确定性本地整理，后续模型增强必须复用同一领域写入接口。

### Recall 与忘记

- 普通召回返回 Claim、关联 Concept、证据摘要和当前树路径。
- 类别过滤映射到 Claim predicate，不再依赖旧 `MemoryKind`。
- “忘记”把 Claim 降为 dormant 并降低权重，不删除 Evidence。
- 空闲维护会依据时间、显著性和巩固强度缓慢衰减 activation；低权重 Claim 自动沉睡，Evidence 数量不变。
- 深层召回仍可通过原始 Evidence 找回低权重内容。
- 普通自动召回无结果时会无按钮升级为深层召回，并明确提示模型这是可能过时的模糊回忆。
- 任意历史树版本可由 diff 链重放；`tree_hash` 与 `event_hash` 可按版本校验。

## Desktop 接入

- `EvidenceBridge` 自动采集用户消息、会话快照、执行阶段、成功的 Workspace 工具与 Computer Use 操作，统一受 `system.memory` 的总开关和来源开关控制。
- Computer Use 只保留最小动作片段；截图、模型图像、工具结果和键入文本原文不会进入长期记忆。
- Workspace/Execution 同样只保存动作与阶段摘要，不复制文件正文、命令输出、模型内容或错误正文。
- 聊天会话源被删除后，已采集 Evidence 转为 `source_deleted` 并降低上层支持度；它仍保留为可追溯的低权重记忆。
- `TurnRecallCoordinator` 在新一轮执行前召回相关 Claim，并写入当前轮次上下文。
- 自动召回只进入模型 mid-run 上下文，不进入 renderer composer chip、聊天卡片或会话持久化数据。
- `memory:save` 写 Evidence，`memory:search` 返回树路径召回，`memory:get` 读取 Claim 与证据，`memory:archive` 执行自然忘记。
- `memory:*` / `knowledge:*` 工具、工具分类与两个内置 Skill 以
  `src/mods/memory/manifest.ts` + `bindings` 为唯一注册源；Host 不再静态拼一份 Memory
  工具清单。
- 前端不再拥有旧 Memory CRUD IPC、记忆页、文件夹记忆、记忆会话或聊天记忆卡片；只保留设置页读取诊断和手动触发 Dream 的治理 IPC，后续可视化必须基于新内核重新设计。

## 设置

- `system.memory` 是记忆运行配置的唯一事实来源；旧 `advancedRuntime.autoMemoryEnabled` 只在读取历史开发配置时迁移一次。
- Settings 提供独立“记忆”顶层 Tab，不在“系统”或“AI 模型”页维护第二份开关。
- 总开关控制新的自动 Evidence 采集；来源开关分别控制对话、Workspace、Computer Use 和执行阶段。
- “后台记忆生长”同时门控即时宿主整理与空闲调度；关闭后 Evidence 可继续积压，用户仍可通过“现在整理”手动提交 Dream。
- “电池供电时整理”只影响空闲 Dream；手动整理不受电源策略限制。
- “自动深层回忆”只控制普通自动召回无结果后的升级；用户或模型显式调用 `memory:search(deep=true)` 仍然有效。
- 设置页诊断展示真实本地 Evidence、Claim、待整理数量和树版本，不展示树形、成熟度或倒计时。

## 存储

测试版 v1 基线不创建已退役的 `memories`、`memory_chunks` 和 `memory_search_fts`，直接建立：

- `memory_evidence`
- `memory_concepts` / `memory_concept_aliases`
- `memory_episodes` / `memory_episode_concepts`
- `memory_claims` / `memory_claim_evidence` / `memory_claim_episodes`
- `memory_relations` / `memory_relation_evidence`
- `memory_identity_epochs`
- `memory_tree_nodes` / `memory_tree_snapshots` / `memory_tree_diffs`
- `memory_dream_runs`
- `memory_recall_fts`
- `memory_meta`

当前没有生产用户，因此不做旧数据兼容、双写或运行期回退。

## 入口文件

- `packages/memory/src/memory-tree/{Service,Repository,Dream,Recall}.ts`
- `packages/memory/src/memory-tree/schema/MemoryTreeSchema.ts`（记忆树 DDL 单源）
- `packages/memory/src/memory-tree/v2/{SystemRuntime,QueryFacade}.ts`
- `packages/memory/src/knowledge/Runtime.ts`
- `packages/memory/src/adapter-kernel/mount.ts`（三端口组装入口 `mountMemoryAdapter`）
- `packages/memory/src/adapter-kernel/{EvidenceBridge,DreamScheduler,TurnRecallCoordinator,Service}.ts`
- `src/mods/memory/main/HostIdleSignal.ts`（Electron 空闲信号端口实现，Memory Mod 的 Desktop adapter）
- `src/mods/memory/manifest.ts`（Memory / Knowledge 工具、分类与 Skill 声明/绑定单源）

## 验证锚点

- `bun run typecheck`
- `bun run --cwd ../VelarOS-Platform check`
- `node scripts/package-scripts/run.mjs check:migrations`
- `node scripts/package-scripts/run.mjs check:architecture`（`velaros/memory-product-boundary` 三棘轮）
