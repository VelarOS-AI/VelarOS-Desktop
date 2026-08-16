# VelarOS 文档中心

> 本目录是 VelarOS、VelarOS Kernel 与首款产品 VelarOS Desktop 的长期知识库。
> **本页是唯一可信入口**：每行给一句「什么时候该读它」。不在索引里的文档 = 没人找得到。
>
> **阅读纪律**：活文档必须与代码同步；已完成的迁移过程不留在活文档里。
> 架构事实以机械门和当前代码为准。
>
> **当前仓库事实**：
>
> 1. `@velaros-ai/*` 只由 `../VelarOS-Platform/packages/**` 提供，同域子职责用 subpath 组织。
> 2. Core 只保留纯共享 primitives；Kernel 以单包提供 contracts/runtime/client/serve。
> 3. **只有纯类型别名是 ambient 全局**（`Nullable` / `LooseOptional` / `Nullish` / `PlainObject`）；
>    运行时原语（`AppError` / `Log` / `guard` / `toNullable` / `isPresent`…）一律**具名 import**
>    自 `@velaros-ai/core`。`shared/extensions.ts` 与 `core/extensions` **已不存在**。

---

## 一、第一次阅读

| 顺序 | 文档                                         | 什么时候该读它                                                             |
| ---- | -------------------------------------------- | -------------------------------------------------------------------------- |
| 1    | [product.md](./product.md)                   | 想知道 VelarOS 是什么、服务谁、哪些能力可以对外表达时                      |
| 2    | [architecture-map.md](./architecture-map.md) | 想知道启动 / 聊天 / Agent / 工具 / Workspace 的真实运行路径与代码 owner 时 |
| 3    | [modules/readme.md](./modules/readme.md)     | 手上有个具体模块要改，需要先找到入口、职责与验证要求时                     |
| 4    | [code-standard.md](./code-standard.md)       | **动笔写第一行代码前**：三条不可协商 + 八章判决 + 附录 A 可机械化清单      |
| 5    | [rules.md](./rules.md)                       | 需要一页速查的全仓库硬规则（命名 / 提交 / AI 行为约束）时                  |
| 6    | [kernel-contract.md](./kernel-contract.md)   | 拿不准"这该进内核还是产品""这接口能不能动"时——**边界唯一裁决依据**         |

---

## 二、契约与判决（拿不准时以这些为准）

| 文档                                                                             | 什么时候该读它                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [kernel-contract.md](./kernel-contract.md)                                       | **内核宪章**。判决冲突的最终裁决面：四环分层 / §12 九条法（一包一义·组合式装配·门面收口）/ §11 处决清单 / **§15 进程拓扑判决**（库优先·Core/Kernel 分离·唯一主干·单一 mod 轴）/ §15.7 记忆后端 mod 化 / §15.8 壳 UI 轴 / §16 游戏能力域与 game 空间 / **§17 外部 agent 引擎**（executor 绑定·engine 空间·单 driver 铁律） |
| [mod-architecture-blueprint.md](./mod-architecture-blueprint.md)                 | 要加扩展点、加 mod 轴、动插件市场或设置页时。蓝图 v6：单 mod 轴 / 分节 manifest（`module`·`agent`·`ui` 各 owner 只读各节）/ §3.5 设置页 mod 化 / §八 进程拓扑修订 / §九 记忆后端三档 / §十 壳 UI 贡献轴族与三档渲染信任梯                                                                                                 |
| [agent-engines-blueprint.md](./agent-engines-blueprint.md)                       | 要接入/修改外部 agent 引擎（Claude Code / Codex，pi 留口）时：分层与文件地图 / 契约形状 / 引擎事实清单 / 执行链路与审批桥 / engine 空间 spine / 分批分工。判决在 kernel-contract §17，本文是实施蓝图                                                                                                                      |
| [mod-registry-settings-organization.md](./mod-registry-settings-organization.md) | 要动 Mods 管理页、设置页 tab/分区、mod 设置落点、内部模块可见性，或分不清「插件 vs Mod」时。§12 定义外置成熟开源插件与灵活 Mod 的产品边界；§14 记录 AirJelly 本地插件与网页桥内置 Mod 的落位。                                                                                                                            |
| [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)                       | **写任何跨包路径之前**：Platform 内部包身份、subpath 边界与发布纪律                                                                                                                                                                                                                                                       |
| [package-extraction-map.md](./package-extraction-map.md)                         | 新写的代码不知道该落哪个包时（归属判据 + intake 门）                                                                                                                                                                                                                                                                      |
| [kernel-evolution-plan.md](./kernel-evolution-plan.md)                           | 想看纵向长期路线（阶段目标的内容定义）时。**它是方向，不是现状**——与 kernel-contract 冲突按契约                                                                                                                                                                                                                           |
| [design-principles.md](./design-principles.md)                                   | 想新增一套机制 / 协调器 / 会话参数之前，先证明现有机制表达不了同一意图                                                                                                                                                                                                                                                    |
| [product.md](./product.md)                                                       | 对外表达、产品层级与 Desktop 真实边界                                                                                                                                                                                                                                                                                     |
| [brand.md](./brand.md)                                                           | 改官网、写对外文案、定语气与视觉时                                                                                                                                                                                                                                                                                        |
| [archive/readme.md](./archive/readme.md)                                         | 想知道某份旧文档为什么不再算数、以及它的现行替代是谁时                                                                                                                                                                                                                                                                    |

