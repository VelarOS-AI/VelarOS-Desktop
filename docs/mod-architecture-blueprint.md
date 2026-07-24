# VelarOS「万物皆 Mod」架构总体重组 — 蓝图 v4

> **文档血统**:本文 = 成交稿 v3(经两轮对抗评审、用户批准的定稿)忠实落仓 + 三轮 kernel 重生评审带来的 v4 修订。
> v3 原文长期只存在于个人 plan 缓存(`cached-nibbling-feigenbaum.md`),从未落仓,违反本仓「团队知识一律写 docs/」的约定,并行开发实例看不到——本次落仓即为补齐。
> **阅读约定**:v3 原有的 `【v2 …】`/`【v3 …】` 标注是两轮对抗评审的取证与裁判记录,原样保留;`【v4 修订】`/`【v4 新增】` 是本次基于三轮 kernel 重生评审的增补,**显式标注、不静默改写 v3 原意**。完整变更表见文末「附录 A:v3→v4 修订历史」。
> **落仓关系**:本文落 `docs/mod-architecture-blueprint.md`,应挂进 `docs/readme.md` 第 2 区块「技术与架构」,与 [`kernel-evolution-plan.md`](./kernel-evolution-plan.md)(纵向分层)、[`kernel-contract.md`](./kernel-contract.md)(冻结契约清单)互相引用,三文互引不互相推翻。

---

## 零、两轮评审结论摘要(为什么定稿长这样)

**第一轮元结论**:方案骨架(VS Code 式声明贡献、小内核、绞杀者迁移、不写求解器)扛住了全部攻击,无一条主张被驳回致其作废;炸点集中在「规格不完备」与「几处教条化过度宣称」。多数 P0 经裁判降级为 P1(修复是文档/分层级,几乎零架构返工)。据此补了三个真结构性缺口(mod 数据生命周期、空间运行时主体归属、安全模型提到设计层)、拆穿三处过度宣称(壳级 UI 非纯数据、空间验收铁标不可测、installer 复用假设)、修正兼容轴(砍 mod↔mod 求解、补 mod↔内核 engines)。

**第二轮元结论**:骨架稳定,全部 MINOR_FIXES。第二轮又抓到一个真该做的结构调整 + 一批代码取证的编辑级矛盾,定稿已全部并入:
- **拆掉 M0 巨型单闸**(原 M0 打包 8 项跨包深水区又加硬闸「M0 未过不进 M1」,会把整条路线图串死):把与 mod 化正交的既有技术债(risk-gate 单闸 / ChatSession 双形状 / ToolContext 死锁病灶)剥离为**可并行的独立前置任务 P1-P3**,各自可交付、不阻塞 mod 主线;mod 主线真正的前置只剩空间分派单源化。
- **砍掉 YAGNI 违规的占位**:depends/conflicts 不预置进冻结 schema(靠 manifestSchemaVersion 平滑加);engines 字段留但兼容拒载 enforcement 随 M5 激活;storagePartitionKey 映射层不塞进前置(承不住 v6 三分区非对称安全语义,且唯一消费者是不 ship 的影子实验);i18n 运行时合并链随 M5(M2 只定字段形状)。
- **修正代码取证的矛盾**:`modId.` 点号前缀与冒号同样非法(改纯 `modId_` 下划线);permissions「走七门决策模型」是范畴错配(七门是可见性门、securityGate 恒 granted,能力 enforcement 是裁决 8 承认的未建层);`spaces` 轴含壳级图标/切换器组件引用(非纯内核级,icon 须 data 化为 icon-id);marketplace-signed 的「v1」标签误导(改「该信任级引入时/M5」);注入防护无既有缝可复用(系净新建,随 M5,不宣称复用);turn-context 有第二道门 gate2(source.spaces 硬编码,M0 工位比「只改白名单」大);孤儿数据缺 ownerModId 归属索引(需写入期打标);memoryScope 撞车给明确排序裁决(不在前置动它,推迟到记忆重构 landing 后并入 M2c)。

