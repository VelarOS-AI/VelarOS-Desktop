# 历史档案索引

> 本目录定义“哪些文档只用于解释历史，不能作为当前实现依据”。

## 归档策略

第一轮整理采用逻辑归档，不批量移动旧文件：

- 保留原路径，避免破坏旧提交、代码注释、聊天交接和外部链接。
- 从 [../readme.md](../readme.md) 的现行阅读路径中移除。
- 在本索引记录归档原因和当前替代文档。
- 只有确认无引用、无决策价值、无合规要求的文件才物理删除。

## 目录级历史材料

| 路径 | 类型 | 说明 |
| --- | --- | --- |
| `docs/superpowers/plans/` | 实施计划 | 记录特定日期的落地步骤；完成后不代表当前 owner |
| `docs/superpowers/specs/` | 设计规格 | 记录设计时的候选方案和裁决 |
| `docs/maintenance/` | 维护记录 | 一次性维护任务、日期化修复和实施计划 |
| `docs/refactor/` | 重构计划 | 特定阶段的前后端重构目标与线程契约 |

## 点状归档

| 文档 | 归档原因 | 当前入口 |
| --- | --- | --- |
| [../coding-agent-v1-baseline.md](../coding-agent-v1-baseline.md) | V1 历史基线 | [../product.md](../product.md)、[../modules/agent-runtime.md](../modules/agent-runtime.md) |
| [../solo-coding-workflow-orchestrator-v3.md](../solo-coding-workflow-orchestrator-v3.md) | 旧阶段化编排规格 | [../agent-role-execution.md](../agent-role-execution.md) |
| [../chat-shell-refactor-plan.md](../chat-shell-refactor-plan.md) | 已完成阶段的 UI 重构计划 | [../modules/renderer.md](../modules/renderer.md) |
| [../context-attention-router-research-brief.md](../context-attention-router-research-brief.md) | 研究简报，不是产品契约 | [../context-management-architecture.md](../context-management-architecture.md) |
| [../desktop-runtime.md](../desktop-runtime.md) | 早期“桌面验证产品”边界已过时 | [../product.md](../product.md)、[../architecture-map.md](../architecture-map.md) |
| [../airjelly-openai-gateway.md](../airjelly-openai-gateway.md) | 特定旧接入说明，不属于当前产品入口 | [../modules/model-runtime.md](../modules/model-runtime.md) |
| [../workspace-kernel-desktop-refactor.md](../workspace-kernel-desktop-refactor.md) | 重构过程记录 | [../modules/domain-workspace.md](../modules/domain-workspace.md) |
| [../tool-layer-simplification-plan.md](../tool-layer-simplification-plan.md) | 已实施的工具层方案 | [../modules/tools.md](../modules/tools.md) |
| [../absorption-conformance-audit.md](../absorption-conformance-audit.md) | 点时审计 | [../architecture-map.md](../architecture-map.md) |
| [../agent-pipeline-review.md](../agent-pipeline-review.md) | 点时评审 | [../modules/agent-runtime.md](../modules/agent-runtime.md) |
| [../design-debt-audit.md](../design-debt-audit.md) | 点时设计债审计 | [../design-principles.md](../design-principles.md) |
| [../tool-layer-audit.md](../tool-layer-audit.md) | 点时工具审计 | [../modules/tools.md](../modules/tools.md) |
| [../memory-tree-review-prompt.md](../memory-tree-review-prompt.md) | 评审提示词 | [../memory-tree-product-architecture.md](../memory-tree-product-architecture.md) |
| [../memory-tree-third-round-review.md](../memory-tree-third-round-review.md) | 已处理的第三轮评审 | [../memory-tree-revision-notes.md](../memory-tree-revision-notes.md) |
| [../memory-tree-fifth-round-review.md](../memory-tree-fifth-round-review.md) | 已处理的第五轮评审 | [../memory-tree-revision-notes.md](../memory-tree-revision-notes.md) |

## 保留但不归档的历史型文档

以下文档虽然包含演进信息，仍承担现行职责：

- [../history.md](../history.md)：统一发展历史入口。
- [../gotchas.md](../gotchas.md)：历史坑只有仍有防回归价值时才保留。
- [../storage-schema.md](../storage-schema.md)：发布基线与正式迁移规则。
- [../memory-tree-revision-notes.md](../memory-tree-revision-notes.md)：记忆树候选架构的裁决链。
- [../kernel-evolution-plan.md](../kernel-evolution-plan.md)：明确标注为方向，不作为现状。

## 删除标准

同时满足以下条件才删除：

1. `rg` 确认代码、脚本和现行文档均无引用。
2. 内容不再解释任何仍存在的边界、迁移或安全决策。
3. 不属于发布、合规、审计或故障复盘证据。
4. 有更准确的现行文档承接信息。

删除前先在提交说明中写明替代文档，避免知识随文件一起消失。
