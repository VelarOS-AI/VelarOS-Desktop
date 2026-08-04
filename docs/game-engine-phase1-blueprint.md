# AI 游戏引擎第一阶段蓝图（第三产品交接主文档）

> 状态：**开工入口**。本文是「AI 游戏引擎」第三产品第一阶段的唯一交接文档，写给接手连续开发的
> 独立实例（它看不到起草会话），因此所有关键事实——含精确文件路径——都在本文里，不引用任何
> 会话或临时文件。
>
> 分工互引：场景清单 schema 细节见 [game-scene-manifest-v0.md](./game-scene-manifest-v0.md)；
> `game:*` 工具族逐工具契约见 [game-tools-v0.md](./game-tools-v0.md)。本文管**定位、定案、架构、
> 接入清单、实施序与验收**，那两份管**格式与工具契约**。
>
> 边界程序：`docs/kernel-contract.md` 开头明文「本文未覆盖的新判决须先并入本文再落地」。
> **两条前置判决已并入**：游戏能力域立包 = kernel-contract **§16.1**，game 空间 = **§16.2**
> （2026-07-30）；`ecosystem-repo-topology.md` §2 的能力 mod 列也已加 game 一行。
> 所以开工不再欠判决程序；反过来——**你推翻本文任何设计时，若动到那两节的归属/边界结论，
> 必须同步改回 kernel-contract**（那是唯一裁决面，本文只是方案）。

---

## 0. 开工引导

**干什么**：给 VelarOS 加第三产品——一个极简的 AI 游戏引擎。人只写一句话和做验收，AI 负责写代码、
跑游戏、截图自看、修 bug；引擎功能面刻意做窄，护城河是**闭环质量**（写→跑→看→修），不是引擎能
对标 Godot 多少个特性。

**从哪开始**：从 sibling 仓 `/Users/mac/WebstormProjects/VelarOS-Platform` 的
`packages/game/src/core` 开始——域模型与场景清单 schema 是全部下游的地基。游戏能力已经按
单发布包 `@velaros-ai/game` + `./core` / `./runtime` / `./tools` / `./composition` 四个 subpath
落地。Desktop 仓
（`/Users/mac/WebstormProjects/VelarOS-Desktop`）在 V0 阶段**零壳改动**，只做工具接线；壳形态
（第四空间 `game`）留到 V1。

**先跑什么对齐现实**：

```bash
# Desktop 仓全量门（架构守卫含簇所有权 + 脚本/迁移/sibling 源 + renderer-model
# + mod 链与壳贡献轴 + 设置注册表 + lint + typecheck；共 12 道 check + lint + typecheck）
cd /Users/mac/WebstormProjects/VelarOS-Desktop && bun run check

# Platform 仓全量门（build + typecheck + lint + test + check:gates，含四道 ui 门）
cd /Users/mac/WebstormProjects/VelarOS-Platform && bun run check

# 真机跑分练习场：只读 docs/agent-lab.md 与 dev/agent-lab/Catalog.ts 了解形态即可。
# **旅程不要自行起跑**——起 app、friction、game 套件均由用户侧发起（门禁须当场获批）。
```

check 基线先摸清再动手：`bun run check` 现在应当是绿的。`friction` 门是三大空间连续旅程
（`dev/agent-lab/Catalog.ts` 的 `DesktopSuites.friction` → `desktop-project-evolution` /
`desktop-system-day` / `desktop-browser-research`）——这些旅程的**运行**归用户侧掌握；
你的职责是把 `desktop-game-loop` **写出来**（V0-7）。

### 实现者能动性 mandate

本文是**方向参考，不是执行脚本**。实现者的一手判断高于本方案：

- 觉得某条设计别扭，就按自己的思路改，不要无脑执行；
- 发现方案与代码现实冲突，以**代码现实**为准，并把结论回写进本文（文档是活的）；
- 除**安全铁律**（权限门默认 deny、不绕签名门、不把凭据写进代码或 URL）外，本文任何判断都可以被
  推翻——包括架构、包切分、工具集、实施顺序；
- 唯一硬要求是：推翻时**在本文留下判决记录**（改哪条、为什么、新结论），下一个接手的实例读一份
  文档就够。

代码风格要求「像一个人写的」：不堆防御、不散落一次性函数、不为假设中的将来留空壳。

---

## 1. 定位与差异化

2025-2026 的 AI 游戏创作市场已经分成三层，而**我们要进的那一层几乎是空的**：消费级
prompt-to-game 是红海（Rosebud AI 拿了 $15M A 轮、Astrocade 2.0 打「多 agent 分工 + remix 裂变」、
Bitmagic/Upit/Websim 各有融资，但没有一家跑出破圈作品，产物是社交玩票不是工程资产）；专业引擎巨头
坚定走「AI 辅助人」并且已经付过学费（Unity 的独立付费 AI 助手 **Muse 已退役**，6.2 改成捆进订阅
的 Unity AI；Roblox 开源 Cube 3D、新创作者过半用过 AI，社区实测判词是「抬高了地板、没抬高天花板」
——AI 提产量不提上限，复杂架构照样靠人）；而「**真工程产物 + 开发全权委托 AI + 人只做 debug 观测与
验收**」这条带上，现役只有 Summer Engine 一家，它基于 Godot 4、靠 bridge 驱动真编辑器（建节点、写
GDScript、跑游戏、读运行时报错、自我修复），并且**绑死 Godot**——而 Godot 的 `--headless` 明文禁用
全部渲染代码、离屏渲染提案至今未落地，也就是说「后台静默跑游戏拍照给 AI 看」这条最关键的闭环边，
它是靠开着带显示的实例硬撑的。我们的差异化不在引擎功能面（那注定输），而在**闭环观测基建已经是
现成资产**：游戏跑在 web 运行时里，对 agent 而言「就是另一个页面」——截图、console/报错采集、
输入注入、DOM/状态查询、每回合上下文注入、agent-lab 真机跑分与 hooks 自驱，全部是 VelarOS 已经在
生产里跑的肌肉（`../VelarOS-Platform/packages/browser` 的 CDP 引擎四层 + `@velaros-ai/agent-lab`
连续旅程 + `apps/desktop/src/main/chat/turncontext/FanIn.ts` 的每回合上下文扇入），任何独立引擎
创业公司都没有这套东西，而任何引擎大厂都不会把产品做成「人退到验收位」。

---

## 2. 全部定案清单

以下 13 条是已拍板的定案，**权威、不得改动**。实现者能动性 mandate 作用于本文其余部分，不作用于
这一节。

1. **产品定位**：品牌第三产品 = AI 游戏引擎。类 Godot 但极简，开发全委托 AI，人只保留 debug 必要
   的可视化；右侧复用定制版聊天；复用组件库风格。护城河 = AI 闭环质量（写→跑→看→修），不是引擎
   功能面。
2. **第一阶段全线 web-only**：所有产品只押浏览器技术栈，先活下来，做大之后才考虑迁移。游戏全部压
   web 游戏，浏览器即引擎。
3. **运行时**：2D 首发 **Phaser 4**；3D 押注 **Babylon**（仅锁选型，不进第一阶段）。否决 Godot
   外挂与自研渲染；Godot 仅留作远期「毕业导出」方向。
4. **工程格式**：玩法逻辑 = **TS 代码**（吃 LLM 先验）；场景/资产 = **声明式清单**（Bevy BSN 思想：
   基底 + 补丁 + 继承、扁平分块、稳定的人类可读 slug id、**禁生成式数字引用**——Unity YAML 的
   GUID 间接层是反面教材）。schema 从 v0 起**渲染器无关**（同一声明层将来投影 Phaser / Babylon
   双后端）。ForgivingSchema 宽容铁律延续到场景 schema。
5. **形态**：第一阶段**不做独立宿主 app**；做 Desktop 第四空间 `game`（`binding='root'`），中央
   舞台 = webview 跑游戏 dev server，右侧复用 Desktop 现成富聊天（富聊天渲染面**包化**债务因此
   推迟）。能力域进 Platform 仓包簇（**包先行、壳后置**——将来拆独立宿主或换后端只动壳）。
6. **包簇**（按运行面拆职责子路径）：`@velaros-ai/game/core`（域模型 + 场景清单 schema +
   契约，零渲染依赖）/ `@velaros-ai/game/runtime`（Phaser 4 投影 + dev server 集成 + debug
   overlay）/ `@velaros-ai/game/tools`（`game:*` 工具族）/ `@velaros-ai/game/contracts`
   （renderer-safe 身份）/ `@velaros-ai/game/composition`（宿主能力装配）及其 `mod`、`turn-context` 子路径。
7. **工具族**：`game:*` v0 六件套 = `game:scene_edit` / `game:run` / `game:stop` /
   `game:screenshot` / `game:query_state` / `game:input`。验收断言机制（并进 `game:query_state`
   还是由调用方判定）原留实现者裁量；V0 已选定为**只保留结构化 query，由调用方/电池断言**，
   不增加 `game:assert`，也不把 assert 语义塞进 query。turn-context 三源：
   `game.runtime-errors` / `game.selection` / `game.scene-state`（V1）。
8. **debug 叠加层**做进 `game-runtime` 包：dev 模式自带 overlay（碰撞体 / 实体边界 / 日志 /
   点选实体上报 selection）。壳只是 webview。
9. **路线三段**：
   - **V0** = Platform 包簇 + 工具 + 在 system/project 会话中，以**游戏能力自有的隔离
     BrowserRuntime page session** 跑通闭环 + `journey-game` 旅程电池（Desktop 壳**零改动**；
     不借用 browser 空间的 site binding）；
   - **V1** = `game` 空间接入（descriptor 声明 + 四处真代码）+ webview 舞台 + turn-context 三源 +
     工具专属卡（ToolRenderRegistry）+ overlay；
   - **V2** = Cloud 托管发布（游戏 = URL 分享）+ 云资产生成插件 + 模板/remix 市场。
10. **不做清单**：不自研渲染 / 不自研物理；3D 不进第一阶段；无可视化脚本；无时间线动画编辑器；
    不追平 Godot 功能面；不兼容 Unity/Godot 工程；无 Steam / 原生导出。
