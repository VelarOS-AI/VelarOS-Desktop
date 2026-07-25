# VelarOS 生态仓库拓扑与迁移路线

## 地位声明

本文档是"仓库怎么组织、什么时候拆、怎么拆、谁并行干什么"的权威裁决落仓,来自三轮 kernel 架构评审
(11-agent 边界评审 → 7-agent 域宪章 → 5-agent 重生架构)。它回答**物理拓扑**问题,不重复内核契约
与贡献点模型的语义定义。分工:

- [docs/kernel-contract.md](kernel-contract.md)(内核契约)——定义 `kernel-protocol` / SDK / Host、
  module lifecycle、capability registry、permission broker、event/state/ref。本文只引用协议
  **作为拆仓依据**,不定义协议内容。
- [docs/mod-architecture-blueprint.md](mod-architecture-blueprint.md)(贡献点/万物皆 mod)
  ——定义 Kernel module descriptor 与领域 manifest 的两级注册、信任级、L0-L3 四层。本文只引用
  module host / domain loader **作为分发与联动机制**。
- [docs/workbench-product-architecture.md](workbench-product-architecture.md)(Workbench 专线)——
  Workbench 拆仓走它的 Phase 1-4 与分仓完成标准,本文不重复,只把它编进统一拆序。
- [docs/kernel-evolution-plan.md](kernel-evolution-plan.md)——本文**取代**其"长期优先级"排序
  (headless runtime / marketplace / 多产品共享内核从"长期"提为主线),继承其阶段内容目标。

> **2026-07-25 微内核终裁（覆盖旧拓扑）**：VelarOS-Kernel 只发布 protocol、SDK、Host 与 Service。
> Agent、Model、Workspace、Computer、System、Office、Browser、Memory 是单向依赖 Kernel SDK 的
> 可注入能力，Desktop / Workbench 是产品装配者。旧表中把 `agent-runtime`、上下文治理、Memory、
> Model、Workspace、System/Office/Computer 装进 Kernel 仓并改名为 `@velaros/kernel` 的方案失效。

**当前状态**：相关独立仓已经建立，但 Kernel 仓仍保留若干迁移前能力包，Desktop 也仍有旧装配
适配。当前 landing 是“新 module ABI + 首批注入端口”和旧路径的分阶段兼容迁移；只有源码归属、
发布依赖、import 棘轮和独立产品验证全部收口，才可称对应能力完成硬切。

---

## 一、终局发布边界

以下是必须独立演进的发布边界；是否把若干设备能力放在一个物理仓，可由实际发布节奏决定，但不得
恢复 Kernel 反向依赖：

| 仓 / 发布边界 | 主职责 |
|---|---|
| **VelarOS-Kernel** | `kernel-protocol`、`kernel-sdk`、`kernel-host`、Kernel Service；仅通用 module/capability/permission/event/state/ref |
| **VelarOS-Agent** | Agent loop、tool registry/executor、Agent session、context、planner/observability 投影 |
| **VelarOS-Model** | provider/runtime、模型目录、请求响应适配；经 Kernel SDK 注册 |
| **VelarOS-Workspace** | workspace scope、事务、文件/项目能力；拥有并解释 Workspace `ScopeRef` |
| **VelarOS-Device** | Computer / System / Office 等可独立启停、可 sidecar/worker 隔离的设备能力 |
| **VelarOS-Browser** | browser runtime + browser capability |
| **VelarOS-Memory** | Memory / Knowledge 产品与 Kernel adapter |
| **VelarOS-Workbench** | 独立 IDE 产品；选择 Agent/Workspace/Model/Browser 模块 |
| **VelarOS-UI** | `@velaros-ai/ui` + `@velaros-ai/conversation-ui` |
| **VelarOS-Desktop** | Electron reference product；窗口、托盘、更新、renderer 与产品 composition |

`packages/agent-runtime` 是 VelarOS-Agent 的迁移源，不再改名为 Kernel。真正的 Kernel 由
protocol + SDK + Host + Service 组成；Agent、Workspace、Computer 等均通过 module descriptor
接入。

