# VelarOS 文档中心

> 本目录是 VelarOS、VelarOS Kernel 与首款产品 VelarOS Desktop 的长期知识库。文档按“产品与
> 生态事实、当前架构、工程规范、运行维护、历史档案”分层；历史计划不能冒充当前实现。

## 第一次阅读

1. [product.md](./product.md)：产品是什么、服务谁、哪些能力可以对外表达。
2. [architecture-map.md](./architecture-map.md)：当前真实运行路径和代码 owner。
3. [modules/readme.md](./modules/readme.md)：按模块找到入口、职责和验证要求。
4. [rules.md](./rules.md)：全仓库硬规则。
5. [code-standard.md](./code-standard.md)：代码写法标准（判决 + 可机械化清单），写码/评审/扫码的共同尺子。
6. 按任务继续读对应专题文档。

## 1. 产品

| 文档                                                                         | 状态     | 用途                                                        |
| ---------------------------------------------------------------------------- | -------- | ----------------------------------------------------------- |
| [product.md](./product.md)                                                   | 现行     | VelarOS、Kernel、Desktop 与 AI 应用生态的产品层级和对外表达 |
| [brand.md](./brand.md)                                                       | 现行     | 个人 AI 操作系统品牌、语气、视觉与禁止降维的表达规则        |
| [free-model-website-checklist.md](./free-model-website-checklist.md)         | 执行清单 | 免费软件模式的官网文案改动清单（定价/下载/FAQ/付费插件口径） |
| [history.md](./history.md)                                                   | 历史总览 | 产品和技术如何演进到今天                                    |
| [design-principles.md](./design-principles.md)                               | 现行     | 新增机制前的减法与所有权原则                                |
| [memory-product.md](./memory-product.md)                                     | 产品接入 | 独立 Memory 仓、三包边界、权威规范入口、Desktop 宿主职责与**后端 mod 化定位**(memory-tree = 未来后端档) |
| [game-engine-phase1-blueprint.md](./game-engine-phase1-blueprint.md)         | 开工入口 | 第三产品 AI 游戏引擎第一阶段交接主文档：定位/13 条定案/包簇架构/game 空间接入机械清单/聊天定制通道/V0-V2 实施序/journey-game 验收 |

## 2. 技术与架构