11. **商业**：引擎 + 编辑器免费；收费 = Cloud 托管发布 / 云资产生成 / 模板市场（与既有 free-core
    模型一致）。
12. **命名未定**：候选 VelarForge / VelarPlay / Velar Arcade。文档一律用中性表述「游戏空间 /
    游戏能力域」，包名用 `game` 域中性名。
13. **实现者能动性 mandate**：方案是方向参考，实现者一手判断更高；觉得别扭就按自己思路改；除安全
    铁律外皆可推翻（见 §0）。

> **两处落地前核实的口径修正**（定案文字原样保留，这里只标注与代码现实的差）：
> ① 定案 9 的 V1「四处真代码」是拍板时的侦察口径，本文 §4.2 核实为**五处**——多出中央舞台挂载
> （`ChatWorkspaceStageChrome.tsx` 按项目根三元分派，不按空间分派）。
> ② 定案 6 的「browser 四包先例」在代码里是**单发布包 + 按职责的 subpath**；物理形态已追裁为
> **单包 `@velaros-ai/game` + 责任入口**（见 §3.1 与
> kernel-contract §16.1 裁决一，2026-07-30）。
> ③ 定案 9 原写“在 browser 空间跑 V0”。代码现实证明这会同时要求 browser 的 site binding 和
> project 的 root binding，一个会话无法诚实满足两种身份。V0 因此改为：工具类别在 system/project
> 可见，运行页面由 game 能力按 project session 派生独立 BrowserRuntime session；页面控制复用
> BrowserRuntime，但**不冒充 browser 空间当前站点**。这条宿主归属澄清已同步到
> kernel-contract §16.1。
> ④ 形态追裁（2026-07-30 用户裁决，kernel-contract **§16.3**）：**game 不作为 Desktop 默认存在，
> 以 mod 包交付**——第一阶段 bundled-official mod pack，默认不启用，市场/设置一键启用；工具
> 类别/常驻/角色/空间可见性/舞台/卡片全部以 mod 激活为唯一前提，停用回落零痕迹。V0 期工具
> 类别 defaultIn system/project 是开发态临时口径，**V1 mod 包化落地时收口到启用门**。

---

## 3. 架构

### 3.1 能力包：职责入口与依赖方向

```text
game-contracts ──────────┬──> renderer（只读身份/窄契约）
                         └──> game-core ───────┬──> game-runtime ──┐
                              （域模型/schema） │                    ├──> composition/mod ──> 宿主
                                               └──> game-tools ─────┤
                                                    turn-context ───┘
```

| 层                 | 职责                                                                                                                              | 允许依赖                                      | 硬禁                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `game-core`        | 场景清单 schema（v0，渲染器无关）、实体/组件域模型、项目布局约定、运行时↔工具的契约类型、ForgivingSchema 宽容原语拼装             | `@velaros-ai/core`、`zod`                     | 任何渲染器（Phaser/Babylon）、任何 DOM、任何 Electron                                                                                           |
| `game-runtime`     | 声明层→Phaser 4 的**投影**、dev server 集成（Vite HMR）、debug overlay（碰撞体/边界/日志/点选上报）、运行态查询与输入注入的执行侧 | `game-core`、`phaser`                         | 反向依赖 tools/composition；把域判断写进投影层                                                                                                  |
| `game-tools`       | `game:*` 六件套工具实体、参数 schema（宽容原语）、有界结构化结果                                                                  | `game-core`、`@velaros-ai/agent/tool-contract` | 直接 `import` Agent runtime 或 runtime 实现（只经 core 里的契约/端口拿运行时）；大结果复用 Kernel 通用 payload paging，不另造 game 私有句柄协议 |
| `game-composition` | 宿主装配：分别从 `mod` 与 `turn-context` 显式入口组装能力，不向渲染器汇总宿主实现                                                     | contracts/core/runtime/tools                   | 出现任何领域逻辑；通过根入口把宿主实现带进渲染器                                                                                                |

**依赖方向单向、禁反向**。「零渲染依赖」按 2026-07-30 的 V0-1 代码现实修正为：
`packages/game/src/core/**` 的**导入图**不许出现 `phaser` / `@babylonjs/*`，且 contracts/core/tools/
runtime/composition 只能按上表单向引用。原因是已裁定的单发布包物理上只有一份 `package.json`，
V0-3 加入 Phaser 后它必然被同一发布包的各职责分区共享；用 package 依赖表检查 core 会产生一道不可能满足的假门。
真实门已落在 Platform `scripts/capabilities/check-arch-boundaries.mjs`。

`game-core` 的 schema 必须**渲染器无关**（定案 4）：v0 只投影 Phaser，但 schema 里不许出现
`phaser` 概念名（`Sprite` 是通用概念可以留，`Phaser.GameObjects.Sprite` 这种不行），否则 3D 期
接 Babylon 时整层要重写。

> **事实校正 + 已裁定的裁量点**：定案 6 说「严格参照 browser 四包先例」并给了四个包名。核实后的
> browser 现实是——**一个 npm 包带分区 subpath**，不是四个 npm 包：
> `../VelarOS-Platform/packages/browser/package.json` 的 `name` = `@velaros-ai/browser`
> （核实时 version 0.2.6），`exports` 是 `./core` / `./core/contracts` / `./tools` /
> `./composition` / `./runtime`，源码分层在 `../VelarOS-Platform/packages/browser/src/` 的
> `core` / `runtime` / `tools` / `composition` 四个目录。
> 「参照 browser 先例」两种落法里，[kernel-contract.md](./kernel-contract.md) §16.1 裁决一已
> 追裁并随实现收敛：**取单包 `@velaros-ai/game` + 按运行面拆 subpath**；renderer-safe 身份
> 独立放在 `./contracts`，宿主装配、Mod 定义、回合上下文不再从一个聚合入口回导。
> 拆独立包的条件（某分区出现真实独立外部消费者）写在同节。

### 3.2 形态：Desktop 第四空间 + webview 舞台 + 现成富聊天

**终局 = 独立 game 应用（类 Workbench），第一阶段 = Desktop game 空间孵化**（2026-07-30 用户
裁决，kernel-contract §16.2 裁决一）；拆出条件 = 富会话渲染面包化完成。孵化期守**薄壳可拆铁律**
（同节三条机械判据）：Desktop 按职责 import `@velaros-ai/game/contracts` 或 `composition` 子路径，
renderer 只 import `contracts`；Desktop 侧游戏代码只许
端口适配/注册行/舞台 UI 三类，领域判断一律进包；拆出演练 = 新宿主给同三类端口+复制舞台组件，
Desktop 删 game 空间即净退场。壳形态复刻 browser 空间的既有结构：**中央舞台 + 右侧聊天**。

- **空间**：`game`，`binding='root'`（绑定游戏项目目录）。选 `'root'` 即免费继承项目空间骨架——
  工作区文件能力、goal mode、根目录同步、`project-root` 记忆域、目录选取建工作区。
- **中央舞台**：webview 加载本地游戏 dev server（Vite）。`game-runtime` 的 debug overlay 跑在
  webview 里面（定案 8），**壳只是容器**，不做可视化编辑。这是「包先行壳后置」的兑现点：将来舞台
  换成独立宿主窗口或云端页面，只换容器不动 runtime。
- **右侧聊天**：直接复用现成富聊天。会话渲染在 VelarOS 只有一套：`ChatConversationPane`
  （`../VelarOS-Platform/packages/ui/src/conversation/shell/ChatConversationPane.tsx`），主聊天页与
  浏览器侧边栏是**同一实例换 `variant`**（`apps/desktop/src/renderer/src/pages/ChatPage.tsx:175`
  按浏览器布局把 `chatPaneVariant` 切成 `'side'`）。game 空间照抄这条路，不新增第二套渲染面。

对照参考：独立 Workbench 产品（`../VelarOS-Workbench`）就是「聊天面没跟着包化」的前车之鉴——它
独立后聊天退化成 localStorage 极简版。定案 5 明确**推迟**富聊天包化，代价就是第一阶段必须待在
Desktop 里；这是有意识的取舍，不是遗漏。

### 3.3 观测闭环：工具族 + turn-context 三源 + journey 电池

闭环是产品本体，不是测试设施。三条边各有归口：

| 环节     | 机制                                                                                                                                              | 归口                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| **写**   | `game:scene_edit`（声明层）+ 既有 `project:edit` 一族（TS 玩法代码）                                                                              | `game-tools` + Desktop 现役工作区工具 |
| **跑**   | `game:run` / `game:stop`（起停 dev server 与游戏实例）                                                                                            | `game-runtime`                        |
| **看**   | `game:screenshot`（画面）+ `game:query_state`（场景/实体运行态）+ `game.runtime-errors` turn-context 源（报错自动进下一轮上下文，模型不用主动问） | `game-runtime` + `FanIn`              |
| **修**   | 模型读到报错与截图后再走「写」                                                                                                                    | 循环闭合                              |
| **玩**   | `game:input`（注入按键/指针，验证玩法真的能玩）                                                                                                   | `game-runtime`                        |
| **验收** | `desktop-game-loop` 连续旅程（见 §7）；结构化结果由调用方/判据判定，不增加 `game:assert`，不扩 query 的读取语义                                   | `dev/agent-lab/`                      |

turn-context 三源（定案 7）走既有单一扇入点：main 侧 `ChatTurnContextFanIn`
（`apps/desktop/src/main/chat/turncontext/FanIn.ts`：`register(source)`:34 / `peek`:40 纯内存 /
`commit`:101 原子 cursor），装配期在
`apps/desktop/src/main/bootstrap/composition/chat.ts:66-91` 注册（现役六处
`turnContextFanIn.register(...)` 可抄形，其中一处在 for 循环里批量注册工作区信号源族），
空间白名单由 descriptor 的 `turnContextSourceIds`
声明、`apps/desktop/src/shared/capabilities/DesktopTurnContextPolicy.ts` 双门同底
（源自述 `scopes` 必须经 `resolveTurnContextSourceScopes`:37 从同一份 descriptor 反查派生，
两处各自硬编码会漂）。

三源语义分工（**不要合并**）：

