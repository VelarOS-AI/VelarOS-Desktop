# 历史档案索引

> 本目录保存设计史、点时审计、实施计划和已被替代的基线。它们只解释“当时为什么这样做”，
> 不参与当前架构裁决。当前事实以 [架构图](../architecture-map.md)、
> [模块索引](../modules/readme.md)、代码和机械门为准。

归档文档保留原文和当时的相对路径，因此 `docs/archive/**` 不参加活跃文档断链检查。不要为了让
历史材料看起来“正确”而把它改写成今天的目录结构。

## 目录归档

| 路径 | 内容 |
| --- | --- |
| [superpowers](./superpowers/) | 日期化设计规格和实施计划 |
| [maintenance](./maintenance/) | 一次性维护记录 |
| [refactor](./refactor/) | 已结束阶段的重构计划与线程契约 |

## 点状归档

| 分类 | 文档 | 当前替代 |
| --- | --- | --- |
| 基线 | [coding-agent-v1-baseline.md](./baselines/coding-agent-v1-baseline.md) | [agent-runtime](../modules/agent-runtime.md)、[product](../product.md) |
| 研究 | [context-attention-router-research-brief.md](./research/context-attention-router-research-brief.md) | [context-management-architecture](../context-management-architecture.md) |
| 评审 | [agent-pipeline-review.md](./reviews/agent-pipeline-review.md) | [agent-runtime](../modules/agent-runtime.md) |
| 旧设计 | [desktop-runtime.md](./designs/desktop-runtime.md) | [product](../product.md)、[architecture-map](../architecture-map.md) |
| 旧设计 | [ai-memory-template-spec.md](./designs/ai-memory-template-spec.md) | [memory-product](../memory-product.md) |
| 旧设计 | [agent-surface-profiles.md](./designs/agent-surface-profiles.md) | [agent-role-execution](../agent-role-execution.md) |
| 旧设计 | [agent-lab-harness-v2.md](./designs/agent-lab-harness-v2.md)、[agent-lab-package-blueprint.md](./designs/agent-lab-package-blueprint.md) | [agent-lab](../agent-lab.md) 与 Platform 包文档 |
| 旧设计 | [workbench-editor.md](./designs/workbench-editor.md) | [workbench-product-architecture](../workbench-product-architecture.md) 与独立 Workbench 仓 |
| 旧设计 | [remote-capability-node.md](./designs/remote-capability-node.md) | 尚无现行实现；重新立项时按 Kernel/Mod 契约设计 |
| 审计 | [debt-census-2026-07.md](./audits/debt-census-2026-07.md)、[component-harvest-map.md](./audits/component-harvest-map.md) | 当前机械门与 owner 文档 |
| 审计 | [workbench-alignment-audit-2026-08.md](./audits/workbench-alignment-audit-2026-08.md) | [workbench-product-architecture](../workbench-product-architecture.md) 与独立 Workbench 仓 |
| 计划 | [context-governance-validation-plan.md](./plans/context-governance-validation-plan.md) | [context-governance-v2-design](../context-governance-v2-design.md) |
| 计划 | [free-model-website-checklist.md](./plans/free-model-website-checklist.md) | 当前产品、市场与品牌 owner 文档 |
| 随笔 | [中文版](./essays/programs-as-institutions-in-ai-era.md)、[English](./essays/programs-as-institutions-in-ai-era.en.md) | 非工程契约 |

## 删除标准

只有同时满足以下条件才物理删除：现行代码和文档无引用；不再解释仍存在的安全或迁移决策；
不属于发布、合规、审计或故障证据；已有更准确的 owner 文档承接。Git 历史仍是最终考古入口。