---

## 三、架构与模块（当前实现长什么样）

### 3.1 全景与归属

| 文档                                                   | 什么时候该读它                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------------- |
| [architecture-map.md](./architecture-map.md)           | 追一条请求从入口到落盘的完整路径、或确认某能力的 owner 时              |
| [engineering.md](./engineering.md)                     | 想知道目录 / package / 簇怎么分、代码该归谁时                          |
| [modules/readme.md](./modules/readme.md)               | **模块文档总索引**（改模块必须同步对应 `docs/modules/*.md`，有机械门） |
| [debt-census-2026-07.md](./debt-census-2026-07.md)     | 做卫生波、想知道存量债务在哪、数字看板只准降时                         |
| [component-harvest-map.md](./component-harvest-map.md) | 要把某个 renderer 组件抽进包、或判断它该不该抽时                       |

### 3.2 Agent 执行链路

| 文档                                                             | 什么时候该读它                                                                                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [agent-role-execution.md](./agent-role-execution.md)             | 动角色、执行边界或子 agent 派发时                                                                                         |
| [agent-execution-hardening.md](./agent-execution-hardening.md)   | **写新工具、动 agent 链路、或想合并"看起来重复"的代码之前**：八条宽容铁律 + 单源契约清单 + 否决判决存档 + 坑清单          |
| [prompt-architecture.md](./prompt-architecture.md)               | 要改系统提示词的组成、段优先级或 owner 时                                                                                 |
| [spaces-composable-dispatch.md](./spaces-composable-dispatch.md) | 加新空间、或发现空间判定有第二个脑子时（分派点查表化 + 判定单源）                                                         |
| [run-profiles.md](./run-profiles.md)                             | 要调 Run Profile（聊天页 `+` 菜单总开关）的预算与运行策略时                                                               |
| [workflow-orchestration.md](./workflow-orchestration.md)         | 要动声明式 IR 多 Agent Workflow 编排与其安全边界时                                                                        |
| [desktop-agent-mod-wiring.md](./desktop-agent-mod-wiring.md)     | **Desktop 侧怎么接 mod**：宿主自述 / 投影落点 / 降级 / `ui.settings` 设置分区注册表 / 唯一安装器与市场入口 / MCP 轴化判决 |
| [kernel-observability.md](./kernel-observability.md)             | 要加执行 span、时间线或旁账本时（可观测性收敛判决）                                                                       |

### 3.3 上下文治理

| 文档                                                                             | 什么时候该读它                                                                          |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [context-management-architecture.md](./context-management-architecture.md)       | 想理解上下文治理的整体架构与器官分工时                                                  |
| [context-governance-v2-design.md](./context-governance-v2-design.md)             | **v2 权威蓝图**：驻留账本 / epoch 批处理 / 三档器械 / 生死簿 / 实验臂——动治理链路先读它 |
| [context-governance-validation-plan.md](./context-governance-validation-plan.md) | 需要 v1 审计底账（v2 生死簿依据）与度量设计 M1-M6 时                                    |
| [context-compaction.md](./context-compaction.md)                                 | 处理长历史压缩、保护区与水位触发时                                                      |
| [tool-result-compaction.md](./tool-result-compaction.md)                         | 处理工具结果折叠与召回句柄时                                                            |
| [tool-result-truncation-root-cure.md](./tool-result-truncation-root-cure.md)     | 工具结果被截断/丢失时：预算体系、数据保全与续读契约                                     |

### 3.4 会话、存储与工作区