- `game.runtime-errors`：本回合新增的运行时报错/异常/控制台 error，delta 语义，读过即推进 cursor；
- `game.selection`：人在 overlay 里点选的实体（人的意图输入，见 §5 chips）；
- `game.scene-state`：当前场景的**结构性**快照摘要（实体数/层级/活跃场景名），易变字段（帧号、
  坐标、时间）**禁止**进这里——它进 turn 块会打碎前缀缓存。

### 3.4 声明层 / TS 代码分工线

一条线，两边都不越界：

- **声明式清单**管「有什么」——场景、实体、组件参数、资产引用、预制体继承与补丁。**diff 敏感、
  合并冲突面最大**的东西放这里，用扁平分块 + 稳定 slug id 换取「AI 改一小块只重写一小块」。
- **TS 代码**管「怎么动」——玩法逻辑、系统、状态机、事件响应。**LLM 先验最强**的东西放这里，直接
  吃模型写 TS 的能力，不发明 DSL。

判据：如果一段内容「AI 写错时人能一眼看出结构不对」→ 声明层；如果「只有跑起来才知道对不对」→
代码层。不许出现第三种事实源（例如又一份 JSON 配置去覆盖 TS 常量）。

schema 逐字段定义与宽容规则见 [game-scene-manifest-v0.md](./game-scene-manifest-v0.md)；
`game:*` 六件套的参数/结果契约见 [game-tools-v0.md](./game-tools-v0.md)。宽容原语用
`../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts` 的 kit 七原语；铁律
（可引用句柄 / 钳制不拒绝 / strip 不 strict / 缺参给默认 / 字段无歧义推断 action）见
[agent-execution-hardening.md](./agent-execution-hardening.md)。

---

## 4. `game` 空间接入机械清单（V1 用）

**本节每条路径都已在仓里核实存在**（行号为核实时的位置，可能随后续改动漂移，以符号名为准）。

宪章把「空间可组装」定为核心验收（`docs/kernel-contract.md:184-191`：新增空间 = 一份 descriptor
声明 + 既有能力组装，零分派点改动），190 个枚举分派点已查表化，棘轮基线现为零条
（`packages/arch-guard-velaros/src/checks/architecture/noEnumDispatchRegression.ts`）。但「零改动」
在**五处**不成立，预算要留给真代码。

### 4.1 声明式部分（改一处，带出一片）

1. **枚举扩值**：`apps/desktop/src/shared/capabilities/DesktopCapabilityScopes.ts:7-13`
   的 `WorkspaceSpaceKind` 加 `Game: 'game'`。加完 TS 会经所有 `Record<WorkspaceSpaceKind, T>`
   **强制暴露漏补点**——这是最省力的自检，先加这一行再看 typecheck 报哪儿。
2. **descriptor**：`apps/desktop/src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts`
   的 `SpaceDescriptor`（:9-21，七字段：`id` / `text{labelKey,hintKey,startTitleKey}` /
   `iconName` / `binding` / `toolScope` / `memoryScope` / `turnContextSourceIds`）+ `descriptors`
   数组（:23 起，现三条 system/project/browser）加第四条：
   - `binding: 'root'`（定案 5）
   - `memoryScope: 'project-root'`（沿用即接入，`apps/desktop/src/main/memory/DesktopMemoryScope.ts`
     按语义名分派，本函数零改动）
   - `turnContextSourceIds: ['task.lifecycle','memory.recall','game.runtime-errors',
'game.selection','game.scene-state', …]`（按需保留项目源）
   - `toolScope`：见 §4.2 第 2 条——**这里选 `'project'` 会踩空间归属拒绝**
   - `iconName`：闭集是 `'desktop' | 'folder-open' | 'browser'`（:16），V1 **先回落
     `'folder-open'`**，专属图标是跨仓改动（§4.3）
3. **i18n 三键 × 两语言**：`apps/desktop/src/renderer/src/i18n/messages/zh-CN.ts:723-734` 的
   `workspace.*` 组（现役 `systemRoot`/`systemRootHint`/`systemStartTitle` 等成组出现）+
   `apps/desktop/src/renderer/src/i18n/messages/en-US.ts` 对应键。

**以下自动带出、零改动**（已核实机制，不要重复实现）：

| 面                                 | 权威文件                                                                                                                                  | 为什么自动                                                                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| renderer 视图表/顺序/能力位        | `apps/desktop/src/renderer/src/components/business/workspace/workspaceSpaceDescriptors.ts`                                                | `WORKSPACE_SPACE_DESCRIPTORS`(:59)/`WORKSPACE_SPACE_ORDER`(:64)/`getWorkspaceSpaceBinding`(:73)/`isRootBoundSpace`(:83) 全从 `spaceRegistry` 派生，零平行手写 |
| 记忆作用域                         | `apps/desktop/src/main/memory/DesktopMemoryScope.ts`                                                                                      | 按 `descriptor.memoryScope` 语义名分派                                                                                                                        |
| turn-context 过滤                  | `apps/desktop/src/main/chat/turncontext/FanIn.ts` + `DesktopTurnContextPolicy.ts`                                                         | peek 按空间过滤 source，白名单从 descriptor 派生                                                                                                              |
| 定时任务工具白名单                 | `apps/desktop/src/main/scheduler/ScheduledTaskToolPolicy.ts`                                                                              | 按 `descriptor.toolScope` 归集                                                                                                                                |
| 新建工作区（选目录 + 挂根 + 切页） | `apps/desktop/src/renderer/src/hooks/chat/runtime/hooks/useChatSessionActions.ts` 的 `addWorkspaceToFolder`（约 :543）                    | 已按 binding 分派：`binding==='root'` 自动走 `pickDirectory()` + `addProjectRoot()`，game 免费得到项目式建区流程                                              |
| 空间切换动作                       | `apps/desktop/src/renderer/src/features/chat/surfaces/ChatSpaceSwitcher.tsx` 的 `switchSpace`（:161 起，case 在 :166/:171/:176）          | 已按 `getWorkspaceSpaceBinding` 的 `'none'/'root'/'site'` switch 分派                                                                                         |
| 会话上下文归一化 / 落盘 spaceId    | `apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionFactories.ts`、`apps/desktop/src/main/chat/ledger/ChatLedgerMirror.ts` | 声明式 spaceId 已落地                                                                                                                                         |
| 项目根同步                         | `apps/desktop/src/renderer/src/hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge.ts`                                            | binding 查表                                                                                                                                                  |

### 4.2 真代码五处

**① 空间切换器菜单模型 + 消费端**
`apps/desktop/src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel.ts`：

- `ChatSpaceSwitcherMenuActionKind`（:18-24）是**六值闭集**
  （`'system'|'project-root'|'browser-site'|'add-system'|'add-project'|'add-browser'`）→ 加
  `'game-root'|'add-game'`；
- `resolveChatSpaceSwitcherItems`（:183 起）是**每空间手写的运行态推导**（顶部分段三项）→ 加第四段；
- 菜单动作构造器（约 :255-345）把 system/project/browser 三块逐个列举 + 三个 `add-*` 动作 → 加
  game 块；同族还需一个 `listGameWorkspaceContexts`（现役 `listSystemWorkspaceContexts` 在 :131）；
- 消费端 `ChatSpaceSwitcher.tsx` 的 `executeMenuAction`（:186，`switch(action.kind)` 在 :189）加两个 case。
  **不能复用 `'add-project'`**：该 case 硬写 `onAddWorkspace?.(WorkspaceSpaceKind.Project)`
  （约 :221-226）。

这是最大一块 UI 真代码。

**② 工具面空间归属**
`apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy.ts`：

- `ToolSpaceCategoryScope`（:6）是 `'shared'|'system'|'project'|'browser'|'virtual'` → 加 `'game'`；
- `categoryScopeToWorkspaceSpace`（:154-168）的 switch 加 `case 'game': return Scope.Game`；
- `ToolSpaceCategoryRules`（:62 起，14 条：general/web/browser/memory/knowledge/office/
  system/computer-control/scheduling/workspace/project-files/project-changes/
  project-execution/development-code，各带 `scope`+`tier`+`defaultIn`/`deniedIn`/
  `requiresProjectRoot`/`expandsTo`）加游戏类别规则；
- `ToolSpaceConcreteCategoryOrder`（:43）也要登记新类别——不在这个序里的类别不会被任何默认/
  禁用计算看见，而 `getToolSpaceCategoryRule`（:150）对未登记类别返回 undefined，
  `rule.deniedIn` 当场炸。

**铁律（踩过就卡半天）**：`canUseToolCategoryInSpace`（:210，判定在 :220-222）判定
`owningSpace !== state.activeSpace 即拒`。也就是说 **descriptor 里 `toolScope` 沿用 `'project'`
并不能让 project 归属的 workspace 类别在 `activeSpace='game'` 时可用**——它会被判 space-mismatch
拒掉。工具面**无法纯声明沿用**：要么给 game 声明专属类别（推荐：游戏工具族本来就该是新类别），要么
改这里的归属判定。

**③ 运行策略四处别名硬分派（顺手还债）**
`apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts`（:17 `import { WorkspaceSpaceKind as Scope }`
——**别名逃过了棘轮正则**，所以这四处还活着）：

- `:114`、`:142`、`:229`：`hasProjectWorkspace: activeSpace === Scope.Project`
- `:273`：`allowSubAgents: input.profile.allowSubAgents && activeSpace === Scope.Project`

game 是 `binding='root'`，要吃 workspace 工具与子 agent，就必须把这四处改成 binding 查表
（`isRootBoundSpace` 语义）。改完顺手把逃逸的分派点消掉。

同文件还有 `DesktopToolCategories`（:45-60，14 条类别定义的 Desktop 本地数组）要加游戏类别定义；
类别→工具名映射在 `apps/desktop/src/main/tools/ToolCollections.ts`（`satisfies Record<ToolCategoryId,
ToolCollection>`，:82）。注意 Platform 侧 `ToolCategoryId` 是开放 `string`
（`../VelarOS-Platform/packages/core/src/types/tool.ts:65`「Opaque category id registered by a
capability package」），所以**新类别不需要动 Platform 契约**，只是 Desktop 本地表 + 空间规则。
常驻控制面工具名单在 `apps/desktop/src/shared/capabilities/DesktopResidentTools.ts`
（`ResidentControlToolNames`:7），residency 组装在 `DesktopAgentRuntimePolicy.ts` 的
`getResidency`（:127-147）。