**VelarOS-Extension 浏览器插件单开一仓**(用户裁决 2026-07-25):现 `extensions/**` 的网页 agent
扩展升格独立项目,**与内核绑定成为一个整体**(kernel-bound:消费 Kernel client + Agent capability
wire,不自带第二真相);
产品定位=**注入日常(system)工作区 + project 空间的轻量写码编辑子集**。宿主×空间按需注入矩阵
与「注入轴必须保持开放可拓展」铁律见 kernel-contract.md(desktop=全三+未来自定义;workbench=
增强 project+可能的 browser 简化版;extension=system+轻量 coding)——空间是可分发能力包,同一
空间可按能力位裁剪成子集注入不同宿主,任何宿主不得烧死封闭枚举。

**VelarOS-Memory 已确认终局独立仓**。Memory/Knowledge 的实现、DDL 与 adapter 归 Memory 发布边界；
Kernel 只看到它注册的 capability/service/event，永久零 Memory 领域 import。

**新迁移序**：① Kernel protocol v2 + SDK + Host/Service；② 在现有物理布局中翻转
Agent→Workspace/Computer/Model 等硬依赖；③ Desktop / Workbench composition profiles 切到模块装配；
④ 聚焦验证通过后按 Agent、Model、Workspace、Device 能力各自发布节奏迁出；⑤ 删除 Kernel 仓的
迁移前副本。先解耦再搬目录，避免把旧耦合原样固化进更多仓。

浏览器**先拆**的理由:技术风险最低。CDP 是**能力超集非降级**——真实 cookie jar/下载/权限/PDF 恰是
Electron WebContents 不具备的;零件全在,只缺 `CdpBrowserRuntime` 一个净新建装配体;cloakbrowser 已是市场
插件 0.3.32,分发协议现成路已踩通。浏览器先拆还能**先跑通能力包联动协议**,为后续所有能力包铺路。
浏览器拆分得到的能力包联动经验继续复用，但不再决定微内核边界。

---

## 二、Monorepo 孵化簇布局

现在就把目录重排成**终局仓界的镜像簇**,每簇 = 未来一个仓的整目录集合:

```
apps/desktop/            ← Electron 产品壳与 composition profile
../VelarOS-Workbench/    ← 已硬切的独立 Workbench 应用、产品包与发行线
packages/kernel-protocol/  ← 通用 module/capability wire schema
packages/kernel-sdk/       ← 模块作者 SDK
packages/kernel-host/      ← lifecycle / registry / permission / event / state
apps/kernel-service/       ← 独立共享服务与 Local RPC binding
packages/agent-runtime/    ← VelarOS-Agent 迁移源；不再改名为 Kernel
packages/model-runtime/    ← VelarOS-Model 迁移源
packages/workspace/        ← VelarOS-Workspace 迁移源
packages/computer-*/       ← VelarOS-Device 迁移源
packages/system-tools/ packages/office-tools/
../VelarOS-Memory/packages/memory/     ← 长期记忆、DDL 与治理单源
../VelarOS-Memory/packages/knowledge/  ← 工作区知识与向量检索
packages/browser-core/   ← browser-runtime host 无关半壁 + CdpBrowserRuntime
packages/browser-tools/
```

**包组织三原则**(用户裁决 2026-07-23,详见 [kernel-contract.md](kernel-contract.md) §12):一包一义 /
组合式装配(原子包单一职责,组合包只做组装不含逻辑,依赖树即分层强制)/ **门面收口**——对外只保留
少数重要分区(Kernel SDK/Protocol、Agent、Workspace、Memory、Browser、UI 等能力门面)，
上表中 kernel-host / browser-core 等**原子包是内部实现细节**,
不进公开文档、不背 semver、外部禁止直依;semver 纪律只压在门面上。

### 铺路四规则(全部机械可查)

1. **arch-guard 簇边界棘轮**——仿 `packages/arch-guard-velaros/src/checks/architecture/workbenchProductBoundary.ts`
   现成模板(本周 7dd9107e1 落地):最小 Kernel 包禁 import Agent/Model/Workspace/Computer/System/
   Office/Browser/Memory 与 Electron/Desktop；能力模块只准依赖 Kernel SDK/Protocol 和自身声明依赖；
   Desktop/Workbench 只准经包入口与 composition profile 消费各簇。
   违规计数**只减不增**。

