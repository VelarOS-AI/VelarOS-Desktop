# VelarOS「万物皆 Mod」架构总体重组 — 蓝图 v6

> **文档血统**:本文 = 成交稿 v3(经两轮对抗评审、用户批准的定稿)忠实落仓 + 三轮 kernel 重生评审带来的 v4 修订。
> v3 原文长期只存在于个人 plan 缓存(`cached-nibbling-feigenbaum.md`),从未落仓,违反本仓「团队知识一律写 docs/」的约定,并行开发实例看不到——本次落仓即为补齐。
> **阅读约定**:v3 原有的 `【v2 …】`/`【v3 …】` 标注是两轮对抗评审的取证与裁判记录,原样保留;`【v4 修订】`/`【v4 新增】` 是本次基于三轮 kernel 重生评审的增补,**显式标注、不静默改写 v3 原意**。完整变更表见文末「附录 A:v3→v4 修订历史」。
> **落仓关系**:本文落 `docs/mod-architecture-blueprint.md`,应挂进 `docs/readme.md` 第 2 区块「技术与架构」,与 [`kernel-evolution-plan.md`](./kernel-evolution-plan.md)(纵向分层)、[`kernel-contract.md`](./kernel-contract.md)(冻结契约清单)互相引用,三文互引不互相推翻。

> **【v6 修订，2026-07-29 进程拓扑判决】**：上游判决 = [kernel-contract.md](./kernel-contract.md) §15。
> 对本蓝图只有**三处改判**：① **mod 生命周期唯一 owner = Agent 平台主干的 Loader**（pack 管理从
> Kernel 收归主干；**两级注册机语义不变**，只是第一级 owner 正名）；② **分节单文件 manifest**
> `velaros.mod.json`（module / agent / ui 三节，各 owner 只读各节）；③ **五套扩展系统
> （skills / 自定义 agent / 插件市场 / agent pack / 壳级扩展）收敛为单一 mod 轴**。
> **其余全部沿用不重写**：两级注册机（3.4）、九轴、拦截 seam 与开放数据面（裁决 9）、
> partial-activation 与 requiredAxes、engines 双轴、数据生命周期契约（3.7）、entitlement 轴（3.9）、
> 语义治理（裁决 5）与信任级（裁决 8）**一字不改**。完整判决与「为什么」见 **[§八 v6 修订](#八v6-修订2026-07-29-进程拓扑判决)**。
> 另：v5 及以下各处「Kernel 是独立共享**服务**」的进程形态表述，一律读作**进程内 Kernel 库**
> （共享靠 `velaros serve` 部署模式，见 kernel-contract §15.3）。

> **【2026-07-29 同日两项配套判决，均为「用既有轴装，零新机制」】**
> ① **记忆后端 mod 化** —— 后端三档（`memory-files` bundled 恒装·权威层 / `memory-vector` 市场可选·
> 派生索引 / `memory-tree` 未来档），向量库降位可选派生索引，卸载只删索引、权威内容零丢失，
> 项目记忆随 git 住 `.velaros/memory/`。**不新增贡献轴**，走 capability token。全文见
> **[§九 记忆后端 mod](#九记忆后端-mod2026-07-29-判决)**，上游 kernel-contract §15.7。
> ② **设置页 mod 化** —— mod 经 `ui` 节 `ui.settings` 声明式贡献设置，产品壳解析、装了才出现、
> 停用不清值；用户视图仍按功能领域组织。落 **[§3.5 的 2026-07-29 实施细则修订](#35-设置页--mod-注册表v2-缓和用户心智)**。
> 二者**不改九轴、不改分节 manifest、不改 3.7 契约**。

> **当前边界**：Kernel 以库形态提供通用 module host/lifecycle、protocol、capability registry、
> permission broker、event stream、namespaced state 与不透明引用。Agent、Model、Project、
> Project、Computer、System、Office、Browser、Memory 是可注入模块，Desktop/Workbench
> 只做产品装配。模块 Host 不拥有领域 manifest 或 extension API。

> **【2026-08-24 Desktop 实施基线】**：官方 Mod 源码闭集是 `system`、`project`、`browser`、
> `memory`、`web-search`、`office`、`computer-use`、`agent-engines`、
> `web-agent-bridge`、`scheduled-tasks`、`flagged-tasks`、`cli-connectors`。每个目录都强制持有 identity / manifest / main / renderer
> 三个注册点，空轴也明确注册，不以特殊 import 替代。Memory、Web Search 与 Scheduled
> Tasks 的 tools / toolCategories / skills 由 manifest 声明并由 bindings 绑定；Office 同时
> 贡献 tools 与 `codeViewerPreviewRenderers`；Computer Use Mod 负责工具和权限组合，
> 其平台 runtime 由资源插件单独下载。Flagged Tasks 拥有 `task:flag`、问题账本服务、IPC
> 与 `flaggedTaskSuggestion` 对话建议卡（不是待办/定时任务）；CLI Connectors 拥有 connector registry、tools、settings 与 IPC。
> 代码理解是 Project Mod 的内置能力；`@velaros-ai/development` 仅保留可复用语言服务运行时，
> CodeGraph 安装后增强同一个 `project:query-code` 工具，不形成第二个 Mod 或工具身份。
> Kernel/Agent loop/chat/execution/security/storage、资源插件安装器、Mod Loader 与共享 CLI
> process port 仍是 Host 地基，不下放给业务 Mod。
> `identityCatalog.ts` 是 renderer/main 可共读的纯身份闭集；`catalog.ts` 会物化 bundled
> manifest/bindings 与发行策略，只属于 main/构建侧。renderer 经后者做同构校验会把
> Node 工具实体拖入 Web 构建，属于进程边界违规。

---

## 零、两轮评审结论摘要(为什么定稿长这样)

**第一轮元结论**:方案骨架(VS Code 式声明贡献、小内核、绞杀者迁移、不写求解器)扛住了全部攻击,无一条主张被驳回致其作废;炸点集中在「规格不完备」与「几处教条化过度宣称」。多数 P0 经裁判降级为 P1(修复是文档/分层级,几乎零架构返工)。据此补了三个真结构性缺口(mod 数据生命周期、空间运行时主体归属、安全模型提到设计层)、拆穿三处过度宣称(壳级 UI 非纯数据、空间验收铁标不可测、installer 复用假设)、修正兼容轴(砍 mod↔mod 求解、补 mod↔内核 engines)。

**第二轮元结论**:骨架稳定,全部 MINOR_FIXES。第二轮又抓到一个真该做的结构调整 + 一批代码取证的编辑级矛盾,定稿已全部并入:
- **拆掉 M0 巨型单闸**(原 M0 打包 8 项跨包深水区又加硬闸「M0 未过不进 M1」,会把整条路线图串死):把与 mod 化正交的既有技术债(risk-gate 单闸 / ChatSession 双形状 / ToolContext 死锁病灶)剥离为**可并行的独立前置任务 P1-P3**,各自可交付、不阻塞 mod 主线;mod 主线真正的前置只剩空间分派单源化。
- **砍掉 YAGNI 违规的占位**:depends/conflicts 不预置进冻结 schema(靠 manifestSchemaVersion 平滑加);engines 字段留但兼容拒载 enforcement 随 M5 激活;storagePartitionKey 映射层不塞进前置(承不住 v6 三分区非对称安全语义,且唯一消费者是不 ship 的影子实验);i18n 运行时合并链随 M5(M2 只定字段形状)。
- **修正代码取证的矛盾**：工具的领域身份使用 `namespace:tool` canonical ID；provider 若不接受冒号，只在传输边界可逆编码为 `namespace__tool`，不得改变注册、策略、日志与持久化身份。permissions「走七门决策模型」是范畴错配（七门是可见性门，行为 enforcement 由权限层负责）；`spaces` 轴含壳级图标/切换器组件引用（非纯内核级，icon 须 data 化为 icon-id）；注入防护无既有缝可复用（系净新建，随 M5）。

> **【v4 历史记录】** 2026-07-23 三轮 kernel 重生评审曾把更深的域重划留入附录 B 待裁决；
> 2026-07-25 v5 已完成结案，附录 B 现在只保留结论，不再是开放问题。

---

## 一、背景:决策如何演变

### 1.1 三阶段演变
- **阶段一(硬编码)**:system/project/browser 三空间以枚举 `WorkspaceSpaceKind` 贯穿全仓,今仍有大量具体分派点(重灾区:会话成员身份 system=序号/project=路径/browser=URL 散写在 chatSessionFactories/Persistence、切换器 chatSpaceSwitcherModel、scheduler、memoryScope、onboarding)。**注:方案不再引用「约 400 处/127 文件」这类未经机械口径界定的数字——迁移里以棘轮基线(见 3.6)机械计数为准。**
- **阶段二(声明式碎片自发生长)**:toolSpacePolicy(工具↔空间规则表)、PromptFeatureManifest(执行模式声明)、definePage(路由注册)、TourDefinition(引导声明)、skills 文件式、CliConnectorDefinition、AppResourcePlugin——地基已铺半张,但彼此孤立,无共用 manifest。
- **教训实锤**:browser 空间「声明 space vs 运行态推断」双脑分裂→工具全隐身死锁(ToolContext.ts isBrowserModeActive 合取)。空间判定不单源,三空间就打架;mod 化不先单源则 bug 面 ×N。**修正认知(评审 C9):这条死锁病灶的真身是 ToolContext 里的运行态推断,不是被冻结的「七门决策模型」——后者是发现层的诊断投影,不是空间判定引擎。收敛病灶必须单独排期(见 M0)。**
- **阶段三(用户定调,2026-07-19)**:万物皆 mod 的个人 AIOS。官方设计内核+维护壳,一切功能作为 mod 声明并经注册机组合;设置页变 mod 注册表;开放 modApi;内置三空间自身也走 mod 注册。

### 1.2 与 kernel-evolution-plan.md 的缝合
既有《Kernel 演进计划》定义**纵向分层**(Kernel Service / capability module / product shell)。本方案是
**横向组合轴**,是其 Capability Registry 与 Kernel SDK 在「组合与生态」维度的施工图。模块先通过
Kernel SDK 声明 `provides/requires` 与生命周期；Agent 工具、Project/Browser space、壳级 UI 等领域贡献
再由所属模块自己的 registry 解释。两文落仓互引,不互相推翻。

> **【v5 修订】** Ring 0 是通用模块微内核，Ring 1/2 是按发布生命周期区分的能力模块，Ring 3 是
> 产品装配者。“kernel-isomorphic”仅指 `KernelModuleDescriptor`、生命周期、权限、事件、state/ref
> 这些通用轴；tools、promptFeatures、spaces、turnContextSources 等属于 Agent 与各能力模块，
> 不再被解释为 Ring 0 的领域贡献轴。

---

## 二、架构裁决

### 裁决 1 — VS Code 式,不是 Eclipse/OSGi 式
字面「万物皆运行时插件」(Eclipse/OSGi + 版本区间求解器)输给了「封闭内核 + 声明式贡献点」(VS Code)。本方案取**万物皆声明**:mod 主体是数据,代码钩子是被严格圈定的少数例外。

### 裁决 2 — 内核线(永不 mod 化)
1. module descriptor/schema 与版本协商；
2. capability registry 与确定性依赖解析；
3. `register → activate → ready → suspend → dispose` 生命周期和失败回滚；
4. protocol / RPC / SDK 与通用调用信封；
5. generic session/run identity；
6. permission broker（默认 deny、不可旁路）；
7. event stream；
8. namespaced state 与 storage projection 接口；
9. opaque `ScopeRef` / `ResourceRef`；
10. isolation policy（in-process / worker / sidecar）与 health。

Agent 主循环、工具单信封、turn-context、会话/Folder 持久化、上下文治理、ForgivingSchema、
browser runtime、Workbench editor、memory/knowledge 都不在本清单。它们属于各自能力模块，
可以复用 Kernel SDK，但 Kernel 不反向 import 或解释其领域 schema。

Kernel Host 内的 module loader 只负责上述通用 ABI；“安装市场资源”“解释 Agent tools/
promptFeatures”“解释产品 spaces”“渲染壳级 UI”等 loader/registry 分别属于分发服务、
Agent 模块、能力模块和产品壳。旧 ModManifest 必须迁移为
`KernelModuleDescriptor + domain manifests`，但不能继续长成 giant 全域 manifest。

### 裁决 3 — 冻结分级
- **Kernel 立即冻结**：module descriptor、生命周期、capability call envelope、permission decision、
  event envelope、namespaced state、`ScopeRef` / `ResourceRef` 与 protocol version。
- **领域协议各自冻结**：turn-context、ForgivingSchema、工具结果单信封、存储 v6/folders.json
  注册表分别由 Agent/Project 等 owner module 管理，不进入 Kernel protocol。
  - **【v2 修正 C9】** 去掉「git 考古证明其稳定」的措辞(仓库历史 5 天前被 squash 封存,不足为证)。冻结依据改为:单源性 + 窄公开缝 + 当前无平行实现。冻结不等于禁改,而是「改动须走 ADR」。
- **窄缝冻结**：上下文治理只冻 Agent 模块的 ProviderRequestCompiler 出口 + residentTools schema；
  权限领域词汇由 Agent/Project 模块维护，最终 decision 仍经 Kernel permission broker。
  - **【v5 修正 C13】** residentTools 的 schema 与合并算法归 Agent 模块；space mod 贡献本空间
    常驻集数据，Kernel 不解释该清单。
- **先收敛再冻结(重组主战场,各有里程碑归属)**:
  - a) 破坏性风险判定内联散落(Execute.tool 的 dangerousReason、commitGating 各自算 risk)→ 收敛成统一 risk gate 单闸(M0);
  - b) **【v2 认领 C 归属】** 工具注册装配主链(ToolCollections 类别映射可冻,集合成员与 tool-space-resolver 仍漂移)→ 稳定注册 API 在 M1 随注册机定型;manifest 的 tools/toolCategories 贡献轴建在其稳定面上,不建在漂移内容上;
  - c) ChatSession core/renderer 双形状统一到单一派生源(M0);
  - d) **【v2 新增 C9】** 真正的空间判定(ToolContext 运行态推断,死锁病灶)收敛为单源,与 space 声明对齐(M0)。

### 裁决 4 — 不写依赖求解器,兼容轴修在正确的地方,且不预置零消费者字段
第一轮实锤:M5 前世界上只有 bundled 官方 mod(同仓、同二进制、同版本发布),它们之间的 exactVersion pin 是纯虚构、拓扑排序是死代码;真正会咬人的是 mod↔内核兼容——贡献点 schema「由官方定义与演进」必然会变,app 自动更新一次就可能静默炸掉全部已装外部 mod。**【v3 修正:第二轮 YAGNI 复查】** 但兼容拒载 enforcement 与依赖字段本身在 M5 前也没有真消费者(bundled 恒匹配),故只保留最廉价的向前预留:
- **mod↔内核兼容(字段 v1 预留)**:manifest 带 `engines.velaros`(semver 大版本判定,不需求解器)+ `manifestSchemaVersion`(单标量,VS Code 惯例,近零成本)。字段进 v1 schema 无妨(面向未来)。
  - **【v4 修订:enforcement 提前】** v3 把「兼容拒载」enforcement 全部推到 M5(理由:M5 前只有 bundled 恒匹配)。v4 改为**在「拆浏览器仓」那一刻激活**——因为浏览器能力包是**第一个真正独立版本、独立分发、会与 kernel 版本错位的外部能力包消费者**(它自带 catalogRevision + requiresKernel 语义,轮2/轮3 已定)。它一旦独立分发,「app 升级静默炸外部包」就从假想变现实,enforcement 不能再等 M5。这不推翻 v3「bundled 恒匹配无需 enforcement」的判断,而是承认拆浏览器仓提前制造了第一个非 bundled 消费者。
- **mod↔mod 依赖(不预置进冻结 schema)**:`depends`/`conflicts`/拓扑排序 **不写进 v1 ModManifest**;schema 演进靠 `manifestSchemaVersion` 平滑加字段,M5 真需要时再加。理由:方案自家 YAGNI 铁律=每贡献轴须有官方 mod 当场消费才准进 schema,而这两个字段明确 M5 前零消费者,焊进冻结 schema 违反此律。
- 整合包(modpack)= lockfile:精确枚举成员 + 版本 + 顺序,冲突复杂度推给整合包作者策展时解决,运行时只平铺加载 + 确定性顺序(格式与实现随 M4/M5)。