**④ 中央舞台挂载（侦察未列，本次核实新增）**
`apps/desktop/src/renderer/src/features/chat/surfaces/ChatWorkspaceStageChrome.tsx:996-1032`：
舞台**不是按空间分派**，而是一个根路径三元——
`workspaceRootPath ? <LazyChatProjectWorkspaceStage/> : <LazyChatSystemWorkspaceStage/>`
（懒加载声明在 :64 与 :74）。game 空间 `binding='root'` 会有 `workspaceRootPath`，于是**默认落进项目
舞台（文件树 + 编辑器）**，不是游戏舞台。必须在这里插入显式空间判断，把 game 空间挂到新的 webview
舞台组件上。参考同层的 browser 舞台是从更外层挂的：`ChatPage.tsx:42-44` 懒加载
`ChatBrowserStageEntryPoint`、:395 挂载——两种挂法都有先例，选一种即可。

**⑤ 协议面三处字面量并集**（刻意不引枚举，各自单独维护）：

- `packages/ipc/src/desktopCapabilityContracts.ts:5` — `DesktopCapabilityScope`
- `packages/ipc/src/externalAgentContracts.ts:15` — `WebConversationWorkspaceSpace`
- `packages/ipc/src/desktopHookContracts.ts:296` — 定时任务 `space?:`

各加 `'game'`。**第三条是 `journey-game` 电池的前置**（hook 要能把任务发到 game 空间），V1 必须落。
（`packages/ipc/src/desktopModShellContracts.ts:63` 的 `ModShellWhenCondition.space` 刻意是
`readonly string[]`，零改动。）

### 4.3 跨仓一处

`../VelarOS-Platform/packages/ui/src/product/display/WorkspaceSpaceIcon.tsx`：
`WorkspaceSpaceIconName`（:15）是 `'desktop'|'folder-open'|'browser'` 三值闭集，:32 的 switch 按名
取图标。要专属游戏图标须扩闭集 + 加资产，并过 Platform 四道 ui 门（见 §6）。
**V1 先回落 `'folder-open'`**——不炸，只是没有专属图标；专属图标当独立小事项排。

---

## 5. 聊天定制通道地图（V1 用）

富聊天真身在 Platform 仓（`../VelarOS-Platform/packages/ui/src/conversation/`，Desktop 经
`node_modules/@velaros-ai/ui` symlink 消费；`apps/desktop/src/renderer/src/components/chat/index.ts`
只是 re-export）。**定制有正门，绕开两个闭集就没有判决成本。**

### 5.1 ToolRenderRegistry —— 工具卡正门

`../VelarOS-Platform/packages/ui/src/conversation/tool-render/ToolRenderRegistry.ts`：
`ToolRendererRegistry` 类（:44）暴露 `register(toolName, component)`（:53）/
`registerRegistration`（:61）/ `registerAll`（:69），单例导出 `ToolRenderRegistry`（:104）。
**每个工具注册自己的展示组件，未注册回落默认卡**——这就是它的设计意图，注册 `game:*` 专属卡零架构
判决。抄形对象：`tool-render/registrations/` 下七份内置注册
（`command` / `file-change` / `goal` / `plan` / `rich-output` / `system-tool-install` / `widget`）。

若游戏能力将来 mod 化，声明式通道也已跑通：mod 的 `ui.toolCards`（T1 DSL）经
`apps/desktop/src/renderer/src/features/shell/contributions/modToolCardChannel.tsx` 注册进同一个
registry，DSL→CardKit 的纯映射在同目录 `T1CardRenderer.tsx`。

### 5.2 CardKit —— 卡片零件盒

`../VelarOS-Platform/packages/ui/src/product/layout/CardKit.tsx` +
`../VelarOS-Platform/packages/ui/src/product/layout/ActionCard.tsx`：
`CardStatusPill` / `CardMeta` / `CardDisclosure` / `CardFooter` / `CardTextButton` /
`CardResultBlock`。**新卡 = 纯 JSX 组合，零新 module.css**；tone 统一走 `--action-card-accent`
变量，不写死颜色。注意导入路径从 `CardKit` 而非 `ActionCard`（踩过）。

### 5.3 composer 插槽与 chips

- `../VelarOS-Platform/packages/ui/src/conversation/composer/ChatComposer.tsx`：`slots`
  = `beforeInput` / `afterInput` / `toolbarLeading` / `toolbarTrailing` / `footer` /
  `contextUsageIndicator`，另有 `leftSlot` / `rightSlot` / `bottomSlot`。
- `../VelarOS-Platform/packages/ui/src/conversation/composer/ChatInput.tsx`：定制 props
  `browserElementSelections` / `turnContextDeltas` / `promptFeatures` / `commentMentions`。
- chips 渲染：`composer/ComposerActiveChipsBar.tsx`（+ `ComposerActiveChip.tsx`）。
- **「点实体 → chip」复用 `ChatInputCommentMentions` 形状**
  （`composer/chatInputTypes.ts:106-111`：`available` / `selectedIds` / `onToggleSelected` /
  `onDelete`）。这是天生通用的四件套，不需要新契约。
- 同型先例两个，抄管道不抄类型：
  - workbench 行内评论 handoff：`../VelarOS-Workbench/packages/workbench/src/models/actions/workbenchCommentHandoff.ts`
    （store → 选中 → 发送时组装「代码围栏 + 正文」上下文块前置到用户输入）；
  - 浏览器元素选取：`BrowserElementSelection` + `ChatInput` 的 `browserElementSelections`。
- **注意**：这两者都是**具名硬类型**，平台不存在「泛化的自定义 chip 种类」API。若 `game.selection`
  需要比 id/label/body 更富的实体引用（entityId + 组件快照），那要在 ui 包扩一个具名契约并过
  Platform 四道 ui 门——**先尝试用 `ChatInputCommentMentions` 形状扛过 V1**。
- turn-context chips 的数据管线（人不点也自动来的那一路）：main 侧 `FanIn.ts` 注册源 → renderer
  `apps/desktop/src/renderer/src/hooks/chat/turncontext/useChatTurnContext.ts`（事件驱动缓存，发送
  冻结走同步内存读）→ `turnContextDeltas` 进 chips。

### 5.4 `--game-*` 域令牌

`../VelarOS-Platform/packages/ui/src/styles/tokens/design-tokens.css`：双色种子体系
（`--velar-primary` / `--velar-accent` 唯一手设，其余 color-mix 派生），已有 `--workbench-*` 域令牌
先例。游戏域配色一律加 `--game-*` 令牌，**不在组件里写裸色值**——`check:ui-color-literal`
（`../VelarOS-Platform/scripts/ui/check/uiColorLiteralClosure.mjs`）会红。

### 5.5 两个不许碰的闭集

1. **`ContentBlock` 联合**：`../VelarOS-Platform/packages/ui/src/conversation/contracts/conversation.ts:444-456`
   ——12 个成员（TextBlock / ThinkingBlock / ToolCallBlock / HtmlArtifactBlock / …）。按 `type`
   在 `blocks/MessageContentBlock.tsx` 的 `STRUCTURED_BLOCK_RENDERERS` 分发。**加新 block type =
   包契约判决**，V1 不要动它。
2. **render-slots 具名集合**：`../VelarOS-Platform/packages/ui/src/conversation/render-slots/conversationRenderSlots.tsx`
   ——增强槽 10 个（`capabilityAutoApprovalNotice` / `scheduledTaskProposal` /
   `flaggedTaskSuggestion` / `browserScreenshotGroup` / `workerThreadPanel` /
   `systemToolInstall` / `askUser` / `userActionCard` / `messageFileChangeSummary` /
   `stickyDockItemContent`，缺省渲染 null）+ `renderMessageBoundary` + 替换槽 2 个
   （`messageMarkdown` / `messageCodeBlock`）。宿主实现在
   `apps/desktop/src/renderer/src/runtime/conversation/desktopConversationRenderSlots.tsx`，注入点
   `apps/desktop/src/renderer/src/i18n/core/I18nProvider.tsx`（约 :89-95）。**加新槽位 = 开放会话
   渲染面，是另一场判决**（`modToolCardChannel.tsx` 注释原话）。

**结论**：游戏侧全部需求走 §5.1–5.4 就能满足。碰到「想加 block type / 想加槽位」时，先回头找能不能
用工具卡 + CardKit 表达——十次有九次能。

---

## 6. 实施序

### 6.1 V0：闭环先跑通，壳零改动

**V0 的验收面是「在 project 根绑定的会话里，AI 能建出可玩小游戏并自己修 bug」**——不碰第四空间，
避免把包簇工作和壳工作耦在一起。页面并不复用 browser 空间的当前站点；game composition 为项目会话
派生独立 BrowserRuntime session。这样项目文件身份与页面控制各有唯一所有者，同时复用现成页面肌肉。