2. **契约以 dist 产物交换,不以源码可达性交换**——这是**今天就会断的点**:
   `tools/agent-lab/check-schemas.mjs:16` 直接 `import { browserTools } from '../../packages/browser-tools/src/Collection'`
   (源码路径),拆浏览器仓即断。孵化期必须改成消费各包 **dist 的 schema bundle**
   (`baselines/browser-input-schemas.json` 随包产出),且**双边 CI 各跑一半**:浏览器仓生成基线随包分发,
   Agent/integration 仓消费 dist 产物。同理 agent-lab 的 friction 门也靠 monorepo 源码可达性,
   不产物化则拆仓日质量门整体失明。

3. **`workspace:*` 就位**——各包补 `publishConfig`,`bun publish --dry-run` 进 check 链;
   全包现为 0.1.0、无 publishConfig、prepack 链脆弱,dry-run 门会一次性暴露发布债,越早跑越好。

4. **拆仓日 = `git mv` 整簇平移,零改动清单**——平移物:整簇目录、领域 schema 基线文件、
   module/domain manifests、agent-lab 电池(browser 旅程电池随浏览器仓走,Agent friction 主门随
   Agent 发布边界走)。**需要改动的只有**:
   root `package.json` workspace 列表、CI、版本引用从 `workspace:*` 变 semver。历史无法带走(仓库 5 天前 squash
   封存,`git filter-repo` 保历史已失效)——拆仓靠簇边界纪律,不靠历史考古。

---

## 三、每仓拆仓触发条件与完成标准(机械判定)

拆仓不是排期到点,是**触发条件全满足才拆**。触发条件是防线:任何"先拆了再补"都会把双仓漂移变成常态。

### T1 拆 VelarOS-Browser

触发条件(全部满足):

- `CdpBrowserRuntime` 在**无 Electron 的 node 进程**跑通 agent-lab browser 旅程电池(连 kernel serve 或 harness 直驱);
- arch-guard `browserClusterBoundary` 零违规且**稳定 ≥2 周**;
- `check:schemas` 消费包 **dist bundle** 而非源码;
- `bun publish --dry-run` 双包(browser-core + browser-tools)通过;
- **裸 `node require('@velaros-ai/browser-core')` 不炸**——electron 急切值导入已消(engines 里 nativeImage/net.fetch/
  BrowserWindow 三处值调用是侦察点名的第一个会炸的点)。

完成标准:Desktop 一个完整发布周期内以发布版(registry 或钉版本 tarball)消费浏览器包,friction 门绿。

### T2 拆 VelarOS-Kernel

Kernel 基础独立不再等待 Agent 会话权威搬迁；触发条件是微内核本身闭合：

- `kernel-protocol` v2、`kernel-sdk`、`kernel-host` 独立 build/typecheck/test；
- descriptor 依赖解析与 `register→activate→ready→suspend→dispose` 生命周期通过故障回滚测试；
- permission broker 默认 deny，任意 capability dispatch 无旁路；
- event stream、namespaced state、`ScopeRef` / `ResourceRef` 有协议快照；
- 最小 Kernel 包对 Agent/Model/Workspace/Computer/System/Office/Browser/Memory 零 import；
- Kernel Service + Local RPC 在无 Electron 进程中运行，两个 mock module 可独立装配和调用；
- `bindWorkspace` 从 Kernel protocol 物理删除。

完成标准：干净机器（无 Electron）启动 Kernel Service，装配两个 mock capability module，完成
握手、权限、调用、事件、suspend/dispose 与 stale rejection。带工具调用的聊天是 Agent 模块验收，
不是 Kernel 独立验收。

### T3 拆 VelarOS-Workbench

沿 [workbench-product-architecture.md](workbench-product-architecture.md) 的 **Phase 4 分仓完成标准**判定:
产品源码零 `apps/desktop/src/main/**`·Desktop store·裸 IPC import；只经 Kernel client/SDK 与
Agent/Workspace/Model 等发布门面装配。独立 dev server 连 Kernel Service 跑通编辑+运行+AI 补全旅程。
完成标准：Workbench 可不启动 Desktop 独立开发、调试和发版。

### T4 desktop 残余

T1-T3 全完成后,根仓即 desktop 仓,无触发条件,改名收尾。

### VelarOS-Memory(禁拆条件)