| 文档                                                                               | 用途                                               |
| ---------------------------------------------------------------------------------- | -------------------------------------------------- |
| [kernel-contract.md](./kernel-contract.md)                                         | 内核宪章：边界唯一裁决依据（四环/冻结清单/§15 进程拓扑判决：库优先·唯一主干·四仓/§15.7 记忆后端 mod 化/§15.8 壳 UI 轴归产品壳） |
| [kernel-observability.md](./kernel-observability.md)                               | 执行 span 账本：可观测性收敛（旁账本/六裁决/阶段） |
| [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)                         | 生态仓库拓扑：四仓终局、迁移中间态去向表、发布纪律 |
| [mod-architecture-blueprint.md](./mod-architecture-blueprint.md)                   | 万物皆 mod 贡献点架构（蓝图 v6：单 mod 轴/分节 manifest；§3.5 设置页 mod 化；§九 记忆后端三档；**§十 壳 UI 贡献轴族**：三档渲染信任梯/dock·actions·sidePanels 三轴/可替换槽位） |
| [desktop-agent-mod-wiring.md](./desktop-agent-mod-wiring.md)                       | Desktop 侧 Agent mod 接线：宿主自述/投影落点/降级/`ui.settings` 与设置分区注册表/唯一安装器与市场入口/MCP 轴化判决 |
| [debt-census-2026-07.md](./debt-census-2026-07.md)                                 | 存量债务地图与数字看板（卫生波每批更新，只准降）   |
| [package-extraction-map.md](./package-extraction-map.md)                           | 包抽取地图：抽取即清扫的包清单/批次/intake 标准    |
| [architecture-map.md](./architecture-map.md)                                       | 启动、聊天执行、Agent、工具、Workspace 的主路径    |
| [engineering.md](./engineering.md)                                                 | 目录、package 和代码归属                           |
| [modules/readme.md](./modules/readme.md)                                           | 模块级文档总索引                                   |
| [agent-role-execution.md](./agent-role-execution.md)                               | 角色、执行和派发边界                               |
| [agent-surface-profiles.md](./agent-surface-profiles.md)                           | Chat、Workbench、Browser 等专用场景的隔离          |
| [spaces-composable-dispatch.md](./spaces-composable-dispatch.md)                   | 空间可组装：分派点查表化与空间判定单源（会师记录） |
| [game-scene-manifest-v0.md](./game-scene-manifest-v0.md)                           | 游戏能力域：场景清单格式 v0 草案（LLM diff 友好/渲染器无关边界/补丁继承/宽容解析/演进规则） |
| [game-tools-v0.md](./game-tools-v0.md)                                             | 游戏能力域：game_* 工具族 v0 草案（六件套/断言机制两方案/turn-context 三源/与 browser 族边界/journey-game 断言） |
| [workflow-orchestration.md](./workflow-orchestration.md)                           | 声明式 IR 多 Agent Workflow 编排与安全边界         |
| [agent-chain-upgrade.md](./agent-chain-upgrade.md)                                 | Agent 链路对齐升级：能力对标/形态债/9 裁决/分批 B0-B6 |
| [context-management-architecture.md](./context-management-architecture.md)         | 上下文治理架构                                     |
| [context-compaction.md](./context-compaction.md)                                   | 长历史压缩与保护区                                 |
| [tool-result-compaction.md](./tool-result-compaction.md)                           | 工具结果折叠和召回                                 |
| [tool-surface-profiles.md](./tool-surface-profiles.md)                             | 工具面按产品场景收敛                               |
| [prompt-architecture.md](./prompt-architecture.md)                                 | Prompt 组成和 owner                                |
| [chat-session-persistence.md](./chat-session-persistence.md)                       | 会话写入、恢复和生命周期                           |
| [storage-schema.md](./storage-schema.md)                                           | 正式存储基线与版本化迁移规则                       |
| [workbench-editor.md](./workbench-editor.md)                                       | Workbench 编辑器结构与行为                         |
| [hooks.md](./hooks.md)                                                             | renderer React hooks 选择手册（ahooks/项目专有）   |
| [ai-guide-control-plane.md](./ai-guide-control-plane.md)                           | AI 引导与应用控制面架构（hooks 升格正式能力）      |
| [onboarding-tour.md](./onboarding-tour.md)                                         | 新手引导系统（静态 tour + AI 动态气泡基元）        |
| [pet-butler.md](./pet-butler.md)                                                   | 桌宠管家：headless agent + 临时对话窗口 + 记忆沉淀 |
| [workspace-collaboration-coordinator.md](./workspace-collaboration-coordinator.md) | 工作区协作和租约                                   |
| [dev-environment-context-plan.md](./dev-environment-context-plan.md)               | 系统观测、项目发现与证据化推断的实施规划           |

Kernel 与 AI 应用生态主路线见 [kernel-evolution-plan.md](./kernel-evolution-plan.md)。它定义演进目标，
不能替代描述当前代码 owner 的架构地图。内核边界分歧以 [kernel-contract.md](./kernel-contract.md) 为准，
仓库拆分与并行工作流以 [ecosystem-repo-topology.md](./ecosystem-repo-topology.md) 为准。