### 裁决 5 — 语义治理:AIOS mod 系统独有的第四道墙(v2 落地化)
传统包管理只管结构冲突;AIOS 里 mod 的消费者是 agent,冲突是语义的。**【v2 修正 C11】** 三件套全部改为可操作形态:
- **工具命名空间**：注册、策略、日志、持久化和 Mod manifest 一律使用 `<namespace>:<tool>` canonical ID，并在注册期做全局唯一性校验。provider 协议若限制字符，只在适配器边界生成可逆的 `<namespace>__<tool>` transport alias；模型回传后立即还原 canonical ID。禁止把 alias 写入业务状态，也不保留旧裸名兼容映射；冲突直接拒载。
- **提示词预算配额**:静态字节配额管不住运行期整段驱逐,且漏了大头(常驻工具 surface)。改为**挂靠现有上下文治理预算**(residentTools/ProviderRequestCompiler 已有的预算机制):mod 常驻贡献计入同一预算池,超预算由既有治理降级为按需通道(tooling:map/skill),而非新造一套静态配额双脑。
- **语义相近工具仲裁**:`conflicts` 按 modId 枚举在生态下不可维护。补**能力标签去重/优先级**:同 capability-tag 的多工具,注册期按 mod 优先级(bundled>signed>local-dev,同级按整合包声明顺序)择一暴露,其余降级或提示。
- **组合认证**:mod/整合包附 agent-lab 旅程电池;但认证成本模型见 3.6(不是每 mod×每内核版本全跑)。

### 裁决 6 — 官方功能自食狗粮(v2 按轴分层验收)
**【v2 修正 C1/C4】** 第一轮实锤:「官方外部同构、唯一区别签名信任级」在壳层原样失效——壳级贡献(pages/settings 渲染器/surfaces)携带 React 组件引用,是编译进 renderer 的代码,不是数据;外部 mod 贡献 UI 需要 renderer 侧代码加载+沙箱(VS Code 为此造了 extension host + webview 整套)。裁决按轴分层:
- **能力模块轴**(tools/toolCategories/promptFeatures/skills/connectors/providers/hookCommands/
  schedulerTasks/turnContextSources):由 Agent 与相应能力 owner module 校验和派发；验收铁标 =
  **删除专有代码路径、纯 manifest 数据 + 白名单内钩子重建**。