> **【v4 修订・第三轮元结论】** 2026-07-23 三轮 kernel 重生评审(轮1 边界裁决 / 轮2 域宪章 / 轮3 重生架构,用户授权「破坏性重建 / 多人并行维护」)在 v3 骨架之上没有推翻任何一条 mod 裁决,而是回答了 v3 悬而未决的**宿主多样性与仓拓扑**问题,并据此对本蓝图作六处定点修订(见文末附录 A):① mod-loader 落点从 Desktop 下沉 kernel;② 补 partial-activation 与 engines.shell 两个多宿主 spec 洞;③ engines enforcement 提前到拆浏览器仓时;④ 贡献机制补第三件套「开放数据面」(pi 蒸馏);⑤ spaces 轴细化为「声明式 spaceId + descriptor 注册轴」,运行态推断退为派生视图;⑥ 本修订历史节。三轮评审另有若干更深的域重划(记忆/浏览器/上下文治理的 Ring 归属)超出本蓝图 mod 化职责,**未在此擅自并入,列入文末「附录 B:与三轮评审冲突而未擅自解决的点」**留待专门裁决。

---

## 一、背景:决策如何演变

### 1.1 三阶段演变
- **阶段一(硬编码)**:system/project/browser 三空间以枚举 `WorkspaceSpaceKind` 贯穿全仓,今仍有大量具体分派点(重灾区:会话成员身份 system=序号/project=路径/browser=URL 散写在 chatSessionFactories/Persistence、切换器 chatSpaceSwitcherModel、scheduler、memoryScope、onboarding)。**注:方案不再引用「约 400 处/127 文件」这类未经机械口径界定的数字——迁移里以棘轮基线(见 3.6)机械计数为准。**
- **阶段二(声明式碎片自发生长)**:toolSpacePolicy(工具↔空间规则表)、PromptFeatureManifest(执行模式声明)、definePage(路由注册)、TourDefinition(引导声明)、skills 文件式、CliConnectorDefinition、AppResourcePlugin——地基已铺半张,但彼此孤立,无共用 manifest。
- **教训实锤**:browser 空间「声明 space vs 运行态推断」双脑分裂→工具全隐身死锁(ToolContext.ts isBrowserModeActive 合取)。空间判定不单源,三空间就打架;mod 化不先单源则 bug 面 ×N。**修正认知(评审 C9):这条死锁病灶的真身是 ToolContext 里的运行态推断,不是被冻结的「七门决策模型」——后者是发现层的诊断投影,不是空间判定引擎。收敛病灶必须单独排期(见 M0)。**
- **阶段三(用户定调,2026-07-19)**:万物皆 mod 的个人 AIOS。官方设计内核+维护壳,一切功能作为 mod 声明并经注册机组合;设置页变 mod 注册表;开放 modApi;内置三空间自身也走 mod 注册。

### 1.2 与 kernel-evolution-plan.md 的缝合
既有《Kernel 演进计划》定义**纵向分层**(kernel core / electron shell / product API / provider-plugin)。本方案是**横向组合轴**,是其 Phase 3(Capability Registry)与 Phase 5(Kernel API/SDK 的 registerCapabilityProvider 一族)在「组合与生态」维度的施工图。贡献分两层正对应 VS Code 的 extension host vs workbench contributions:**内核级贡献**进 Capability Registry,**壳级贡献**进 Shell 贡献点注册表。两文落仓互引,不互相推翻。

> **【v4 修订】** 三轮 kernel 重生评审给纵向分层落了更细的名字:Ring 0 执行微核(冻结区)/ Ring 1 官方治理模块(默认开可旁路)/ Ring 2 卫星产品(独立生命周期)/ Ring 3 产品壳(host)。本蓝图的「内核级 vs 壳级」两层贡献对应到 Ring 体系是「Ring 0/1 的 kernel-isomorphic 轴 vs Ring 3 的壳级轴」。mod-loader 本身在 v4 里明确归 kernel(见裁决 2 与 3.4),不再是「Desktop 壳的一个子系统」。

---

## 二、架构裁决

### 裁决 1 — VS Code 式,不是 Eclipse/OSGi 式
字面「万物皆运行时插件」(Eclipse/OSGi + 版本区间求解器)输给了「封闭内核 + 声明式贡献点」(VS Code)。本方案取**万物皆声明**:mod 主体是数据,代码钩子是被严格圈定的少数例外。

### 裁决 2 — 内核线(永不 mod 化)
1. agent 主循环(AgentRunner/SoloLoop/Stream·QueryTurn);
2. 工具结果单信封序列化(Model/Recall/Display 三档 + 折叠桩);
3. turn-context 协议(delta+anchors 单 cursor / 8 源 / 双投递点);
4. 会话·Folder 持久化模型 + 存储 v6 分区(folders.json 注册表);
5. 权限决策模型(access-decision 七门 + tool-contract concepts)与破坏性硬门;
6. 上下文治理对外缝(ProviderRequestCompiler 出口 + residentTools 清单);
7. ForgivingSchema 宽容原语 kit;
8. **Mod 注册机与加载器本身**;
9. **【v2 新增】重运行时主体作为 kernel capability**:browser-runtime(ElectronBrowserRuntime + 4 engine,约 2 万行)、workbench 编辑器内核、记忆/知识底座——这些是内核能力,不是 mod、也不是壳。空间 mod 只**声明绑定**它们,不重实现它们(见裁决 6 验收分层)。