> **2026-07-29 进程拓扑判决**：Kernel = **库优先、进程可选**（共享靠 `velaros serve` 部署模式，
> 不靠 daemon）；Agent 平台是**唯一主干**；扩展机制**收敛为单一 mod 轴**；仓库终局**四个**
> （Platform / apps / cloud / website，现存多仓是过渡态）；`@velaros-ai/core` **升格为 Kernel 库
> 本体**，领域语义逐出 core。裁决全文与被取代表述清单见
> [kernel-contract.md §15](./kernel-contract.md#15-进程拓扑判决2026-07-29)。本区块其余文档凡出现
> 「Kernel Service / daemon / 按领域分仓」字样，除非明确指 serve 部署模式，一律按 §15 重读。
>
> **同日三项配套判决（用同一根 mod 轴，零新机制）**：①**记忆后端 mod 化**——后端三档
> `memory-files`（bundled 默认恒装·权威层）/ `memory-vector`（市场可选·派生索引，卸载只删索引）/
> `memory-tree`（未来档）；向量库降位为可选派生索引，项目记忆随 git 住 `.velaros/memory/`
> （[§15.7](./kernel-contract.md#157-记忆后端-mod-化2026-07-29) + [蓝图 §九](./mod-architecture-blueprint.md#九记忆后端-mod2026-07-29-判决)）。
> ②**设置页 mod 化**——mod 经 `ui.settings` 声明式贡献设置、产品壳解析、装了才出现、停用不清值；
> 用户视图仍按功能领域组织（[蓝图 §3.5 修订](./mod-architecture-blueprint.md#35-设置页--mod-注册表v2-缓和用户心智)）。
> ③**聊天壳 UI 开放**——三根新壳轴 `ui.dock` / `ui.actions` / `ui.sidePanels` + **三档渲染信任梯**
> （T1 声明式卡片 DSL·任何信任级 / T2 沙箱 HTML·任何信任级 / T3 原生 React·仅 bundled-official
> 与 marketplace-signed）；「改内置组件」= **具名可替换槽位注册表，禁运行时 monkey-patch**
> （[蓝图 §十](./mod-architecture-blueprint.md#十壳-ui-贡献轴族2026-07-29-判决) +
> [§15.8](./kernel-contract.md#158-壳-ui-贡献轴族2026-07-29)）。
> 凡文档出现「LanceDB / 向量层是记忆底座」「记忆库本体 = 记忆树引擎」字样，一律按 §15.7 重读；
> 凡出现「壳级 UI 扩展一律 bundled-only」字样，按 §十 10.1/10.9 重读（该约束已由**轴级**降为**档级**）。

## 3. 工程规范

| 文档                                                                                     | 用途                                                             |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [code-standard.md](./code-standard.md)                                                   | **代码写法标准（总纲）**：三条不可协商 + TS/错误/函数/React/注释/门/提交八章判决，附录 A 可机械化清单（门扩展路线图）、附录 B 与既有文档的关系与冲突裁定 |
| [rules.md](./rules.md)                                                                   | 全仓库硬规则                                                     |
| [js-ts-code-style.md](./js-ts-code-style.md)                                             | JS/TS、缺席值和数据重组规则                                      |
| [service-rules.md](./service-rules.md)                                                   | main、preload、IPC、shared 边界                                  |
| [renderer-rules.md](./renderer-rules.md)                                                 | renderer 组件、hooks 与样式规则                                  |
| [frontend-development.md](./frontend-development.md)                                     | 前端开发速查                                                     |
| [frontend/css-standard.md](./frontend/css-standard.md)                                   | CSS 与布局标准                                                   |
| [frontend/chat-stream-serial-rendering.md](./frontend/chat-stream-serial-rendering.md)   | 聊天流式渲染串行铁律（单一起搏权威）                             |
| [frontend/renderer-stale-chunk-selfheal.md](./frontend/renderer-stale-chunk-selfheal.md) | 消息渲染失败根治：陈旧 chunk 机制与四层防御                      |
| [frontend/html-artifact-streaming.md](./frontend/html-artifact-streaming.md)             | HTML artifact 流式渲染：协议解析开关的权威来源（会话级 feature） |
| [tool-result-truncation-root-cure.md](./tool-result-truncation-root-cure.md)             | 工具结果截断根治：预算体系、数据保全与续读契约                   |
| [office-tools-hardening.md](./office-tools-hardening.md)                                 | Office 工具族首次验收：三个致命 bug 根治与依赖清单               |
| [ui-velar-surfaces.md](./ui-velar-surfaces.md)                                           | Velar 浅色业务表面约定                                           |
| [ui-color-seeds.md](./ui-color-seeds.md)                                                 | 双色种子色彩体系：两个可配置种子 + 派生语义令牌 + 预置与配置形状 |
| [harness/readme.md](./harness/readme.md)                                                 | AI 修改、验证与交接总协议                                        |
| [harness/documentation-sync.md](./harness/documentation-sync.md)                         | 代码变化应同步哪份文档                                           |
| [package-scripts.md](./package-scripts.md)                                               | 根命令与 package scripts                                         |
| [model-assignment-config.md](./model-assignment-config.md)                               | 模型分配 config 文件 schema（缺省=跟随主模型，改文件即生效）    |
| [mcp-integration-config.md](./mcp-integration-config.md)                                 | MCP 接入通道：外部工具服务器 config schema、适配器与审批           |

## 4. 问题、排障与踩坑

| 文档                                                                       | 用途                                                                       |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [gotchas.md](./gotchas.md)                                                 | 已复现、已解释、可防回归的工程坑                                           |
| [logging.md](./logging.md)                                                 | 日志位置、级别和排查入口                                                   |
| [webstorm-tailwind-process-storm.md](./webstorm-tailwind-process-storm.md) | WebStorm 进程风暴专项                                                      |
| [dev-startup-performance.md](./dev-startup-performance.md)                 | 开发启动性能与测量                                                         |
| [packaging.md](./packaging.md)                                             | 打包、签名、资源和分发                                                     |
| [account-device-seats.md](./account-device-seats.md)                       | 账号设备席位：登录上限、官网手动下线与安全中断（跨 Cloud/Desktop/Website） |
| [release-candidates.md](./release-candidates.md)                           | 当前私有 Release 候选链路                                                  |
| [headless-driving.md](./headless-driving.md)                               | Velar Hooks 无头驱动与常见失败                                             |

当前缺陷必须由可复现证据和 owner 文档承载；不要把一次性聊天结论直接写成“已知问题”。已经完成的审计、评审和实施计划进入历史档案。

## 5. 模块文档

[modules/readme.md](./modules/readme.md) 是当前模块 owner 的唯一总索引，覆盖：

- bootstrap、IPC、services、storage 与 shared contracts；
- Agent runtime、模型运行时、工具系统与 execution；
- Workspace、Memory / Knowledge、System 与 Browser runtime；
- Renderer、Workbench 和 team agent。

改动模块入口、职责、协议、状态或验证方式时，必须同步对应 `docs/modules/*.md`。

## 6. 历史档案

[archive/readme.md](./archive/readme.md) 记录逻辑归档范围、归档原因和现行替代文档。

为避免破坏旧提交、代码注释和外部交接中的稳定链接，第一轮整理采用“逻辑归档”：文件保留原路径，但不再出现在现行阅读路径中。以下目录默认按历史材料阅读：

- `docs/superpowers/plans/`
- `docs/superpowers/specs/`
- `docs/maintenance/`
- `docs/refactor/`

点状审计、旧基线和已完成方案也统一登记在归档索引中。

## 按任务阅读

### 改产品或官网

1. [product.md](./product.md)
2. [brand.md](./brand.md)
3. 目标页面和真实客户端界面

### 改主进程、IPC 或存储

1. [architecture-map.md](./architecture-map.md)
2. [service-rules.md](./service-rules.md)
3. [modules/readme.md](./modules/readme.md) 中对应模块

### 改 Agent、模型或工具

1. [modules/agent-runtime.md](./modules/agent-runtime.md)
2. [modules/model-runtime.md](./modules/model-runtime.md)
3. [modules/tools.md](./modules/tools.md)
4. [agent-role-execution.md](./agent-role-execution.md)

### 改 Renderer 或 Workbench

1. [frontend-development.md](./frontend-development.md)
2. [renderer-rules.md](./renderer-rules.md)
3. [modules/renderer.md](./modules/renderer.md) 或 [modules/workbench.md](./modules/workbench.md)
4. [workbench-editor.md](./workbench-editor.md)

### 处理故障

1. [gotchas.md](./gotchas.md)
2. [logging.md](./logging.md)
3. 对应模块文档和最窄验证入口

## 文档生命周期

- **现行**：描述当前真实产品、代码或流程；代码变化时必须同步。
- **专题规格**：已确认需求或设计，但不代表全部发布。
- **方向**：长期演进判断，不能覆盖当前事实。
- **历史**：一次性计划、审计、评审、迁移记录或已被替代的基线。
- **废弃**：确认无引用、无历史价值且无合规要求后才能删除。

新增文档前先判断能否更新现有 owner 文档。能合并就不要再建第二份真相。
