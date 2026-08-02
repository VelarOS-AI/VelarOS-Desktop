# 历史档案索引

> 本目录定义“哪些文档只用于解释历史，不能作为当前实现依据”。

## 归档策略

第一轮整理采用逻辑归档，不批量移动旧文件：

- 保留原路径，避免破坏旧提交、代码注释、聊天交接和外部链接。
- 从 [../readme.md](../readme.md) 的现行阅读路径中移除。
- 在本索引记录归档原因和当前替代文档。
- 只有确认无引用、无决策价值、无合规要求的文件才物理删除。

## 目录级历史材料

| 路径                      | 类型     | 说明                                           |
| ------------------------- | -------- | ---------------------------------------------- |
| `docs/superpowers/plans/` | 实施计划 | 记录特定日期的落地步骤；完成后不代表当前 owner |
| `docs/superpowers/specs/` | 设计规格 | 记录设计时的候选方案和裁决                     |
| `docs/maintenance/`       | 维护记录 | 一次性维护任务、日期化修复和实施计划           |
| `docs/refactor/`          | 重构计划 | 特定阶段的前后端重构目标与线程契约             |

## 点状归档

| 文档                                                                                           | 归档原因                                                                                                                                                                                                                                                                                                                | 当前入口                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [../coding-agent-v1-baseline.md](../coding-agent-v1-baseline.md)                               | V1 历史基线                                                                                                                                                                                                                                                                                                             | [../product.md](../product.md)、[../modules/agent-runtime.md](../modules/agent-runtime.md)                                                                                                                        |
| [../context-attention-router-research-brief.md](../context-attention-router-research-brief.md) | 研究简报，不是产品契约                                                                                                                                                                                                                                                                                                  | [../context-management-architecture.md](../context-management-architecture.md)                                                                                                                                    |
| [../desktop-runtime.md](../desktop-runtime.md)                                                 | 早期“桌面验证产品”边界已过时                                                                                                                                                                                                                                                                                            | [../product.md](../product.md)、[../architecture-map.md](../architecture-map.md)                                                                                                                                  |
| [../agent-pipeline-review.md](../agent-pipeline-review.md)                                     | 点时评审                                                                                                                                                                                                                                                                                                                | [../modules/agent-runtime.md](../modules/agent-runtime.md)                                                                                                                                                        |
| [../ai-memory-template-spec.md](../ai-memory-template-spec.md)                                 | 自述"待删除的历史字段规范"：`session/task/project/user` kind 已被 `fact/preference/feedback/reference/procedure` + 正交 scope 取代，正文保留只为解释旧代码、并留下"不得复活"的判决（QD，2026-07-30 补登记）                                                                                                             | [../memory-product.md](../memory-product.md)                                                                                                                                                                      |
| [../agent-surface-profiles.md](../agent-surface-profiles.md)                                   | 原始设计稿：八字段 profile 实际收成三字段、五个预置 surface 只活下来三个（`chat`/`browser-control`/`scheduled-task`）、`developerContext` 迁移已完成、Dev Console 整条能力已移除、Phase 4-6 未执行。设计意图与工具边界判据仍成立，逐条修实成本高于价值（QD 三段，2026-07-30）。顶部横幅列了「仍成立 vs 已取代」逐条对照 | `../VelarOS-Platform/packages/agent/src/agent/runner/AgentSurfaceProfile.ts` + `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts`（代码即权威）、[../agent-role-execution.md](../agent-role-execution.md) |
| Platform 仓 `memory-tree-review-prompt.md`                                                     | 评审提示词                                                                                                                                                                                                                                                                                                              | [../memory-product.md](../memory-product.md)                                                                                                                                                                      |
| Platform 仓 `memory-tree-third-round-review.md`                                                | 已处理的第三轮评审                                                                                                                                                                                                                                                                                                      | [../memory-product.md](../memory-product.md)                                                                                                                                                                      |
| Platform 仓 `memory-tree-fifth-round-review.md`                                                | 已处理的第五轮评审                                                                                                                                                                                                                                                                                                      | [../memory-product.md](../memory-product.md)                                                                                                                                                                      |

## 保留但不归档的历史型文档

以下文档虽然包含演进信息，仍承担现行职责：

- [../history.md](../history.md)：统一发展历史入口。
- [../gotchas.md](../gotchas.md)：历史坑只有仍有防回归价值时才保留。
- [../storage-schema.md](../storage-schema.md)：发布基线与正式迁移规则。
- [../memory-product.md](../memory-product.md)：独立 Memory 仓及记忆树裁决链入口。
- [../kernel-evolution-plan.md](../kernel-evolution-plan.md)：明确标注为方向，不作为现状。

## 删除标准

同时满足以下条件才删除：

1. `rg` 确认代码、脚本和现行文档均无引用。
2. 内容不再解释任何仍存在的边界、迁移或安全决策。
3. 不属于发布、合规、审计或故障复盘证据。
4. 有更准确的现行文档承接信息。

删除前先在提交说明中写明替代文档，避免知识随文件一起消失。

## 已物理删除

| 文档                              | 删除日期                    | 理由                                                                                                                                                                                                                     | 承接入口                                                                                                                                                                       |
| --------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `docs/harness/current-handoff.md` | 2026-07-30（QD 文档总清理） | 一次性架构快照，正文描述的「按领域拆七仓 + 私有 registry 版本化消费」形态已被 2026-07-29 四仓判决整体反转，零决策史价值（结论本身已作废，不是"当时这么定的"）；`docs/harness/readme.md` 的目录清单从未收录它，全仓零引用 | [../architecture-map.md](../architecture-map.md)、[../ecosystem-repo-topology.md](../ecosystem-repo-topology.md)、[../package-extraction-map.md](../package-extraction-map.md) |
| Workspace / 旧工具控制面设计稿（含 `workspace-kernel-desktop-refactor.md`、`tool-layer-{audit,simplification-plan}.md`、旧 workspace/inspect/batch/control-plane superpowers 计划与规格） | 2026-08-01（composable spaces clean break，`4eaa3e359`） | 依赖 `ws_*`、分阶段编辑、反射工具页、批处理或单体 Workspace 包，继续留在现役树会诱导复活已删除协议；Git 历史保留原文 | [../modules/domain-project.md](../modules/domain-project.md)、[../modules/domain-system.md](../modules/domain-system.md)、[../modules/tools.md](../modules/tools.md) |
| 已完成或被取代的点时设计（`agent-chain-upgrade.md`、`chat-shell-refactor-plan.md`、`design-debt-audit.md`、`dev-environment-context-plan.md`、`office-tools-hardening.md`、`tool-surface-profiles.md` 等） | 2026-08-01（`4eaa3e359`） | 有效不变量已并入长期 owner 文档，剩余正文与现行包形态差异过大；不以“归档”名义继续维护一套伪合同 | [../modules/agent-runtime.md](../modules/agent-runtime.md)、[../modules/tools.md](../modules/tools.md)、[../modules/domain-project.md](../modules/domain-project.md)、[../modules/domain-system.md](../modules/domain-system.md) |

## 阅读历史档的一条纪律

**历史档里的路径与包名不修实。** `docs/archive/**` 与四个目录级历史材料（superpowers/plans、
superpowers/specs、maintenance、refactor）里出现的 `../VelarOS-Kernel/...`、`@velaros-ai/agent-runtime`
一类写法是**当时的事实**，改掉等于伪造历史。读它们时按
[ecosystem-repo-topology.md §2 旧名对照表](../ecosystem-repo-topology.md) 换算即可。
