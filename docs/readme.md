# VelarOS Desktop 文档中心

> 本页只索引当前仍承担职责的文档。当前事实按“代码与机械门 → owner 文档 → 方向文档”的顺序裁决；
> 历史设计、审计、计划和迁移记录统一进入 [archive/readme.md](./archive/readme.md)。

## 先读这六份

| 顺序 | 文档 | 用途 |
| --- | --- | --- |
| 1 | [product.md](./product.md) | 产品定位、用户与对外边界 |
| 2 | [architecture-map.md](./architecture-map.md) | 当前启动、执行、工具、Workspace 与 Mod 的真实路径 |
| 3 | [modules/readme.md](./modules/readme.md) | 按代码 owner 找入口、依赖和验证方式 |
| 4 | [kernel-contract.md](./kernel-contract.md) | Kernel、Platform、Desktop 与产品能力的最终边界 |
| 5 | [code-standard.md](./code-standard.md) | 写代码前的统一判据与机械门 |
| 6 | [rules.md](./rules.md) | 仓库硬规则速查 |

## 架构与扩展契约

| 文档 | 当前职责 |
| --- | --- |
| [engineering.md](./engineering.md) | 目录、依赖与代码归属 |
| [ecosystem-repo-topology.md](./ecosystem-repo-topology.md) | Desktop、Platform、Workbench 等仓库边界 |
| [package-extraction-map.md](./package-extraction-map.md) | 通用能力进入 Platform 的归属与 intake 门 |
| [design-principles.md](./design-principles.md) | 新增机制前的收敛判据 |
| [kernel-evolution-plan.md](./kernel-evolution-plan.md) | Kernel 长期演进方向，不覆盖当前契约 |
| [mod-architecture-blueprint.md](./mod-architecture-blueprint.md) | Mod manifest、权限、加载、注册点与安全边界 |
| [mod-integration-guide.md](./mod-integration-guide.md) | 当前有哪些 Mod 接口、内外部怎样接入、能力到什么程度 |
| [desktop-agent-mod-wiring.md](./desktop-agent-mod-wiring.md) | Desktop Host 如何装配 Mod |
| [mod-registry-settings-organization.md](./mod-registry-settings-organization.md) | Mods 管理页、设置贡献与内部模块可见性 |
| [agent-engines-blueprint.md](./agent-engines-blueprint.md) | 外部 Agent 引擎的 driver 契约与装配方式 |
| [workbench-product-architecture.md](./workbench-product-architecture.md) | 独立 Workbench 与 Desktop 的产品边界 |

## Agent、上下文与状态

| 文档 | 当前职责 |
| --- | --- |
| [agent-role-execution.md](./agent-role-execution.md) | 主 Agent 与子 Agent 的身份和执行链 |
| [agent-execution-hardening.md](./agent-execution-hardening.md) | Agent 链路、工具和提示词的宽容性铁律 |
| [agent-lab.md](./agent-lab.md) | Agent 行为审计与验证入口 |
| [prompt-architecture.md](./prompt-architecture.md) | 系统提示词组成与 owner |
| [run-profiles.md](./run-profiles.md) | 运行预算和执行策略 |
| [workflow-orchestration.md](./workflow-orchestration.md) | 声明式多 Agent Workflow |
| [kernel-observability.md](./kernel-observability.md) | 执行 span、时间线与可观测性 |
| [context-management-architecture.md](./context-management-architecture.md) | 上下文治理全景 |
| [context-governance-v2-design.md](./context-governance-v2-design.md) | 驻留账本与唯一治理器 |
| [context-compaction.md](./context-compaction.md) | 长历史压缩与保护区 |
| [tool-result-compaction.md](./tool-result-compaction.md) | 工具结果折叠与召回 |
| [tool-result-truncation-root-cure.md](./tool-result-truncation-root-cure.md) | 工具结果保全与续读契约 |
| [memory-product.md](./memory-product.md) | Memory 产品与记忆后端边界 |
| [chat-session-persistence.md](./chat-session-persistence.md) | 会话写入、恢复和生命周期 |
| [chat-rewind.md](./chat-rewind.md) | 会话回溯与文件保真度 |
| [storage-schema.md](./storage-schema.md) | 盘上数据形状和版本化迁移 |
| [workspace-collaboration-coordinator.md](./workspace-collaboration-coordinator.md) | 工作区并发、presence 与写租约 |