| 文档                                                                               | 什么时候该读它                                                           |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [chat-session-persistence.md](./chat-session-persistence.md)                       | 动会话写入、恢复或生命周期时                                             |
| [chat-rewind.md](./chat-rewind.md)                                                 | 动「回到这轮之前」时——保真度三档 / 文件能力档 / 非幂等回溯给模型留的说明 |
| [storage-schema.md](./storage-schema.md)                                           | 要改盘上数据形状时——**正式存储基线与版本化迁移规则**                     |
| [workspace-collaboration-coordinator.md](./workspace-collaboration-coordinator.md) | 处理工作区并发、presence 与写租约时                                      |

### 3.5 Workbench 与编辑器

| 文档                                                                           | 什么时候该读它                                                                                                                             |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [workbench-product-architecture.md](./workbench-product-architecture.md)       | 想确认 Workbench 与 Desktop 的产品边界（Workbench 住独立仓 `../VelarOS-Workbench`）时                                                      |
| [workbench-editor.md](./workbench-editor.md)                                   | 动工作台编辑器结构、交互或语法资源时                                                                                                       |
| [workbench-alignment-audit-2026-08.md](./workbench-alignment-audit-2026-08.md) | 要收 Workbench 与 Desktop/Platform 的对齐欠账时（2026-08 只读巡检快照：UI 体系 / 包依赖 / 产品口径 / 构建健康 / 重复实现五维，含处置排序） |

---

## 四、工程规范

### 4.1 写码尺子

| 文档                                                 | 什么时候该读它                                                                                                                                                                            |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [code-standard.md](./code-standard.md)               | **总纲**：三条不可协商 + TS/错误/函数/React/注释/门/提交八章判决；附录 A = 门扩展路线图，附录 B = 与既有文档的冲突裁定（缺席值分档 / `any` 不是禁令 / `!` 是 house style / 不设行数硬闸） |
| [rules.md](./rules.md)                               | 全仓库硬规则速查                                                                                                                                                                          |
| [js-ts-code-style.md](./js-ts-code-style.md)         | 写 TS 时的缺席值、数据重组与错误处理细则                                                                                                                                                  |
| [service-rules.md](./service-rules.md)               | 改 main / preload / IPC / shared 边界前                                                                                                                                                   |
| [renderer-rules.md](./renderer-rules.md)             | 改 renderer 组件、hooks 与样式前                                                                                                                                                          |
| [frontend-development.md](./frontend-development.md) | 前端命令与分层速查                                                                                                                                                                        |
| [hooks.md](./hooks.md)                               | 要挑一个 renderer hook（ahooks / 项目专有）时                                                                                                                                             |

### 4.2 前端专项

| 文档                                                                                     | 什么时候该读它                                                    |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [frontend/css-standard.md](./frontend/css-standard.md)                                   | 写样式、动 token 或布局时                                         |
| [frontend/chat-stream-serial-rendering.md](./frontend/chat-stream-serial-rendering.md)   | **动聊天流式渲染前必读**：单一起搏权威，禁再加揭示层              |
| [frontend/renderer-stale-chunk-selfheal.md](./frontend/renderer-stale-chunk-selfheal.md) | 消息渲染失败 / 白屏 / 懒加载 chunk 失效时：四层防御               |
| [frontend/html-artifact-streaming.md](./frontend/html-artifact-streaming.md)             | HTML 制品流式渲染出问题时：协议解析开关的权威来源是会话级 feature |
| [ui-velar-surfaces.md](./ui-velar-surfaces.md)                                           | 做设置页 / 业务弹窗 / 只读详情等浅色业务表面时                    |
| [ui-color-seeds.md](./ui-color-seeds.md)                                                 | 动主题色、双色种子或派生语义令牌时                                |

### 4.3 流程与工具链

| 文档                                                               | 什么时候该读它                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| [harness/readme.md](./harness/readme.md)                           | AI 接手任务的第一站：定位 → 约束 → 执行 → 同步四步协议                               |
| [harness/ai-change-protocol.md](./harness/ai-change-protocol.md)   | 上下文不足或中途接手，需要按边界速查表恢复上下文时                                   |
| [harness/documentation-sync.md](./harness/documentation-sync.md)   | 代码改完了，不确定要更新哪份文档时                                                   |
| [harness/module-doc-template.md](./harness/module-doc-template.md) | 新增长期模块，要写模块文档时                                                         |
| [package-scripts.md](./package-scripts.md)                         | 找命令：根命令表与 package scripts 登记规范                                          |
| [logging.md](./logging.md)                                         | 加日志、找日志文件、或要加 transport 时                                              |
| [packaging.md](./packaging.md)                                     | 打包、签名、资源与分发出问题时                                                       |
| [release-candidates.md](./release-candidates.md)                   | 走私有 Release 候选链路（主程序 + 资源插件两条产物线）时                             |
| [headless-driving.md](./headless-driving.md)                       | 要用 `velar-hooks` 从命令行驱动**正在运行的** app（发任务/批准/截图/压缩/转交）时    |
| [agent-lab.md](./agent-lab.md)                                     | 要审计真实 Agent 任务、记录用户结论、固化问题或显式复跑单案例时                      |
| [agent-lab-harness-v2.md](./agent-lab-harness-v2.md)               | 追溯已经退役的 `tools/agent-lab` v2 动机、踩坑与历史判决时；不再是运行手册           |
| [agent-lab-package-blueprint.md](./agent-lab-package-blueprint.md) | 追溯 Platform 独立包立项前的同行评审材料和否决理由时；最终契约以 Platform 包文档为准 |