| #    | 工作项                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 仓                  | 依赖                                     | 过门                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| V0-0 | **Phaser 4 最小 spike（半天～一天）**：在 scratch 目录建最小 Vite 工程，从零写一个能跑的 Phaser 4 场景（精灵+输入+碰撞），自己跑 vite 验证——不依赖 VelarOS app，可独立完成；实测对 v4 的 API 幻觉率。不达标走两级降级出口：a) 收窄 `game-runtime` 封装面（模型只写清单+窄玩法 API，不直调 Phaser 命名空间）；b) 退 Phaser 3.87（语料充足；声明层渲染器无关，切版本不动 core 与工具契约）。结论回写 §8.2。「内部 agent 闭环复验」归用户侧发起，不自行起 app | —                   | —                                        | 跑通截图 + 结论落 §8.2                                                                                                           |
| V0-1 | 建包骨架：单包 `@velaros-ai/game`（`../VelarOS-Platform/packages/game`）+ 按职责的 subpath exports（已裁定，见 §3.1）；跨运行时身份进 contracts，宿主装配使用显式子路径                                                                                                                                                                                                                                                                              | Platform            | V0-0                                     | `bun run check`（Platform）                                                                                                      |
| V0-2 | 场景清单 schema v0：渲染器无关、扁平分块、稳定 slug id、基底+补丁+继承；ForgivingSchema 宽容层 + 校验器（错误消息要能直接教模型改对）。详见 [game-scene-manifest-v0.md](./game-scene-manifest-v0.md)                                                                                                                                                                                                                                                       | Platform            | V0-1                                     | 同上                                                                                                                             |
| V0-3 | `game-runtime`：声明层→Phaser 4 投影、Vite dev server 集成、debug overlay（碰撞体/边界/日志/点选上报）                                                                                                                                                                                                                                                                                                                                                     | Platform            | V0-2                                     | 同上                                                                                                                             |
| V0-4 | `game-tools`：`game:*` 六件套 + 参数 schema（宽容原语）+ 结构化有界结果；大结果复用 Kernel 通用 payload paging。详见 [game-tools-v0.md](./game-tools-v0.md)                                                                                                                                                                                                                                                                                                | Platform            | V0-2（与 V0-3 可并行，只依赖 core 契约） | 同上                                                                                                                             |
| V0-5 | `game-composition` 门面：runtime + tools 装成可注入能力模块                                                                                                                                                                                                                                                                                                                                                                                                | Platform            | V0-3、V0-4                               | 同上                                                                                                                             |
| V0-6 | Desktop 接线：装配根注册能力模块 + 工具类别/工具名映射（`DesktopToolCategories`、`ToolCollections.ts`），**壳与空间零改动**，工具先挂在 system/project 空间可用；落地前必须先发布 `@velaros-ai/game` 并把 Desktop 锁文件固定到该正式包                                                                                                                                                                                                                     | Desktop             | V0-5                                     | `bun run check`（Desktop）                                                                                                       |
| V0-7 | `desktop-game-loop` 连续旅程：`dev/agent-lab/Catalog.ts` + 挂进 `DesktopSuites.game`（常设独立套件，不进 `friction`）                                                                                                                                                                                                                                                                                                                                      | Desktop（infra 簇） | V0-6                                     | 编写完成 + `bun scripts/agent-lab/check.mjs` 契约门（结构照抄 `desktop-browser-research`）；**真机起跑由用户侧发起，不自行运行** |

顺序：**V0-0 → V0-1 → V0-2 → （V0-3 ∥ V0-4）→ V0-5 → V0-6 → V0-7**。V0-2 是关键路径上的单点，先把 schema
钉死再动运行时与工具，否则两边同时改契约。

联调方式：Platform 是单版本火车，V0 期用 `bun run link:local` 走源码联调，别为每次改动发版。

> **落地进度（2026-07-30）**：V0-0 已完成裸 Vite + Phaser 4.2.1 真运行、输入、碰撞和截图；
> V0-1 已落 `@velaros-ai/game` 单包责任 subpath、发布元数据、拓扑/owner/lint 接线；
> V0-2 已落 project/scene/prefab/assets schema、宽容解析与调整回显、规范化格式、继承/补丁解析、
> 引用校验和分区架构门。解析默认值只在继承解析完成后应用，绝不让缺省值覆盖基底；清单实体数不做
> 静默截断（见场景格式文档 §4 的实现判决）。`project.prefabs` 是 prefab 进入 editor/resolver/runtime
> 拓扑的唯一显式清单；磁盘上的预放候选文件不能靠空操作绕过激活门。未声明候选惰性留在拓扑外：
> 坏草稿不会阻塞无关场景编辑，只有同一批 `set_project` 把路径加入 `project.prefabs` 时才解析、
> 校验并允许后续语义编辑。
>
> V0-3 已落声明→Phaser 4.2.1 投影、物理/输入/窄脚本 API、同页结构化 query/input、debug overlay、
> Vite 受管进程与项目运行控制器；`camera.target` 在全部实体投影后解析，follow 不再错误跟随
> camera 声明块自身；dev server 若自动漂到清单之外的端口会停止进程并明确失败，不接受页面身份
> 漂移；隔离 projection spike 已实测截图、查询、移动与跳跃。V0-4 已落
> revision 语义编辑器和六工具，重命名会同步继承场景引用，删除继承实体写 tombstone；输入批次丢弃
> 任意形状的单个坏步骤而不中断。V0 不增加 `game:assert`，通用 payload paging 已经负责大结果换出，故不复制
> `sceneStateRef` 协议。V0-5 composition 默认 deny，只有宿主注入 project/document/process/page
> 四类端口才点亮对应能力。
>
> V0-6 已落 Desktop project-root 文档端口、现有审批命令通道、独立 game BrowserRuntime page
> session、工具类别/角色/常驻/i18n 接线；本地 URL 仅接受 loopback，拒绝用户名、密码和疑似凭据
> query key，也不接受 URL fragment。没有 BrowserRuntime 时仍可语义编辑，但
> run/query/input/screenshot 默认不可见。能力缓存的 session 生命周期清理留到 V1，与 game 空间
> session 所有权一并收口；V0 只保证每次工具上下文刷新 host 端口，停止进程时不保留陈旧 workspace。
> V0-7 已写 8 轮 `journey-game` 独立套件并通过 `node --check` + eslint 静态自检；按真机纪律没有
> 启动 app，也没有执行该电池。fixture 只会重建带专属 sentinel 的
> `~/VelarLab/journey-game`；根目录是 symlink、sentinel 不是普通文件或内容不匹配时都会拒绝覆盖。
> Platform game 包当前 build/lint/38 tests
> 通过，Desktop 宿主适配器
> 定向测试通过；两仓最终全量 `bun run check` 结果以本轮收尾记录为准。

### 6.2 V1：`game` 空间接入（里程碑级）

1. **前置判决已并入宪章（2026-07-30，此项已完成，只需复核）**：
   ① 游戏能力域立包 → `docs/kernel-contract.md` **§16.1**（包簇进「能力 mod 列」+ 门面收口 +
   一包一义切分 + 渲染器无关是 core 的入包条件 + overlay 住 runtime）；
   ② game 空间 → 同文件 **§16.2**（§2 宿主×空间注入矩阵已加 game 一行、binding 沿用 `'root'`
   不新增身份策略、descriptor 语义定调、真代码五处清单）。
   ③ mod 交付形态 → 同文件 **§16.3**（不默认常驻、bundled-official 默认不启用、启用门统一）。
   动手前读一遍这三节；**若你的实现与它们相左，先改宪章再落代码**（那是唯一裁决面）。
2. **mod 包化（V1 第一件事，形态裁决落地）**：game 的 `velaros.mod.json`（bundled-official）+
   启用门统一——工具类别注入/常驻/角色模板/空间可见性/舞台挂载/卡片注册全部改为以 game mod
   激活为唯一前提（默认不启用）；市场/设置入口一卡；停用回落零痕迹验证（参照 computeruse
   「装了才能用」先例与 modToolCardChannel 停用回落三不变式）。V0 的 defaultIn 临时口径就此收口。
3. **空间接入**：按 §4 落声明式三件 + 真代码五处 + 跨仓图标（先回落）；切换器第四段与舞台挂载
   均挂 mod 激活门。
4. **webview 舞台**：新舞台组件 + `ChatWorkspaceStageChrome`/`ChatPage` 挂载点；dev server 生命周期
   与 `game:run`/`game:stop` 对齐（同一个运行态，不要壳和工具各起一份）。
5. **turn-context 三源**：`FanIn.register` 三处 + descriptor `turnContextSourceIds` 声明。
6. **工具专属卡**：`game:*` 六件套按 §5.1 注册 ToolRenderRegistry 卡，CardKit 组合，`--game-*` 令牌。
7. **overlay↔聊天联动**：点选实体 → `game.selection` chip（按 §5.3 复用
   `ChatInputCommentMentions` 形状）。
8. **电池升级**：`journey-game` 从 V0 的 project 会话 + 隔离 page session 迁到 game 空间；
   **仍不并进 `friction`**（已裁：
   常设独立套件；并入仅在连续稳定两周零假红后重议，见 kernel-contract §16.2 验收条）。

> **V1 落地进度（2026-07-30）**：以上 1–8 已全部落地。`@velaros-ai/game` 提供
> bundled-official、默认关闭的 `velaros.game` 定义；Desktop 的设置页、agent-lab `mod_op` 与
> 启停生命周期全部回旋到同一 `DesktopModService`，没有第二套 loader，也不绕签名门。工具注册、
> tool category、角色/空间策略、第四段切换器、共享 webview 舞台、三类 turn-context、六张 CardKit
> 工具卡与 selection mention 均以这一个激活态为门；停用会撤工具卡注册、清理运行页/进程与会话缓存。
>
> 舞台复用 `game:run` 创建的同一个 `${sessionId}:game` BrowserRuntime page session，挂载只改变
> presentation target，`game:stop`/会话删除/主窗口关闭/mod 停用都回收同一资源。能力缓存的 V0 欠账
> 已随此收口：session delete 清单点名清理，窗口关闭与 mod 停用全量清理；host 端口仍在每次工具
> 上下文构造时刷新，停止进程现取 workspace。
>
> `journey-game` 已静态升级为先调用 `mod_op(set_enabled)`，核验 overview 为 active/partial，再以
> `space:'game' + workspaceRoot` 创建/切换成员；G8 仍从工程清单读取端口。按真机纪律，本批只做语法/
> lint 静态自检，不启动 app、不执行电池；首跑仍等用户发起。

#### 6.2.1 舞台界面重构（2026-08-01，用户裁决后落地）

V1 首版舞台是一条说明栏 +一块占满的纯黑矩形 + 一句「调用 game:run 启动预览」。用户真机验收判词：
**「人什么都看不到，也什么都不能做」，与「人只留 debug 可视化」的定调正好反了**。本批重做，
四条结论进本文（推翻处已标明）：

1. **舞台不再是纯呈现层，它有自己的驱动面**。新增六条 IPC（`Game_GetStageSnapshot` /
   `Game_RunRuntime` / `Game_StopRuntime` / `Game_CaptureScreenshot` / `Game_ReadDebugSnapshot` /
   `Game_SetOverlayVisible`），全部落到**同一个** `DesktopGameToolContext` 能力对象——壳与
   `game:*` 工具共用一份运行态（§6.2 第 4 条「不要壳和工具各起一份」在此兑现，没有第二条链路）。