- **壳级 UI 轴**(pages/settings 自定义渲染器/surfaces/**tours【v4 归入】**):v1 **显式 bundled-only**;官方 mod 仍走「硬编码引用→注册表收集」;验收铁标=**硬编码引用路径删除、经注册表收集重建**。外部 mod 的 UI 扩展机制(代码加载/沙箱/React 版本契约)**另立项**,进待裁决,不进 v1。
  - **【v5 修订:壳级轴不经过 Kernel】** 壳级 payload(React 组件引用等)由产品壳的 extension
    registry 直接解释；Kernel 只报告提供该扩展包的 module 是否 ready。这样避免 giant envelope
    把 UI 产品语义重新灌进 Kernel protocol。
- **settings 特例拆两档**:config schema 分片=纯数据、外部 mod 可用、schema 驱动默认渲染(VS Code 式);自定义渲染器=bundled-only。这样外部 mod 至少能贡献设置项。
- **空间轴验收改可测双条件(C4)**:① `WorkspaceSpaceKind` 结构性硬分派点棘轮归零;② **「影子第四空间」实验**——仅用 manifest + 白名单内钩子(tool handler)+ 现有 kernel capability,不改内核一行,点亮一个假想空间(descriptor/身份策略/工具类别/常驻集/记忆前缀)。这是证明「mod 化 ≠ 枚举改名」的唯一硬实验。「删专有代码路径」指注册与分派路径(枚举 switch/硬编码引用),**不含功能的运行时主体**(browser 引擎实现不动,browser 空间 mod = 声明 + browser 工具族 handler)。

### 裁决 7【v2 新增】— 贡献轴的「数据同构等级」是 manifest 的一等属性
每个贡献轴在 manifest 文档里标注同构等级:`kernel-isomorphic`(官方外部同构,纯数据+白名单钩子)| `bundled-only`(v1 仅官方,组件引用编译在仓)。删除 3.2 旧稿「其余贡献一律纯数据」的全称宣称——壳级组件引用是明确的第四类 bundled-only 例外。

### 裁决 8【v2 新增】— 安全模型是设计层第一公民,不是「待裁决」
**【v2 修正 C5】** 第一轮实锤:七门决策模型是**能力可见性门**,不是**行为沙箱**——恶意 mod 声明无害权限、handler 里干坏事,七门全部放行;mod 贡献的 promptSegments/skills/工具描述 = prompt injection 面;provider 注入对外 = API 密钥外泄通道。安全底线上升为设计层:
- **信任级的能力边界硬绑定**:`bundled-official`(可贡献代码钩子)/ `marketplace-signed`(**该信任级引入时=M5**,仅限声明式贡献 + 官方定义的 handler 模板,不接受任意 JS handler)/ `local-dev`(开发者本机,全权但仅本机不分发)。**【v3 修正】** 不用「v1」标注 marketplace-signed 的约束——v1 该信任级实例数为零(其加载路径全在 M5),写「v1 仅限…」会误读成它 v1 就活。「官方定义的 handler 模板」到底给多大表达力,与待裁决 #4(marketplace-signed 是否永久禁任意 JS)是同一个未决问题,一并留待裁决,不在此用肯定语气锁死。
- **M5 前不开放「外部代码 mod」**:v1-v4 外部只能出现在设计里,真正落地的全是 bundled。这把大部分沙箱难题诚实推迟,但**必须在文档写明「外部代码执行是 M5 的立项前提,不是既成能力」**,而非埋在待裁决。
  - **【v4 修订:第一个外部能力包早于「外部代码 mod」到来】** 需区分两类外部性:**外部代码 mod**(任意第三方 JS handler,仍 M5)与**官方外部能力包**(浏览器包这种官方作者、独立仓、独立分发、Ed25519 签名的能力单元)。后者在拆浏览器仓时就落地,它带来的是「版本兼容 + 签名验签 + 回滚」需求(裁决 4 的 engines enforcement 提前 + 下方签名底线提前),**不带来「任意不可信 JS」问题**(作者仍是官方)。故 M5「不开放外部代码 mod」的判断不变,但签名/版本基建在拆浏览器仓时先行落地。
- **prompt injection 防护(净新建,随 M5)**:**【v3 修正:无既有缝可复用】** 代码取证澄清:所谓「复用既有历史结构修复/来源标注机制」落空——history/validate.ts 的 stripOrphanToolResultParts 是 tool-call↔result 配对修复(防 provider prefill 报错),与信任边界零关系;「来源标注机制」在 agent-runtime 全域不存在;memory-tree Sanitizer.redactSecrets 是出站密钥脱敏,不是入站隔权。故 mod 贡献文本(提示词段/工具描述/skill 正文)的注入隔离(标注来源信任级 + 非 bundled 文本不与系统指令同权)**是净新建能力,随 M5 与外部代码 mod 一同兑现**,不宣称复用。因裁决 8 第二条「M5 前不落地外部代码 mod」,此注入面在 v1 非 load-bearing。
- **provider 注入**:对外开放的 provider 必须走 secret broker(呼应 kernel-evolution-plan Phase 4),mod 不直接持有长期密钥；源码机密保护不能替代外部 provider 的独立密钥托管。
- **签名最小底线**:AppResourcePluginInstaller 现状只有 sha256 自校验(防传输损坏),**不是作者认证**。`marketplace-signed` 需要:发布方私钥签名 / App 内置公钥验签 / 吊销名单。验签的 Ed25519 惯例可参考 `src/main/account/CloudOfflineRuntime.ts`(verifyLease)与 CloudEndpointResolver.ts(**注:原邀请码门 InviteGate 已不在源码,别再指它**);**【v4 补注】** 邀请码签发脚本 `invite-code.mjs`(私钥签发 + App 内置公钥 WebCrypto 验签)是可挪用的现成 Ed25519 密码学底子。v1 只需把这条底线**写清并预留接口**;**【v4 修订】** 其实现从「随 M5」提前到**拆浏览器仓时**(浏览器包独立分发即需作者认证,见裁决 4)。

### 裁决 9【v4 新增】— 贡献机制是三件套,不止「声明贡献点」
**来源:pi(badlogic/pi-mono → earendil-works)极简 agent 内核蒸馏。** v3 的贡献机制只有一层:VS Code 式**声明贡献点**(manifest 枚举工具/命令/descriptor/资源路径,平台索引/展示/惰性加载)。第三轮实证 pi 用约 15 个生命周期钩子 + 一对开放数据通道撑起了 60k+ star 的生态,补齐了 v3 缺的两层。**三者分工判据(必须写清,避免把「改行为」的需求硬塞进「声明贡献点」)**:

| 机制 | 用途判据 | 形态 | 归属 |
|---|---|---|---|
| **① 声明贡献点** | 平台需要**索引 / 展示 / 惰性加载**的东西 | manifest 静态枚举(工具/命令/space descriptor/资源路径/渲染器) | 对应 owner module 的 registry；Kernel 只看 module descriptor |
| **② 拦截 seam** | 需要**改变运行时行为**的东西 | 约 15 个 Agent 钩子(tool_call/tool_result/context/session 等) | Agent 模块派发；Kernel permission broker 仍不可旁路 |
| **③ 开放数据面** | **平台还没想到、无法预先枚举**的东西 | custom entry/message + renderer | Agent protocol 与产品壳；不进通用 Kernel protocol |

**判据一句话**:没想到的**数据形状**走数据面;没想到的**行为**走 seam;想清楚要**索引/展示**的
能力走声明贡献点。三者由领域模块拥有，Kernel 不因为“通用转发”就吸收它们的 schema。

**Pi 吸收规则（v5）**：显式注入 tools/models/session/context；每 turn 固定 generation snapshot；
registration/runtime 两阶段；captured context 失效后 stale-reject；storage projection 与 Agent
runtime 分离。明确不照搬 giant `ExtensionContext`、同进程无沙箱、加载顺序覆盖与全局 registry
即时修改。

### 裁决 10【2026-08-15 用户拍板，覆盖旧口径】— 插件与 Mod 按产品形态分界

**插件**是成熟、功能完整、需要单独下载的外置开源项目，VelarOS 官方提供稳定插入能力；**Mod**是面向 VelarOS 的灵活自定义扩展，社区与官方都可以维护。分类不再按“是否官方”或“会不会执行代码”反推。

安全模型与产品分类正交：签名、T3 原生档、Ring 0 权限、沙箱和供应链门继续按产物实际能力执法。随包基础设施 Mod 使用 `internal` 可见性恒不展示，官方可选 Mod 才进入 Mods 页。

具体落位见 [mod-registry-settings-organization.md](./mod-registry-settings-organization.md) §12/§14：网页 Agent 桥与 Browser 都是随 Desktop 交付、对用户隐藏的受信内置 Mod；System、Project、Browser 的 Host 无关核心归 Platform。个人实验在私有 `VelarOS-Labs` 中按同一规范开发，Platform 与 Desktop 不得反向依赖 Labs。

**【2026-08-21 Desktop 多注册点产品壳裁决】** Desktop 官方 Mod 的源码单元统一住
`src/mods/<id>/`，但会按进程边界接入多个注册点：`manifest.ts` 进入 Agent 主干 Loader；
`main/contribution.ts` 声明主进程贡献并由 `main/index.ts` 公开；`renderer/contribution.ts(x)` 声明
renderer 贡献并由 `renderer/index.ts` 公开；根 `index.ts` 提供环境无关入口。上述入口对每个官方 Mod
都是强制骨架；没有某类能力也要显式导出空贡献，不能用缺目录表达语义。多注册点是**同一个 Mod 在
不同进程的统一注册机制**，不是多套 Mod 系统，也不改变 Loader 对安装、信任、启停和声明式贡献的
唯一生命周期权威。内置与外部 Mod 不存在特殊装载旁路，只能因信任级和当前宿主可用贡献轴不同而
获得不同能力；受信原生 main/renderer 轴不可用时必须拒载或 partial activation，不能绕过 Loader
直接启动代码。Browser 是随正式产品交付、对普通用户隐藏的内置 Mod；Scheduled Tasks 是官方可安装
Mod，正式发行默认不携带，只有通过统一发布/安装链进入当前产品时才注册其能力与界面。
Memory、Web Search、Office 与 Computer Use 当前作为隐藏必需能力 Mod 随产品装配：
用户调整它们的功能设置或资源可用性，不通过 Mods 页停用 Agent 主链所依赖的
标准能力包。Computer Use 的资源插件只交付平台 runtime，不拥有 Mod 的工具声明、
权限身份或 renderer 注册面。Flagged Tasks 与 CLI Connectors 当前同样是隐藏的必需官方 Mod。
Flagged Tasks 的 `task:flag`、账本 runtime/storage、Flagged Task IPC 与 renderer
`flaggedTaskSuggestion` 对话卡必须由 `velaros.flagged-tasks` 同一身份注册；CLI Connectors 的 registry、
工具、设置 renderer 与连接器 IPC 必须由 `velaros.cli-connectors` 同一身份注册。两者只能消费
Host 已有的 Agent/Kernel/chat 主链及 `src/main/ports/cli/**` 共享 CLI 进程端口，不能各自复制
执行循环、会话权威或 spawn/probe 基建。

---

## 三、龙骨设计

### 3.1 四层模型
```
L3 整合包层  modpack = lockfile(成员 + 版本 + 顺序)
L2 能力模块层 Agent / Model / Workspace / Computer / System / Office / Browser / Memory
              + 各域 manifest、registry、seams 与 storage projection
L1 产品装配层 Desktop / Workbench / Extension / CLI
              + 页面、设置、引导、权限 UI 与 composition profile
L0 Kernel Service  module host/lifecycle + protocol/RPC + generic session/run identity
              + capability registry + permission broker + event stream + namespaced state
              + opaque ScopeRef/ResourceRef
```
chat 会话栈、工具循环与上下文治理归 Agent 模块；renderer 是 Agent capability 客户端。Workspace
空间与存储语义归 Workspace 模块。两者都不再落 L0。

> **【v5 修订:两级注册】** L0 只加载 `KernelModuleDescriptor` 并管理模块生命周期；L2 owner module
> 激活后再加载自己的领域 manifest。pages/settingsRenderers/surfaces/tours 直接交给兼容产品壳，
> 不穿过 Kernel giant envelope。partial activation 分两级报告：Kernel 报模块/能力缺席，领域模块
> 报其贡献轴缺席。

### 3.2 领域 Mod Manifest（兼容龙骨，不是 Kernel Module ABI）

下面形状继续服务 Agent/能力包/产品扩展生态，但外层必须映射为窄
`KernelModuleDescriptor { id, version, apiVersion, provides, requires, permissions, isolation }`。
Kernel 不解析 `tools`、`spaces`、`promptFeatures` 或 React payload。
```
ModManifest {
  id, version, publisher, displayName, description
  manifestSchemaVersion                      // manifest 自身 schema 版本(演进通道,加字段靠它平滑)
  engines: {
    velaros: <semver 大版本判定>              // mod↔内核兼容;enforcement 随「拆浏览器仓」激活【v4 提前,原随 M5】
    shell?: { <shellId>: <semver 区间> }      // 【v4 新增】mod↔壳兼容第二轴:壳级轴须声明兼容的 shell 与版本区间
  }
  trust: 'bundled-official' | 'marketplace-signed' | 'local-dev'   // 能力边界见裁决8
  permissions: [<capability-scope>]          // 【v3】声明的能力 scope;其 enforcement 是裁决8 承认的"未建能力层",
                                             //   不是既有七门(七门=可见性门,不消费此字段,见下注)
  requiredAxes?: [<axisName>]                // 【v4 新增】硬需求轴:宿主不支持任一 requiredAxis → 拒载(见 partial-activation)
  entitlements?: [<entitlement-id>]          // 【v4 占位】声明本 mod 所需付费资格;校验在 Cloud+市场,kernel 零商业判定(引宪章 §13);实现随 mod-loader 批,见 3.9
  budget?: { residentPromptTokens? }         // 挂靠既有上下文治理预算(裁决5),M3 消费
  battery?: <旅程电池入口>                     // 认证电池(在认证机隔离执行,见3.6)
  locale?: <mod 自带文案包>                    // i18n 字段形状 v1 定,运行时合并链随 M5(裁决 C10/3.8)
  contributes: {
    // —— 能力模块轴（由 Agent 与相应 owner module 校验、派发）——
    tools?, toolCategories?, connectors?, providers?, promptFeatures?, skills?,
    hookCommands?, schedulerTasks?,
    turnContextSources?,                     // Agent/Context 模块轴；信封与 rendererVisible 语义进 Agent protocol
    spaces?,                                  // 【v3】混合轴:数据部分 kernel-isomorphic,
                                             //   但 descriptor.icon/切换器分段是壳级组件引用→须 data 化(见3.3)
    // —— 壳级 UI 轴(bundled-only v1,对 kernel 是不透明信封,透传给壳)——
    pages?, settingsRenderers?, surfaces?, tours?,   // 【v4:tours 归入壳级不透明信封组】
    // —— 混合(settings 拆两档)——
    settingsSchema?                           // 纯数据档:config schema 分片 + schema 驱动渲染
  }
  // 【v3】depends/conflicts 不预置:M5 前零消费者,需要时靠 manifestSchemaVersion 平滑加(裁决4)
}
```
关键约束:每轴复用现成契约(ToolProvider/PromptFeatureManifest/TourDefinition/definePage/CliConnectorDefinition/toolSpacePolicy 规则),manifest 是聚合器;贡献点是**封闭集合**由官方演进,mod 不能发明新贡献点;代码钩子只存在于 tool handler / hook command handler / provider 注入(fail-closed)/ **壳级组件引用(bundled-only 第四类,裁决7)** 四处。**【v4 补】** 加上裁决 9 的拦截 seam 挂接与开放数据面 custom entry/message,构成完整贡献面,但 seam 与数据面仍是**封闭机制集合**(约 15 个钩子 + 两条数据通道),mod 只能挂接不能发明新钩子。

**【v3 注:permissions 的 enforcement 现实】** 取证 access-decision.ts:七门(catalog/capability/runtime/security/approval/residency/plugin)的输入只有 categoryAllowed/role/runtimeAvailable/requiresApproval,无任何 capability-scope 字段,且 securityGate() 直接 `return 'granted'`(空门)。故 manifest.permissions **不能声称「走七门」**——七门管的是工具类别可见性,不 enforce mod 能力 scope。真正的能力 enforcement 是裁决 8 明列的「尚未建的层」,随 M5;v1 permissions 仅作声明与审计元数据。

### 3.3 工作区(Space)作为一等贡献
```
SpaceContribution {
  id                        // 取代枚举值
  descriptor                // label/hint/startTitle/order + i18n locale key
  iconId                    // 【v3 C 修正:icon 须 data 化】不是 React 组件引用(WorkspaceSpaceIcon.tsx 现为
                            //   switch 返回硬编码组件)——降格为 icon-id,打进 bundled 图标注册表,
                            //   使 bundled 空间描述符纯数据;否则 spaces 轴不满足"官方外部同构"
  identityStrategy          // 收成内核解释的闭集策略 id:'ordinal'|'path'|'origin'
                            //   新身份策略=内核演进,非 mod 能力(不接受自定义 resolver 函数)
  surfaceProfile            // AgentSurfaceProfile 绑定(引用现有 promptProfile/collectors 闭集;
                            //   开放边界随 M2c 定义,超出闭集=内核演进)
  boundRuntimeCapabilities  // 声明绑定的重运行时主体(browserEngine/editor),不重实现(裁决2#9)
  toolCategoryIds           // 该空间工具包
  residentToolNames         // 常驻集(作为数据条目进内核 residentTools 算法,裁决3)
  turnContextSourceIds      // per-turn 动态上下文源白名单(引用 turn-context 源;新源经 turnContextSources 轴贡献【v4】)
                            //   —— 这是 mod 贡献进入每回合上下文的唯一通道
                            //   【v3 C 修正:gate2 欠账】per-turn 源受双门控——除本白名单(gate1)外,
                            //   每个 source producer 还自带 source.spaces 硬编码枚举(gate2,
                            //   BrowserCurrentPageSource.ts:26 / ProjectRootsSource.ts:28 /
                            //   TurnRecallCoordinator.ts:86 / signals/Coordinator.ts:63)。新空间 id 不在
                            //   这些数组里 → 即便列了源也被 gate2 拦掉拿零 delta。M0 空间单源化必须
                            //   一并把 gate2 的 source.spaces 从枚举数组重构成 space-id 解析(工位大于"只改白名单")
  memoryScope               // 声明式策略 id:'none'|'root'|'origin'(对应 buildProject/SiteMemoryScope)
                            //   删除 entityKeyResolver 函数字段(违反代码钩子白名单)
                            //   【v3:排序裁决】M0 不触碰 memoryScope.ts(与在飞的 scope 两轴重做+记忆树撞同一文件),
                            //   推迟到记忆重构 landing 后并入 M2c(见迁移策略)
  promptSegments            // 空间提示词段(计入 budget,受注入防护标注)
}
```

> **【v4 修订:spaces 轴细化 —— 声明式优先,运行态推断退为派生视图】** 三轮评审点名了一条铁律,补进本节:
> - **kernel 空间原语只有两样**:① 会话上的**声明式 `spaceId`(一等字段)**——空间归属由会话自己声明,不是从运行态猜;② **空间 descriptor 注册轴**(即上面的 SpaceContribution 进 `contributes.spaces`)。
> - **browser 空间由浏览器能力包贡献 descriptor**(不是内核硬编码枚举)——这是 v4 采纳的、与拆浏览器仓直接相关的一点。
> - **运行态推断(`isBrowserModeActive` 等)仅为派生视图,不得参与可见性/scope 合取。** 现行雷点名:`src/main/agent/context/ToolContext.ts:416` 的 `isBrowserModeActive()` 被合取进工具可见性判定——这正是 browser 空间起始页工具全隐身死锁的病灶。在 headless / web 桥这类**没有 Electron webview 运行态**的宿主下,该推断永远返回 false,「声明了 browser 空间却推断不出 browser 态」的双脑分裂从边缘 bug 变成**必然复现**。修复方向:可见性/scope 判定单源读会话声明的 `spaceId`,`isBrowserModeActive` 降级为纯展示派生量,退出所有合取门(与 P3 死锁病灶收敛、M0 gate1+gate2 单源化同一工程)。

**前置欠账**:把结构性 `WorkspaceSpaceKind` 消费者(成员身份、切换器按 ORDER 迭代、scheduler 空间元数据、turn-context **两道门 gate1+gate2**、真正的空间判定 ToolContext)改为读 SpaceContribution(P/M0,此时 space 声明还是内部常量);memoryScope 派生的收编推迟到 M2c(排序裁决,见上);长尾分派点随各系统 mod 化逐步消化(M2)。

**【v3 修正:存储分区不塞进前置】** 第二轮实锤:单个 `storagePartitionKey` 字符串承不住 v6 三分区的**非对称安全语义**——archive/ 物理在执行根外·模型不可见(靠 resolveWithinRoot 根禁闭当安全边界)、workspace/ = 模型可见执行根、browser/&lt;site&gt;/ 按 URL 身份二级分片(PathService.ts:274-330)。这三条(是否在沙箱根内 / 是否模型可见 / 是否按成员子键分片)是安全边界不是命名偏好,扁平 key→dir map 表达不了。且三个真实空间 mod 化后按裁决 2#9 存储仍由 PathService 内核计算(运行时主体不动),故该抽象层在 v1 唯一「消费者」是不 ship 任何产品的影子第四空间实验——违反自家「不为零消费者预建」。**裁决:v1 不建 storage 分区抽象层;影子第四空间实验用非持久化或复用 system 分区验证。存储分区抽象标为「第一个真正需要持久化的第四空间落地时」的已知前置,推迟。** 存储 v6 冻结的是 folders.json 虚拟文件夹注册表 schema;成员会话内 archive/workspace/browser 三个物理目录计算(PathService)不在该 schema 内,冻结与它无关。

### 3.4 两级注册机（Kernel Module Host + 领域 Loader）

Kernel 生命周期：`register → activate → ready → suspend → dispose`。领域包分发生命周期：
`discover → validate → resolve → activate → deactivate → uninstall → migrate`。
- **discover**:bundled(随包)+ installed(复用 AppResourcePluginInstaller,但见下差距);把固定 6 id 闭集改为开放注册表。
  - **【v2 C12】** 诚实标注差距:现 installer 是**无版本寻址、latest-only、无签名、无回滚的单版本管道**;支撑 mod 生态需增:版本化寻址 + 签名验签 + 回滚。
  - **【v4 修订:这些增强提前到拆浏览器仓时】** v3 说「这些随 M5,v1 只对 bundled 生效」。v4 改为:**版本化寻址(去 latest-only)+ Ed25519 签名验签 + 回滚 + AppResourcePluginId 闭集开放化** 在**拆浏览器仓时先行落地**,因为浏览器能力包是第一个真外部能力包消费者(裁决 4/8)。签名挪用 `invite-code.mjs` 密码学基建。
- **validate**:manifest schema 校验(ForgivingSchema 铁律) + `engines.velaros` + `engines.shell` 兼容拒载【v4】 + 签名/信任级校验 + 权限审查 + 工具名唯一性(裁决5)。
- **resolve**:平铺加载;bundled 有序数组;id 重复/conflicts/工具名冲突/贡献点冲突/不兼容 → **拒载并给可读诊断,绝不静默降级**。
  - **【v2 C26】** 与全仓 fail-closed 归一化层的交互:mod 贡献的 id 若撞既有校验会被静默吞毁——validate 必须**先于**归一化层介入,冲突显式报错而非静默丢弃。
- **activate**：Kernel Host 只激活 module descriptor 与 services；ready 后由 owner module 分发
  tools/spaces/turn-context 等领域轴，产品壳分发 pages/surfaces 等 UI 轴。壳级贡献(React)用错误
  边界包裹，单贡献渲染崩溃不拖垮壳。
  - **【2026-08-21 Desktop 落位】** 产品壳分发不是把业务实现放回 `src/main` / `src/renderer/src`：
    Desktop 从同一 `src/mods/<id>` 分别消费 `main/contribution.ts` 与 `renderer/contribution.ts(x)`
    的公开入口，宿主目录只保留 composition、registry、IPC/安全边界与公共壳。无能力的注册点必须
    返回空贡献；入口本身不得缺席，也不得为内置 Mod 建立绕过统一 Loader/registry 的直连路径。
- **【v2 新增 3.7 数据生命周期,C2】** deactivate/uninstall/migrate 见 3.7。

> **【v5 修订:partial-activation 语义】** 同一个 module 会面对能力不齐的产品装配：
> 1. **宿主声明 contribution-point capability set**:每个宿主向 kernel 报「我支持哪些贡献轴的落点」(如 headless 宿主不声明 pages/surfaces/tours)。
> 2. **按轴裁剪激活(降级)**:mod 的某轴在当前宿主无落点 → **该轴静默缺席、mod 仍以 partial 态激活**,其余可用轴正常工作;诊断面板标注「N 个轴在本宿主未激活」。适用于「有更好但非必需」的壳级轴。
> 3. **requiredAxes 拒载(硬门)**:mod 在 manifest 声明 `requiredAxes`——列出的轴若宿主不支持,**直接拒载**并给可读诊断(「本 mod 需要 pages 轴,当前 headless 宿主不提供」),不做残废激活。
> 语义边界：Kernel 通用轴人人有；领域轴取决于所装能力模块，因此 partial-activation 既可能发生在
> 能力模块轴，也可能发生在壳级轴。

> **【v5 修订:engines 双轴】** `engines.velaros` 映射 Kernel module API 兼容范围；
> `engines.shell` 只由产品壳检查 UI 贡献兼容性。能力模块自己的领域 manifest 还必须声明对应
> capability API 版本，不能把所有兼容性挤进 `engines.velaros` 一根轴。

### 3.5 设置页 = Mod 注册表(v2 缓和用户心智)
- **【v2 C6】** 普通用户不该被强加「mod」心智:设置页保持按功能领域组织的**用户视图**(VS Code 设置页也不叫「扩展列表」);mod 注册表是一个**开发者/高级视图入口**(类似 VS Code 的 Extensions 面板与 Settings 是两个东西)。kernel 级设置(无 mod 归属的内核配置)归入「系统/内核」固定分区,不强行套 mod 壳。
- 设置 tab 从硬编码 `SettingsTabRenderers` map → 注册表收集(壳级 bundled-only 轴)。
- 单体 `PersistedConfigStoreSchema` 拆 **per-mod config schema 分片**,存储按 mod id 命名空间;拆分带**一次性迁移器**(复用 check:migrations 惯例),保留读旧格式兼容窗口。

> **【2026-07-29 用户裁决:设置页 mod 化 —— §3.5 实施细则修订】**
> 本块是上面两条的**实施细则**,不推翻 C6(不给普通用户强加 mod 心智)与裁决 6(settings 拆两档)。
>
> 1. **mod 声明式设置住 `ui` 节**:mod 在 `velaros.mod.json` 的 **`ui` 节**下声明 `ui.settings`
>    (分组 + 字段清单;字段类型 `toggle`/`select`/`text`/`number` 等**声明式 DSL**);**schema 由产品壳
>    定义与解析,不进通用协议**——kernel 与 Agent 主干对 `ui` 节保持不透明(§8.3「各 owner 只读各节」)。
>    **为什么**:设置是「要索引 / 展示」的东西,按裁决 9 判据走声明贡献点;而字段怎么渲染是**壳的产品
>    语义**,塞进通用协议就是把 UI 语义灌回内核(§8.3 分节信封的存在意义)。
> 2. **装了才出现**:mod 的设置区**只在该 mod 激活时渲染**(partial-activation 感知);停用 / 卸载后
>    设置值按 3.7 契约进 **orphaned-but-preserved**,**不静默清**。
>    **为什么**:设置值是用户资产——「看不见」与「被删掉」必须是两件事。
> 3. **重构方向 = 一套注册机制两类分区**:硬编码 `SettingsTabRenderers` map → 注册表收集,**builtin
>    分区经同一注册机制注册**,与 mod 贡献分区**同构**;**用户视图仍按功能领域组织**——mod 设置**归入
>    对应领域区并带来源标注**,mod 注册表是高级视图。
>    **为什么**:builtin 走同一机制才是自食狗粮的验收线(裁决 6:删专有代码路径);「领域分区 + 来源
>    标注」是同时满足「机制收敛」与「不强加 mod 心智」的唯一形状。
> 4. **存储 = per-mod 命名空间分片**:配置落 `mods.<modId>.*` 分片,拆分带**一次性迁移器**
>    (check:migrations 惯例);读取走**宽容解析**(ForgivingSchema 铁律)。
>    **为什么**:单体 config schema 是跨 mod 共改热点;宽容解析保证缺字段 / 新字段不把设置页 brick。
> 5. **实施时序**:**契约先行(本批,只落文档)** → **Desktop 设置页重构批**(押 **P7b 门复绿**后开工,
>    与**记忆批一**同窗推进)。
>    **为什么**:设置页是 mod 化第一处用户可见面,必须在门绿的窗口里改,且与在飞批次错开同一文件。
>
> **正名(非改判)**:3.2 `contributes.settingsSchema?`(混合轴)的落点正名为 `ui` 节的
> **`ui.settings`**;裁决 6「settings 拆两档」(纯数据 schema 分片 = 外部 mod 可用 / 自定义渲染器 =
> bundled-only)**语义一字不变**,只是归位到分节 manifest 的 `ui` 节。
>
> **【2026-07-29 同日补:与 §十 壳 UI 轴族的接缝】** 本块的「两档」正是 **§十 三档渲染信任梯**在
> 设置轴上的实例:**纯数据字段 DSL = T1**(任何信任级),**自定义渲染器 = T3**(仅
> `bundled-official` / `marketplace-signed`);中间的 **T2 沙箱 HTML** 档对设置轴同样可用。
> **为什么登记这条**:`ui.settings` 与 `ui.dock`/`ui.actions`/`ui.sidePanels` 必须共用**同一把
> 梯子**——设置轴另立一套档位,就是在同一个 `ui` 节里长出第二套信任语义。第 3 条的「一套注册机制
> 两类分区」与 §10.6「内置件走同一注册表」是**同一条自食狗粮判决**在两根轴上的落法。

### 3.6 质量门与生态认证(v2 现实化成本)
- **构建期 arch-guard 新检查**(惯例:packages/arch-guard-velaros/.../checks/architecture/ 下 defineCheck 挂 architectureChecks 数组):
  - `modManifestIntegrity`:bundled mod manifest 过 schema + 贡献引用存在性 + engines 字段存在;
  - `noEnumDispatchRegression`:**【v2 C29/C44 定义机械口径】** 计数 = 对 `WorkspaceSpaceKind.System|Project|Browser` 成员的直接文本引用数(AST 精确匹配,排除 .d.ts/注释/测试),基线锁定、棘轮只减不增;迁移期允许显式 `// space-dispatch-migrated` 标记豁免已收敛点,避免误伤日常开发变噪音;
  - schema 快照基线扩展:mod 工具 schema 进 Platform `baselines/` 哈希基线(本仓 `check:schemas` 已退役,基线归 Platform 各域自持)。
  - **【v5 补】** 拆仓后，Kernel module/capability envelope 进 `@velaros-ai/kernel/contracts/protocol` 快照；
    turnContextSources、custom entry/message 等进入其 owner module 的协议快照，不能混成一个基线。
- **真机认证(成本现实化,C5/C30/C49)**:friction 电池 ~45min + BYOK token + LLM 非确定性,**不可能**做到「每 mod × 每内核版本全量跑」。认证模型改为:
  - bundled 官方 mod:随主 friction 门跑(既有流程);
  - 外部 mod 上架:**官方审核 + 抽样跑电池**(非全跑),electron 打包版可跑(不止 dev 模式,需补 agent-lab 对打包版的支持,列入 M3 欠账);
  - mod 自带电池 = **在认证机沙箱内执行 mod 任意 JS**(C50),认证环境须隔离且 hook 桥无自批准权限;认证是抽检非普适门。
- 仓库不设单测层的既有决策不变(质量门两层=构建期 check 链 + agent-lab 真机跑分)。

### 3.7【v2 新增,v3 补归属索引】Mod 数据生命周期契约(C2,真结构性缺口)
**【v3 修正:孤儿检测需要 ownerModId 归属索引】** 第二轮实锤:只有会话/folder 数据带 `space` 字段(types/index.ts:281,342,1056),故 space mod 停用→「找 space===该 mod 的数据」可算;但非空间数据(记忆条目、scheduler 任务、per-mod config)当前**无「哪个 mod 产出」的所有者标签**,通用孤儿追踪无落地锚点。补一条前置机制:**mod 贡献产生持久化数据时,写入期落 `ownerModId` 归属标签 + 建反查索引**;无此索引,「orphaned-but-preserved」与「重新 enable 后复活」都不可计算。v1 因裁决 8 只有 bundled(恒加载、永不孤儿)故不咬人,ownerModId 打标可随 M2b/M2c 涉及数据的批次落地;但 3.7 的通用契约口径必须显式依赖它,不能停在意图层。

盘上数据(会话/记忆/存储分区/config)以枚举值或 ownerModId 引用 mod。mod 可禁用/卸载,故必须定义孤儿语义:
- **install**:注册,不触碰用户数据;
- **enable/disable**:disable = 下次启动不加载贡献;**其贡献所引用的既有用户数据保留、标记为 orphaned-but-preserved**,重新 enable 后复活(不静默丢弃,C7/C39);
- **uninstall**:两段式——先 disable,再由用户显式确认「清理数据」才删除关联数据(会话/记忆/分区);默认保留,提供「导出后删除」路径;**永不静默硬删**(呼应全局安全规则);
- **upgrade**:manifest 带 config/data migration 声明;跨版本迁移经一次性迁移器;`engines` 不兼容则拒绝加载新版并保留旧数据;
- **空间 mod 特例**:停用一个 space mod → 该空间的会话/记忆变孤儿态,UI 显示「该工作区所属 mod 已停用,数据已保全,可重新启用或导出」,绝不静默蒸发。
- 诊断面板(不再是「幽灵交付物」):启动时列出 已加载/拒载(附原因)/**partial 激活(附缺席轴)【v4】**/孤儿数据 四态,用户可见可操作。

### 3.8【v2 新增,v3 收窄前移范围】i18n(C10)
mod 壳级/descriptor 文案不能全走编译期闭集 MessageKey。manifest 带 `locale` 包(mod 自己的 key→译文映射)。**【v3 修正】** 拆两段避免前移过度:**M2 只定死 manifest `locale` 字段形状(廉价)**;**运行时 locale 查询链合并的实现随 M5**——因为唯一需要运行时 locale 包(而非编译期 key)的群体是外部 mod(裁决 8 到 M5 才落地),bundled mod M2 阶段继续用编译期 key。M2 建运行时 merge 链会连续三里程碑零消费者。

### 3.9【v4 新增】entitlement 声明轴(付费资格,设计占位)

> **来源**:2026-07-23 商业模式裁决([kernel-contract.md](./kernel-contract.md) §13),**非附录 A 的三轮 kernel 重生评审序列**——单独登记以免与那批修订混淆。

宪章 §13 定死:**软件本体与 kernel 免费开放;收费面只有两个——可选云端服务(托管额度/同步/席位)与特殊付费插件;kernel 内零商业逻辑,付费判定住在 Cloud + marketplace 层**。落到 mod 龙骨,付费插件需要一根**声明式 entitlement 轴**。其形态与安全边界如下(v1 占位,不 load-bearing):

- **manifest 只声明「需要什么资格」**:`entitlements?: [<entitlement-id>]`(见 3.2)是纯数据声明,列出本 mod 功能入口所需的付费资格 id;**不含价格、不含校验逻辑、不做任何判定**——与 permissions 同类,是声明 + 审计元数据(裁决 7 的 kernel-isomorphic 数据轴)。
- **校验在 Cloud + marketplace,不在 kernel**:资格核验、结算、吊销全部住在云账户与市场层;kernel/mod-loader 只在 activate 时**读取云侧下发的资格结论**决定功能入口是否点亮,自身不算钱、不判付费。这是 §13「kernel 零商业判定」在加载器层的落地,与「BYOK 免登录全功能核心」既有裁决不冲突(免费本体不带 entitlement)。
- **与信任级正交**:entitlement 回答「谁付了钱」,trust(bundled/signed/local-dev,裁决 8)回答「代码可信到什么程度」——两轴独立。付费插件仍须先过 trust/签名门,再过 entitlement 门。
- **失效语义复用 3.7 孤儿契约**:资格离线/失效按「资格待核验」处理,由 Cloud 复核;**不因一次离线就把已购资格判没、不静默删数据**,数据保全走 3.7 生命周期契约。
- **v1 非 load-bearing,实现随 mod-loader 批**:M5 前只有 bundled 免费官方 mod,无付费插件消费者,故 entitlement 轴与外部代码 mod 同期兑现——落在市场链路/签名验签就绪的同一档(见 3.4/M5;基建随「拆浏览器仓」的签名 + 版本化寻址先行)。早期市场呈现清单已归档为 [free-model-website-checklist.md](./archive/plans/free-model-website-checklist.md)，现行产品语义由市场 owner 文档与代码决定。

---

## 四、迁移策略(破坏性管理)

### 总原则
绞杀者模式(每迁一件立即删旧硬编码,**绝不留双脑**);每里程碑收口过 `bun run check` + 相关 friction 门(**门禁跑前当场获用户批准**);codex 并行实例——提交前必查 `git diff --cached --name-only`,共改文件 hunk 级过滤;每里程碑产出独立可交付。

### P1–P3 — 独立前置技术债(可并行,各自可交付,不属于 mod 主线关键路径)
**【v3 结构修正:拆掉 M0 巨型单闸】** 第二轮实锤:原 M0 打包 8 项跨包深水区又加硬闸「M0 未过不进 M1」,会让整条路线图串死在一个数月级单点后。其中三项与 mod 架构**正交**——是既有技术债,做不做 mod 都该修,不该挟持 mod 主线。剥离为独立前置,各自单独立项、单独交付、可与 mod 主线并行:
- **P1 — risk gate 单闸**:破坏性风险判定收敛(现散在 Execute.tool 的 dangerousReason 与 commitGating.ts:195 两套独立计算)→ 统一 risk gate。纯既有债。
- **P2 — ChatSession 双形状统一**:core 规范 `StoredChatSession` 与 renderer 运行态 `ChatSession` 双形状统一到单一派生源。会话持久化清洁,与 mod 无直接因果。
- **P3 — 死锁病灶收敛**:真正的空间判定单源化——`resolveActiveWorkspaceSpace` 在 AgentSurfaceProfile.ts:272 / access-policy.ts:40 / ToolContext(**isBrowserModeActive,ToolContext.ts:416**)三处同构推断(browser 空间工具隐身死锁的真机已知 bug)收敛单源。这一项**是 M0 空间单源化的前置**(空间判定得先单源,空间声明才有唯一读取点)。
   P1-P3 各自验收:check 全绿 + 相关 friction 门 + 各自的复现测试转绿(P3 死锁复现转绿)。

### M0 — 空间声明单源化 + 契约冻结 + 命名(mod 主线真正的前置,已瘦身)
剥离 P1-P3 后,M0 只留与 mod 化直接相关的:
1. 落仓《内核契约》文档(kernel-contract.md):冻结清单 + 分级 + ADR 演进规则;
2. **空间结构性分派单源化**:成员身份、切换器按 `WORKSPACE_SPACE_ORDER` 迭代、**turn-context 两道门(gate1 白名单 + gate2 各 source producer 的 source.spaces 枚举,见 3.3)** → 读 space 声明(仍是内部常量);依赖 P3(空间判定先单源);
3. **命名裁决前置**(原「待裁决」实际阻塞 M2b 设置页):定「mod/扩展/插件」统一口径,规划文案/IA 迁移工位;
4. 建立 `noEnumDispatchRegression` 棘轮基线(机械口径见 3.6)。
   验收:check 全绿;三空间 friction 门通过;硬分派计数下降。
   **不含**:① memoryScope 收编(排序裁决:M0 不触碰 memoryScope.ts,推迟到记忆重构 landing 后并入 M2c);② 存储分区抽象(裁决见 3.3:v1 不建,推迟)。

### M1 — 注册机骨架 + Manifest Schema(不空转,直接带首个真消费者;仅依赖 M0)
1. 在 Kernel SDK 定义窄 `KernelModuleDescriptor`；在首个 owner module 定义其 `ModManifest`，
   两种 schema 不混放；
2. Kernel Host 实现 register→activate→ready→suspend→dispose；owner module 实现
   discover→validate→resolve→activate；壳级贡献由壳注册表处理；
3. **同步迁移第一个最近的官方功能**(promptFeatures 或 tours,见 M2a)作为首个真消费者——注册机与真贡献一起上线,验收=该功能经注册机重建且行为一致 + 诊断面板可见其条目;
4. `modManifestIntegrity` check 上线。
   (M1 与 M2a 合并推进,消除空转里程碑。关键路径:P3 → M0 → M1/M2a → M2b/c/d → M3 → M4 → M5;P1/P2 旁挂并行,不在关键路径上。)

### M2 — 官方功能自我再注册(按距离声明式远近排序,批次内部分并行)
**【v2 修正 C42:标注串行化点,不假称全独立】** 三个硬串行点:promptFeatures 的空间轴字段(2a×2c 共享)、Composition.ts 组合根(多批次共改)、棘轮基线计数文件(多批次共写)。故并行仅限批次内不同文件的子任务,跨批次共改点串行 + hunk 级协调。

| 批次 | 系统 | 距离 | 动作 |
|---|---|---|---|
| 2a | 执行模式 promptFeatures | 最近(已 manifest) | 收编 goalMode + preflight 钩子;整表变 mod 贡献(与 M1 合并) |
| 2a | 新手引导 tours | 很近(TourDefinition 声明式) | TourHost 硬编码引用→注册表收集(壳级不透明信封轴) |
| 2b | 设置页 | 中 | 3.5:拆 config 分片 + settings 注册表 + 迁移器;命名口径已在 M0 定 |
| 2b | scheduler/辅助工具面 | 近(VelaTool + ctx.scheduling) | 工具集+能力接口+存储命名空间入 manifest |
| 2c | 三工作区 | 中(SpaceContribution) | 每空间一官方 mod;**并入 memoryScope 收编**(M0 推迟至此,前提=记忆重构已 landing);验收=裁决6空间轴双条件(棘轮归零 + 影子第四空间实验用非持久化/复用 system 分区) |
| 2c | skills/connectors/插件闭集 | 近 | 三 registry 归一 manifest 轴;AppResourcePlugin 闭集→开放注册表(**签名/版本化寻址/回滚在拆浏览器仓时落地【v4】**) |
| 2d | hooks 能力层 | 最深(union+adapters+switch 三处) | 每命令一贡献点(kind+schema+handler+gate);此步定义 mod RPC 贡献协议 |
| 2d | workbench 编辑器 | 深(对外面已收敛为 工具+surface+页面) | 三轴贡献声明再注册为「project 空间官方 mod」;编辑器/引擎运行时主体不动(裁决2#9) |

每批验收:旧硬编码路径删除;check + 对应 friction 门;棘轮下降;涉及数据的批次(设置/空间)过 3.7 生命周期契约。

### M3 — 语义治理 + 认证基建
1. `namespace:tool` canonical ID 唯一性校验，以及 provider transport alias 的可逆性校验；
2. 提示词预算挂靠上下文治理(裁决5,非静态双脑);
3. 能力标签去重/优先级仲裁;
4. agent-lab 外部电池挂载点 + **打包版运行支持**(C49 欠账);
5. mod 认证流程(官方审核+抽样,认证机沙箱执行电池)。

### M4 — 整合包(v2 降级 C7/C18:先只服务「官方出厂包」这唯一真消费者)
lockfile 格式 + 官方默认整合包(= 当前完整产品形态,最好的自证)。**用户级整合包语义**(导入的合并/替换、已有配置去向、回滚、切包数据归属)与 modApi 对外**一同推到 M5**——M5 前无第三方整合包,不为零人生态预建用户级导入语义。

### M5 — modApi 对外 + 市场(依赖 M2 全量狗粮 + 安全基建就绪)
1. 对外 modApi 文档 + d.ts(合流 kernel-evolution-plan Phase 5 SDK);
2. **外部代码 mod 的执行/沙箱机制立项**(裁决8 推迟项在此兑现:extension-host 式隔离或声明式受限 handler 模板二选一);
3. 市场链路(下载→**签名验签**→回滚→原子安装)——**注意:签名/版本化寻址/回滚基建已在拆浏览器仓时先行落地(裁决4/8/3.4 提前)**,M5 是把它推广到任意外部代码 mod;
4. 用户级整合包导入语义(M4 推迟项);
5. 壳级 UI 轴的外部扩展机制(裁决6 推迟项:renderer 代码加载/webview 沙箱/React 版本契约);
6. 示例 mod + 开发者文档 + local-dev 侧载/热重载环路(C12)。
   **闸门:M5 不早于 M2 全量完成 + 安全基建(签名/注入防护/secret broker)就绪。**

> **【v4 修订:拆浏览器仓是一个横切里程碑,穿插在 M2c 前后】** 拆浏览器仓(轮2/轮3 顺序铁律:browser → kernel → workbench → desktop)不是本蓝图新增的独立里程碑,但它是**第一个非 bundled 外部能力包消费者**,故触发一批本蓝图原计划推迟到 M5 的基建提前落地:engines enforcement(裁决4)、Ed25519 签名 + 版本化寻址 + 回滚 + AppResourcePluginId 开放(裁决8/3.4)。实施上,浏览器仓拆分与 M2c(三工作区 mod 化,browser 空间由浏览器能力包贡献 descriptor)天然耦合,应协调排期。

---

## 五、风险与否决判据(v2 增补,v4 续补)
| 风险 | 应对 |
|---|---|
| 并存期双脑 | 否决判据:「迁移完成」以旧路径物理删除为准;review 拒绝「先留旧逻辑兜底」(browser 死锁教训) |
| 内核冻结过早 | 冻结分级 + 「先收敛再冻结」名单 + ADR 演进(非禁改) |
| manifest 过度设计 | 每贡献轴须有官方 mod 当场消费才准进 schema;depends/conflicts/整合包用户语义推迟到 M5;M1 不空转 |
| 壳级同构幻觉 | 裁决 7 数据同构等级;壳级 UI 轴 v1 bundled-only,外部 UI 扩展另立项 |
| mod 数据孤儿/静默丢失 | 3.7 生命周期契约;永不静默硬删;诊断面板四态可见(含 partial) |
| 安全被推迟成开放问题 | 裁决 8 提到设计层;M5 前不落地外部代码 mod;注入防护/secret broker/签名底线写清 |
| app 升级炸外部 mod | engines 字段 v1 预留;**enforcement 提前到拆浏览器仓时(v4)** + 可读诊断 + 孤儿态保全 |
| **多宿主轴不齐(v4)** | partial-activation 按轴裁剪 + requiredAxes 硬拒 + engines.shell 第二兼容轴 + 诊断面板 partial 态 |
| **加载器重新长成上帝对象(v5)** | Kernel Host 只解释 module descriptor；领域 manifest 由 owner module 解释；壳级 UI 不经过 Kernel |
| **「为未知留空间」变「为攻击留空间」(v5)** | 开放数据面归 Agent protocol，自带渲染器只在壳层沙箱内执行 |
| agent 质量随组合退化 | 语义治理三件套(可操作版:下划线命名/预算挂靠治理/标签仲裁) + friction 门每里程碑必过 |
| 一人+AI 产能 | P1-P3 旁挂并行不占关键路径;里程碑内部分并行 + 串行点显式标注 + 各批独立可交付;不设截止,验收驱动 |
| codex 踩踏 | git diff --cached 必查;memoryScope 收编推迟到记忆重构 landing 后(M2c),不在 M0 抢改 memoryScope.ts |
| 设置迁移破坏用户配置 | 一次性迁移器 + 读旧格式兼容窗口 |
| M0 巨型单闸串死路线图 | 【v3 已拆】正交技术债剥离为 P1-P3 旁挂并行;M0 只留空间单源化+契约+命名 |

## 六、待裁决(不阻塞前置与 M0)
1. 外部代码 mod 沙箱强度(M5):extension-host 进程隔离 vs 声明式受限 handler 模板?
2. 市场审核:纯签名自动化 vs 官方人工审核上架?
3. 整合包是否允许覆盖官方 mod 版本?
4. `marketplace-signed` 是否永久禁任意 JS handler(只给声明式+模板),还是 M5 后放开进程隔离的任意代码?

重运行时主体的 Ring 归属已由 v5 终裁解决，不再是待裁决项：它们全部是可注入能力模块。

---

## 七、执行提示词(开工实例用,v3 原文保留)

> 本节是成交稿 v3 交付给「独立前置 P1-P3 + M0」开工实例的首条消息原文,忠实保留。其中「成交稿 v3」即本蓝图;v4 修订不改变第一阶段(P1-P3 + M0)的施工内容,故此提示词对第一阶段仍然有效。v4 新增的 mod-loader 下沉 / 多宿主 spec / 开放数据面 / engines 提前,均落在 M1 及之后,开工实例做到 M0 时无需消费。

```
你要在 VelarOS-Desktop 仓库启动「万物皆 Mod」架构重组的第一阶段。完整方案见交付的蓝图(mod-architecture-blueprint,内含背景/裁决/龙骨/迁移/风险)。本次不要一次性实现全部,只做「独立前置 P1-P3 + M0」,且必须先落文档、再动代码。

【P0 — 最高优先级:你的判断高于方案】
这份方案是方向参考,不是圣旨。真正落地的人是你,最终以你的判断为准。这条优先级高于下面所有铁律和步骤。
- 方案是坐在外面推演出来的,难免有和真实代码对不上、或设计得别扭的地方。实现过程中只要你觉得"这里不对劲/很难受/绕"——停下来,按你自己的思路重新想,该调就调,不要为了忠于方案而硬写你自己都觉得错的代码。
- 发现方案某条裁决在真实代码里站不住、或有更干净的做法:直接采用你的做法,并在提交说明里一句话记下"方案说 X,实测/权衡后我改成 Y,因为 Z"。这不是抗命,这正是我要的——评审只跑了两轮,你在代码里的一手判断比任何推演都可信。
- 唯一例外是下面【安全与协作铁律】那几条(它们保护的是会话不 brick、用户数据不丢、不与并行实例踩踏,是硬约束不是设计偏好)。除此之外方案里的一切——分层、字段、里程碑切分、命名、顺序——你都可以质疑和重构。
- 拿不准是"该坚持方案还是该改"时:小的实现细节自己定;会改变架构方向或影响后续里程碑的大调整,先跟用户说一声你的判断和理由再动。别闷头按错的方向跑很远,也别一遇分歧就停等指示——保持能动性。

【安全与协作铁律(仅这几条不可谈判,其余皆可按你的判断调整)】
1. 绝不留双脑:每收敛/迁移一处,立即物理删除旧硬编码路径,不许"先留旧逻辑兜底"(browser 空间工具隐身死锁就是双脑判定的直接后果)。若你判断某处必须暂时并存,显式说明并给出消解时点,而不是默默留着。
2. 门禁纪律:改动 agent 链路后必过 `bun run check` + friction 门;friction 门每次跑前当场向用户口头请示获批(委托语带"过门"也不算批准)。
3. codex 并行实例:每次提交前必查 `git diff --cached --name-only`,只提交本任务 hunk,共改文件用 hunk 级过滤 + --no-verify。

【方案的强建议(默认遵循,但你有异议可推翻,推翻请说明)】
- 不预建零消费者设施:任何 manifest 字段/抽象层,M2 结束前没有官方 mod 当场消费的,倾向不落地——除非你有充分理由。
- 关键路径 P3→M0→M1/M2a,P1/P2 旁挂并行——这是建议的排法,你若发现更优时序可重排。

【第一步:落文档(先做,不写代码)】
- 写 docs/mod-architecture-blueprint.md(把蓝图正文落仓),挂进 docs/readme.md 第 2 区块「技术与架构」,与 docs/kernel-evolution-plan.md 互相引用。
- 写 docs/kernel-contract.md:冻结清单(turn-context 协议 / ForgivingSchema / 工具结果单信封 / 存储 v6 folders.json 注册表 schema v1 / 权限七门决策模型+concepts / 上下文治理 ProviderRequestCompiler 出口+residentTools schema / 重运行时主体 browser-runtime·编辑器·记忆底座),分级(立即冻结 / 窄缝冻结 / 先收敛再冻结),以及"改内核契约须走 ADR"的规则。

【第二步:P1-P3 独立前置(三者可并行,与 mod 主线正交,各自单独交付)】
- P1 risk gate 单闸:把破坏性风险判定从 Execute.tool 的 dangerousReason 与 commitGating.ts:195 两套独立计算收敛为单一 risk gate。验收=check 绿 + 破坏性命令 friction 场景仍硬门拦截。
- P2 ChatSession 双形状统一:core `StoredChatSession` 与 renderer `ChatSession` 统一到单一派生源(消除靠注释同步的隐患)。验收=typecheck 绿 + 会话持久化往返无回归。
- P3 死锁病灶收敛(**这是 M0 的前置**):`resolveActiveWorkspaceSpace` 在 AgentSurfaceProfile.ts:272 / access-policy.ts:40 / ToolContext(isBrowserModeActive,ToolContext.ts:416)三处同构推断收敛单源。验收=browser 空间起始页工具隐身死锁复现测试转绿 + friction 门。

【第三步:M0 空间声明单源化(依赖 P3 完成)】
- 抽出 SpaceContribution 内部常量(暂不是 mod,先是一份声明数据):id/descriptor/iconId(icon 必须 data 化成 icon-id 打进 bundled 图标注册表,不是 React 组件引用)/identityStrategy 闭集('ordinal'|'path'|'origin')/surfaceProfile/boundRuntimeCapabilities/toolCategoryIds/residentToolNames/turnContextSourceIds/promptSegments。
- 把结构性 WorkspaceSpaceKind 消费者改为读这份声明:成员身份策略、切换器按 WORKSPACE_SPACE_ORDER 迭代、**turn-context 两道门**——注意除 gate1 白名单(TurnContextSourcesBySpace)外,还有 gate2:每个 source producer 自带的 source.spaces 硬编码枚举(BrowserCurrentPageSource.ts:26 / ProjectRootsSource.ts:28 / TurnRecallCoordinator.ts:86 / signals/Coordinator.ts:63),两道门都要改成读声明,别只改白名单。
- **不要动 memoryScope.ts**(与在飞的记忆重构撞车,推迟到 M2c);不要建存储分区抽象层(推迟)。
- 命名裁决:定"mod / 扩展 / 插件"对外统一口径(现 UI 里"插件"已一词多义),规划文案/IA 迁移工位——这个决定阻塞后续设置页,先定。
- 建立 noEnumDispatchRegression 棘轮 check:计数=对 WorkspaceSpaceKind.System|Project|Browser 成员的直接文本引用(AST 精确匹配,排除 .d.ts/注释/测试),锁基线、只减不增,迁移期允许 `// space-dispatch-migrated` 标记豁免已收敛点。放进 packages/arch-guard-velaros 的 architectureChecks 数组(参考同目录 defineCheck 样例)。

【产出与汇报】
每完成 P1/P2/P3/M0 之一,单独提交并向用户汇报:改了什么、删了哪条旧路径、check 与 friction 结果、棘轮计数变化,以及**你对方案做了哪些偏离/改进及理由**(这部分对我最有价值)。M0 未过不要开始 M1(注册机)。
边界:实现细节和局部设计你自己拍板往前推,不必事事请示;只有三类要先跟用户对齐——① 会改变架构方向或影响后续里程碑的大调整;② 真正需要产品所有者定的(命名口径最终词、记忆重构时序对齐窗口、方案第六节待裁决项);③ 门禁批准。除此之外保持能动性,别一遇分歧就停等,也别按你自己都觉得错的方向硬跑。
```

---

## 八、v6 修订(2026-07-29 进程拓扑判决)

> **上游权威**:[kernel-contract.md](./kernel-contract.md) §15「进程拓扑判决」。本节只记该判决落到
> **mod 龙骨**的部分,不重述上游五原则/五层。
>
> **性质**:三处定点改判 + 一次机制收敛,**不推翻任何 v3/v4/v5 的 mod 裁决**。凡本节未点名的,
> 一律以原文为准。

### 8.1 沿用不重写清单(先立不变量,防止「新判决」被扩大解释)

以下全部**一字不改**,任何实施不得借 v6 之名改动它们:

- **两级注册机(3.4)** 的两级结构、`discover → validate → resolve → activate → deactivate →
  uninstall → migrate` 分发生命周期、拒载优先于静默降级(C26)。
- **九轴**(tools / toolCategories / skills / subAgentTypes / executionModes / spaces /
  turnContextSources / promptSegments / hooks)的轴集合与各轴语义。
- **裁决 9 三件套**:声明贡献点 / 拦截 seam(约 15 钩子) / 开放数据面(custom entry·message +
  renderer),含三者分工判据。
- **partial-activation 与 `requiredAxes`**(v4 修订 2)、**engines 双轴**(`velaros` + `shell`)。
- **3.7 mod 数据生命周期契约**(install/enable/disable/uninstall/upgrade 四态 + 孤儿
  orphaned-but-preserved + ownerModId 归属索引 + 永不静默硬删 + 诊断面板四态)。
- **3.9 entitlement 轴**(§13 商业模式判决不受进程拓扑判决影响)。
- **裁决 5 语义治理**(`modId_` 下划线前缀 / 预算挂靠上下文治理 / 能力标签仲裁)与
  **裁决 8 信任级**(bundled-official / marketplace-signed / local-dev)。

### 8.2 改判一 —— mod 生命周期唯一 owner = Agent 主干 Loader

- **裁决**:pack 的 **discover / validate / resolve / activate / deactivate / uninstall / migrate**
  归 **Agent 平台主干的 Loader 一处**;**Kernel 保留** module ABI 的生命周期原语
  (`register → activate → ready → suspend → dispose`)、isolation 轴与 health,**不再持有 pack 管理**。
- **两级注册机语义不变**:仍是两级——第一级的 owner 从「Kernel Host 内的 mod-loader」**正名为
  「Agent 主干 Loader」**,第二级(领域 owner module 解释自己的轴)与壳级轴不穿过内核,**一字不改**。
- **为什么**:mod 生命周期是**一份状态**,两个 owner(Kernel 一份 pack 表 + 主干一份轴投影)必然
  长出同步补丁;且 partial-activation 判定天然发生在主干——只有主干知道某轴接不接得住。
- **对 v4 修订 1 动机的处置**:当初把 loader 下沉 kernel 的理由是「加载器困在 Desktop 壳里,
  web 桥 / velaros serve / headless 就装不了任何 mod」。该动机**保留且仍成立**——在五层形态下由
  **主干**满足(主干在 Kernel 之上、宿主之下,headless 与 serve 同样装它)。**动机不变,落点改判。**

### 8.3 改判二 —— 分节单文件 manifest

- **裁决**:一个 mod = **一个** `velaros.mod.json`,内分三节:

  | 节 | 读者 | 内容 |
  | --- | --- | --- |
  | `module` | **Kernel** | id/version/apiVersion/provides/requires/permissions/**isolation**/engines.velaros/trust |
  | `agent` | **Agent 主干** | 能力模块轴:tools / toolCategories / skills / subAgentTypes / executionModes / spaces / turnContextSources / promptSegments / hooks + budget + battery |
  | `ui` | **产品壳** | 壳级轴:pages / settingsRenderers / surfaces / tours + engines.shell<br>【2026-07-29 补】+ **`ui.settings`**(声明式设置分组/字段 DSL,schema 由壳定义与解析,见 §3.5 修订)<br>【2026-07-29 补】+ **`ui.dock`** / **`ui.actions`** / **`ui.sidePanels`**(应用头部 Dock 项 / 右侧按钮区 / 右侧栏选项卡,全声明式;`command` = 声明式意图闭集)<br>【2026-07-29 补】+ **渲染档**:凡本节轴的内容渲染,一律取 **T1 声明式卡片 DSL / T2 沙箱 HTML / T3 原生 React** 三档之一(T3 限 bundled-official + marketplace-signed);见 **§十** |

- **各 owner 只读各节。** 「不透明信封」语义因此**变强**:不再是「kernel 透传 payload」,而是
  **kernel 根本不读那一节**。
- **与 3.2 的关系**:3.2 字段表的**内容不变**,只是分节归位;`manifestSchemaVersion`、
  `requiredAxes`、`entitlements`、`locale` 等跨节元数据留在顶层。
- **为什么分节**:防「加载器重新长成上帝对象」(v5 已点名的风险)的唯一机械防线是**读取权按节切**
  ——只要某一方能读全表,它迟早开始解释别人的字段。
- **为什么是单文件而不是三文件**:三文件会让「这个 mod 的完整声明是什么」失去单一答案,且
  版本/签名/回滚要覆盖三份产物。**签名与版本覆盖单文件,读取权按节切**——两个目标不冲突。

### 8.4 改判三 —— 五套扩展系统收敛为单一 mod 轴

| 扩展系统 | 现状 | 轴归属 | 收敛时机 |
| --- | --- | --- | --- |
| **skills** | `storage/skills/*.md` 文件式独立系统,自有 descriptor / 按需注入 / 市场页 | `agent` 节 `skills` 轴 | 随 **M2c**「skills/connectors/插件闭集」批(该批原本就要把三 registry 归一) |
| **自定义 agent** | 文件式 subagent 定义 + dispatch,独立定义面 | `agent` 节 `subAgentTypes` 轴 | 随 **M2c** 同批(与 skills 同一 registry 归一工位) |
| **插件市场 / AppResourcePlugin** | 固定 id 闭集 + latest-only、无签名、无回滚的安装器 | **唯一安装器**(版本化寻址 + 签名 + 回滚)+ 唯一注册表 | 安装器基建随**第一个非 bundled 消费者**落地(v4 修订 3 的时点判决不变);id 闭集开放化随 **M2c** |
| **agent pack** | `velaros.agent.mod.json` + Kernel ModStore 持久状态,自成一套 pack 面 | 折叠进分节单文件 `velaros.mod.json` 的 `agent` 节 | 随 **§8.3 落地批**——manifest 一分节,该系统即消失 |
| **壳级扩展** (pages/settingsRenderers/surfaces/tours) | bundled-only,硬编码引用 → 注册表收集 | `ui` 节,产品壳注册表解释 | 沿用**裁决 6**:v1 bundled-only;外部 UI 扩展机制随 **M5**<br>【2026-07-29 改判,见 §十 10.1/10.9】「bundled-only」由**轴级**降为**档级**:T1/T2 渲染档对任何信任级开放,仅 **T3**(原生 React / 槽位替换)保留信任级限定 |
| **【2026-07-30 补登记】外部 MCP 工具服务器** | `config.mcpServers` 用户配置面 + 自有生命周期 + 自有工具注册路径(`McpServerManager`/`McpToolProvider`)——**本表原五行从未登记它,它是第六套** | `agent` 节新增 **`mcpServers` 第十轴**(P5 收尾批已出完整设计:stdio 闭集 / `envKeys` 只声明键名不含密钥 / `toolCategoryId` 走既有类别闸门 / 未签名 pack 禁 spawn 绝对路径与 PATH 命令 / `autoApprove` 不对 mod 开放 / cwd 盖章 pack 目录 / 停用即断连 / 重名用户手配的赢) | 等 **Platform 开第十轴**(待补 5 项:轴闭集/contribution schema/DataOnlyAxes/带归属投影/闭集测试),Desktop 半刀随后;用户手配面**永久保留**并存 |

> **为什么不复用既有轴**(P5 收尾批裁决,留档防重复讨论):`tools` 轴在 `PayloadRequiredAxes` 里(每个声明名必须有绑定),而 MCP 工具清单**连上服务器才知道**——manifest 枚举等于冻死清单,且与 `translateMcpTool` 的动态注册打成两套;贡献的实体本就不是工具,是一个待 spawn 的进程。`hooks` 语义无关;`ui` 归壳错位;「pack 里再放一份 velaros.mcp.json」违反一 mod 一声明铁律。

- **为什么收敛**:五套并行系统 = 五份发现/校验/信任级/生命周期/孤儿语义,每加一个能力域成本 ×5,
  且五份安全门里**最弱的那份**决定实际安全水位。
- **收敛铁律(沿用 3.5)**:收敛的是**机制**(格式 / 安装器 / 注册表 / 生命周期),**不是用户心智**
  ——技能页、市场页、设置分类按领域分视图**照旧**,普通用户不该被强加「mod」心智。

### 8.5 关联裁决 —— Core 与 Kernel 分离

上游 [kernel-contract.md](./kernel-contract.md) §15.4 裁决：`@velaros-ai/core` 只保留无领域语义的
共享 primitives；Kernel ABI、协议与运行时统一属于 `@velaros-ai/kernel`；Agent 消息、工具契约、
上下文与执行语义属于 `@velaros-ai/agent`。

**对本蓝图的影响 = 零轴变更**：九轴、manifest 形状、注册机分级、seams 与数据生命周期契约
均不受影响。具体类型和行为回到其 owner module，不借 Core 形成隐性公共 API。

### 8.6 被 v6 取代的表述

| 被取代表述 | 出处 | 现判决 |
| --- | --- | --- |
| 「注册机本体 + ModManifest schema + 内核级贡献轴归 kernel」 | 附录 A v4 修订 1、3.4 | pack 管理归 **Agent 主干 Loader**;Kernel 只留 module ABI 生命周期原语(§8.2) |
| 「壳级轴对 kernel 是**不透明信封**,校验 + 按轴路由但不解释 payload」 | v4 修订 1、3.1 v5 修订 | 更强:壳级轴在 `ui` 节,**kernel 不读该节**(§8.3) |
| 「`velaros.agent.mod.json` 是 pack 的 manifest 文件」 | Desktop 接线现状([desktop-agent-mod-wiring.md](./desktop-agent-mod-wiring.md) §5) | 折叠进 `velaros.mod.json` 的 `agent` 节(§8.3/8.4) |
| 「skills / 自定义 agent / 插件市场 / pack 各自是独立扩展系统」 | 各自文档与现状实现 | **单一 mod 轴**:一格式、一安装器、一注册表(§8.4) |
| 「Kernel 是独立共享**服务**」(v5 终裁横幅及全文各处) | 本文 v5 横幅、3.1 L0、裁决 2 | 形态 = **进程内 Kernel 库**;共享 = `velaros serve` 部署模式(kernel-contract §15.1/§15.3) |

---

## 九、记忆后端 mod(2026-07-29 判决)

> **上游权威**:[kernel-contract.md](./kernel-contract.md) §15.7「记忆后端 mod 化」。本节只记该判决
> 落到 **mod 龙骨**的部分:档位表 / 叠加语义 / 不加轴的理由 / 与 3.7 生命周期契约的对齐 / 实施批次。
>
> **性质**:**零轴变更**——九轴、分节单文件 manifest(§8.3)、两级注册机(3.4)、信任级(裁决 8)、
> 3.7 数据生命周期契约**一字不改**。记忆后端是**第一个完全用既有轴装出来的能力域**,它的价值恰恰
> 在于「没为它改任何机制」——这是 mod 龙骨够不够用的第一次真检验。

### 9.1 三后端三档

| 档 | mod | 分发 | 角色 | 依赖 | 缺席时 |
| --- | --- | --- | --- | --- | --- |
| **默认档** | `memory-files` | **bundled 恒装**(= 编译期依赖,走构建图不走安装器,见 kernel-contract §15.2) | **权威层**:markdown + frontmatter;索引常驻注入、全文按需读 | 零(无模型、无原生模块) | 不存在——恒装 |
| **增强档** | `memory-vector` | **市场可选** | **派生索引**:语义召回增强 | 嵌入模型 + 向量库原生模块 | recall 退回文件索引 + 全文检索,**功能面不缺**只是召回变笨 |
| **未来档** | `memory-tree` | 市场可选(未发布) | 加密树后端(Evidence / Dream / TreeDiff / 可证明擦除),WS3 资产归宿 | 模型(Dream / 抽取)+ 密钥体系 | 不存在——未发布 |

- **默认档为什么是文件**:权威层有三条硬要求——人可读、可手改、可 diff 可版本化;向量库一条都不满足。
- **为什么是「档」不是「三选一」**:三档**叠加**(见 9.2)。替换语义会逼用户在「语义召回」与
  「数据可读可搬」之间二选一,而这两件事本来不冲突。
- **memory-tree 的产品判决不变**:五物理根、Evidence 溯源、Dream、TreeDiff、crypto-shred
  (密钥体系不可后补)全部原样成立;改的只有**宿主形态**——它从「记忆库本体」变成一个后端档。

### 9.2 叠加语义(权威层恒在,派生层可摘)

- **files = 权威层,恒在**:所有记忆内容的唯一真相住在文件里。
- **vector 装后**:capture **双写**(文件权威 + 索引派生);recall **并联**(语义命中 → **回文件取全文**)。
  **为什么回文件取全文**:让索引永远只持有指针与向量,不持有内容副本——否则「删索引」就变成了删内容。
- **卸载 vector = 只删派生索引,权威内容零丢失**。
  **为什么这条要写死**:它是 3.7 `orphaned-but-preserved` 的**标准案例**——派生物可以随 mod 走,
  权威内容永远不随 mod 走。记忆是用户资产,不是缓存。

### 9.3 为什么不开第十根轴

- **裁决**:记忆后端经 **capability token**(`velaros.memory.store` 类)注册,走既有 mod 轴与
  capability registry;契约层只留窄记忆端口(kernel-contract §7 三端口 + §8 动词面),零实现假设。
  > 2026-08-05:动词面收敛为**四必备 `capture / recall / inspect / archive` + 两能力扩展
  > `dream / govern`**,`erase` 改名 `archive`(名实相符);判决见 kernel-contract §8 的补充块。
- **为什么**:§15.1 原则四「一种扩展机制」——为记忆开一根 `memoryBackends` 轴,下一个能力域就会
  照抄,五套并行扩展系统按域重新长回来(§8.4 刚把它们收敛掉)。
- **「没装就没有」的语义出处**:partial activation(3.4 v5 修订)已经定义了「轴无落点 → 缺席 +
  诊断可见」;记忆后端缺席复用同一语义,**不新造降级词汇**。

### 9.4 与 3.7 数据生命周期契约的对齐(逐条)

| 3.7 动作 | 记忆后端的落法 | 为什么 |
| --- | --- | --- |
| **install** | 注册后端,不触碰任何既有记忆数据 | 装一个索引不该改动权威内容 |
| **enable / disable** | disable `memory-vector` → 派生索引进 orphaned-but-preserved,权威文件零变化;重新 enable **重建即可** | 派生物天生可重建,不需要「复活」语义——这是它比一般孤儿数据更轻的地方 |
| **uninstall** | 两段式照旧;`memory-vector` 的「清理数据」**删的只是索引**。`memory-files` 恒装,**不提供卸载路径** | 卸载权威层 = 删记忆本体,那不是卸载语义,是删数据,必须走记忆产品自己的擦除动词 |
| **upgrade** | 索引 schema 变更走**重建**而非迁移 | 派生物的升级就是重建;为派生物写迁移器是白付成本 |
| **ownerModId 归属索引** | 打在**派生索引**一侧;权威文件**不打 mod 标签** | 权威内容不属于任何 mod——一旦打上,卸载语义就又变回「数据跟着 mod 走」 |

### 9.5 项目记忆随 git

- **裁决**:项目根 `.velaros/memory/` = 团队共享记忆(随仓版本化、随 clone 分发);全局记忆仍住 userData。
- **为什么**:团队记忆的分发渠道**就是仓库本身**,另造同步通道等于重造一次 git。
- **与既有判决的关系**:这是空间化记忆(全局 / 项目 / 站点分作用域)在**存储落点**上的兑现,
  **不是新作用域**;`.velaros/` 已是项目级声明目录的既有惯例(provider script / 项目级 agent)。

### 9.6 产品默认与市场首样板

- **新用户开箱 = files-only**;`memory-vector` 是**引导中的推荐安装项**。
- **为什么让它当首样板**:市场链路需要一个真消费者才不是幻觉(裁决 6 自食狗粮),而
  「可选 / 可卸 / 卸了不丢数据」的索引 mod 恰好**同时**验证安装链路与 3.7 生命周期契约。

### 9.7 实施四批次

| 批次 | 交付 | 完成判据 |
| --- | --- | --- |
| **P0'**(本批) | 判决并入契约文档:本节 + kernel-contract §15.7 + 记忆族文档接缝 + 索引 | 单源无二义;冲突处**显式标注取代**(9.8 / §15.6);**零代码** |
| **批一** | `memory-files` 落地 + 记忆端口收窄到窄端口 | 新用户 files-only 全链路可用(capture / recall);**零嵌入依赖**;记忆内容人可读可手改 |
| **批二** | `memory-vector` 作为市场 mod | 装卸往返验收:**卸载只删索引、权威内容零丢失**(3.7 硬验收) |
| **批三** | 默认权威层翻成 files + 存量语义;旧向量地基退役 | 新装 files-only;存量**钉在树上零隐藏**;记忆工具与自动采集同一权威层。**本行的「既有记忆数据 → files 内容迁移」与「旧地基物理删除」已被 9.9 改判** |

- **与既有排期的接缝**:M0/M2c 的「memoryScope 收编推迟到**记忆重构 landing 后**」这条排序裁决
  (见 3.3 / 四·M0 / 五·风险表)——**批三 landing 即为该前提达成**,此后 M2c 方可动 `memoryScope.ts`。
- **不在本判决范围**:`@velaros-ai/memory/knowledge` 的工作区知识向量层(kernel-contract §8 的 knowledge
  降级判决对它原样成立);记忆树内部模型(五根 / 加密 / Dream)由记忆产品仓自持。

### 9.8 被本节取代的表述

| 被取代表述 | 出处 | 现判决 |
| --- | --- | --- |
| 「记忆库**本体 = 嵌入式记忆树引擎**」(memory-tree 即记忆后端本身) | kernel-contract §8「形态:双态一核」 | memory-tree = **未来后端档**;默认后端 = `memory-files`(§15.7 裁决四 / 9.1) |
| 「记忆检索以 **SQLite + LanceDB 为底座**」(向量层是记忆地基) | kernel-evolution-plan §当前基础;[coding-agent-v1-baseline](./archive/baselines/coding-agent-v1-baseline.md) §3(已冻结基线,不改只登记) | 向量层 = **可选派生索引**,住 `memory-vector` mod;不装则零嵌入依赖全功能(§15.7 裁决三) |
| 「记忆域向量层是**产品内部件**(随记忆产品发行)」 | §8 knowledge 降级一条在记忆域的外推 | 记忆域向量层 = **独立可选 mod**;knowledge 自身向量层不在本判决范围(§15.7 裁决三) |

### 9.9 存量数据语义(2026-07-30 批三收官判决,改判 9.7 批三行)

> **起因**:默认值从 `['tree']` 翻成 `['files']` 是一个字的改动,代价全在存量用户身上——记忆整个
> 住在 SQLite 记忆树里,默认一翻,权威层就换成一份空文件库:**数据一个字节没少,用户一条也召回
> 不到**。§3.7「永不静默丢」管的正是这种「没删,但没了」。

- **裁决一 · 判据是数据,不是配置**:升级的那一次启动探磁盘(`memory_evidence` / `memory_claims`
  任一非空),有树数据 → 配置迁移 002 显式写 `['tree']`;没有 → 显式写 `['files']`。
  **为什么不看配置**:用户删过 settings.json、跑过旧版本、换过机器,配置都可能说谎,库里有没有行不会。
  只看 claim 也不行——「写了但还没整理」的用户会被判成新装,而那正是最容易丢东西的一档。
- **裁决二 · 只接管出厂值**:当前值不是「没写」也不是老默认 `['tree']`(用户改过 / mod 装了别的
  后端 / 未来版本写下的)→ **一字不动**。那是一个明确的选择,不是等着被搬迁的默认值。
- **裁决三 · 钉单元素**:权威层是**优先序单选**,`['tree','files']` 只是一条回落序,读起来却像
  「两个后端都在用」,而记忆的真相层从定义上只能有一个。
- **裁决四 · 树后端不删、不隐藏、永远在册**(改判 9.7 批三的「旧地基物理删除」):绞杀者铁律对
  **旧向量地基**成立,对树档不成立——树是存量用户当下的权威层,删它就是删记忆本体(9.4 已判:
  那不是卸载语义)。两档同时注册,切换因此只是改一个 id,不动一个字节。
- **裁决五 · 内容迁移(树 claim → markdown)留待,不进自动化车道**。三条理由:
  ① 树 claim 是 Dream 投影出来的**派生结论**(带 confidence / salience / 树路径 / evidence 溯源),
  markdown frontmatter 没有这些字段的家——机械导出得到的是一份**看起来像记忆**的有损投影,
  「零丢失」这句话没法诚实断言;② 有了裁决一的钉住,迁移**不是正确性前提**,只是一个可选去处;
  ③ 真做它需要「导出 → 预览 → 切换」的用户可见、可撤销动作(一个产品功能),不是启动时静默跑一遍。
  **前置解锁**:树后端还没有 `MemoryAuthorityEnumeration.listAll()`(SQLite 全表走查,记忆包侧一个
  小实现),补上它同时解锁**树用户的派生索引重建**(今天 `canRebuildDerivedIndexes` 对树恒 false)。
- **裁决六 · 权威层换了,记忆工具必须跟着换**:`memory:save` / `memory:search` / `memory:get` /
  `memory:archive` 原先直连树领域服务。默认翻转后若不改,自动采集写文件、工具写树,两条道**各自
  自洽却互不可见**——一个看起来在工作的分裂产品。四个动词因此收窄到窄端口(`captureBatch` /
  `recall` / `getItem` / `erase`),树档自己的治理面(树状态 / 完整性 / Dream / 证据可用性)仍直连 domain。
- **未收窄的读者(已知欠账,不在本批)**:主动提醒与聊天建议卡等次级界面仍
  `memoryDomain.recall` 直连树。它们存在**同步**调用点,而叠加体是异步的,收窄要连带改成
  异步——跨簇改动,单独一批。**后果如实记录**:files-only 的新用户在这些次级界面上召不到记忆
  (不丢数据,只是次级界面暂时读不到)。

---

## 十、壳 UI 贡献轴族(2026-07-29 判决)

> **上游权威**:本文 §8.3 分节 manifest 的 **`ui` 节**(产品壳读、kernel 与 Agent 主干不读)+
> 裁决 6(官方功能自食狗粮)+ 裁决 8(信任级)+ 裁决 9(贡献三件套)。
> **性质**:**零内核变更、零 agent 轴变更**。九轴一字不动;新增的三根轴全部住 `ui` 节,与刚判的
> `ui.settings`(§3.5 修订)同构。唯一的**改判**是壳级 UI「v1 一律 bundled-only」→ 按**渲染档**
> 分级开放(见 10.1 与 10.9)。
> **边界**:本节写**裁决 + 词表**,不写实现;词表里的每个名字都对得上当前真实代码(10.2 / 10.3
> 给出逐条对照),**不许发明不存在的组件名**。
>
> **互引分工**(三处,别写重):① **本节 = 判决源**(为什么这样分档、哪些不许做、取代了什么);
> ② **§3.5 修订 = `ui.settings` 的同构细则**(设置轴按同一梯子取渲染档,存储与孤儿语义在那边);
> ③ **mod-dev 文档套件(任务 #7)= 面向开发者的壳轴参考章**(逐字段表、DSL 词条全文、示例 mod、
> `engines.shell` 版本矩阵)。**为什么拆**:判决会被引用与推翻,参考章会被逐版本改——把它们塞进
> 一篇,判决就会随文档更新被稀释成教程。

### 10.1 裁决一 —— 渲染开放 = 三档信任梯(核心裁决)

「让 mod 在聊天页画东西」不是一个开关,是**三档**。档位由「谁写渲染代码 + 崩了炸到谁」决定,
不由功能大小决定。

| 档 | 形态 | 谁写渲染代码 | 信任级门 | 隔离 | 失败模式 | 用途判据 |
| --- | --- | --- | --- | --- | --- | --- |
| **T1** | **声明式卡片 DSL**:用壳的 CardKit 词汇表(10.2)拼卡,mod 只交**数据** | **壳**(mod 零渲染代码) | **任何信任级**(含 local-dev) | 天然——mod 代码从不进渲染树 | 词条不认识 → 该词条降级为纯文本,卡不碎 | 结构化结果、状态、行动卡——**九成 mod 需求** |
| **T2** | **沙箱 HTML**:复用 `@velaros-ai/html-artifacts` 的 iframe 流式运行时 | mod(HTML/JS) | **任何信任级** | iframe + blob URL + 既有 sandbox/security 面 | 沙箱内崩溃/超时 → 框内显错,壳无感 | 任意 UI、图表、小交互——壳词表表达不了的 |
| **T3** | **原生 React 模块**:远程模块装载,直接进壳渲染树 | mod(React) | **仅 `bundled-official` / `marketplace-signed`** | **无**——同进程同渲染树 | 逐贡献错误边界 + lazy 分包;单贡献崩溃不拖垮壳 | 深度集成件(可替换槽位、复杂面板)——**例外,不是默认** |

- **为什么是三档而不是一档**:一档必然选错——只给 T3,等于把渲染树开给任意 local-dev 代码
  (裁决 8 的信任级形同虚设);只给 T1,mod 做不出壳没想到的 UI(裁决 9 ③ 开放数据面就白开了)。
- **为什么 T1 是默认档**:视觉一致性**只能靠词表保证,不能靠规范文档保证**。mod 一旦能写 CSS,
  「我们的产品长什么样」就变成一百个 mod 各自的审美投票。**「以我们为主体」的机械落点就是词表。**
- **为什么 T2 不设信任级门**:iframe 沙箱是**机制性**隔离,不是**承诺性**隔离——它不需要信任
  发布者。这也是 T2 存在的全部意义:让不可信代码也能画任意 UI。
- **为什么 T3 卡死在两档信任级**:同进程同渲染树 = 没有隔离,只有**责任**。错误边界(§3.4
  activate 条既有铁律)防的是 bug,防不了恶意;防恶意只能靠签名与审核。
- **渲染档与轴正交**:三档是**怎么画**,三轴(10.3)是**画在哪**。任何一轴的内容渲染器都可以是
  T1/T2/T3 之一;`ui.settings`(§3.5)同样按这张梯子取档。

**跨档共同铁律(三条,违反即拒载):**
1. **不得自带揭示层**:mod 渲染件**禁止**自带打字机/逐字揭示动画。屏显节奏的唯一权威是
   `ChatStreamPacer`([frontend/chat-stream-serial-rendering.md](./frontend/chat-stream-serial-rendering.md)
   的串行铁律)。**为什么**:两个节奏源 = 两套时间线,必然错位——组件级影子打字机已被删过一次。
2. **重件必 lazy**:T2/T3 渲染件一律动态 import 单独分 chunk(现成先例:`HtmlArtifactBlock` 带
   显式 PERF GUARD 注释,禁止静态 import)。**为什么**:壳的首屏预算不该被没装的 mod 抵押。
3. **逐贡献错误边界**:每个贡献独立包边界(沿用 §3.4)。**为什么**:mod 崩溃是常态事件,不是异常
   事件——一个 mod 的坏渲染不许把会话变白屏。

### 10.2 T1 词表 = 壳既有 CardKit 词汇(不新造视觉语汇)

T1 的 DSL **不发明新视觉语汇**,它是既有零件盒的**数据化投影**。词表是**封闭集合、由官方演进**
(沿用 §3.2「贡献点是封闭集合,mod 不能发明新贡献点」)。

**物理落点**:零件盒住 `@velaros-ai/ui`(源码在 `../VelarOS-Platform/packages/ui/src/`),
不在 Desktop renderer 内——写 mod-dev 文档时按包名引用,不按 Desktop 路径引用。

| DSL 词条(建议名) | 真实组件 | 真实 props / 封闭枚举 |
| --- | --- | --- |
| **卡容器** | `ActionCard`(`@velaros-ai/ui/product/layout/ActionCard`) | `icon` / `title`(必填) / `description` / `actions` / `onDismiss` + `dismissLabel` / `muted`;cva 封闭三轴:`tone` = `neutral\|info\|success\|warning\|error`、`layout` = `row\|stack`、`density` = `default\|compact` |
| `statusPill` | **`CardStatusPill`** | `tone: CardPillTone`(`neutral\|info\|success\|warning\|error`)、`size`(`default\|mini`) |
| `meta` | **`CardMeta`** | `icon?` + children |
| `disclosure` | **`CardDisclosure`** | `summary`、`defaultOpen?`(原生 `<details>/<summary>` + 自动 caret) |
| `footer` | **`CardFooter`** | `align`(`right\|between`) |
| `textButton` | **`CardTextButton`** | `tone: CardTextButtonTone`(`approve\|reject\|neutral`)、`icon?` |
| `resultBlock` | **`CardResultBlock`** | `tone: CardPillTone` |
| `code` / `text` | `ActionCardCode` / `ActionCardText` | 同名薄封装(`<code>` / `<div>` props) |

- **真名带 `Card` 前缀**:是 `CardStatusPill` / `CardMeta` / `CardDisclosure` / `CardFooter` /
  `CardResultBlock`,**不是** `StatusPill` / `Meta` / …。历史记录里的简称是口语,**DSL 词表按真名
  对齐**——否则 mod-dev 文档写出来的名字在代码里搜不到。
- **配色不给自由度**:`tone` 是封闭五值,经 CSS 变量 `--action-card-accent` /
  `--action-card-accent-soft`(定义在 `packages/ui/src/styles/components/product.css`)取色。
  **为什么**:主题/明暗/对比度是壳的责任;放开颜色 = 放开无障碍与暗色模式的责任。
- **样板消费者**(实施时照抄的形状):`src/mods/flagged-tasks/renderer/components/FlaggedTaskSuggestionCard.tsx`
  (`src/renderer/src/components/chat/conversation/tools/`)——其文件头注释已写死
  「卡片形态全部由 CardKit 零件组合」。
- **词表演进通道**:新词条 = 官方演进(壳 API 版本 + `engines.shell` 兼容轴,§3.2/3.4),**不是 mod
  能力**。mod 觉得词表不够用 → 走 T2,不走「加个自定义词条」。

**T2 的既有基建(不新建)**:运行时 `@velaros-ai/html-artifacts`(`sandbox` / `protocol` / `runtime`
/ `shell` / `security` / `frame-fit` / `size-controller`);壳侧挂载点 `HtmlPreviewFrame`
(`packages/ui/src/conversation/html-preview/`,iframe + blob URL + IntersectionObserver 懒挂 +
`resolveHtmlArtifactFrameFit` 缩放);现有消费者 `HtmlArtifactBlock`、`WidgetToolRender`。
**为什么复用而不是新建**:沙箱的安全面**只能有一份**——第二份沙箱意味着第二组逃逸面,且两份里
最弱的那份决定实际水位(§8.4 收敛铁律在渲染层的同一句话)。

### 10.3 裁决二 —— 壳 UI 轴(全声明式,住 `ui` 节)

| 轴 | 贡献什么 | 描述符(v1 形状) | 内容渲染 |
| --- | --- | --- | --- |
| **`ui.dock`** | **应用头部 Dock 项** | `id` / `iconId` / `label`(i18n key) / `command`(意图,10.4) / `badge?` / `order?` / `when?`(可见性条件) | 无(Dock 项只有图标+标签+徽标) |
| **`ui.actions`** | **右侧按钮区图标按钮** | `id` / `iconId` / `tooltip` / `command` / `order?` / `when?`(空间 / 舞台态 / 调试档等闭集条件) | 无 |
| **`ui.sidePanels`** | **右侧栏选项卡** | `id` / `title` / `iconId` / `order?` / `when?` / **`renderer`**(取 T1/T2/T3 之一) | **走三档梯** |
| **`ui.pages`** | **独立页面 + 可选主侧边栏入口** | **局部** `id` / `label` / `iconId?` / `order?` / `showInSidebar?` / **`renderer`**；**无** `path` / 全局 `pageId` | **走三档梯**；Host 派生路由与全局 key |

- **`iconId` 不是组件引用**:沿用 §3.3 对 `SpaceContribution.iconId` 的同一条修正(icon 须 data
  化,打进 bundled 图标注册表)。**为什么**:组件引用一进 manifest,声明式就破了,`ui` 节也就不再是
  纯数据信封。
- **`when?` 是闭集条件表达式,不是谓词函数**:v1 只认已登记的条件键(如 `space` / `stageVisible` /
  `debugFeatures`)。**为什么**:函数进 manifest = 代码钩子越过 §3.2 的四处白名单。
- **命名去歧义(重要)**:本轴的 **Dock = 应用头部 Dock**(`App.tsx` 里 `TopBar` 的兄弟层),
  **不是**会话内的 `SessionStickyDock`(投影类型 `ConversationStickyDockItem`,内容经 render slot
  `stickyDockItemContent` 注入)。两个「dock」今天同时存在于代码里,文档与实施必须始终带限定词。

**今天的真实形态(迁移起点,逐条对照):**

| 轴 | 今天在哪 | 今天是什么形状 |
| --- | --- | --- |
| `ui.dock` | `App.tsx` 局部常量 `chatSpaceDock`(`styles.chatSpaceDock`)→ `ChatTopBarControls`(`region: 'actions' \| 'dock'`)→ `ChatSpaceSwitcher`(`variant: 'topbar' \| 'dock'`) | **计算数组**:`resolveChatSpaceSwitcherItems()`(`chatSpaceSwitcherModel.ts`)按 `WorkspaceSpaceKind` 算项,**无注册表**;`TopBar` 对外只有 `actions.rightSlot` 一个洞 |
| `ui.actions` | `ChatWorkspaceStageChrome.tsx` 局部常量 `topBarControls`(L799),经 `createPortal` 投进 `App.tsx` 的宿主 div `ChatWorkspaceStageTopBarControlsId`(`'chat-workspace-stage-topbar-controls'`) | **手写内联 JSX**:4 个 `IconButton`(`variant="ghost"` / `size="icon-sm"` / `data-active`),可见性靠 `hasProjectStage`、`debugFeaturesEnabled` 内联合取;浏览器另有独立簇 `BrowserHeaderControls` |
| `ui.sidePanels` | 选项卡条 `CodeViewerTabBar`;外层 `ChatWindow` 的 `sidePane` 槽今天只被 `ChatDebugSplitSurface` / `ChatBrowserStageSurface` 用 | **两族并存**:内容页签 `CodeViewerContentTab` = 判别联合(`file\|diff\|preview`);辅助页签 `CodeViewerAuxiliaryTab` = **自由 string id + `kind`** 的运行时数组,由 `buildChatWorkspaceStageAuxiliaryTabs()` 在 chrome 内构建,现有 kind **只有** `worker-thread` / `skill` |

> **事实校正(防实施者按想象编码)**:右侧栏**今天没有** browser / memory / artifact 选项卡;
> 「右侧按钮区」**今天不是一个组件**,是一段内联 JSX + 一个 portal 宿主 div。三轴的第一份工作是
> **把这三处硬编码变成注册表**(10.6),不是在既有注册表上加字段——注册表还不存在。

- **为什么页面单列一根**:头部 / 右侧动作 / 右栏仍是聊天页三处常驻表面；独立页面是产品壳
  已经存在的注册点，不是任意挂载点。它只开放受控 descriptor，并固定收进 `/mods/` 命名空间，
  因而不会把任意布局洞或路由所有权让给 mod。
- **为什么不开「任意挂载点」轴**:那等于 Eclipse 式运行时插件(裁决 1 反对的路线)——挂载点一旦
  开放,壳的每一次布局重构都变成生态破坏性变更。

### 10.4 裁决三 —— 命令路由 = 声明式意图集(封闭四条)

三轴的 `command` 字段**不是函数**,是**意图**。v1 闭集:

| 意图 | 语义 | 为什么它在集合里 |
| --- | --- | --- |
| `send-prompt` | 往当前会话投递一条预置提示词(可带参数模板) | mod 想「做点什么」的绝大多数场景,本质是**驱动 agent**,不是驱动 UI |
| `open-panel` | 打开本 mod 声明的 `ui.sidePanels` 项 / 已注册页面 | 唯一的「导航」原语;不给任意路由跳转,防 mod 把用户拽出上下文 |
| `invoke-capability` | 调用一个能力(**必过 Ring 0 permission broker**,默认 deny) | 需要真副作用时的唯一出口——**且必须是那条被审计的出口** |
| `open-url` | 外链(交宿主 URL 策略,不在应用内导航) | 文档/购买/登录页是真实需求;不给它,mod 就会用 T2 沙箱里的 `window.open` 绕 |

- **为什么是意图不是回调**:回调 = 代码进 manifest;而**声明式意图可被索引、可被权限审计、可在
  headless 宿主上不激活**——这正是裁决 9 判据里「要索引/展示的东西走声明贡献点」的原句。
- **`invoke-capability` 不得旁路 broker**:沿用 kernel-contract §4 与裁决 9 的既有铁律,此处只是
  重申其在 UI 轴上的落点——**UI 不是绕开权限门的后门**。
- **代码 handler 仅 T3**:T3 档的贡献可以挂真 handler(它本来就在渲染树里跑代码);T1/T2 永远只有
  意图。**为什么**:handler 的信任级门与 T3 的信任级门是同一道门,不该有第二道语义。

### 10.5 裁决四 —— 「修改内置组件」= 具名可替换槽位注册表,禁运行时 monkey-patch

- **裁决**:**禁止**任何形式的运行时打补丁(改原型、覆盖导出、拦截 render、全局 registry 即时改写)。
  「换掉内置件」的**唯一合法通道** = 壳**枚举一张具名槽位清单**,mod 按 `slotId` 声明替换,
  **`bundled-official` / `marketplace-signed` 限定(= T3 档)**。
- **为什么**:这是裁决 1(VS Code 式,不是 Eclipse/OSGi 式)的直接推论,也是 §9「明确不吸收」里
  「加载顺序覆盖与全局 registry 即时修改」的同一条。monkey-patch 的代价不在装的那天,在壳重构的
  那天——被打补丁的内部件没有契约,壳每次改内部实现都在无声地炸生态。
- **「以我们为主体」的机械落点就是这张清单**:清单外的东西不可替换,且**这是一份可以拒绝加长的
  清单**——每加一格,壳就多一处对外冻结的内部形状。

**槽位铁律(四条):**
1. **封闭集合**,由官方演进;版本化为**壳 API**,兼容性走 `engines.shell`(§3.2 双轴)。
2. **单槽位单 owner**:两个 mod 抢同一槽 → **拒载并给可读诊断**(沿用 §3.4 resolve:拒载优先于
   静默降级,C26)。**为什么**:静默「后者胜」会让用户看到的界面取决于加载顺序,不可复现。
3. **替换件按 T3 规矩**:lazy 分包 + 逐贡献错误边界;**边界降级 = 回落官方实现**,不是空白。
4. **槽位缺席可接受**:宿主不提供某槽 → partial-activation 语义(§3.4 v5 修订),不残废激活。

**首批槽位候选(实施时定案,现列的是真实落点):**

| 候选 slotId | 今天的实现 | 备注 |
| --- | --- | --- |
| `message.markdown` | `MessageMarkdownBlock` / `StreamingTextBlock` / `ThinkingBlock`(`packages/ui/src/conversation/blocks/MessageMarkdownBlocks.tsx`,内部 `MessageStreamdown` 包 `Streamdown`) | 替换件必须服从 10.1 铁律 1(不得自带揭示层) |
| `message.codeBlock` | `useMessageMarkdownComponents(...)`(同目录),内含 `ExpandableCodeBlockFrame` / `RenderableHtmlCodeBlockFrame`,及闭集 `NonExpandableCodeBlockLanguages`(`mermaid`)/ `RenderableHtmlCodeBlockLanguages`(`html`,`htm`) | 代码块是 mod 最想改的一格(高亮/图表/可运行) |

**已经是注册表的先例(不需要新造槽位,照抄形状即可):**
- `ToolRenderRegistry`(`packages/ui/src/conversation/tool-render/`):`ToolRendererRegistry` 类 +
  `ToolRenderRegistration { toolNames, component }`,未注册工具回落默认 `ToolCallBlock`。
- `CodeViewerPreviewRendererRegistry`(`src/renderer/src/features/codeViewer/`):
  `defineCodeViewerPreviewRenderer({ id, extensions, matchesMediaType?, maxBytes?, component })`,
  由 `CodeViewerPreviewPane` 以 **Suspense + 错误边界**托管,未命中走既有降级链。
- `ConversationRenderSlots` / `desktopConversationRenderSlots`:其源码注释已写死
  「**有限具名集合**,非任意 children 洞」,缺注入时各 slot 默认渲染 `null`。
  **这就是本裁决要的形状,已经在仓里跑了**——槽位注册表是把它**正名 + 版本化 + 对外开放**,
  不是从零发明一套机制。

### 10.6 裁决五 —— 自食狗粮:内置件走同一注册表

沿用裁决 6(官方功能自食狗粮)在壳层的应用,与 §3.5 修订第 3 条(builtin 设置分区经同一注册机制)
**同构**。验收线不是「注册表能用」,而是**专有代码路径被删掉**。

| 内置面 | 今天 | 迁移后 |
| --- | --- | --- |
| 空间切换器 Dock | `resolveChatSpaceSwitcherItems()` 计算数组 | 官方 `ui.dock` 贡献项(空间 mod 各自贡献自己的 Dock 项) |
| 舞台四按钮(展开/文件树/显隐/调试) | `ChatWorkspaceStageChrome` 内联 JSX + portal | 官方 `ui.actions` 贡献项,`when` 表达既有的 `hasProjectStage` / `debugFeaturesEnabled` |
| 辅助页签(worker-thread / skill) | `buildChatWorkspaceStageAuxiliaryTabs()` 运行时数组 | 官方 `ui.sidePanels` 贡献项;`CodeViewerContentTab` 判别联合(file/diff/preview)**保持内核形状不动** |
| 卡片渲染 | 各卡件直接 import CardKit | 官方卡逐步改走 T1 词表(**先做新卡,不为迁移而迁移**) |

- **为什么内容页签不迁**:`file/diff/preview` 是查看器**内核形状**,不是贡献点——它有判别联合和
  专属 pane,迁进注册表只会把类型安全换成字符串。**自食狗粮不等于什么都塞进注册表。**
- **为什么卡片迁移排最后**:卡是**存量最大、行为资产最密**的一片(§10 守护清单口径);先用新卡
  验证词表够不够用,再谈存量。

### 10.7 与裁决 9 ③「开放数据面」的缝合(缝在哪要写死)

裁决 9 ③ 只说了「custom entry / custom message + renderer,渲染在壳层须沙箱」。本节把那句话拆成
**两条正交的缝**:

- **数据形状** → 走 **Agent protocol 的开放数据面**(custom entry 落盘不进上下文 / custom message
  进上下文),**不进通用 Kernel protocol**(裁决 9 原判,一字不改)。
- **渲染** → 走**本节三档梯**。「renderer 须沙箱」**正名**为:沙箱 = **T2 档**;T1 因为 mod 零渲染
  代码而**天然免沙箱**;T3 **不沙箱但换成信任级门 + 错误边界**。
- **为什么要写死这条缝**:否则实施者会把「自定义 entry 的渲染器」理解成第四种渲染机制,于是壳里
  长出第二套 iframe 与第二套错误边界——正是 §8.4 刚收敛掉的五套并行系统的复发路径。

### 10.8 实施波次(全押 **P7b 门复绿**)

| 波 | 交付 | 完成判据 |
| --- | --- | --- |
| **W0**(本批) | **契约并入**:本节 + §8.3 `ui` 节表补三轴与渲染档 + kernel-contract §15.8 一句话 + 索引 | 单源无二义;取代表述**显式登记**(10.9);**零代码** |
| **W1** | **三轴注册表 + T1 档骨架 + builtin 迁移**:`ui.dock` / `ui.actions` / `ui.sidePanels` 注册表落地,官方 Dock/按钮/辅助页签**改走注册表并删旧硬编码** | 绞杀者验收:`chatSpaceDock` / `topBarControls` / `buildChatWorkspaceStageAuxiliaryTabs` 的专有路径**物理删除**,不留双脑 |
| **W2** | **渲染档**:T1 卡片 DSL 解析器(词表 10.2)+ T2 沙箱渲染器接线(复用 `HtmlPreviewFrame`) | 一个 local-dev mod 能同时出 T1 卡与 T2 面板;T2 内崩溃不影响会话 |
| **W3** | **T3 档 + 槽位 + 命令总线**:远程模块装载(信任级门)、首批槽位(10.5)、意图路由四条 | 槽位替换件崩溃**回落官方实现**;`invoke-capability` 经 broker 有审计记录 |

- **为什么 W1 先做轴而不是先做渲染**:三轴是**结构**,三档是**内容**。结构不落地,渲染档没有落点,
  只能先做成 demo——而 demo 不是自食狗粮。
- **与在飞批次的错开**:W1 与 **§3.5 设置页重构批**同碰 `pages/registry/` 与壳装配点,
  **不同窗推进**;与**记忆批一**无文件交集,可并行。

### 10.9 被本节取代 / 补充的表述

| 表述 | 出处 | 现判决 |
| --- | --- | --- |
| 「壳级扩展 **v1 bundled-only**;外部 UI 扩展机制随 M5」 | 裁决 6、§8.4 表末行、3.4 activate 条 | **改判为按渲染档分级**:T1/T2 **对任何信任级开放**;**仅 T3 档**(原生 React / 槽位替换)保留 `bundled-official`+`marketplace-signed` 限定(10.1)。「bundled-only」从**轴级**降为**档级**约束 |
| 壳级轴清单 = `pages` / `settingsRenderers` / `surfaces` / `tours` | §3.2、§8.3 `ui` 节表、v4 修订 1 | **补充**三根轴 `ui.dock` / `ui.actions` / `ui.sidePanels`(+ 已判的 `ui.settings`);其余壳级轴语义**一字不改** |
| 「custom entry/message + **renderer**,渲染在壳层**须沙箱**」 | 裁决 9 ③ | **正名不改判**:沙箱 = T2 档;T1 天然免沙箱(零 mod 代码),T3 以信任级门 + 错误边界替代沙箱(10.7) |
| (从未许可但需显式否决)「mod 可覆盖/打补丁内置组件」 | 无正式出处,属实施者常见遐想 | **显式禁止**;唯一通道 = 具名可替换槽位注册表,T3 限定(10.5) |

### 10.10 W1 实现级判决补记(2026-07-29 落地时定形,升格为契约)

W1 落地(shellContributionRegistry 一族)时把五处 10.1-10.4 留白的细节定了形,按「实现判决回灌契约」惯例登记,后续波次与 mod-dev 文档以此为准:

1. **`when` 闭集五键**:`space[]`(析取)/`stageVisible`/`stageOpen`/`hasProjectStage`/`debugFeatures`(键间合取)。为什么:谓词函数=任意代码,闭集键才可静态审计与序列化。
2. **`builtin-callback` 命令位限 `source===null`**(壳自身回调),解析器物理不产出 mod 侧同名+索引二次拦截。为什么:回调=任意代码,属 T3 语义,不能从声明口混入。
3. **节点位(`render`/`icon` React 节点)= T3 档在 W1 的限定形式**,mod 声明带节点位即拒载;W3 放行时按信任级判,不按 source 判。为什么:W1 尚无信任级判定链,先窄后宽。
4. **`open-url` 协议白名单 http(s)**,交宿主 URL 策略执行。为什么:意图集不能成为 file://、自定义 scheme 的逃逸口。
5. **`send-prompt` 复用 T2 widget 的提示词投递通道**(HTML_PREVIEW_PROMPT_EVENT 同路)。为什么:不开第二条发送路,发送边界唯一(与披露/审计单点一致)。

W1 已知未迁面(非欠账,10.6 范围外):BrowserHeaderControls 独立簇(与注册表共用宿主 div 可共存)、ChatSpaceSwitcher topbar 变体。

### 10.11 W2 实现级判决补记(2026-07-30 落地时定形,升格为契约)

1. **T1 文本位 = 字面量 | `{bind,fallback}`**,点分路径非表达式,根位闭集(result/args/status/error/progress/toolName),非标量/取不到恒回落。为什么:表达式=代码进 manifest 不可静态审计;非标量 stringify 会把整个工具结果糊上卡。
2. **未知子件→`unsupported` 占位子件不整卡拒载**,嵌套上限 4 层,`kind`/`type` 双收。为什么:词表向前长,老壳遇新词条整卡消失是最坏失败模式。
3. **卡 tone 缺省按运行态推导**(工具卡 running=info/error=error/done=success,面板 neutral),不给 mod「跟随状态」开关。
4. **`toolCards` 无 `order`/`when`、不放行 T3、单工具单 owner 两层判定**(mod 间先到先得+内置工具名不可占);停用即回落=空注册表驱动 ToolCallBlock 原语义,禁 `clear()`。
5. **T2 载荷双形态(inline/entry)+五道越界防线**(相对路径/目录包含/.html 白名单/512KiB/空读拒);载荷在主进程解析完再下发,**不开渲染层读 pack 文件的 IPC**(第二条跨进程读盘通道=第二组越界面)。
6. **渲染档梯子是共享词汇**:`sidePanels` 与 `toolCards` 共用一个描述符与一个分派点(类型名去轴)。
7. **10.7 的缝落在 `ToolRenderRegistry`**,不在 `ConversationRenderSlots` 开新洞(§12.9 封闭具名集合是另一场判决,本判决不动它)。
8. **主控裁决两项留白**:T2 沙箱不注入工具结果数据(静态 HTML 为界)——向 iframe 注入结果需扩 html-artifacts 协议(公开包),**等真实 mod 消费者出现再裁**(与 L3/市场同期),先例数据不足不扩协议;T1 **不加 `repeat`/条件词条**——列表场景走 T2,T1 保持纯声明简单性(词表封闭是它免沙箱的资格)。

### 10.12 W3 实现级判决补记(2026-07-30 落地时定形,升格为契约;壳 UI mod 化 W0-W3 全案闭环)

1. **T3 信任级门开在解析期**,trust 由激活态描述符传入解析器必填(无默认值——安全门有默认值会让「忘了接线」与「不受信」长得一样);非白名单信任级的 T3 载荷不存在于任何下发数据。
2. **T3 装载=主进程读源+Blob 动态 import**;红线:零 eval/零渲染层读 pack IPC/Blob 用完即撤/缓存键带源码指纹;react/jsx-runtime 经版本化全局桥取(禁第二份 React)。
3. **`code-handler` 限轴项**(dock/actions),永不进 T1 词表;与 T3 渲染档同一道信任门。
4. **`invoke-capability` 必带 `operation`**(callable capability 是操作表,默认操作没有正确猜法);结果四态封闭,`denied`≠`unavailable`。
5. **broker 判定链单点**:激活态回查→能力解析→操作元数据→Ring 0 逐权限位→invoke→单条审计;DenyAll 是**未注入策略时的地板**,不是终态——**宿主必须交付正规授权面**(2026-08-06 P2 更正:只交付「默认 deny」而不交付「怎么变 granted」,等于把 `invoke-capability` 对任何声明了权限位的操作钉成没有出路的砖;尺子 §7 要求机械护栏须有出路+自愈出口)。Desktop 的落地 = `DesktopModPermissionBroker`(查 per-mod × per-权限位落盘授权 → 未授权弹原生授权模态 → 批准记忆化 → mod 注册表页可撤销),粒度不跨 mod 泛化,询问出错一律落 deny 侧;origin.modId 是审计线索非许可证。
6. **槽位争抢=整格回落官方**(判据:工具卡是「新增」先到先得,槽位是「替换产品核心件」,失败方向必须安全且与加载顺序无关)。
7. **槽位替换件必 t3**;props 契约由真实组件收窄并版本化(ModShellSlotContractVersion),不透传内核类型。
8. **ShellSlotHostMounts 是宿主真实挂载表,不许虚挂**;现为空——待 Platform ui 开导出面(推荐:ConversationRenderSlots 增 messageMarkdown/messageCodeBlock 两具名 slot),开面后 Desktop 挂载即成,注册表零改动。
9. **W3 残余登记**:T3 源码随 listMods 快照下发(多 T3 mod 时改按需拉取,仍须主进程读完再下发);真机自证建议=一个 bundled 样板 mod(t3 面板+code-handler+零权限能力调用),归 QE。

### 10.13 `ui.pages` 实现级判决补记（2026-08-22）

1. **外部包没有路由所有权**：只收局部小写 slug `id`；声明 `path` / `pageId` / `globalId` 的页面
   整条拒载并留诊断。Host 唯一派生 `mod-page:<encoded-mod-id>:<local-id>` 与
   `/mods/<encoded-mod-id>/<local-id>`，所以外部包不能抢占内置 PageId 或 `/settings` 等路径。
2. **一份运行时 page registry**：官方编译期页面与外部动态页面进入同一页表、侧边栏与路由装配；
   动态 id/path 冲突时不选扫描顺序赢家，冲突项全部不注册。静态 Host 页仍必须满足 `PageIds` 与
   `RequiredHostPageIds`，外部页不能放宽这条闭集。
3. **生命周期与深链同源**：外部页面只从 active/partial 的 `SystemModOverview` 快照物化；启用出现、
   停用消失。首次快照前 `/mods/<mod>/<page>` 保持 pending，快照确认页面缺席后才重定向默认页，
   既避免启动竞态，也不把失效深链误当 `/mods` 注册表页继续渲染。
4. **不长第四种渲染机制**：页面内容复用 `ShellRendererTierContent`。T2 继续是既有
   `HtmlPreviewFrame` sandbox iframe；T3 继续走解析期信任门与既有 Blob module loader。未签名
   `local-dev` 的 T3 页面载荷在主进程解析期即不存在，页面层没有补放行或直接执行原生 React 的入口。

---

## 附录 A:v3→v4 修订历史

**日期**:2026-07-23  **来源**:三轮 kernel 重生评审(轮1 边界裁决 `velar-kernel-boundary-verdict` / 轮2 域宪章 `velar-kernel-domain-charter` / 轮3 重生架构 `velar-kernel-rebirth-architecture`,评审归档 wf_96497c04-ba4 / wf_f124f0c9-f5b),用户授权「破坏性重建 / 多人并行维护」。**性质**:六处定点修订,均为对 v3 未覆盖的宿主多样性/仓拓扑问题的增补,不推翻任何 v3 mod 裁决。

| # | 修订点 | v3 原状 | v4 改为 | 理由 | 落点 |
|---|---|---|---|---|---|
| 1 | **mod-loader 落点下沉 kernel** | 加载器隐含在 Desktop 壳;内核级/壳级轴混在 manifest 一层 | 注册机本体 + ModManifest schema + 内核级贡献轴(含**新增 turnContextSources 轴**)归 kernel;壳级轴(pages/settingsRenderers/surfaces/**tours**)对 kernel 是**不透明信封**,校验+按轴路由但不解释 payload,透传给产品壳落点;宿主声明 contribution-point capability set | web 桥/velaros serve/headless 是无 Desktop 壳的宿主,加载器困在壳里它们就装不了任何 mod;实证 mod-loader 必须在 kernel | 裁决 2、3.1、3.2、3.4、裁决 6 |
| 2 | **补两个多宿主 spec 洞** | 无 partial-activation 概念;只有 engines.velaros 单兼容轴 | ① **partial-activation**:轴在当前宿主无落点→静默缺席以 partial 态激活;`requiredAxes` 命中→拒载。② **engines.shell 第二兼容轴**:壳级轴须声明兼容 shell + 版本区间,不命中则该轴缺席/拒载 | 多宿主下同一 mod 面对能力不齐的宿主,v3 没定「部分轴不可用怎么办」 | 3.2、3.4、3.7、M1 |
| 3 | **engines enforcement 提前** | engines 兼容拒载 enforcement 全部随 M5(理由:M5 前 bundled 恒匹配) | 提前到**拆浏览器仓时**激活;安装器先补 Ed25519 签名(挪用 invite-code.mjs 基建)+ 版本化寻址(去 latest-only)+ 回滚 + AppResourcePluginId 闭集开放化 | 浏览器能力包是第一个真外部能力包消费者(独立仓/独立分发/会与 kernel 版本错位),它一独立分发「升级炸外部包」就从假想变现实 | 裁决 4、裁决 8、3.4、M2c/M5、第四节横切说明 |
| 4 | **贡献机制补第三件套「开放数据面」** | 贡献机制只有 VS Code 式声明贡献点一层 | 三件套 + 分工判据:① 声明贡献点(索引/展示/惰性加载)② 拦截 seam(约 15 钩子改运行时行为,kernel 派发)③ 开放数据面(custom entry 落盘不进上下文 / custom message 进上下文 / registerEntryRenderer 自带渲染,渲染在壳层须沙箱) | pi 蒸馏:声明贡献点管不了「改行为」与「平台还没想到的东西」;pi 用 15 钩子 + 一对数据通道撑起真实生态 | 新增裁决 9、3.2、裁决 6(不透明信封语义复用) |
| 5 | **spaces 轴细化** | SpaceContribution 已声明式,但未点明运行态推断的雷 | kernel 空间原语=会话声明式 `spaceId`(一等字段)+ descriptor 注册轴;browser 空间由浏览器能力包贡献 descriptor;运行态推断(`isBrowserModeActive` 等)仅派生视图,**不得参与可见性/scope 合取**——点名 `ToolContext.ts:416` 现行雷,headless 宿主下双脑分裂必然复现 | 声明 space vs 运行态推断双脑分裂在有 Electron webview 的 Desktop 是边缘 bug,在 headless/web 桥宿主是必然;声明式必须是唯一权威 | 3.3、P3、M0 |
| 6 | **本修订历史节** | 无 | 附录 A(变更表)+ 附录 B(未解决冲突) | 满足「团队知识落仓 + v4 修订可追溯、不静默改写 v3」 | 附录 A/B |

## 附录 B：历史冲突的 v5 结案

v3/v4 留下的四个张力点已由 2026-07-25 微内核终裁结案：

1. browser、memory、workspace、computer/system/office 与 Agent/Model 全是独立能力模块。
2. 上下文治理、provider invariant、compaction 全归 Agent/Context 模块，不留 Ring 0 地板。
3. call/session/loop 是 Agent capability 的内部层次，不是 Kernel API 分层；Kernel 只有通用模块 ABI
   与能力调用。
4. Ring 0 保留集中 permission broker（默认 deny）；旧 `ApprovalPort` 是 Agent 兼容适配，不是
   Kernel 对工具域的硬编码。
</content>
</invoke>