## 产品面与能力接入

| 文档 | 当前职责 |
| --- | --- |
| [spaces-composable-dispatch.md](./spaces-composable-dispatch.md) | 空间分派与唯一判定源 |
| [mcp-integration-config.md](./mcp-integration-config.md) | MCP 配置和运行边界 |
| [model-assignment-config.md](./model-assignment-config.md) | 模型任务分配 |
| [provider-scripts.md](./provider-scripts.md) | Provider 脚本接入 |
| [web-agent-bridge.md](./web-agent-bridge.md) | 网页与 Agent 的桥接边界 |
| [headless-driving.md](./headless-driving.md) | Headless 驱动入口 |
| [ai-guide-control-plane.md](./ai-guide-control-plane.md) | 产品引导控制面 |
| [onboarding-tour.md](./onboarding-tour.md) | 首次使用引导 |
| [brand.md](./brand.md) | 品牌、文案与视觉口径 |
| [history.md](./history.md) | 产品与技术发展史入口 |

## 工程规范与前端

| 文档 | 当前职责 |
| --- | --- |
| [js-ts-code-style.md](./js-ts-code-style.md) | TypeScript 表达、缺席值与错误处理 |
| [service-rules.md](./service-rules.md) | main、preload、IPC 与 service 边界 |
| [renderer-rules.md](./renderer-rules.md) | Renderer 组件、hooks 与状态边界 |
| [frontend-development.md](./frontend-development.md) | 前端开发入口 |
| [hooks.md](./hooks.md) | Renderer hooks 选型 |
| [frontend/css-standard.md](./frontend/css-standard.md) | CSS、token 与布局规范 |
| [frontend/chat-stream-serial-rendering.md](./frontend/chat-stream-serial-rendering.md) | 聊天流式串行渲染 |
| [frontend/html-artifact-streaming.md](./frontend/html-artifact-streaming.md) | HTML 制品流式渲染 |
| [frontend/renderer-stale-chunk-selfheal.md](./frontend/renderer-stale-chunk-selfheal.md) | Renderer 旧 chunk 自愈 |
| [ui-velar-surfaces.md](./ui-velar-surfaces.md) | 业务表面组件规范 |
| [ui-color-seeds.md](./ui-color-seeds.md) | 主题色种子与语义令牌 |
| [modules/readme.md](./modules/readme.md) | 所有 `docs/modules/*.md` 的唯一索引 |

## 构建、发布与排障

| 文档 | 当前职责 |
| --- | --- |
| [package-scripts.md](./package-scripts.md) | 根脚本与检查命令 |
| [packaging.md](./packaging.md) | 桌面打包、签名和公证 |
| [release-candidates.md](./release-candidates.md) | 候选产物身份与续传纪律 |
| [dev-startup-performance.md](./dev-startup-performance.md) | 开发启动性能 |
| [logging.md](./logging.md) | 日志入口与字段 |
| [gotchas.md](./gotchas.md) | 仍有防回归价值的故障经验 |
| [webstorm-tailwind-process-storm.md](./webstorm-tailwind-process-storm.md) | WebStorm/Tailwind 进程风暴排查 |
| [harness/readme.md](./harness/readme.md) | AI 接手任务的定位、约束、执行、同步流程 |

## 常用阅读路径

- 改运行链路：`architecture-map` → `modules/readme` → 对应模块文档 → `code-standard`。
- 加 Mod 或注册点：`mod-integration-guide` → `kernel-contract` → `mod-architecture-blueprint` →
  `desktop-agent-mod-wiring`。
- 改 Agent：`agent-execution-hardening` → `modules/agent-runtime` → `modules/tools` → `agent-lab`。
- 改 Renderer：`frontend-development` → `renderer-rules` → `frontend/css-standard` → `modules/renderer`。
- 处理故障：`gotchas` → `logging` → 对应 owner 文档和最窄验证入口。

## 文档生命周期

- 活跃文档必须描述当前代码或已确认契约，改代码时同步更新。
- 一次性计划、日期化审计、被替代设计和迁移记录进入 [archive](./archive/readme.md)，不参与当前架构裁决。
- 新文档必须有唯一 owner，并在本页或子目录索引中登记；能更新现有文档时不新建第二份真相。