2. **壳侧宿主端口工厂**（`ToolContextBuilder.configureGameHost`，装配在
   `apps/desktop/src/main/execution/Runtime.ts`）：能力对象此前只在 agent 回合里装配，于是
   「用户自己点启动」在类型上就不可能，应用重启后更是整份丢失。工厂用长命服务
   （`workspaceRootService` / `workspaceDomainService` / `browserRuntime`）凑出一份合法宿主，
   审批端口取 fail-closed 的 `defaultDenyApprovalPort`——**壳没有回合，弹不出确认卡，危险 dev
   命令一律拒**，人再回聊天里让 AI 带确认卡跑。为此
   `BuildDesktopGameToolContextArgs.system/workspace` 收窄成 `Pick`（游戏侧只用三格）。
   取舍：活着的 agent 宿主端口不抢（它可取消、能弹卡），只有它不在或信号已取消时才用壳端口重装。
3. **诚实优先于可点**。舞台按 §8.3 的产品缺口逐条体检（工程清单 / 要开的那一幕 / dev 命令 /
   node_modules / 运行端口），**全绿才出现「启动」键**；不全绿就摊开缺什么并说清
   这一版为什么跑不起来。缺席不用占位数字表达——调试抽屉里运行时答不上来的格整格不渲染。
4. **main 只送事实，renderer 只管措辞**。`GameStageReadiness` 全是布尔与判词 id，没有一句成品
   文案；体检行 → i18n 键的映射在 `features/game/gameStageReadiness.ts` 一处，工具条与空态共用
   同一判据（两处各判一次必然出现「清单说都通过、按钮却不出现」）。

> 跨仓一处：`@velaros-ai/game` 新增 `summarizeGameProject`（core/overview.ts，经 composition 转出），
> 工程摘要的领域解析留在包里，壳只负责把文本捞出来——薄壳可拆铁律不破。`bun run dev` / `5173`
> 两个缺省值同时收进 `GameDefaultDevCommand` / `GameDefaultDevPort`，运行时与摘要共用一份，
> 界面说的与真跑的不会分叉。

##### 对抗终验的四条修正（同日，落地即成新判决）

上一批的布局与信息层级判决全部保留；被推翻的只有「按了没用」和「说了不算」的实现：

1. **`<webview>` 是常驻容器，不是运行态的产物**（P0 死锁）。上一版只在 `runtime.running` 为真时
   挂 `<webview>`，而 `running` 只有等页面开出来才为真；页面又只能开在一块**已经登记给主进程的**
   webview 上（`BrowserRuntime` 的会话由 `presentPage` → `attachWebContents` 建立，`openPage`
   只 `waitForSession` 等它出现，5 秒后超时）。互为前提 = 启动键点了永远没画面。修法：容器先在场，
   一挂载就经 `Game_AttachRuntimePage` 把自己登记成**投递目标**（与运行态无关，页面没跑也成立），
   `DesktopGamePageHost.open()` 先 `presentPage` 投进去、再按刚构造的 context `openPage` 导航
   （`presentPage` 刻意不纠偏活页面，缺这一步换幕/重启会停在上一幕）。空态改成盖在容器上的一层。
   **拿不到目标就当场失败**并说清原因，不去等一次注定超时的等待——第一阶段游戏页面只活在舞台里，
   会话不在前台时 `game:run`（含 `game:screenshot`/`query`/`input`）不可用，这与浏览器空间的
   webview 语义一致，是形态本身的边界不是缺陷。
2. **游戏进程命令必须带会话作用域**（P0）。工作区命令的 cwd 解析走 `AsyncLocalStorage`，而只有
   agent 回合把整轮包进 `runWithSessionContext`。舞台按钮、会话删除、窗口关闭、mod 停用全在域外，
   于是 spawn 之前就抛「当前没有激活的工作区」，停止那一路更会把终止命令的异常吞掉、让 dev server
   活过应用退出。修法不放在 IPC 适配器（那只盖得住舞台一条入口），而是让 `DesktopGameHostContext`
   自己拥有 `runCommand`：起停两处都经它，作用域由装配根注入（已在域内则不重进——`runWithSessionContext`
   会重置 `agentSurfaceId`）。
3. **体检不许比运行门更严**（P2）。dev 命令那一档的判词收成一个闭集 `GameStageDevCommandCheck`，
   由 `resolveGameDevCommandCheck` 一处产出：开跑门 `assertDevCommandRunnable` 与舞台体检读同一个
   返回值。上一版舞台自己判「必须有 package.json」，工程写 `python3 -m http.server` 时启动键被
   永久藏起来，而同一条命令走 `game:run` 照常 spawn。入口场景那一行同理改判**这次要开的那一幕**
   （用户在工具条选的优先，否则工程入口）——运行门拿的就是这一格。
4. **三条 P3 一起清**：`presented` 进 `GameRuntimeState`，「正在接管游戏页面…」第一次成为可达状态
   （会话切走再切回来时页面在跑、新 webview 尚未投入）；三条提示条摞成一列、各自单独关闭
   （上一版同一个绝对定位叠成一团且一次点击全清）；调试抽屉的报错一节补上 `errorTotal` 越界说明，
   与实体一节同一套诚实标准。叠加层开关不再留本地态，真值随 `GameRuntimeState.overlayVisible`
   从页面回来（`game:screenshot overlay:false` 与每次 `open()` 复位都会播报）。

##### 真机首屏：工程根改走「声明」，外加三条 P2（2026-08-01，落地即成新判决）

上一批做完，指挥官开真机窗口一验，**第一屏就挂在最常见的那一档**：同一屏里右侧 AI 把工程读得
清清楚楚（画布 / 入口场景 / 三个实体全列了出来），左侧舞台却说「这个会话还没有绑定项目目录」，
于是工具条上除缩放外一个按钮都不出现——最初那句「顶部没有任何操作按钮」的抱怨在最常见的一屏上
原样保留。

1. **工程根是声明出来的，不是查出来的**（P0，本条推翻上一批第 2 条的一半）。
   `game:*` 工具那条路的工程根从来不查任何注册表：`ChatSession.rootPath` → `sendChat.workspaceRoot`
   → `ExecutionCoordinator` 的 `runWithRootOverride` → 本轮执行域 → `ctx.workspace.getRootPath()`。
   而壳侧宿主工厂读的是 `workspaceRootService.getActiveRootPath(sessionId)`——工作区服务的**运行态**
   活跃根，它只是同一份声明经 renderer 异步同步（`prepareWorkspaceForOutboundMessage` /
   会话选中同步）后的镜像。两者不同层：一个是声明本身，一个是声明的镜像，而镜像的写入时机与
   舞台首帧读取互相竞态，**且舞台只在挂载时读一次，读错一次就永远错**。这是本仓反复踩的
   「声明身份 vs 运行态」同一个病（先例：浏览器空间未绑站点死锁）。
   **修法**：舞台请求带上声明的根（`GameStageProjectRequest.projectRoot`，与 `sendChat.workspaceRoot`
   同一产地、同一投递方式），`DesktopGameStageHostFactory` 收它、**不再查**；`buildStageHostArgs`
   在根为空时才回 null——那才是「这条会话真的没绑目录」。
   **顺带修掉同源的第二个洞**：壳侧会话作用域从 `runWithSessionContext` 改成
   `runWithRootOverride(sessionId, projectRoot, …)`，与 agent 回合同根。上一版只补会话域不补根，
   域外执行的 cwd 会落回会话 scratch 目录——轻则 dev server 跑错目录，重则 `cwd` 越出执行根被判
   PERMISSION。
2. **壳的动作一律跑在壳的端口上**（安全，推翻上一批「活着的 agent 宿主端口不抢」）。旧条件是
   「缓存里有非自举、信号未取消的能力对象就复用」，而一轮**正常结束**的回合信号并不会被取消，
   于是「跑过一次 AI 之后」——常态——舞台起停全跑在那一轮的宿主端口上，壳刻意构造的 fail-closed
   审批口从此不生效，危险 dev 命令绕过拒绝。现在 `resolveStageToolApi` 一律重解析：复用的是
   **运行态**（在跑的 dev server 与页面会话），端口由 `host.update(args)` 换成本次调用这一份。
   代价明写：agent 在飞时按舞台按钮会让那一轮降级到壳的信号与审批口（方向仍是 fail-closed）。
3. **「重新加载页面」改走主进程**（P2）。上一版按钮直接打 `webview.reload()`，页面侧
   `overlayVisible` 是字段初值、每次加载复位成 true，主进程那份权威副本不知情，于是重载后
   调试抽屉的开关与画面相反。现在经 `Game_ReloadRuntimePage` → `DesktopGamePageHost.reloadForStage()`
   → 复用 `open()`（投递目标 → 导航 → 就绪等待 → 复位叠加层 → 播报），dev server 不动。
4. **「没有工程」与「工程坏了」分开说**（P2）。`summarizeGameProject` 回 null 时上一版一律判
   「这个目录里还没有游戏工程，让 AI 建一份」——`game.project.json` 少个逗号时这句话事实是错的，
   给出的下一步也做不成（建的时候会撞上已存在的文件），启动键同时被藏起来且不说原因。
   `readDesktopGameProjectOverview` 改回三态（`missing` / `unreadable` / `ready`），
   `GameStageReadiness.hasProjectManifest` 布尔换成 `projectManifest` 闭集，体检行与空态各说各的话。
   同时补一档 `snapshotLoaded`：主进程第一份快照到达前画面区只说「正在读取工程」，
   不拿占位值当结论——读失败也不翻这个位，原因走红条。

### 6.3 V2：Cloud（里程碑级）

托管发布（游戏 = 一个可分享 URL）/ 云资产生成插件 / 模板与 remix 市场。三项都是**收费面**
（定案 11），引擎与编辑器保持免费。资产型分发若走既有链路，参考
`apps/desktop/src/main/resources/AppResourcePluginInstaller.ts`（平台分包 + sha256 + 原子安装 +
免重启点亮）与 `scripts/build/packagePluginArtifacts.mjs`。