**记忆树重构 landing + DDL 收回包内之前,禁止拆 memory 仓。** 现行 DDL(`MemoryTreeSchema.ts` /
`Migration001Initial.ts` 的 snapshots 表/单库/零加密)是判了死刑的旧模型;第六轮修订模型(TreeDiff 链权威/
五物理根/DEK 三层密钥)实施未开始。此外记忆树评审已抓 1 个 P0(stable_key 碰撞 → Dream 永久砖化)+ 5 个 P1
未修。**次序铁律:先修 P0 砖化 bug、落重构,再谈产品化与拆仓**——在有 P0 的地基上盖第二栋楼是火力自杀。

---

## 四、kernel 独立分发

**形态 = `kernel-protocol` + `kernel-sdk` + `kernel-host` + `velaros serve` 守护进程**；`packages/cli` 长出 `serve`(守护)/
`run`(单发,进程内临时 kernel)/`chat`(REPL 客户端)子命令。

**`bun --compile` 单二进制推迟**:`better-sqlite3` / `@lancedb` 的 `.node` 原生模块无法内嵌,首发别碰。

**真实用户三类(不做通用聊天产品)**:①能力模块作者；②Desktop/Workbench 等官方产品；
③外部编排系统。`velaros serve` 是共享模块微内核，不是又一个聊天 app。对话验收由 Agent 模块负责。

- **Kernel 零账户/模型逻辑**：BYOK、CloudSessionAccess、托管额度和模型密钥归 Model/Cloud 模块；
  Kernel 只提供 permission/secret capability 的调用边界，不读取 provider key，也不因登录状态改变
  自己的 module ABI。headless 对话产品由 Agent + Model 组合提供。
- **数据根 resolver**:`--data-root` flag > `VELAROS_DATA_ROOT` > `~/.velaros`(平台默认)。Desktop 注入 userData
  路径作为它的数据根,取代 StoragePathService 的 `app.getPath` 依赖。
- **单写者 lockfile**:`<data-root>/run/velaros.lock`(pid+启动时间,flock)。第二个启动者 fail-fast 或降级为协议
  客户端连现任。今天**零跨进程锁**(无 `requestSingleInstanceLock`、无数据根 lockfile、folders.json LWW),这是
  kernel 收权的第一块砖。
- **schema 版本门**：Kernel 只管理 namespaced state 的 envelope/version；各模块迁移自己的 schema。
  同一 namespace 仍由 Kernel Service 单写，旧模块版本不兼容时拒绝激活。
- **endpoint 发现文件迁数据根**:从 `tmpdir()/velaros-hooks-endpoint.json`(现状会被 Desktop/kernel 互相覆盖)
  移到 `<data-root>/run/endpoint.json` 0600——发现即按数据根隔离,防多实例互踩。

---

## 五、浏览器仓联动协议(防版本地狱)

协议 = web 桥先例 × mod manifest,抄现有 `apps/desktop/src/main/external-agent/WebConversationToolService.ts` 的三元组
`protocolVersion` / `contractId` / `catalogRevision`,三层:

1. **装载期**:浏览器能力包 `KernelModuleDescriptor` 声明 Kernel API version 与 capability
   requirements；Browser 自己的领域 manifest 再声明工具目录。Kernel Host 判定 ABI 不兼容 →
   **拒载 + 可读诊断**("需 kernel ≥1.4,当前 1.2,运行 velaros self-update"),
   绝不静默降级。**无求解器、无 pack↔pack 依赖轴**(整合包 = lockfile 不写求解器,成交稿裁决原样适用)。
2. **运行期**:Browser 模块激活上报 `catalogRevision = sha256(工具 schema bundle)`；Agent/Browser
   capability adapter 每次工具派发校验，
   **失配 → denied + 回传最新 revision 触发续租**(客户端/会话刷新目录),**不崩**——照抄 web 桥
   `resolveCatalog` 的续租动词(现为 10min / 6 轮强制续租)。
3. **滑动窗口**:kernel N 支持 pack N±1,**窗外拒载**给升级指引。同 major 内 kernel-protocol 只增不改;
   老包配新 kernel 必须能跑(协商降能力);新包配老 kernel 必须拒载。不可变的是 `BrowserPageDriver` 契约与
   `BrowserToolContext.browser`(`@velaros-ai/browser-tools` 的 `src/Types.ts`——该包已随拆仓迁出至 browser 仓
   `../VelarOS-Browser/packages/browser-tools/src/Types.ts`,是该契约的唯一权威定义)——改它们 = protocol major。