### 4.4 排障与运维

| 文档                                                                       | 什么时候该读它                                           |
| -------------------------------------------------------------------------- | -------------------------------------------------------- |
| [gotchas.md](./gotchas.md)                                                 | 撞到反直觉的问题时——**已复现、已解释、可防回归**的工程坑 |
| [dev-startup-performance.md](./dev-startup-performance.md)                 | 开发启动变慢时                                           |
| [webstorm-tailwind-process-storm.md](./webstorm-tailwind-process-storm.md) | WebStorm 进程风暴 / CPU 打满时                           |

---

## 五、领域专题

### 5.1 记忆

| 文档                                     | 什么时候该读它                                                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [memory-product.md](./memory-product.md) | 动记忆链路前：Platform 侧包边界、冻结规范入口、**后端 mod 化三档**（files 权威层 / vector 可选派生索引 / tree 未来档）、Desktop 宿主职责 |

### 5.2 浏览器与设备能力

| 文档                                                                     | 什么时候该读它                                                                            |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| [modules/infrastructure-browser.md](./modules/infrastructure-browser.md) | 动浏览器运行时、engine 或工具时                                                           |
| [web-agent-bridge.md](./web-agent-bridge.md)                             | 接入官网模型 / 外部 web agent 桥时（provider-owned 单一形态）                             |
| [remote-capability-node.md](./remote-capability-node.md)                 | 要让本机 Agent 去操作另一台机器时（跨机能力节点：isolation 轴 / 配对认证 / Windows 欠账） |

### 5.3 模型与外部接入

| 文档                                                       | 什么时候该读它                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| [model-assignment-config.md](./model-assignment-config.md) | 要给某个辅助任务单独指模型时（缺省 = 跟随主模型，改文件即生效）          |
| [provider-scripts.md](./provider-scripts.md)               | 要在不改应用本体的前提下注入自定义模型 provider（`.velaros/dev.json`）时 |
| [mcp-integration-config.md](./mcp-integration-config.md)   | 接外部 MCP 工具服务器时：config schema、适配器与审批                     |

### 5.4 游戏能力域（第三产品）

| 文档                                                                                   | 什么时候该读它                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [game-engine-phase1-blueprint.md](./game-engine-phase1-blueprint.md)                   | **开工入口**：定位 / 13 条定案 / 包簇架构 / game 空间接入机械清单 / 聊天定制通道 / V0-V2 实施序                                                                                                                                           |
| [game-scene-manifest-v0.md](./game-scene-manifest-v0.md)                               | 定场景清单格式时：LLM diff 友好 / 渲染器无关边界 / 补丁继承 / 宽容解析                                                                                                                                                                    |
| [game-tools-v0.md](./game-tools-v0.md)                                                 | 定 `game:*` 工具族时：六件套 / 断言机制 / turn-context 三源 / 与 browser 族边界                                                                                                                                                           |
| [game-space-inspection-2026-08.md](./game-space-inspection-2026-08.md)                 | 要接 game 空间欠账时（2026-08 首次真机巡检 + agent 首跑：19 条分级问题、六件套覆盖表、两条 P0 的根因定位到行、处置排序）                                                                                                                  |
| [../skills-market/game-behavior-scripts.md](../skills-market/game-behavior-scripts.md) | **改玩法脚本运行时之前**：喂给模型的玩法脚本契约单源（`(context) => { update(delta) }` 单参契约、`context` 十个成员全表、坐标系与锚点、`input.actions` 声明格式与失效键、静默陷阱清单）。改了 `@velaros-ai/game` 的脚本装配面就要同步改它 |

### 5.5 产品体验