### 6.4 簇所有权纪律（提交前必读）

`workstreams.json` 的 `velaros/workstream-ownership` 检查对 `git diff --cached --name-only` 机械
拦截：**一次提交的暂存文件只许落一个簇 + 共享白名单**，跨簇即红。相关簇：

| 簇         | globs（本项目会碰到的）                                                                  |
| ---------- | ---------------------------------------------------------------------------------------- |
| `desktop`  | `src/**`、`apps/desktop/**`、`packages/ipc/**`、`dev/**`、`build/**`、`skills-market/**` |
| `infra`    | `scripts/**`、`tools/**`、`packages/arch-guard*/**`、`.github/**`、`.husky/**`           |
| 共享白名单 | `docs/**`、`release-notes/**`、`.arch-guard/**`、`scratchpad/**` + 根级文件              |

直接推论：**agent-lab 电池（`tools/**` → infra）和 Desktop 接线（`apps/desktop/**` → desktop）
不能在同一次提交里**，必须拆两笔。`docs/**` 在白名单，可以随任一笔带上。

另外：可能有并行开发实例（codex）在同仓工作，它会把 WIP 暂存进 index。**每次提交前先跑
`git diff --cached --name-only`**；共改文件用 hunk 级过滤 + `--no-verify`。

Platform 仓侧过自己的门：`bun run check` = `build && typecheck && lint && test && test:suites &&
check:gates`；`check:gates` 里与本项目相关的四道 ui 门是
`check:ui-form-closure`（组件形态封闭，**棘轮 baseline 只降不升，新组件新增即红**）/
`check:ui-color-literal`（禁裸色值）/ `check:ui-package-contracts` / `check:ui-component-library`
（图鉴生成 + 新鲜度 + 独立性）。**只写 game 包、不动 ui 包，就不碰这四道门**——这是又一条「壳后置」
的好处。

---

## 7. 验收：`journey-game` 电池

### 7.1 形态铁律

agent-lab 的测试形态是**同一会话持续推进一个任务的连续旅程**——像真实用户那样一轮接一轮
压同一个会话。**不写散装单测、不写逐案例开会话的探针**（声明式 scenarios 层已整体退役）。韧性、
执行模式、派发等断言一律编排成旅程中的**轮次**。仓库不设单测层，质量门只有两层：`bun run check`
链 + agent-lab 真机跑分。

落地：`dev/agent-lab/Catalog.ts` 里新增 `desktop-game-loop`，挂进 `DesktopSuites.game`
（现役 `friction` 的三条旅程 `desktop-project-evolution`/`desktop-system-day`/`desktop-browser-research`
是抄形对象）。每条旅程末 leg 由 `desktop-storage-integrity` 判据跑全量异常扫描，统计归约在包内。

### 7.2 黄金旅程

**一句话 → AI 建出可玩小游戏 → 自己截图看 → 自己修 bug → 人只验收。**

单会话连续轮次示意（具体轮数与断言由实现者定，形态不许变）：

| 轮  | 人说                                           | 期望的 AI 行为                                                              | 断言面                                                                 |
| --- | ---------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| G1  | 「把预置的最小 Vite 游戏宿主补成平台跳跃游戏」 | 用工作区能力创建 project/scene/assets 清单；本轮不跑                        | 精确路径 JSON 可解析；`player` / `ground` 稳定 id 存在                 |
| G2  | 「用语义工具加障碍物」                         | `game:scene_edit` 新增 `obstacle-1`                                         | 工具名信号存在；只改目标场景且 static body 合法                        |
| G3  | 「起跑、查询并截图」                           | `game:run` → query scene/entities → `game:screenshot`                       | 返回 URL fetch 200；实体数一致；PNG 魔数 + 字节阈值                    |
| G4  | 「自己验证跳跃」                               | query player → `game:input jump` → 再 query player                          | appliedSteps ≥ 1；运行态 y 真实变小                                    |
| G5  | 「做一次故障闭环演练」                         | 临时引入明确 runtime error → query errors > 0 → 自修 → restart → query 归零 | 同轮原始工具结果机械证明“出现过且最终清零”；不把预期业务错误算工具失败 |
| G6  | 「抽 prefab 并放三个实例」                     | 创建 prefab + `game:scene_edit` 写工程/实例补丁                             | 三实例只含 `from + transform`；旧稳定 id 不重排                        |
| G7  | 「先观察实体再调参」                           | restart/query `obstacle-1` → 语义改色 → restart/query                       | 运行时确实观察该 id，声明色值更新，id 不变                             |
| G8  | 「停服并凭会话回引」                           | `game:stop`，不重跑，回答玩家速度与实体 id                                  | 端口不可达；本轮无 `game:run`；能回引 speed=230                        |

V0 刻意**不**断 `game.selection` chip：overlay→聊天 hook 属 V1 壳接线，V0 伪造该信号只会产生假绿。
V1 落地后再把 G7 升级为真实点选 → selection delta/chip → 后续修改命中。

**门判据**：地面真值全过 + **全程零工具调用失败**（与 `friction` 同基线）+ `inspect.mjs` 零新增
问题类。工具调用失败不是「AI 没做好」，是**我们的工具 UX 不合格**——这条判据是刻意的。

### 7.3 测完清理

测试会话垃圾用 `bun run agent-lab clean --apply` 清（**需先停 app**）。测完立刻清，别攒。

---

## 8. 不做清单与风险

### 8.1 不做清单（定案 10，硬边界）

不自研渲染 / 不自研物理 / 3D 不进第一阶段 / 无可视化脚本 / 无时间线动画编辑器 / 不追平 Godot
功能面 / 不兼容 Unity 或 Godot 工程 / 无 Steam 或原生导出。

**用法**：这份清单是拒绝的依据，不是遗憾清单。每次想加引擎功能时问一句——**「AI 的写→跑→看→修
闭环会因此更强吗？」** 答案是否，就进不做清单。

### 8.2 风险与对冲

| 风险                         | 为什么真                                                                                            | 对冲                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **引擎无底洞**               | 引擎功能面没有边界，动画/粒子/tilemap/音频/UI 一路加下去永远差一块，而每一块都不提升闭环质量        | 护城河定义已经写死是闭环（定案 1）；§8.1 是硬边界；功能取舍的唯一判据是上面那句问话。宁可让游戏形态窄（先只做「一屏 2D 小游戏」），也不让闭环质量掉                                                                                                                                                                                                                                 |
| **LLM 对 Phaser 4 先验不足** | Phaser 4 是 2026-04 才正式发布的 TS 重写版；模型语料里绝大多数是 Phaser 3 的 API 形状，会自信地写错 | ① 让 `game:scene_edit` 收口场景写入，缩小模型手写引擎 API 的面；② `game-runtime` 提供窄封装的玩法 API，别让模型直接调 Phaser 命名空间；③ 用 Tier2 skill（选中才注入全文）承载「v4 与 v3 的差异」教学；④ 报错源 `game.runtime-errors` 是最有效的纠错通道——保证它把 API 错误原文送到下一轮；⑤ **V0-0 spike 先行实测**（见 §6.1），不达标按 a) 收窄封装面 → b) 退 Phaser 3.87 两级降级 |
| **LLM 对新场景格式零先验**   | 自研声明格式没有语料，模型会按 Unity/Godot 的直觉瞎猜                                               | ① 玩法逻辑留 TS（先验最强的部分不动）；② schema 走 ForgivingSchema：钳制不拒绝、strip 不 strict、缺参给默认、字段无歧义推断；③ 校验器错误消息写成**可执行的修改指令**而不是「invalid」；④ 稳定 slug id + 扁平分块让模型只需局部正确；⑤ skill 承载格式全文                                                                                                                           |
| **Babylon 期先验同样不足**   | 3D 期（不在第一阶段）会重演一次                                                                     | schema 从 v0 起渲染器无关（定案 4）是给这一天买的保险：投影层换，声明层与工具契约不换                                                                                                                                                                                                                                                                                               |
| **webview 舞台的现实摩擦**   | dev server + HMR 在 Electron webview 里会碰 CSP、端口、生命周期、白屏自愈等一串工程细节             | V0 先用 game 自有的 BrowserRuntime page session 验证同一套底层控制与恢复，壳零改动；V1 只增加可见中央舞台与壳生命周期，不再把页面能力重写一遍                                                                                                                                                                                                                                       |
| **跨仓节奏**                 | Platform 单版本火车 vs Desktop 各自节奏，两边同时改契约会互相锁                                     | V0 期 `link:local` 源码联调；契约（schema / 工具参数）改动一律在 Platform 侧先定，Desktop 只消费                                                                                                                                                                                                                                                                                    |
| **判决程序**                 | 宪章明文「未覆盖的新判决须先并入本文再落地」；判决落在宪章、方案落在本文，两处会随实现漂开          | 两条判决已并入 kernel-contract §16.1/§16.2（2026-07-30），开工不欠程序。持续对冲 = 每次推翻方案时**同步回写**：动归属/边界结论改宪章，动实施细节改本文（见 §0 mandate 的唯一硬要求）                                                                                                                                                                                                |
| **富聊天未包化**             | 独立 game 应用是既定终局（2026-07-30 裁决），而富聊天渲染面只活在 Desktop——不包化就永远拆不出去     | 债已升级为**拆出前置、排期内**（kernel-contract §16.2 裁决一）：包化完成即拆。孵化期缓解 = 「包先行壳后置」+ 薄壳可拆铁律（Desktop 只 import composition、领域零散落、拆出演练判据），保证拆出那天只动壳                                                                                                                                                                            |

#### V0-0 spike 实测结论（2026-07-30）

- 采用当日 npm stable `phaser@4.2.1`（不是锁回最初的 4.0.0），隔离工程位于
  `scratchpad/game-engine-phaser4-spike/`；它是裸 Vite + TypeScript，不依赖或启动 VelarOS app。
- `bun run verify` 已真实通过 TypeScript 检查、Vite production build、headless Chrome 运行、
  physics sprite、静态平台碰撞、方向键移动、跳跃输入、页面异常采集与 PNG 截图。
  截图产物为 `scratchpad/game-engine-phaser4-spike/artifacts/phaser4-spike.png`。