**登录态两界永不互通是物理不是 bug。** Electron `persist:velaros-browser` partition 与 CDP profile 是两套独立加密
存储,用户在 Desktop 登录的站点在 headless 浏览器包里就是未登录。任何"桥接"尝试都是死路,这是产品事实写进文档。

**headless 登录墙出口**:`CloakBrowserLauncher.ts:189` 写死 `headless: true`,所以 headless 撞登录墙有两个合法出口
——①**协议级阻塞确认通道**(dialog / download / 权限 / 登录墙**四合一**,进 kernel-protocol v1);②可见外部 Chrome
(`CdpExternalBrowserLauncher` 真 Chrome 协助登录)。

**分发协议基建 = 现有插件市场**(`apps/desktop/src/main/resources/AppResourcePluginInstaller.ts`:manifest + sha256 + staging 原子
rename + 热激活)，应下沉到独立 distribution/marketplace service，而不是 Kernel Host。该服务**补三样**:
Ed25519 签名(挪用 invite-code 基建)+ 版本化寻址
(去 latest-only,语法包 latest/download 不钉版本的坑已踩过)+ `AppResourcePluginId` 闭集开放化。cloakbrowser 引擎
产物 + 工具 schema bundle + `CdpBrowserRuntime` 模块 + manifests 打进 tar.gz；distribution service
下载验签后交给 Kernel Host 注册。

> **成交稿显式修订**:engines enforcement 从 M5 **提前到拆浏览器仓时点**——浏览器独立仓一拆就有真消费者,
> 签名/版本化寻址/回滚三件套必须在拆仓前就绪。

---

## 六、记忆产品版本策略

记忆库是**独立产品("AI 应用的数据库")**,双态一核:嵌入式引擎为本体(SQLite 态是正宗)、`velaros-memory serve`
为薄壳(Redis/server 态是它的一个 host)、`--mcp` 投影。差异化 = Evidence 溯源 + Dream 消化器 + TreeDiff 版本化投影 +
可证明擦除(crypto-shred)。

**三条版本轴,互不混用**:

- **wire 协议**:整数版本 + 能力旗(记忆三端口的方法目录);
- **数据根格式**:代际号,**只进不退**(五物理根 + DEK 三层密钥的存储布局);
- **npm semver**:`@velaros-ai/memory` 包本身的发布版本。

**兼容矩阵只存在于 `@velaros-ai/memory-adapter-kernel` 的 peer 声明**——适配器归记忆产品仓所有(像数据库驱动随
数据库发行)。**kernel 对 memory 永久零 import 行**(arch-guard 棘轮锁,agent-runtime 今天已是零 import),
所以"kernel × memory 兼容矩阵"退化为**一列**:只有适配器的 peer 区间需要维护,kernel 侧无矩阵。

**四步走**:

- **Step0 边界宣告（已完成）**：`@velaros-ai/memory` 独立包 + 三端口纪律(turn-context 源注册 / 工具族注册 / 会话事件订阅)+
  arch-guard 零 import 棘轮。
- **Step1 memory-tree 在产品边界内实施**:第六轮模型重构,**先杀 P0**(stable_key 碰撞砖化)再清 5 个 P1;
  DDL 收回包内(自迁移通道)。让第一份实现天生长在产品边界内,而不是先在 Desktop 里长歪再搬家。
- **Step2 serve 壳 + CLI**:嵌入式库装进自带迷你 host,`velaros-memory serve --mcp`。
- **Step3 pi 扩展 + MCP 投影 + npm 公开发布**:**外部消费者出现即拆仓**。web 桥官网模型的 `save_memory` 已是
  第一个外部大脑消费实证;第二个非 Velar 消费者出现 = 独立生命周期 + 独立营销 + 拆 `VelarOS-Memory` 仓的触发点。

---

## 七、并行工作流与防踩踏