| 文档                                                       | 什么时候该读它                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------- |
| [ai-guide-control-plane.md](./ai-guide-control-plane.md)   | 要让 AI 操控应用、或做 AI 驱动引导时（hooks 升格正式能力层的架构单源） |
| [onboarding-tour.md](./onboarding-tour.md)                 | 动新手引导（静态 tour + AI 动态气泡基元）时                            |
| [pet-butler.md](./pet-butler.md)                           | 动桌宠管家「哈基米」（headless agent + 临时对话窗 + 记忆沉淀）时       |
| [pet-proactive-companion.md](./pet-proactive-companion.md) | 动桌宠主动陪伴（打扰判断 / 观察边界 / 主动行动）时                     |

---

## 六、历史档（**不要当作当前实现**）

[archive/readme.md](./archive/readme.md) 是历史档注册表：记录归档范围、归档原因、现行替代文档，以及
已物理删除文档的去向。

**默认按历史材料阅读的目录**（整目录归档，正文与路径均不修实）：

- `docs/superpowers/plans/` —— 特定日期的实施步骤，完成后不代表当前 owner；
- `docs/superpowers/specs/` —— 设计时的候选方案与裁决；
- `docs/maintenance/` —— 一次性维护任务与日期化修复；
- `docs/refactor/` —— 特定阶段的前后端重构目标与线程契约。

**点状归档文档**只保留仍有解释价值且不会误导现役合同的材料。旧 Workspace CLI、分阶段编辑、
反射调用、工具批处理与旧控制面设计已物理删除；需要考古时使用 Git 历史，不再让它们出现在
现役文档树。剩余归档项见注册表。

**保留但不归档的历史型文档**（仍承担现行职责）：

| 文档                                                   | 什么时候该读它                                     |
| ------------------------------------------------------ | -------------------------------------------------- |
| [history.md](./history.md)                             | 想知道产品和技术怎么演进到今天时——统一发展历史入口 |
| [gotchas.md](./gotchas.md)                             | 历史坑只有仍有防回归价值时才留在这里               |
| [storage-schema.md](./storage-schema.md)               | 发布基线与正式迁移规则                             |
| [memory-product.md](./memory-product.md)               | 记忆域裁决链入口                                   |
| [kernel-evolution-plan.md](./kernel-evolution-plan.md) | 明确标注为方向，不作为现状                         |

---

## 按任务阅读

### 改产品或官网

[product.md](./product.md) → [brand.md](./brand.md) → 目标页面和真实客户端界面

### 改主进程、IPC 或存储

[architecture-map.md](./architecture-map.md) → [service-rules.md](./service-rules.md) →
[modules/readme.md](./modules/readme.md) 中对应模块 → [storage-schema.md](./storage-schema.md)

### 改 Agent、模型或工具

[agent-execution-hardening.md](./agent-execution-hardening.md)（**先读铁律**）→
[modules/agent-runtime.md](./modules/agent-runtime.md) → [modules/tools.md](./modules/tools.md) →
[modules/model-runtime.md](./modules/model-runtime.md) → [agent-role-execution.md](./agent-role-execution.md)
→ 改完先审计已有真实任务；需要模型验证时只跑一个不同的新真实任务，问题固化后才显式复跑单案例

### 改 Renderer 或 Workbench

[frontend-development.md](./frontend-development.md) → [renderer-rules.md](./renderer-rules.md) →
[frontend/css-standard.md](./frontend/css-standard.md) →
[modules/renderer.md](./modules/renderer.md) 或 [modules/workbench.md](./modules/workbench.md)

### 加扩展点 / mod / 插件 / 设置项

[kernel-contract.md §15](./kernel-contract.md) → [mod-architecture-blueprint.md](./mod-architecture-blueprint.md)
→ [desktop-agent-mod-wiring.md](./desktop-agent-mod-wiring.md)

### 处理故障

[gotchas.md](./gotchas.md) → [logging.md](./logging.md) → 对应模块文档和最窄验证入口

---

## 文档生命周期

- **现行**：描述当前真实产品、代码或流程；代码变化时必须同步。
- **专题规格**：已确认需求或设计，但不代表全部发布。
- **方向**：长期演进判断，不能覆盖当前事实。
- **历史**：一次性计划、审计、评审、迁移记录或已被替代的基线——**正文不修实**。
- **废弃**：确认无引用、无历史价值且无合规要求后才能删除，删除须在 `archive/readme.md` 登记去向。

新增文档前先判断能否更新现有 owner 文档。**能合并就不要再建第二份真相**；确定要新建，
必须同时挂进本页索引。