> **【v4 修订・第 8 条落点澄清】** 「Mod 注册机与加载器本身」在 v4 里明确坐落于 **kernel(Ring 0/1),不再是 Desktop 壳的子系统**。理由:第三轮实证 web 桥(c13cbbe30,provider-owned 执行嵌入)与未来 velaros serve/headless 都是**没有 Desktop 壳的宿主**,若加载器长在壳里,这些宿主就无法装载任何 mod。加载器下沉后:**注册机本体 + ModManifest schema + 内核级贡献轴**归 kernel,**壳级轴对 kernel 是不透明信封**(见 3.4)。
>
> **【v4 冲突提示・第 9 条】** 本条把 browser-runtime / 记忆底座列为「内核能力,不是卫星产品」;而三轮重生评审(轮2 域宪章 / 轮3 重生架构)倾向把浏览器运行时、记忆库重划为 **Ring 2 独立卫星产品/可下载能力包**(浏览器独立仓、记忆库独立产品)。这一「重运行时主体的 Ring 归属」是仓拓扑级裁决,超出本蓝图 mod 化职责,**未在此擅自改写**;v4 只采纳与之直接相关且在修订清单内的一点——「browser 空间由浏览器能力包贡献 descriptor」(见 3.3)。归属分歧全文见附录 B。

### 裁决 3 — 冻结分级
- **立即冻结(单源、窄缝、当前稳定)**:turn-context 协议、ForgivingSchema、工具结果单信封、存储 v6/folders.json 注册表 schema v1。
  - **【v2 修正 C9】** 去掉「git 考古证明其稳定」的措辞(仓库历史 5 天前被 squash 封存,不足为证)。冻结依据改为:单源性 + 窄公开缝 + 当前无平行实现。冻结不等于禁改,而是「改动须走 ADR」。
- **窄缝冻结**:上下文治理只冻 ProviderRequestCompiler 出口 + residentTools 清单(路由器内部是研究型子系统,不冻);权限只冻七门决策模型 + concepts 词汇。
  - **【v2 修正 C13】** residentTools 清单同时被「冻结为内核」与「交给 space mod 声明常驻集」——冲突。裁决:**内核冻结的是 residentTools 的 schema 与合并算法**;space mod 贡献的是「本空间常驻集」这一**数据条目**,由内核算法消费。清单不是 mod,清单的一部分内容由 mod 贡献。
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
- **工具命名空间**:`<modId>:` 冒号前缀在 provider API 层非法(冒号发不到模型面)。**【v3 修正:点号同样非法】** 代码取证:BrowserToolResultEnhancer.ts:539 用 `/[^a-z0-9_-]+/gi` 净化工具名(冒号、点号一并被剥),Anthropic 工具名 schema 为 `^[a-zA-Z0-9_-]{1,64}$`。故只有下划线合法:改为**注册期全局唯一性校验 + 官方保留裸名、外部 mod 工具名须带 `modId_` 合法前缀(仅下划线,不用点号/冒号)**;命名冲突拒载。
- **提示词预算配额**:静态字节配额管不住运行期整段驱逐,且漏了大头(常驻工具 surface)。改为**挂靠现有上下文治理预算**(residentTools/ProviderRequestCompiler 已有的预算机制):mod 常驻贡献计入同一预算池,超预算由既有治理降级为按需通道(tool_map/skill),而非新造一套静态配额双脑。
- **语义相近工具仲裁**:`conflicts` 按 modId 枚举在生态下不可维护。补**能力标签去重/优先级**:同 capability-tag 的多工具,注册期按 mod 优先级(bundled>signed>local-dev,同级按整合包声明顺序)择一暴露,其余降级或提示。
- **组合认证**:mod/整合包附 agent-lab 旅程电池;但认证成本模型见 3.6(不是每 mod×每内核版本全跑)。