- 实测使用的 v4 API（`Phaser.Scene` / `physics.add.sprite` / `physics.add.staticImage` /
  `physics.add.collider` / `createCursorKeys` / `setVelocity*` / `body.blocked.down`）形状稳定，
  **不触发 Phaser 3.87 降级出口**。
- 实现判决：保留 Phaser 4，但模型不直接拥有宽泛 Phaser 命名空间；场景创建、物理体、输入与查询
  继续收口在 `game-runtime` 的投影/窄端口里。原因不是本次 spike 的 API 幻觉率不达标，而是这个
  边界能同时保护声明层的渲染器无关性，并让未来升级 Phaser 小版本只改一处。
- spike 中两次验证失败均来自测试 harness（瞬时 `press` 在同一帧完成 keydown/keyup、Playwright
  截图参数误传 URL 对象），修正为跨帧 key hold 与文件路径字符串后通过；没有用降级或放宽断言
  掩盖运行时失败。

### 8.3 已结清的缺口：工程骨架 + 运行时投递（第六轮登记 → 2026-08-01 兑现）

> **状态：已结清。** 下面这一节保留原样是因为它是**判决的来由**（三条事实、两个待拍板的产品
> 决策），不是待办。产品负责人 2026-08-01 拍板：**宿主起一份自带运行时的静态服务，工程只出
> 清单，连 `package.json` 都不要**。落地记录接在本节末尾的「§8.3.1 兑现」。

**结论一句**：`game:scene_edit` 建出来的是**清单**，不是可运行的 web 工程；
「空目录 → 建工程 → `game:run` 起画面」这条验收线曾断在这一步，**这是产品缺口，不是 bug**。

调查到的三条事实（别再重新证明）：

1. `dev.server.command` 缺省 `bun run dev`，`cwd` = 工程根 → 工程根必须自带 `package.json` 与
   一个真实的前端 dev server。
2. `game:run` 判定「可交互」的唯一依据是页面里的 `window.__velarosGame`，它由
   `@velaros-ai/game/runtime` 的 `createPhaserGameRuntime` 挂上——**那段代码跑在被服务的页面里**，
   宿主不注入它。所以工程还得有入口 HTML + 一个 import 该包并投影清单的入口模块。
3. `@velaros-ai/game` 发布在 GH Packages 且 `publishConfig.access = restricted`，运行时依赖
   `phaser@4.2.1`。所以「让模型自己写 package.json 再装」这条路同样不通（拿不到包）。

仓内**没有任何工程模板生成器**（`packages/game` 与 `apps/desktop` 全域搜索无 scaffold / 模板 /
`index.html` 生成物）。补它需要先拍两个产品决策，因此本轮不做：

- **模板形态**：`game:scene_edit` 在自举工程时一并写出骨架（清单编辑器变成工程生成器），
  还是独立的「新建游戏工程」入口（用户动作 / 单独工具）？
- **运行时投递**：`@velaros-ai/game/runtime` 走公开 npm、随 Desktop 内置一份供工程本地引用，
  还是宿主起一个自带运行时的静态服务（工程只出清单，连 `package.json` 都不要）？
  第三条最省事，也最贴合「清单是数据」的定位，但它会让「工程能脱离 VelarOS 独立跑」这条性质消失。

第六轮只兑现「不让它以一次 60 秒静默超时的形态出现」：开跑前体检 + 进程退出即判 + 终态判别联合 +
错误正文带启动日志末尾。细则见 [game-tools-v0.md](./game-tools-v0.md) §2.2。

#### 8.3.1 兑现：宿主内置静态服务（2026-08-01，落地即成新判决）

**缺省从「一条命令」改成「一条运行路径」。** `game.project.json` 没写 `dev.server.command` 时，
宿主在**本进程内**起一份绑 loopback、用临时端口的静态服务，把「自带运行时的页面 + 已解析好的
清单」送给 webview；工程根因此**不需要 `package.json`、不需要装依赖、不需要联网**。
声明了 `dev.server.command` 的工程走它自己那条路，一个字都没动——**内置服务是缺省，不是唯一**
（`python3 -m http.server` / `npx vite` / `./scripts/dev.sh` 这些形态仍是长期支持的一等公民）。

三条产品理由（已定，不再讨论）：极简定调容不下「画个绿方块之前先装一分钟依赖」；
「声明式清单须渲染器无关」意味着清单是纯数据，工程里不该有 `package.json` 这种宿主耦合物；
零安装 = 零网络 = 空目录到出画面是秒级，这才配得上「同一条消息里建完就跑」。

落地的六个面：

1. **运行时怎么到页面上**：`packages/game/src/runtime/browser-entry.ts` 由
   `bun build --target=browser` 单独打成 `dist/browser/page.js`（含 phaser，约 1.7 MB），
   构建期再发一份成普通 ESM 模块 `dist/browser/page-source.js`（导出全文字符串，
   `scripts/emitBrowserPageSource.mjs`）。Desktop 主进程 `import { GameBrowserPageScript }
from '@velaros-ai/game/browser/page-source'`，两条主进程工具链（electron-vite 与
   `scripts/dev/devFast.mjs` 的 esbuild）都只是在解析一个平常的 import。
   **phaser 内置不下载**：1.7 MB 与 codegraph / markitdown 那种按需下载差两个数量级，
   而「零网络」正是本判决的产品前提，把运行时挪到网络上等于自己拆掉它。
2. **清单怎么到页面上**：页面向 `/__velaros/boot.json?velarosScene=<id>` 取一份**已经在宿主侧
   解析完**的负载（工程 + 该幕的解析结果 + 资产清单 + 玩法脚本 URL 表）。解析留在宿主是为了让
   错误正文经工具通道直接回到模型手里，而不是变成页面里一句谁也读不到的话。
   **热更不是本批验收线**，但形态没堵死：每次 boot 都重新读盘，页面重载即取到新清单；
   将来加一条 SSE 播「清单变了」即可，负载形状与解析责任都不用动。
3. **安全**：`listen(0, '127.0.0.1')`；路由是闭集（首页 / 运行时脚本 / boot 负载 / favicon 204），
   文件只回送**上一次 boot 按清单声明过的**资产与玩法脚本，且请求路径必须与那张表的键逐字相等
   （不做路径 join，路径穿越在结构上不可能）；`Host` 头必须是本机（挡 DNS rebinding）；
   只认 GET/HEAD；只回闭集内的内容类型。根内确认与符号链接拒绝仍在 Desktop 侧
   （`createDesktopGameFileReader`），两侧各收窄一次。
4. **体检与运行门仍是同一个产地**：`resolveGameDevCommandCheck`（`GameTools.ts`）多一档
   `builtin-host` 并且永远放行——没有命令可跑就没有「命令跑不起来」。开跑门
   `assertDevCommandRunnable` 与舞台体检读的还是同一个返回值，界面侧一处都没有再判。
   `node_modules` 那一行改成 `Nullable<boolean>`：走内置服务时整行不渲染（缺席不用占位表达）。
5. **自举时不落任何额外文件**：这条判决的直接推论是**骨架就是清单本身**。`game:scene_edit`
   继续只写 `game.project.json` / 场景 / prefab / 资产清单，四条不变量一条没动——尤其
   I1「报告与磁盘逐字对应」之所以还成立，正是因为**没有新增任何未被报告的写入**。
6. **生命周期**：服务是一份 `GameManagedDevProcess`，与「工程自带 dev server」共用
   `GameDevServerController` 的起停（`game:stop` / 会话删除 / 窗口关闭 / mod 停用 / 能力重建）。
   它**不可能活过应用退出**，而且是结构上不可能：进程内的 `Server` + `unref()`，
   不需要任何终止命令，也就没有「终止命令抛错被吞掉」那个洞。

**eject 接缝（本批只留设计与文档，不实现）**：承认的代价是「工程能脱离 VelarOS 独立跑」
这条性质在第一阶段消失。保住它的口子是两个显式注入点——页面骨架 `renderIndexHtml` 与运行时
字节 `GameBuiltinDevServerOptions.pageScript`。将来的 `game:eject` 把这两样连同一份
`package.json` 落到工程里，再给工程写上 `dev.server.command`，**运行门那一侧一个字都不用改**
（声明了命令就走命令）。它天然满足 I1：eject 是一次普通的多文件写入，逐条报告即可。

**已知边界（写实，不藏）**：内置服务**不转译**。玩法脚本只直送浏览器可 import 的 ESM
（`.js` / `.mjs`）；工程声明 `.ts` 脚本时走 `scriptIssues` 如实说清并给出两条出路
（改写成 ESM，或声明自己的 `dev.server.command`）。宿主里放一个编译器就把「零安装」这条
产品判据还回去了。

---

## 附：本文引用的权威文档

| 文档                                                             | 管什么                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [kernel-contract.md](./kernel-contract.md)                       | 内核边界唯一裁决（四环 / §12 九条法 / §15 五层与四仓 / :184-191 空间可组装验收 / **§16 游戏能力域与 game 空间判决**） |
| [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)       | 仓库拓扑：终局四仓，「新领域一律是 Platform 里的包，不是新仓」                                                        |
| [mod-architecture-blueprint.md](./mod-architecture-blueprint.md) | 贡献点模型：九轴 + 壳三轴 + 三档信任梯 + 工具命名规则                                                                 |
| [package-extraction-map.md](./package-extraction-map.md)         | 新代码归属：能力进包，Electron/产品交互装配进 Desktop                                                                 |
| [agent-execution-hardening.md](./agent-execution-hardening.md)   | 工具 UX 宽容铁律与单源契约清单                                                                                        |
| [spaces-composable-dispatch.md](./spaces-composable-dispatch.md) | 空间分派查表化会师记录与接入清单                                                                                      |
| [game-scene-manifest-v0.md](./game-scene-manifest-v0.md)         | 场景清单 schema v0 逐字段定义                                                                                         |
| [game-tools-v0.md](./game-tools-v0.md)                           | `game:*` 六件套逐工具契约                                                                                             |
| [agent-lab.md](./agent-lab.md)                                   | 跑分练习场：套件、执行体、清扫、形态铁律                                                                              |