| 工作流 | 范围 | 独立性 | 契约冻结点 |
|---|---|---|---|
| **WS1 微内核基础** | protocol v2、SDK、Host/Service、module lifecycle、permission/event/state/ref | 最高；不碰产品域 | Kernel module/capability wire |
| **WS2 Agent 注入化** | 移除 Computer/Workspace/Model 硬 import；Agent tools/session/context 归 Agent capability | 中；聊天链最危险，影子双跑切权威 | Agent capability protocol |
| **WS3 能力模块** | Workspace、Computer、System、Office、Browser、Memory 各自 module adapter 与独立发布 | 高；可按 owner 分工 | 各 module manifest/capability protocol |
| **WS4 产品装配** | Desktop / Workbench composition profiles、Local RPC client、旧直连删除 | 中；共享装配热点需串行合流 | 产品 profile + Kernel client API |

唯一允许的共同依赖是 Kernel SDK/Protocol；Agent/Workspace/Browser/Memory 等领域 schema 不得横向
复制进 Kernel protocol。

**校准常数原样搬,禁止顺手重估**:治理窗口 `min(模型窗口, 200K)`、handoff 阈值 35(两簇实测校准,原 70 是拍的)、
租约 10min/6 轮、会话上限 32、压缩水位数学 16 单测。这些是几十小时真机实验换来的**实验数据不是架构意见**——
**只能被新实验推翻,不能被新架构删除**。

### 防踩踏三层机械门

1. **簇所有权对 staged diff 跑**:仓根放 `workstreams.json`(簇 → 目录 glob → 负责实例),arch-guard 新增
   `workstream-ownership` 检查,对 `git diff --cached --name-only` 跑——把 codex WIP 暂存进 index 的坑变成机械拦截。
   一次提交只许落在一个簇 + 共享白名单。
2. **每簇 import 方向棘轮**:仿 workbenchProductBoundary,配数值棘轮基线(违规计数只降)。
3. **跨簇只走 dist 产物 + 协议包版本**,禁 src 深路径 import——信封稳定即互不踩踏。

**回归门两级**:每簇有自己的**便宜门**(协议簇 = check:schemas + 契约快照 diff;记忆簇 = memory 电池 + check;
renderer/会话簇 = chaos 电池 + 渲染测试;治理簇 = context 电池 20min);**进 main 必过全量 friction**
——45min 真机门是**合流门不是每簇日常门**,**两实例各自绿 ≠ 合起来绿**。

**热区收缩**:`apps/desktop/src/main/bootstrap/Composition.ts`(1397 行,全仓最大共改热点,web 桥 80 行装配也在里面)拆成
`composition/<domain>.ts` 每簇一文件;`bun.lock` / `package.json` 依赖变更定为**基建簇独占的"例外事件"**
(依赖变更当代码评审)。

---

## 八、原生 ABI 分叉警告

root postinstall 的 `electron-rebuild`(Electron ABI)与 `kernel serve` 的 Node/Bun ABI 在同一 monorepo **同时开发
会互踩 `better-sqlite3` 构建产物**——孵化期就会咬人,"Desktop 和 serve 同机开发"会日常性炸。需 **per-target 构建
目录隔离**(或双 `node_modules`),否则 ABI 分叉会污染两侧。这是孵化期第一天就要立的隔离,不是拆仓期才处理。

---

## 九、落仓与互引

- 本文挂进 [docs/readme.md](readme.md) 索引。
- 更新 [kernel-evolution-plan.md](kernel-evolution-plan.md):声明其"长期项"已提为主线,并互引本文的拆序与触发条件。
- kernel-contract.md 与 mod-architecture-blueprint.md 落仓时,把本文引为"拓扑与拆仓依据",三文互引不互相推翻。
- 清死文档:`docs/web-agent-bridge.md` 仍描述代码里已死的 desktop-owned 双模式(现 `surfaceOwner='provider'` 独值),
  重构期两实例并行时文档滞后 = 对方按死文档施工,应随会话权威搬迁一并清理。

### 正名运动(拆仓前一次清完)

- **kernel 四重撞名**:`WorkbenchKernelPort` 的 Kernel(终局运行时 owner)/ `WorkbenchEmbeddedKernel`(工作台 UI 核)
  / `Kernel.tool.ts`(workspace 事务内核)/ agent 执行引擎。给独立 kernel 包命名前必须正名。
- **memory 三重撞名**:`agent-runtime/src/agent/memory/`(编码提示词段,记忆树文档已判删)/ ContextMemory*
  (文档明确它是"上下文工作集"不是记忆)/ `@velaros-ai/memory`(记忆树本体)。
- `agent-runtime/src/kernel/` → `session-controller/` 消 kernel 撞名。