### 裁决 6 — 官方功能自食狗粮(v2 按轴分层验收)
**【v2 修正 C1/C4】** 第一轮实锤:「官方外部同构、唯一区别签名信任级」在壳层原样失效——壳级贡献(pages/settings 渲染器/surfaces)携带 React 组件引用,是编译进 renderer 的代码,不是数据;外部 mod 贡献 UI 需要 renderer 侧代码加载+沙箱(VS Code 为此造了 extension host + webview 整套)。裁决按轴分层:
- **内核级轴**(tools/toolCategories/promptFeatures/skills/connectors/providers/hookCommands/schedulerTasks/**turnContextSources【v4 新增轴】**):v1 即官方外部同构;验收铁标=**删除专有代码路径、纯 manifest 数据 + 白名单内钩子重建**。
- **壳级 UI 轴**(pages/settings 自定义渲染器/surfaces/**tours【v4 归入】**):v1 **显式 bundled-only**;官方 mod 仍走「硬编码引用→注册表收集」;验收铁标=**硬编码引用路径删除、经注册表收集重建**。外部 mod 的 UI 扩展机制(代码加载/沙箱/React 版本契约)**另立项**,进待裁决,不进 v1。
  - **【v4 修订:壳级轴对 kernel 是不透明信封】** mod-loader 下沉 kernel 后(裁决 2),壳级轴的 payload(React 组件引用等)**kernel 不解释、只校验信封并按轴路由**——kernel 认得「这是一条 pages 贡献」并把 payload 原样透传给对应产品壳的贡献点注册表落点,由壳自己解析。这样同一个 mod 的内核级轴在任意宿主可用,壳级轴只在声明兼容的壳里被落地(见 3.4 partial-activation 与 engines.shell)。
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
- **provider 注入**:对外开放的 provider 必须走 secret broker(呼应 kernel-evolution-plan Phase 4),mod 不直接持有长期密钥;airjelly 的 fail-closed 只护官方源码机密,对外部 provider 无效,需独立密钥托管。
- **签名最小底线**:AppResourcePluginInstaller 现状只有 sha256 自校验(防传输损坏),**不是作者认证**。`marketplace-signed` 需要:发布方私钥签名 / App 内置公钥验签 / 吊销名单。验签的 Ed25519 惯例可参考 `apps/desktop/src/main/account/CloudOfflineRuntime.ts`(verifyLease)与 CloudEndpointResolver.ts(**注:原邀请码门 InviteGate 已不在源码,别再指它**);**【v4 补注】** 邀请码签发脚本 `invite-code.mjs`(私钥签发 + App 内置公钥 WebCrypto 验签)是可挪用的现成 Ed25519 密码学底子。v1 只需把这条底线**写清并预留接口**;**【v4 修订】** 其实现从「随 M5」提前到**拆浏览器仓时**(浏览器包独立分发即需作者认证,见裁决 4)。

### 裁决 9【v4 新增】— 贡献机制是三件套,不止「声明贡献点」
**来源:pi(badlogic/pi-mono → earendil-works)极简 agent 内核蒸馏。** v3 的贡献机制只有一层:VS Code 式**声明贡献点**(manifest 枚举工具/命令/descriptor/资源路径,平台索引/展示/惰性加载)。第三轮实证 pi 用约 15 个生命周期钩子 + 一对开放数据通道撑起了 60k+ star 的生态,补齐了 v3 缺的两层。**三者分工判据(必须写清,避免把「改行为」的需求硬塞进「声明贡献点」)**:

| 机制 | 用途判据 | 形态 | 归属 |
|---|---|---|---|
| **① 声明贡献点** | 平台需要**索引 / 展示 / 惰性加载**的东西 | manifest 静态枚举(工具/命令/space descriptor/资源路径/渲染器) | 内核级轴 kernel-isomorphic(裁决 6/7) |
| **② 拦截 seam** | 需要**改变运行时行为**的东西 | 约 15 个钩子,由 **kernel 派发**(tool_call 可阻断改参 / tool_result 可改写 / context 每轮改消息 / input 三态 continue\|transform\|handled / session_before_compact / before_provider_request / session 生命周期) | 派发点在 Ring 0(否则权限门可被旁路);加载/发现/热重载在 Ring 1 |
| **③ 开放数据面** | **平台还没想到、无法预先枚举**的东西 | ⓐ custom entry(`appendEntry`,落盘、**不进上下文**,session_start 可重建);ⓑ custom message(`sendMessage`,**进上下文**参与推理);ⓒ `registerEntryRenderer`(新数据类型**自带渲染**) | 类型自 declare,内核不枚举用途;**渲染在壳层执行,须沙箱边界**(否则「为未知留空间」变「为攻击留空间」) |

**判据一句话**:没想到的**数据形状**走数据面;没想到的**行为**走 seam;想清楚要**索引/展示**的能力走声明贡献点。三层叠加才是完整的「万物皆 mod」贡献面。**壳层对开放数据面的处理沿用裁决 6 的不透明信封语义**:kernel 只承认数据形状(custom entry/message 的信封契约进 kernel-protocol),不解释用途;自带渲染器在壳层沙箱内执行。

---

## 三、龙骨设计

### 3.1 四层模型
```
L3 整合包层  modpack = lockfile(成员 + 版本 + 顺序)
L2 Mod 层    manifest + 贡献声明(内核级轴官方外部同构 / 壳级UI轴 v1 bundled-only)
L1 壳 Shell  渲染/窗口/页面/设置/引导框架 + Shell 贡献点注册表(壳级轴不透明信封落点)
L0 内核 Kernel  agent循环/信封/turn-context/存储/权限七门/上下文治理缝/ForgivingSchema
              /【v4:Mod 注册机与加载器本体 + ModManifest schema + 内核级贡献轴派发】
              /【重运行时主体:browser引擎·编辑器·记忆底座 ※Ring 归属见附录 B】+ Capability Registry
```
**【v2 补 C13/归属空洞】** chat 会话栈(ChatService/chatStore/流式渲染)明确归 L0 内核域(会话·Folder 持久化模型已在裁决 2 内);它不是 mod,是内核向壳暴露的会话服务。

> **【v4 修订:加载器落 L0,壳级轴透传 L1】** mod-loader 从「L1 壳的子系统」下沉到 **L0 内核**:注册机本体、ModManifest schema、内核级贡献轴的校验与派发都在 L0;L1 壳只保留一个**壳级贡献点注册表**接收 L0 透传的不透明信封(pages/settingsRenderers/surfaces/tours 的 payload)。宿主(L1 各产品壳)向 L0 声明自己支持的 **contribution-point capability set**;L0 据此对每个 mod 做**按轴裁剪激活**(见 3.4)。

### 3.2 统一 Mod Manifest(龙骨核心)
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
    // —— 内核级轴(kernel-isomorphic,官方外部同构,由 kernel 校验+派发)——
    tools?, toolCategories?, connectors?, providers?, promptFeatures?, skills?,
    hookCommands?, schedulerTasks?,
    turnContextSources?,                     // 【v4 新增轴】贡献 per-turn 环境上下文源(memory.recall / browser.* 同款形态);
                                             //   信封与 rendererVisible 语义进 kernel-protocol,新源不再一律"内核演进"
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
> - **运行态推断(`isBrowserModeActive` 等)仅为派生视图,不得参与可见性/scope 合取。** 现行雷点名:`apps/desktop/src/main/agent/context/ToolContext.ts:416` 的 `isBrowserModeActive()` 被合取进工具可见性判定——这正是 browser 空间起始页工具全隐身死锁的病灶。在 headless / web 桥这类**没有 Electron webview 运行态**的宿主下,该推断永远返回 false,「声明了 browser 空间却推断不出 browser 态」的双脑分裂从边缘 bug 变成**必然复现**。修复方向:可见性/scope 判定单源读会话声明的 `spaceId`,`isBrowserModeActive` 降级为纯展示派生量,退出所有合取门(与 P3 死锁病灶收敛、M0 gate1+gate2 单源化同一工程)。

**前置欠账**:把结构性 `WorkspaceSpaceKind` 消费者(成员身份、切换器按 ORDER 迭代、scheduler 空间元数据、turn-context **两道门 gate1+gate2**、真正的空间判定 ToolContext)改为读 SpaceContribution(P/M0,此时 space 声明还是内部常量);memoryScope 派生的收编推迟到 M2c(排序裁决,见上);长尾分派点随各系统 mod 化逐步消化(M2)。

**【v3 修正:存储分区不塞进前置】** 第二轮实锤:单个 `storagePartitionKey` 字符串承不住 v6 三分区的**非对称安全语义**——archive/ 物理在执行根外·模型不可见(靠 resolveWithinRoot 根禁闭当安全边界)、workspace/ = 模型可见执行根、browser/&lt;site&gt;/ 按 URL 身份二级分片(PathService.ts:274-330)。这三条(是否在沙箱根内 / 是否模型可见 / 是否按成员子键分片)是安全边界不是命名偏好,扁平 key→dir map 表达不了。且三个真实空间 mod 化后按裁决 2#9 存储仍由 PathService 内核计算(运行时主体不动),故该抽象层在 v1 唯一「消费者」是不 ship 任何产品的影子第四空间实验——违反自家「不为零消费者预建」。**裁决:v1 不建 storage 分区抽象层;影子第四空间实验用非持久化或复用 system 分区验证。存储分区抽象标为「第一个真正需要持久化的第四空间落地时」的已知前置,推迟。** 存储 v6 冻结的是 folders.json 虚拟文件夹注册表 schema;成员会话内 archive/workspace/browser 三个物理目录计算(PathService)不在该 schema 内,冻结与它无关。

### 3.4 注册机(Registry/Loader)
生命周期:**discover → validate → resolve → activate → (deactivate) → (uninstall) → (migrate)**。
- **discover**:bundled(随包)+ installed(复用 AppResourcePluginInstaller,但见下差距);把固定 6 id 闭集改为开放注册表。
  - **【v2 C12】** 诚实标注差距:现 installer 是**无版本寻址、latest-only、无签名、无回滚的单版本管道**;支撑 mod 生态需增:版本化寻址 + 签名验签 + 回滚。
  - **【v4 修订:这些增强提前到拆浏览器仓时】** v3 说「这些随 M5,v1 只对 bundled 生效」。v4 改为:**版本化寻址(去 latest-only)+ Ed25519 签名验签 + 回滚 + AppResourcePluginId 闭集开放化** 在**拆浏览器仓时先行落地**,因为浏览器能力包是第一个真外部能力包消费者(裁决 4/8)。签名挪用 `invite-code.mjs` 密码学基建。
- **validate**:manifest schema 校验(ForgivingSchema 铁律) + `engines.velaros` + `engines.shell` 兼容拒载【v4】 + 签名/信任级校验 + 权限审查 + 工具名唯一性(裁决5)。
- **resolve**:平铺加载;bundled 有序数组;id 重复/conflicts/工具名冲突/贡献点冲突/不兼容 → **拒载并给可读诊断,绝不静默降级**。
  - **【v2 C26】** 与全仓 fail-closed 归一化层的交互:mod 贡献的 id 若撞既有校验会被静默吞毁——validate 必须**先于**归一化层介入,冲突显式报错而非静默丢弃。
- **activate**:分发 contributes 各轴到对应注册表;内核级轴由 kernel 直接落地;**壳级轴作为不透明信封透传给宿主壳的贡献点注册表**【v4】;**壳级贡献(React)用错误边界包裹**(C13),单贡献渲染崩溃不拖垮壳;单 mod 激活失败隔离并记入诊断面板。
- **【v2 新增 3.7 数据生命周期,C2】** deactivate/uninstall/migrate 见 3.7。

> **【v4 新增:partial-activation 语义(多宿主 spec 洞之一)】** mod-loader 下沉 kernel 后,同一个 mod 会面对**能力不齐的宿主**(Desktop 壳有 pages/surfaces 落点,headless serve 没有;web 桥只认 call 面)。必须定义「部分轴在当前宿主不可用时怎么办」:
> 1. **宿主声明 contribution-point capability set**:每个宿主向 kernel 报「我支持哪些贡献轴的落点」(如 headless 宿主不声明 pages/surfaces/tours)。
> 2. **按轴裁剪激活(降级)**:mod 的某轴在当前宿主无落点 → **该轴静默缺席、mod 仍以 partial 态激活**,其余可用轴正常工作;诊断面板标注「N 个轴在本宿主未激活」。适用于「有更好但非必需」的壳级轴。
> 3. **requiredAxes 拒载(硬门)**:mod 在 manifest 声明 `requiredAxes`——列出的轴若宿主不支持,**直接拒载**并给可读诊断(「本 mod 需要 pages 轴,当前 headless 宿主不提供」),不做残废激活。
> 语义边界:内核级轴人人有(kernel 恒提供),故 partial-activation 主要发生在壳级轴与 turnContextSources 这类宿主相关轴上。

> **【v4 新增:engines.shell 第二兼容轴(多宿主 spec 洞之二)】** v3 只有 `engines.velaros`(mod↔内核)。多宿主下壳级轴还需第二兼容轴:mod 的壳级贡献(pages/settingsRenderers/surfaces/tours)须声明**兼容的 shell 与版本区间**(`engines.shell`)。validate 阶段:壳级轴的 payload 只在**宿主 shellId 命中且版本落在区间内**时才被该壳落地,否则该轴按 partial-activation 缺席(或 requiredAxes 命中则拒载)。内核级轴不受 `engines.shell` 约束——它们对宿主壳无关。

### 3.5 设置页 = Mod 注册表(v2 缓和用户心智)
- **【v2 C6】** 普通用户不该被强加「mod」心智:设置页保持按功能领域组织的**用户视图**(VS Code 设置页也不叫「扩展列表」);mod 注册表是一个**开发者/高级视图入口**(类似 VS Code 的 Extensions 面板与 Settings 是两个东西)。kernel 级设置(无 mod 归属的内核配置)归入「系统/内核」固定分区,不强行套 mod 壳。
- 设置 tab 从硬编码 `SettingsTabRenderers` map → 注册表收集(壳级 bundled-only 轴)。
- 单体 `PersistedConfigStoreSchema` 拆 **per-mod config schema 分片**,存储按 mod id 命名空间;拆分带**一次性迁移器**(复用 check:migrations 惯例),保留读旧格式兼容窗口。

### 3.6 质量门与生态认证(v2 现实化成本)
- **构建期 arch-guard 新检查**(惯例:packages/arch-guard-velaros/.../checks/architecture/ 下 defineCheck 挂 architectureChecks 数组):
  - `modManifestIntegrity`:bundled mod manifest 过 schema + 贡献引用存在性 + engines 字段存在;
  - `noEnumDispatchRegression`:**【v2 C29/C44 定义机械口径】** 计数 = 对 `WorkspaceSpaceKind.System|Project|Browser` 成员的直接文本引用数(AST 精确匹配,排除 .d.ts/注释/测试),基线锁定、棘轮只减不增;迁移期允许显式 `// space-dispatch-migrated` 标记豁免已收敛点,避免误伤日常开发变噪音;
  - check:schemas 扩展:mod 工具 schema 进哈希基线。
  - **【v4 补】** 拆仓后,contribution-point capability set 与 kernel-protocol 信封(turnContextSources / 开放数据面 custom entry/message / 契约租约)也进 check:schemas 快照锁——协议一旦有第二个宿主消费者,任一侧不能单方面改形状。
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
- **v1 非 load-bearing,实现随 mod-loader 批**:M5 前只有 bundled 免费官方 mod,无付费插件消费者,故 entitlement 轴与外部代码 mod 同期兑现——落在市场链路/签名验签就绪的同一档(见 3.4/M5;基建随「拆浏览器仓」的签名 + 版本化寻址先行)。用户可见语义(市场卡片如何呈现付费/未解锁/待核验)见 [free-model-website-checklist.md](./free-model-website-checklist.md) 第二节。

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
1. 定义 ModManifest 类型 + 校验(**core/kernel 包;engines.velaros + engines.shell 字段进 schema**);
2. 实现注册机 discover→validate→resolve→activate + 错误隔离(壳级贡献 React 错误边界包裹)+ **宿主 contribution-point capability set 声明 + partial-activation/requiredAxes 语义【v4】** + 诊断面板骨架;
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
| 2b | scheduler/桌宠工具面 | 近(VelaTool + ctx.scheduling) | 工具集+能力接口+存储命名空间入 manifest |
| 2c | 三工作区 | 中(SpaceContribution) | 每空间一官方 mod;**并入 memoryScope 收编**(M0 推迟至此,前提=记忆重构已 landing);验收=裁决6空间轴双条件(棘轮归零 + 影子第四空间实验用非持久化/复用 system 分区) |
| 2c | skills/connectors/插件闭集 | 近 | 三 registry 归一 manifest 轴;AppResourcePlugin 闭集→开放注册表(**签名/版本化寻址/回滚在拆浏览器仓时落地【v4】**) |
| 2d | hooks 能力层 | 最深(union+adapters+switch 三处) | 每命令一贡献点(kind+schema+handler+gate);此步定义 mod RPC 贡献协议 |
| 2d | workbench 编辑器 | 深(对外面已收敛为 工具+surface+页面) | 三轴贡献声明再注册为「project 空间官方 mod」;编辑器/引擎运行时主体不动(裁决2#9) |

每批验收:旧硬编码路径删除;check + 对应 friction 门;棘轮下降;涉及数据的批次(设置/空间)过 3.7 生命周期契约。

### M3 — 语义治理 + 认证基建
1. 工具命名空间唯一性校验(裁决5,非冒号前缀);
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
| **加载器困在壳里、headless 装不了 mod(v4)** | mod-loader 下沉 kernel;壳级轴对 kernel 是不透明信封只透传 |
| **「为未知留空间」变「为攻击留空间」(v4)** | 开放数据面自带渲染器在壳层沙箱内执行;custom entry/message 信封进 kernel-protocol 受校验 |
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
5. **【v4 新增】** 重运行时主体(browser-runtime/记忆库/上下文治理)的 Ring 归属:v3 裁决 2#9 定为「内核能力」,三轮重生评审倾向「Ring 2 独立卫星产品/可下载能力包」。这是仓拓扑级裁决,见附录 B,需与 kernel-contract.md / ecosystem-repo-topology.md 一并定。
   (命名口径已从待裁决**上移到 M0 必办**。)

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

## 附录 B:与三轮评审冲突而未擅自解决的点

以下是三轮 kernel 重生评审提出、但**超出本蓝图 mod 化职责范围**的更深裁决。它们与 v3 已批准的裁决存在张力,本次落仓**未擅自并入**。

> **裁决状态更新**:[kernel-contract.md](./kernel-contract.md) 已同窗落仓并对下列四点全部作出裁定
> (Ring 2 卫星产品定性 / 治理降 Ring 1 可旁路 / 单一 API 两层栈(执行层/会话层)与会话权威下沉 /
> ApprovalPort 默认 deny 入 Ring 0)。本附录保留为 v3 与重生架构之间的**张力记录**,内容以宪章为准。其中第 1 条与 v3 裁决 2#9
> 并不冲突,官方口径:裁决 2#9 约束的是 **mod 轴**(mod 不得重实现浏览器引擎/编辑器/记忆底座),
> 不约束包/仓的**物理归属**——"kernel capability" ≠ "编译进 kernel-core"。

1. **重运行时主体的 Ring 归属**:v3 裁决 2#9 把 browser-runtime、记忆/知识底座定为「内核能力,不是卫星产品」。三轮评审倾向把它们重划为 **Ring 2 独立卫星产品 / 可下载能力包**(浏览器独立仓、记忆库升格「AI 应用的数据库」独立产品,经三端口 turn-context 源/工具/事件订阅接入,kernel 永久零 memory import)。这是仓拓扑级重划,不是 mod 贡献机制问题。v4 只采纳与拆浏览器仓直接相关且在修订清单内的一点——「browser 空间由浏览器能力包贡献 descriptor」(3.3),未动 browser-runtime/记忆底座本身的 Ring 归属定性。

2. **上下文治理的 Ring 归属**:v3 裁决 2#6 把上下文治理列为内核(冻 ProviderRequestCompiler 出口 + residentTools 清单)。三轮评审(轮3)**推翻轮2「上下文治理是 kernel 内脏」判决**,改为:请求编译的**不变量校验**(invariants/fingerprint)留 Ring 0 地板,而编译的**策略内容**(注意力路由/压缩/记忆注入)是 Ring 1 可插拔 stage、host 可整体旁路/替换。实证=web 桥是零治理活消费者、pi 把 compaction 放产品层。这改变的是「上下文治理算不算不可拆内核」,不改变本蓝图的 mod 贡献轴设计,故未并入;但它会影响 kernel-contract.md 的冻结清单该怎么写(residentTools schema 冻、路由策略内容不冻),需在契约文档裁定。

3. **两面内核(call 面 / session 面)与会话权威下沉**:三轮评审提出 kernel 应有正交两面——call 面(只借手脚的宿主,web 桥/外部编排)与 session 面(kernel 全托管会话,Desktop 聊天/serve),并把会话权威从 renderer 迁入 kernel SessionStore(pi 式 parentId 树形单文件账本)。这是 kernel 分层与会话持久化重构,与 mod 贡献机制正交,本蓝图不涉及,仅在此登记以免遗漏。

4. **ApprovalPort 默认 deny 入 Ring 0**:三轮评审要求权限门的机制(可阻断 seam + ApprovalProvider 端口默认 deny + 执行器强制检查)进 Ring 0 不可旁路,策略与 UI 留 Ring 1/3;并修掉 `ctx.execution!` 非空断言导致的「null 崩溃事故式拒绝」。这与 v3 裁决 2#5「破坏性硬门在内核」同向,但落地形态(ApprovalProvider 端口化)是 kernel 契约细节,超出 mod 蓝图,登记待 kernel-contract.md 采纳。
</content>
</invoke>
