# Mod 组织管理与设置页体系（定稿方案）

> 2026-08-07 产出。**这是方案定稿，不是已完成的实现**——已落地的部分见文首「交付状态说明」，
> 未落地的部分与 §11「需要用户拍板的裁决」绑定，未拍板前不要按本文改代码。
> 产出方式：5 路测绘 → 4 视角设计 → 合成 → 5 路对抗复核 → 改定（16 个 agent）。

---

# VelarOS Mod 组织管理与设置页体系 · 最终交付稿

> **交付状态说明（先读这一段）**
> 本文是**方案定稿**，不是已完成的实现。开工前的现场事实：Platform 工作树里 `packages/ui/src/product/layout/Settings.tsx` 与 `styles/components/product.css` 的设置版式重构已落地未提交（`SettingsControlWidth` 五档、`SettingsStatus` 五 tone、15px 分区标题、1px 发丝描边、栅格 `minmax(0,1fr) auto`）；Desktop 工作树里 `AgentModPackStore.ts` / `ModService.ts` / `AgentModRuntime.ts` / `desktopSystemContracts.ts` 的 `description`/`publisher` 贯通也已落地未提交（实测 `packages/ipc/src/desktopSystemContracts.ts:104-105` 已有两字段），`ModelProviderConfigCard.tsx` 与 `SystemPromptAppendField.tsx` 的 `control` 档位标注同样已在树里。
> 即：**批 1、批 2、批 3 前半已由前序工作完成，本轮产出是方案本身**。用户「做完为止」的要求，兑现路径是本文第九节的批次序；每批都有独立验收线与回滚点，任何一批停在半截都不留烂摊子。

---

## 复核意见处置表

| # | 复核意见 | 判决 | 落点 |
|---|---|---|---|
| **可行性** |
| F1 | 6 格标签表与 `satisfies Record<SettingsTab, MessageKey>` 互斥（`settingsRouteContract.ts:14,29-41,43-48`） | **采纳** | §3.8：11 条 label 全保留，只改 6 个渲染 tab 的文案 |
| F2 | 判决 9 摸 `details` 无类型口袋，且会砖掉 kernel 通用能力路径 | **采纳** | §7：`KernelPermissionRequest` 加具名 `callerModuleId` |
| F3 | `ModSettingsDomains` 用 `.filter()` 派生不做字面量收窄 | **采纳** | §4.3：显式元组 + `satisfies` |
| F4 | `--settings-control-w-lg` 实为 `420px`，`min()` 被代码注释明令否决 | **采纳** | §3.9 表改绝对长度 |
| F5 | 批 5 未交代 `packages/ipc` 重建 | **采纳** | §9 批 5 验收线 |
| F6 | arch-guard 断言挂错文件（该检查不读 `SettingsTabsFrame.tsx`） | **采纳** | §3.12 重写安全性论证 |
| F7 | 行号系统性漂移 | **采纳** | 全文改用符号名定位关键点 |
| **需求忠实度** |
| R1 | 诉求 4 被完整反转：设置项应按 mod、权限应单独列 | **采纳（并与 S-A2 合并简化）** | 判决 1、§4.2、§3.6 |
| R2 | 诉求 6 未满足：折叠不是不展示 | **采纳** | 判决 6、§6，并列入 §11-2 |
| R3 | 判决 3 的三条「硬冲突」两条不成立 | **部分采纳**：改正理由、保留结论、升为用户裁决 | 判决 3、§11-1 |
| R4 | `local-dev` 强制 own-page + 四条阈值让开发期不可测 | **采纳（整套删除）** | §4.2 |
| R5 | 线框画了「授权」按钮但无 grant IPC | **采纳（走 S-A3 路线：删按钮）** | §2.2、§7 |
| R6 | 「已安装 N 个扩展」口径与落点不符 | **采纳** | §4.1、§10-4 |
| R7 | 记忆 tab 真实结构是 1 外层 + 6 内层嵌套；L3 无承载组件 | **采纳** | §3.10：`SettingsSection level` |
| R8 | 骨架两半无映射 | **采纳（走 b：如实划界）** | §5.1 |
| R9 | 「做完为止」被转写成排期 | **采纳** | 卷首交付状态说明 |
| R10 | §3.9 抄了被否决的 `min()` 写法 | **采纳**（同 F4） | §3.9 |
| R11 | 「停用」按钮与 Switch 同管一件事 | **采纳** | §2.2 |
| R12 | 诉求 1、7 已满足 | 无动作 | — |
| **破坏面** |
| K1 | `?tab=mods` 渲染层无落点 → 设置页空白 | **采纳** | §3.8、§9 批 5 |
| K2 | 标签表自相矛盾 | 采纳（同 F1） | §3.8 |
| K3 | `defaultEnabled` 未进 pack 记录（实测只在 `AgentModPackStore.ts:167,319,384`） | **采纳** | §6.1、§7 |
| K4 | 探针⑤ 已把「闭集外 domain → extensions」钉成断言（`settingsRegistryWiring.mjs:418-432`） | **采纳** | §8、§9 批 6 顺序 |
| K5 | `navigate --page mods` 要动四处闭集 | **采纳** | §7、§9 批 5 |
| K6 | tools 并入 agents = 悄悄把 debugOnly 视图转正 | **采纳（走 b）** | §3.6、§11-5 |
| K7 | 从 `ModSettingsDomains` 摘掉 `agents` 是静默回收 | **采纳** | §4.3 |
| K8 | own-page 缺执行机制 | **采纳（结构性解决）** | §4.2 |
| K9 | 门 5 管不住真正的退化路径 | **采纳** | §8 门 2 |
| K10 | 缺 grant IPC | 采纳（同 R5） | §2.2 |
| K11 | 探针② 步骤名会说谎 | **采纳** | §8 |
| K12 | 批 3 前半已在工作树 | **采纳** | 卷首、§9 |
| K13 | `focus=tool-catalog` 不存在（`SettingsFocusTargetDefinitions` 只有 `provider` 一条） | **采纳** | §3.6 删除该承诺 |
| K14 | `settings-tab-plugins/skills` 锚点今天已死 | **采纳** | §9 批 5 |
| K15 | `ProductManual` 会被 tab 改名打成错话 | **采纳（升为代码改动）** | §7 |
| K16 | 「裸写 `velar-settings-*` 只有一处」不准确 | **采纳** | §3.14 |
| **视觉严谨** |
| V-B1 | `lg` 取值错 | 采纳（同 F4） | §3.9 |
| V-B2 | `auto` 档无上界，mod 的长 select 标签能压塌标题列 | **采纳** | §3.9、§4.3 |
| V-B3 | 组件库图鉴有 6 个消费文件（实测确认） | **采纳** | §3.14 破坏面表 |
| V-S1 | L2/L4 脱字号梯子；L6 实为 10px | **采纳（走 a：补梯子）** | §3.10 |
| V-S2 | 暗色「只需 9 个 token」严重低估 | **采纳** | §3.11 |
| V-S3 | sticky 在 `.root` 的 16px padding 下漏内容（`SettingsTabsFrame.module.css:3-6`） | **采纳** | §3.12 |
| V-S4 | `--settings-measure` 逃过 token 门 | **采纳（改名带 `--ui-` 前缀）** | §3.11 |
| V-S5 | ⏳/✅ 进度栏过期 | **采纳** | 卷首、§3.14 |
| V-G1 | resize 把手未处置 | **部分采纳**：整宽 6 行后保留 `resize-y` | §3.14 #4 |
| V-G2 | `<input>` 不支持 ellipsis | **采纳** | §3.14 #3 |
| V-G3 | mask 用裸 `#000` | **采纳**（改 `black` + 写明例外） | §3.12 |
| V-G4 | `+0.02em` 非法；32px/6px 脱间距梯 | **采纳** | §3.10、§3.11 |
| V-G5 | `.inner` gap 双写（`gap:18px` + `Stack gap="md"`） | **采纳** | §3.11 |
| V-G6 | 账户菜单代码片段照抄会红 | **采纳** | §3.2 |
| V-G7 | 图鉴 API 文档需新增 `SettingsStatus` | **采纳** | §9 批 1 |
| **简约性** |
| S-A1 | `owner` 判别联合是纯仪式，无第二消费者 | **采纳（整套删除）** | 判决 2、§5.2、§8 |
| S-A2 | `placement` + 四阈值 + LRU 是给零用户造策略引擎 | **采纳（与 R1 合并成「domain 即 opt-in」）** | §4.2 |
| S-A3 | `declaredPermissions` 交付即恒空 | **采纳** | §2.1、§7 |
| S-B1 | `severity`/`axis` 是发明字段；上游过半诊断无 code | **采纳（v1 只做 `{code,message}`）** | 判决 8、§7 |
| S-B2 | `axes[].entries[]` 为 debug 视图新增嵌套契约 | **采纳（删 entries）** | §4.1、§7 |
| S-B3 | tools 合并的理由自相矛盾 | 采纳（同 K6） | §3.6 |
| S-B4 | 删 debugOnly 机制净收益为负 | **部分采纳**：机制保留，数组变空并注明 | 判决 5 |
| S-B5 | 六道门里三道守不存在的退化 | **采纳** | §8 |
| S-C1 | 测绘底座过时 | 采纳（同 K12） | 卷首、§9 |
| S-C2 | `SettingsRouteTarget` 为一个 id 改四处签名 | **采纳（用附加函数替代升格）** | §3.8 |
| S-C3 | `--settings-measure` 单消费者 | **驳回**：Mods 页是第二消费者，保留（但按 V-S4 改名） | §3.11 |
| S-C4 | 「加载失败」按 diagnostics 非空判会误报 pack-disabled | **采纳** | §2.3 |
| S-C5 | 计数第三律与线框矛盾 | **采纳** | §2.2、§4.1 |
| S-C6 | 四份 meta 拼串未跟着卡片收敛 | **采纳** | §3.13 |

**驳回一条**：S-C3。`--ui-settings-measure` 有两个真实消费者（设置页内容区、Mods 页右详情），且两者必须对齐——这正是抽变量的判据。按 V-S4 改名进 `design-tokens.css` 即可受门管辖。

---

## 一、核心判决

**判决 1 — Mod 是分发单位，设置项默认按 mod 组织，声明 `domain` 才额外进功能域。**
用户原话是「一个 MOD 把它的注册都集中到一起……其他的设置项**尽量按照 MOd 进行组织**」。上一版把设置项判给功能领域、把权限塞进 mod 卡，是把用户点名的两个例外**对调**了。本稿改回来：mod 的设置组**默认只在 Mods 页它自己名下**；mod 显式声明合法 `domain` 时，**额外**在该功能 tab 出现一份（一投影 + 可选二投影）。蓝图 §3.5 C6「按功能领域组织」从此只管**产品内建**的设置分区，不再管 mod 贡献——这是对 C6 的**限定**，理由是追加指令把画布劈成两块之后，「不给普通用户强加 mod 心智」由「Mods 页与设置页物理分离」兑现，不再需要靠打散 mod 的设置来兑现。

**判决 2 — 一张贡献表，一根索引；Mods 页直接读 IPC，不经设置注册表。**
上一版的 `owner` 判别联合 + `indexByOwner` + 等价性探针被删。理由是实测：`modSettingsContributions.tsx` 的物化器只是把 `<ModSettingsGroupSection modId modName group values onChange t/>` 包一层，而该组件的全部入参都来自 `SystemModOverview` + `useModSettings`，**与贡献注册表零耦合**。Mods 页详情的设置区直接 `overview.packs[].settings.groups.map(...)` 渲染同一个组件即可——同一份数据、同一个渲染组件、两个挂载点，这就是单源。`SettingsContribution.source: Nullable<SettingsContributionSource>` 一字不动。

**判决 3 — mod 不能建设置页 tab；「创建新的一页」落在 Mods 页里它自己的详情页。**
上一版给的三条「硬冲突」经复核**两条不成立**，必须改正：
- 类型冲突是自选实现导致的——只要不把 mod tab 塞进 `SettingsTabRouteId`，静态 6 格继续走 `MessageKey`、mod tab 走字面量 label 即可（`ModSettingsGroupSection` 已是「字面量 × MessageKey 混排」的权威先例）。
- 「主进程看不见渲染层注册了什么」**方向反了**：`ModService.ts:202` `settings: parsed.declaration` ——mod 的设置声明本来就产生在主进程，主进程知道得比渲染层更早更全。
- 只有第三条成立：`buildSettingsContributionIndex` 的「非豁免领域零贡献即 throw」抛在 `useSettingsPageModel` 的 `useMemo` 里，而 `App.tsx` 的 `RenderErrorBoundary` 只包 `TourHost/DynamicGuideHost`，白屏的是**整个应用**不只是设置页。但这条的成本是**一行豁免**。

所以本判决降级为**产品判断**：导航一致性 + 200 mod 时的顶栏噪音 + VS Code 二十年不让扩展建顶级设置分类的先例。这是与用户诉求 3 后半段的**正面分歧**，列入 §11-1 交用户一票推翻。

**判决 4 — 投影裁决权归壳，判据只有一条：声明了合法 `domain` 就登记，没声明就不登记。**
删除上一版的 `placement` 字段、四条强制降级阈值（`trust==='local-dev'` / 组数>2 / 字段>12 / 跨≥2 domain）、降级诊断、每 tab 最多 3 块 + LRU 折叠。理由两条：全仓今天唯一声明 `ui.settings` 的 mod 是 `velaros.remote-host`（1 组 4 字段），为零用户造策略引擎；且 `AgentModPackStore` 的 `resolveDiskTrust` 会把目录安装的 mod 一律盖成 `local-dev`，那条阈值等于让第三方作者在开发期永远测不到「登记进功能域」这条路。规模真到来时正确的机制未必是 placement，而现在写下的一定要被推翻——只是那时它已长进 IPC 契约。

**判决 5 — tab 收到 6 格，`DebugOnlySettingsTabRouteIds` 机制保留但数组变空，一个路由 id 都不删。**
上一版要整条退役该机制。驳回一半：删它要动 `appSettingsWindowRoute.ts` 三件套 + `settingsRouteContract.ts` 的 `debugOnly` 位 + `settingsPageTabs.tsx` 过滤分支 + 主进程 `DesktopHookControlPlaneHandlers` 的打包版拒绝分支 + 文档，而「按调试档隐藏东西」这件事并未消失（判决 6 的档 3 就是它）。保留机制、数组置空并加一句注释说明「刻意为空，新增 debugOnly tab 时往这里加」，成本三行。

**判决 6 — `visibility` 由壳派生，`internal` 的 mod 在非 debug 档**完全不渲染**。**
派生规则：`kind === 'system' && defaultEnabled === true` → `internal`，其余 → `user`。含义：随包且默认开 = 基础设施（用户没有决策要做）；随包但默认关 = 可选功能（必须露出来让用户开）。按此 system/project/development/browser → internal，**game / remote-host → user**，正好修掉它们在打包版没有任何启用入口的现存 bug。
上一版把 internal 折叠成左栏一行「▸ 系统内部模块 (4)」并宣称「无需 debug 档」，那不是「不对外展示」，是「展示了但收起来了」。本稿改为：**非 debug 档下这一行都不出现**。排障通道由两条契约保证兜住（见 §6.2），不靠界面可见性。永不给 mod 自己声明 visibility（恶意 mod 会自称 internal 藏起来）。

**判决 7 — 入口恒显、内容分级：两个正交旋钮。**
Mods 页入口不加任何门控。付费插件的管理面若藏在 debug 档后面，用户买了东西找不到地方管；且入口一门控，`defaultEnabled:false` 的产品能力在打包版彻底不可达（今天正是如此）。

**判决 8 — `reasons: string[]` → `diagnostics: { code, message }[]`，`describePack()` 整删；不发明 `severity` / `axis`。**
上一版要造 `{code, severity, axis, message}`。实测 Platform 的 `AgentModDiagnostic`（`packages/agent/src/protocol/mods.ts:566-572`）= `{ code, message, path?, modId?, origin? }`——**没有 severity、没有 axis**；而 `reasons` 是五路合流，其中 `ModUiSettings` 与 `ModShellContributions` 两个宽容解析器产出的是**手写中文句子、一个 code 都没有**。所以 v1 只做 `{ code, message }`：把 `ModService` 分桶时丢掉 code 的那一跳改成保真，两个解析器按 `mod.ui-settings-parse` / `mod.shell-parse` 两个粗粒度常量归档。`severity` 由渲染层从 `status` 推（rejected→danger、partial→warning），不进契约；`axis` 删掉——轴名本来就在 message 正文里。

**判决 9 — 权限账本 key 在 v1 就改，但改法是加具名字段，不是摸 `details` 口袋。**
不改则 Mods 页权限区恒为空表（broker 按 provider 模块记账、UI 按 pack id 读），且「批准不跨 mod 泛化」这条写在 `ModPermissionBroker` 注释里的不变量在装配上不成立。但上一版写的「改用 `request.details.modId`」有两个问题：`details` 是 `Readonly<Record<string, unknown>>` 无类型口袋；且 `capability-invocation.ts` 那条通用路径的 `details` 是可选透传、`modId` 恒 undefined，会撞 broker 的空值守卫变成**永久 denied**。
正解：`KernelPermissionRequest` 加第一等字段 `readonly callerModuleId?: string`，`KernelModuleHost` 与 `ModCapabilityBroker` 各自显式填；broker 键取 `callerModuleId ?? moduleId`。通用路径回落 provider 粒度（与今天等价、不退化），mod 路径拿到真 modId。旧记录整体丢弃不写迁移器（旧键是 provider 粒度，无法反推是哪个 mod 授的，猜测式迁移会**放大**授权面）。**已知代价**：升级后所有 mod 授权归零，下次能力调用时弹一次原生模态重授。今天实际在用的权限位只有 `agent:execute` 与 `browser:control` 两个，代价可控。

**判决 10 — 计数三律，全仓一个 selector。**
① 计声明不计运行态（停用照计，状态由 pill 表达）；② 只在自己层级计一次、不跨层求和；③ 未生效**只在总计行**用 `N 项 · M 项未生效` 表达，轴行不重复第二个数字（改用 warning pill）。今天 `contributionCount` 只数 `activeAxes`，game 声明 11 条只显示 8 条，是静默丢失。

---

## 二、Mod 展示规范

### 2.1 字段级规范表

| 字段 | 位置 | 显示条件 | 空值 | 超长 |
|---|---|---|---|---|
| `displayName` | 详情标题 / 列表行 1 | 恒显 | 回落 `id` | 单行 ellipsis + `title` |
| `id` | 详情副行 | **档 3** 恒显 | — | 等宽，可点复制 |
| `version` | 详情副行 / 列表行 2 | 恒显 | `—` | `tabular-nums` |
| `description` | 标题下第二行 | 有值才渲染 | **整行不渲染** | `line-clamp: 3` + hover 全文 |
| `publisher` | 副行第 2 段 | 有值才渲染 | **整段消失，不留 `·`** | 单行 ellipsis |
| `trust` | 副行末 pill | 仅 `≠ bundled-official` | — | 闭集三值 |
| `status` | 标题行最右 / 列表行状态点 | 恒显 | 四态 + quarantine | — |
| `axes[]` | 「贡献」区每轴一行 | `declared > 0` 的轴才渲染 | 区头 `无` | — |
| 贡献计数 | 列表行 2 + 区头 | 恒显 | `0 项` | `tabular-nums` |
| `diagnostics[]` | 「诊断」区每条一行 | 有值才渲染条目 | 区头 `无` | `pre-wrap`，**永不 join** |
| `grantedPermissions` | 「权限」区只读摘要 | 恒显 | `尚未授予任何能力` | 位名等宽 |
| `settings` | 「设置」区（可写） | 有值才渲染 | 区头 `无` | 同设置页控件档位 |

**删除的字段**（相对上一版）：
- `declaredPermissions` —— 实测 `AgentModPackStore` 给随包 mod 硬写 `permissions: []`，且 `readManifestIdentity` 不取 `module.permissions`，交付即恒空。恒空字段配恒不渲染的按钮，正是本稿 §10-2 亲手判死的形态。
- `axes[].entries[]` —— 线框只显示到「分类 + 计数」，条目明细是档 3 视图；为它每次 `System_ListMods` 多传 browser 一家 48 条不划算。档 3 明细走「复制诊断报告」与 headless `modOp`，那两条本来就是全量的。
- `homepage` —— manifest 的 `agent` 节今天没有，加了就是恒 null 字段配恒不渲染按钮。

三条硬规范：**描述不进列表行**（velaros.game 四行诊断把行撑高、开关挤到垂直居中，根因就是把变长文本塞进定高行）；**状态词进 pill、事实词进灰字 meta，两者不混排进同一条 `·` 串**（副行只拼事实词：`v0.2.6 · VelarOS · [已签名]`）；**结构恒定优先于省空间**（详情六区顺序固定、空区保留区头）。

### 2.2 ASCII 线框

折叠态（左列表行）：

```
┌────────────────────────────┐
│ ● VelarOS Browser      v0.2.6 │
│   48 项贡献                    │
└────────────────────────────┘
```

展开态（右详情，六区固定）：

```
┌──────────────────────────────────────────────────────────┐
│ VelarOS Browser                             [ 已加载 ]    │ ① 身份
│ 让 AI 直接操作浏览器：导航、抓取、表单填写与性能分析。       │
│ v0.2.6 · VelarOS · [随包官方]                             │
│                                                          │
│ [ 复制诊断报告 ]                              已启用 ●━   │ ② 状态与操作
│ ────────────────────────────────────────────────────────  │
│ 贡献                                              48 项   │ ③
│  工具                                            40 项   │
│  工具分类                                         7 项   │
│  空间                                             1 项   │
│ ────────────────────────────────────────────────────────  │
│ 设置                                                 无   │ ④
│ ────────────────────────────────────────────────────────  │
│ 权限                              管理授权 → 隐私与权限 ↗  │ ⑤
│  browser:control   浏览器控制                  已授权     │
│ ────────────────────────────────────────────────────────  │
│ 诊断                                                 无   │ ⑥
└──────────────────────────────────────────────────────────┘
```

相对上一版的三处修正：**删掉「停用」按钮**（与右侧 Switch 同管一件事，会造成「我刚点了停用，开关怎么还是开的」）；**权限区改只读摘要 + 跳链**（可写权威落点在「隐私与权限」tab，兑现用户「权限单独列出来」）；**删掉「授权」按钮**（无 grant IPC，见 §2.1）。

partial 态：

```
│ VelarOS AI Game Engine                    [ 部分加载 ]   │
│ 贡献                              11 项 · 3 项未生效      │
│  工具                                             6 项   │
│  工具分类                                         1 项   │
│  空间                                             1 项   │
│  回合上下文源                          3 项  [ 未接线 ]   │  ← pill，不重复第二个数字
│ 诊断                                                1 条 │
│  mod.axis-unrouted                                        │
│    Desktop 还没有把 turnContextSources 接进任何运行时      │
│    消费者，本轴的贡献已被裁剪，今天不会生效。               │
```

rejected 态三处差别：卡边框换 `--status-red-soft`；诊断区**默认展开**；Switch 隐藏，只留卸载与复制诊断。

### 2.3 状态与信任的视觉语言

统一用 `SettingsStatus`（`Settings.tsx` 已落地，零 className / 零 DOM 展开，不新增 form-closure 指纹），**不用** CardKit 的 `CardStatusPill`（属 ActionCard 家族，对话面板语言，带 className 透传）。tone 闭集 `neutral | info | success | warning | danger`。

| 语义 | tone | 文案 |
|---|---|---|
| active / partial / rejected·quarantine | success / warning / danger | 已加载 / 部分加载 / 拒载·已隔离 |
| inactive（仅 `mod.pack-disabled`） | neutral | 未启用 |
| inactive（有其它 code 的诊断） | danger | 加载失败 |
| trust bundled-official / marketplace-signed / local-dev | neutral（仅档 3）/ info / warning | 随包官方 / 市场签名 / 本地开发 |
| 权限 granted | success | 已授权 |
| 连接器 ready / unauthenticated / error / missing / checking | success / warning / danger / neutral / neutral+Spin | 已就绪 / 待登录 / 探测失败 / 未安装 / 检测中 |
| 插件 installed / 下载中 / 失败 | success / info+Progress / danger | 已安装 / 下载中 / 安装失败 |
| 技能·Agent 启停 | success / neutral | 已启用 / 已停用 |

「加载失败」是新拆的**显示态**，判据修正为 **`diagnostics` 里存在 `code !== 'mod.pack-disabled'` 的条目**——上一版按「diagnostics 非空」判会把用户手动停用误报成加载失败（停用本身就产出一条 `mod.pack-disabled`）。这条依赖判决 8 的 code 保真。

---

## 三、Mods 管理页

### 3.1 页面注册项

```tsx
definePage({
  id: 'mods',
  path: '/mods',
  labelKey: 'mods.pageTitle',
  icon: PuzzlePieceIcon,   // @phosphor-icons/react 2.1.10 确有此导出
  order: 42,               // archive(40) 与 profile(44) 之间
  showInSidebar: false,    // 与 archive 同构：不进左侧主导航
  render: () => <Suspense fallback={null}><LazyModsPage /></Suspense>,
})
```

`PageIds` 追加 `'mods'`。**不加 `devGate`**（判决 7）。`buildPageDefinitions` 只校验 id ∈ `PageIds`、无重复、无缺席，无额外咬合。

### 3.2 账户菜单条目

`SidebarAccountMenu.tsx` 的 `nav` 内插在**归档条目之后**（不写「第 2 位」——未登录态下 `menuSignIn` 排在归档之前，序号会漂）。导航调用**沿用该文件现有的局部 `navigate(pageId)` 写法**，不是上一版片段里的 `onNavigate`（照抄会编译红）。文案键 `account.menuMods`，中英同形（产品名词不翻译），`data-tour-id="sidebar-account-mods"`。

### 3.3 页面内信息架构

**左列表 + 右详情（master-detail）。** 判据是信息密度不均匀：一个 active mod 一行说完，一个 rejected mod 要摊四行诊断。卡片流会被最长的卡决定整页节奏（正是今天 `describePack()` 破版的病根换个壳）；`BusinessDataTable` 的前提是行同构，同样不成立。

左栏**单一列表、按 `displayName` 字典序稳定排**，不分「已启用/已停用」两组——停用是可逆的临时状态，分组会让用户刚关掉一个 mod 就在原位置找不到它。`internal` 的 mod 在非 debug 档下**整组不出现**（判决 6）。

```
┌ Mods ───────────────────────── [ 从目录安装 ] [ ⟳ ] ─┐
│ ┌──────────────────┬──────────────────────────────┐ │
│ │ 🔍 搜索…          │  VelarOS Browser             │ │
│ │ 已安装        3  │  让 AI 直接操作浏览器…         │ │
│ │ ● AirJelly Auto  │  v0.2.6 · VelarOS  [ 已加载 ] │ │
│ │   12 项贡献       │  ────────────────────────────│ │
│ │ ○ DeepResearch   │  贡献                  48 项  │ │
│ │ ● VelarOS Browser│   工具               40 项    │ │
│ │ ✕ 站点助手        │   …                          │ │
│ └──────────────────┴──────────────────────────────┘ │
└─────────────────────────────────────────────────────┘
```

左栏 280px（声明为 `--ui-mods-rail-width`，与 `--shell-sidebar-expanded-width` 的 288 刻意不同：给右侧留足读宽）。选中/hover 复用 `--chrome-rail-selected-bg` / `--chrome-rail-hover-bg`（产品已有同构竖排导航语言，直接抄，不新造 token、不引入新暗色债）。右侧内容宽同 `--ui-settings-measure`。200 行时左栏走虚拟列表。详情内**不做分段控件**——六区一屏可滚完，加一层分段等于增加「东西在哪个分段」的记忆负担，且破坏「结构恒定」这条对第三方作者的承诺。

### 3.4 两个正交旋钮

| 旋钮 | 取值 | 判据落点 |
|---|---|---|
| A · 入口可见性 | 恒显 | `pageDefinitions.tsx` 不写 `devGate`；菜单不写条件渲染 |
| B · 页内内容分级 | 档 1 常驻 / 档 2 debug / 档 3 debug+明细 | 档 1↔2 由 IPC `visibility` 决定；档 2↔3 由 `debugFeaturesEnabled` 决定 |

### 3.5 与设置页的跳转关系

**三条链，各只有一条实现。**

| 链 | 触发点 | 落点 |
|---|---|---|
| 正链 | Mods 页详情 › 设置组头部 `也在 设置 › <tab> ↗`（**仅当该组声明了 domain**） | 设置页对应 tab |
| 回链 | 设置页 mod 块头部 `管理 ↗` | `/mods?select=<modId>` |
| 权限链 | Mods 页详情 › 权限区 `管理授权 ↗` | `/settings?tab=permissions` |

不做第四条（设置页每个字段单独回链），不在 Mods 页之外的任何地方再列一份 mod 清单。

---

## 三之二、设置页 Tab 与分区新结构

### 3.6 新 tab 清单（6 格渲染）

| tab id | 中文名 | 内容 | 变化 |
|---|---|---|---|
| `system` | 通用 | 外观与语言 / 启动与窗口 / 常用目录 / 高级运行时 | id 不改，只改文案；首 section 不再叫「系统」 |
| `model` | 模型 | 服务商 / 主模型 / 辅助模型 / 实时语音 | 不动 |
| `memory` | 记忆 | 记忆库 / 采集与遗忘 / 召回（6 个内层 section 标 `level={2}`） | 见 §3.10 |
| `agents` | 智能体 | 执行行为 / 自定义 Agent / **工具目录（吸收自 tools）** | 见下 |
| `extensions` | 扩展 | 插件市场 / 技能 / CLI 连接器 / *声明了 domain 的 mod 设置* | 删 `InstalledExtensionsOverviewSection`，顶部保留一行入口 |
| `permissions` | 隐私与权限 | 系统权限（OS 4 项）/ 工具确认策略（自 system 迁入）/ **扩展授权（权威可写）** | 扩容；顺带修 `CapabilityAutoApprovalNoticeCard` 那条跳过来找不到控件的死链 |

**tab id 一个不改**（驳回改成 `general`/`privacy`）：`ProductManual.ts` 的 `settingsTab?: string` 是弱类型，改 id 不会编译红、只会让桌宠带用户去一块空地；tour 锚点与文档也全写死字符串。改文案零风险、改 id 零收益。

**工具目录并入 agents 的诚实版本**：上一版的合并理由自相矛盾——合并并没有省掉「122 条裸工具名不该直推普通用户」那笔整改，只是换了个 tab 标题。本稿改为：**合并 + 页内默认只渲染常驻集（44 项），「全部 122」这个分段选项由 `debugFeaturesEnabled` 门控**。`ToolCatalogPanel` 已有该分段控件，改的是默认值与选项可见性，成本一处。列入 §11-5 供用户改判。

**删除上一版的 `focus=tool-catalog` 兼容承诺**——实测 `SettingsFocusTargetDefinitions` 只有 `{ value: 'provider', tab: 'model' }` 一条，`tool-catalog` 从来不是 focus 目标。`?tab=tools` 折向 agents 后落 tab 顶部；若要精确锚定，需另行新增 focus 目标（列为可选项，不进本批必做）。

### 3.7 分区 order 规范

```
  10 ~  90   产品核心分区（builtin），十位递增留插入余量
 100         DefaultBuiltinContributionOrder
 900 ~ 990   产品次要分区
1000 +       mod 贡献（ui.settings 解析器默认值）
```

同 order 按 id 字典序（现已实现）。mod 显式声明 <1000 允许插到 builtin 之间——那是声明式排序的正常用法。

### 3.8 深链兼容与重定向

**关键修正（K1 + F1 + S-C2）**：上一版把 `SettingsTabRouteRedirects` 的值域升格成判别联合，要改四处签名，且**只写了主进程那一半**——渲染层 `useSettingsPageModel` 拿到 `{kind:'page'}` 会喂给 `Tabs value`，表现是「tab 条在、内容区空白」。

本稿改法：

1. `resolveSettingsTabRoute(tab): SettingsTabRouteId` **签名一字不动**，`tools → agents`、`plugins/connectors/skills → extensions` 照旧折叠。`mods` 在这张表里折向 `extensions`（一个安全的 tab 兜底，永不空白）。
2. 同文件新增 `resolveSettingsTabExternalRoute(tab): string | null`——`mods → '/mods'`，其余 `null`。两个函数共用同一份重定向数据，仍是单一判定源。
3. **渲染层与主进程各自在导航入口先问外部路由**：`App.tsx` 解析 `?tab=` 时若拿到 `/mods` 就 `navigate('/mods')`，根本不交给 `SettingsPage`；`DesktopHookControlPlaneHandlers` 同法，`resolved` 如实回报 `{ page: 'mods' }`（**不撒谎**是这条闭集住 IPC 的初衷）。读侧折叠两处零改动。
4. `SettingsTabRouteIds` 一个 id 都不删；`SettingsTabLabelKeys` **11 条全保留**，只改 6 个渲染 tab 的文案——保住「漏一个即编译红」这条既有保证（F1 的方案 A）。
5. `RenderedSettingsTabIds` 新增为 `as const satisfies readonly SettingsTabRouteId[]`；`SettingsDomainsAllowedEmpty = SettingsTabRouteIds.filter(id => !RenderedSettingsTabIds.includes(id))`（这里用 filter 无害——它只需要 `readonly SettingsTab[]`，元素类型本就正确）。
6. `DebugOnlySettingsTabRouteIds` 置空数组 + 注释（判决 5）。
7. 删 `settingsPageTabs.tsx` 里那个从不被读的 `featureAccess` 死字段（每次云快照变化白重算一次贡献索引）。

**`navigate --page mods` 需要动的四处闭集**（上一版全漏，K5）：
- `packages/ipc/src/desktopHookContracts.ts:512-513` `VelarHookNavigatePageId` 6 值 → 改成 `VelarHookNavigatePageIds as const` 并加 `'mods'`；`VelarHookNavigatePageCommand`（`:520-529`）加 `modId?: string`。
- `VelarHookCommandGateway.ts:338` 的**硬编码 `validPages` 数组**（第二份清单）→ 改为从上述常量派生，不再抄。
- `DesktopHookControlPlaneHandlers` 的 `navigatePagePathById`。
- `scripts/tools/velar-hooks.mjs` 加 `--mod`；`PetButler.tool.ts` 的 `z.enum([...]).catch('chat')`（**会静默兜底成 chat**，不报错）。

同批同步四处文档 + `ProductManual.ts` 的**正文措辞**（不只是 `settingsTab` 值）：「设置 → 系统」要改成「设置 → 通用」，「权限」条目今天就在说谎（确认策略实际住 `SystemSettingsSection`），本批迁移控件恰好修好它。

---

## 三之三、视觉与版式规范

### 3.9 控件尺寸刻度表

| 档名 | 宽度 | 适用 | 断点 |
|---|---|---|---|
| `auto`（默认） | 控件固有宽度，槽 `auto` | Switch / Select / NumberInput / SegmentedControl / Button 组 | 960px 断点整宽 |
| `sm` | `--settings-control-w-sm: 148px` | 端口、数值、颜色码 | 同上 |
| `md` | `--settings-control-w-md: 264px` | 常规 Input / TextSelect | 同上 |
| `lg` | `--settings-control-w-lg: 420px` | Base URL / API Key / 路径 | 同上 |
| `block` | 整宽，控件掉到标题下方 | Textarea、复合控件组 | 单列 |

**三档一律绝对长度，不写 `min(100%, …)`**——`product.css:991-995` 的判决注释：控件列是 `auto`（按内容定宽），此处再写百分比就是循环依赖，`min(100%, 420px)` 的 100% 要对齐一个由内容决定的列宽，浏览器只能取小值，结果是「加宽档反而更窄」。窄窗整宽由 960px 断点接管。上一版的档位表抄错了这一格，照抄会把已修好的 bug 退回去。

**新增：`auto` 档的上界（V-B2，本次唯一的功能性补丁）。** 栅格右列是 `auto`（max-content，无上界），`Select` 是 `width: fit-content`（`max-width:100%` 在 auto 列里是循环约束、不生效），且 `.velar-select-trigger-content` **没有 overflow/ellipsis**。而 `ModUiSettings` 的 `label: z.string().min(1)` **没有长度上限** —— 一个 mod 写 80 字的选项标签就能把 `minmax(0,1fr)` 的标题列压到接近 0。旧的 `minmax(160px,228px)` 硬顶正好挡住了这件事，删掉后必须补：

```css
.velar-settings-row-control { max-width: min(60%, 420px); }
.velar-select-trigger-content { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
```

外加一条：`ModSettingsGroupSection` 渲染 mod 声明的 select/text 字段时**强制 `control="md"`**，不让不可信来源走 auto 档。

**如何机械保证不退回一刀切**：类型层 `control` 是闭集联合（写不出别的值）；`Settings.tsx` 那段判决注释是给下一个读者的；机械层见 §8 门 2。

### 3.10 层级表

| 级 | 用途 | 字号 | 字重 | 颜色 |
|---|---|---|---|---|
| L1 | 页面标题 | 21px | 600 | `--foreground` |
| L2 | 分区标题 `SettingsSection level=1` | **15px**（新增梯级 `--ui-font-size-heading-xs`） | 600 | `--foreground` |
| L3 | 组标题 `SettingsSection level=2` | 12px | 600，`letter-spacing: 0.02em` | `--foreground-tertiary` |
| L4 | 行标题 | **13px**（新增梯级 `--ui-font-size-body-lg`） | `--font-weight-medium` | `--foreground` |
| L5 | 描述 | `--ui-font-body-sm`（12px） | 400 | `--muted-foreground` |
| L6 | pill / 计数 | `--ui-font-caption`（**10px**） | 500 | `--foreground-tertiary` |

三处修正：`letter-spacing` 去掉非法的 `+` 号；L6 由上一版写的 12px 改回 `--ui-font-caption` 的真实值 10px（`.velar-settings-status` 用的就是它）；15/13 两个裸值**补进 `--ui-font-size-*` 梯子**而不是继续脱梯——`theme-light.css` 的梯子注释明写「值单源……要调密度改梯子，不改语义名」，补两级不影响任何现有消费者。

**L3 的承载体（R7）**：给 `SettingsSection` 加 `level?: 1 | 2`（零 className、零 style、零 DOM 展开，不新增 form-closure 指纹）。这一改同时解决三件事：记忆 tab 的真实结构是**一个外层 `SettingsSection` 套 6 个内层**（不是上一版说的「两个同级标题」，按那个描述改会丢掉 4 个子分组），内层标 `level={2}` 即读出父子；扩展 tab 组标题与条目行同视觉重量；Mods 页详情六区标题有了统一形态。

计数一律 `font-variant-numeric: tabular-nums`。

### 3.11 间距与容器

| 位置 | 值 | 来源 |
|---|---|---|
| 内容区最大宽 | 860px | 新 token `--ui-settings-measure`（带 `--ui-` 前缀才受 arch-guard `velaros/renderer-styles` 管辖），声明进 `design-tokens.css` |
| section 之间 | 24px（`--ui-space-6`） | 落在 `.inner`；**同时拆掉现有的 gap 双写**（`SettingsTabsFrame.module.css:9-12` 的 `gap:18px` 与 TSX 的 `Stack gap="md"` 两处给 gap，靠样式表顺序裁决） |
| card 之间 | 8px（`--ui-space-2`） | — |
| row padding / 列间沟 | 13×16px / 24px | 已落地 |
| 空态卡竖向 padding | 24px（`--ui-space-6`，改自上一版的脱梯 32px） | — |

四层级：页（`--background`，无边）/ 分区（透明）/ 卡（`--surface-settings-card` + `1px solid var(--border)` + `--ui-radius-panel`，`box-shadow:none`）/ 行（下分隔线 `--settings-card-divider-color`）。

**暗色的诚实口径（V-S2 修正）**：上一版说「只需覆盖 9 个语义 token」，严重低估。实测设置页涉及的 primitives 里约 20 个 CSS 文件写死白色/白 rgba，且令牌层的 `--control-themed-bg/-hover-bg/-open-bg/-disabled-bg` 四个都是 `color-mix(…, var(--color-white))`，而 `--color-white` 被 `theme-dark.css` 明令永不覆盖——9 个 token 全覆盖了，Select/Input 的表面在暗色下仍是近白。本批**不承诺暗色**，只承诺**不新增裸色值**；暗色落地的真实清单是「9 个语义 token + 4 个 `--control-themed-*` 的派生基底从 `--color-white` 换成 `--card` + 组件层约 20 个文件的裸白清偿」，与本批解耦、可独立交付。

### 3.12 Tab 条重设计

标题独占一行，tab 条下移通栏、左对齐、sticky。**驳回竖排左侧导航**：其核心收益「无限可加」在 tab 数固定 6 格时不存在，代价却是吃掉 240–280px 横向空间并要新写一套竖排 CSS（`tabs.css` 只有横向形态）。

```css
/* .root 的 padding 下移到 .inner，否则 sticky 的 top:0 会钉在距容器上边缘 16px 处，
   上方那条通道里内容照常滚过，从 tab 条上方露出来。 */
.tabsBar {
  position: sticky; top: 0; z-index: 1;
  background: var(--background);
  padding-block: var(--ui-space-2);
  overflow-x: auto; scrollbar-width: none;
  /* mask 的 black 是 alpha 载体、不是配色，这是「零裸色值」的显式例外。 */
  mask-image: linear-gradient(to right, transparent 0, black 8px,
                              black calc(100% - 8px), transparent 100%);
}
.tabsList { background: transparent; }  /* tabs.css 的 --background-muted 会在白条上浮一块灰底 */
```

溢出策略：横向滚动 + 两端渐隐，**永不换行**。960px 那条 `flex-col` 断点删掉。

**安全性论证修正（F6）**：上一版说「DOM 契约不改，所以 `architectureRendererRegistryChecks.mjs` 那五组正则继续命中」——该检查读的文件只有 `SettingsPage.tsx` / `settingsPageTabs.tsx` / `settingsRouteGuards`，**`SettingsTabsFrame.tsx` 根本不在范围内**，改它与那五组正则无关。真正要保住的是 `settingsPageTabs.tsx` 里 `getVisibleSettingsTabDefinitions` 这个**函数名**（检查靠它作 `SettingsTabDefinitions` 的子串命中，仓库里并没有同名独立声明）——批 5 删该函数里的 debugOnly 分支与 `featureAccess` 字段时，函数名不许改。

### 3.13 操作区 / 空态 / 卡片密度

**右上角操作区**：唯一落点 `SettingsSection.titleAddon`，顺序固定 `[分段控件] [图标按钮 ≤2，必带 BubbleTooltip] [主按钮 outline/sm]`。系统页「常用目录」的行内文字按钮上提到 titleAddon。禁止行内文字按钮当分区主动作。

**空态**：统一 `Empty imageSize="sm"` + L4 一行 + L5 一行 + 最多一个 `Button size="sm"` 放 `extra`，**渲染在 `SettingsCard` 内部**（容器与非空态一致是空态规范第一条）。二级空态：分组带内 0 条 → 整条分组带消失。

**卡片密度两档**，判据 = 条目是否有独立生命周期：**设置表**（条目只是配置值，一卡多行）用于 system/model/memory/permissions；**实体卡**（条目能启停/删除/有状态）用于插件/技能/Agent/连接器/mod。工具 tab 的「一分类一卡」归入设置表 + `Disclosure surface="muted"`（该变体注释原文就写着为设置面板而设，至今零消费），不是第三档。

四份逐字重复的实体卡 CSS 收敛成 Desktop 本地 `components/settings/layout/SettingsEntityCard.tsx` + 同名 module.css（不进 Platform：形态封闭门会判带 className 的新组件红，且它消费 Desktop 独有的产品语义）。**同一批还要收第二层重复（S-C6）**：`useInstalledExtensionsOverview` 的四套 `[...].filter(Boolean).join(' · ')` 加 `describePack` 是第五份；四个面板各自还留着自己的 meta 拼串。`SettingsEntityCard` 的 meta 插槽收 `ReactNode[]` 分段渲染（事实词灰字 + 状态词走 `SettingsStatus`），四家迁卡时一并换掉，否则卡片统一了、`·` join 还在五处。

### 3.14 15 条实测证据逐条处置（进度栏按当前工作树校准）

| # | 缺陷 | 处置 | 状态 |
|---|---|---|---|
| 1 | Select 撑成 212px | `auto` 档 + 栅格 `minmax(0,1fr) auto` | ✅ 工作树 |
| 2 | NumberInput 与文本框一样长 | 删含后代选择器的一刀切（不是再加补丁层） | ✅ 工作树 |
| 3 | Base URL 截断 | `control="lg"`；超长走**框内横向滚动 + hover `title`**（`<input>` 不支持 ellipsis，上一版写的兜底做不到） | ✅ 工作树 |
| 4 | 附加提示词 212×3 | `control="block"` + `rows=6`；**保留 `resize-y`**（整宽 6 行后手动拉高是正收益，不再刺眼） | ✅ 工作树 |
| 5 | Switch 占 212px 槽 | 同 #1 | ✅ |
| 6 | 层次塌陷 | 15px/13px + 1px 发丝描边 + 记忆 tab 内层标 `level={2}` | ✅ 部分 / level ⏳ |
| 7 | section 名 = tab 名 | 改数据不改渲染 | ⏳ |
| 8 | tab 条挤页头 | `.titleRow` + `.tabsBar` sticky + padding 下移 | ⏳ |
| 9 | 状态全灰字 | 全仓换 `SettingsStatus` | ✅ 组件 / ⏳ 消费 |
| 10 | 操作区三做法 | 收敛 `titleAddon` | ⏳ |
| 11 | 密度三种 | 收敛两档 + `SettingsEntityCard` | ⏳ |
| 12 | 扩展组标题与条目同形 | 删 overview section，组标题走 `level={2}` | ⏳ |
| 13 | 空态不统一 | 统一 `Empty` 于卡内 | ⏳ |
| 14 | 权限 tab 90% 空白 | 860px + 吸收确认策略与授权镜像 | ⏳ |
| 15 | Mods 行破版 | `describePack()` 整删 + 整块搬 Mods 页 | ⏳ |

**破坏面（修正后完整表）**：
- Desktop 侧 `SettingsRow/SettingsCard/SettingsSection` 的 import 共 **18** 个文件，全部在 `components/settings/**`（13）与 `components/business/{model,system,tool}/**`（5，是设置 section 的零件）。对话页、工作台零消费。
- **组件库图鉴有 6 个消费文件**（上一版断言「零消费」，实测错）：`ChoiceControlsInteractiveDemo` / `ButtonIconInteractiveDemo` / `BadgePanelInteractiveDemo` / `FoundationBrandExamples` / `FoundationFormExamples` / `FoundationFeedbackExamples`。其中 `FoundationFormExamples` 的登记文案写着「在同一段设置密度下复用本节登记的 Input / Select / Textarea / SettingsRow」——刻度改了这句就成假话，需同批改文案。批 1 验收加「图鉴 6 处逐个截图」。
- `SettingsPanelDialog` 走 Radix `DialogPortal`，逃出 `.velar-settings-card` 级联，`--settings-card-divider-color` 走 fallback，安全。
- 裸写类名的准确普查：`velar-settings-card*/-row*/-section*` **只有一处**（`ModelProviderConfigCard.tsx` 的 `velar-settings-card-overflow-visible`，保留）；`velar-settings-panel-dialog-*` 是**另一族，6 处**（`TasksPage.module.css` 4 处、`RedeemCodeDialog.module.css` 2 处），不受影响。

---

## 四、Mod 注册的统一结构

### 4.1 「xxMod Tab 下的 xx分类 1234 项」的形式化定义

| 级 | 定义 | 来源 | 计数 |
|---|---|---|---|
| Tab（一级） | 一个 mod | `SystemModPackDescriptor` | `Σ axes[].declared`；未生效 = `Σ (declared − effective)` |
| 分类（二级） | 一根**贡献轴** | `axes[].axis`，闭集 15 格 | 该轴 `declared` / `effective` |
| 项（三级） | 一个轴条目 | **不进 IPC**（走复制诊断报告 / headless） | 不计数 |

15 格闭集 = Agent 九轴 + 壳六轴。**权限不算贡献轴、不计入贡献数**（它是安全事实，单列）。中文名住 `settings.modsAxis*`。分类**不给 mod 自定义**——第三方作者不用想「我该分几类」，200 个 mod 的详情结构逐字一致。

**「装了多少个」的唯一口径**：单一 selector `selectInstalledModCount()` = `visibility === 'user'` 的 pack 数（含停用、不含 quarantine、不含 internal）。今天 `useInstalledExtensionsOverview` 内部四种口径全部作废（其中「探针未返回时三条连接器全算已装」是明确错报）。

**入口一行的措辞修正（R6）**：扩展 tab 顶部那行写 **`Mods · 已安装 N 个 →`**，不写「已安装 N 个扩展」——数字只数 mod pack，而这个 tab 里还装着插件/技能/连接器面板，用旧措辞会指向对不上的东西。

### 4.2 判据与决定权

```
mod 声明 group.domain
  ├─ domain ∈ ModSettingsDomains  → 登记进该 tab（+ Mods 页那一份）
  └─ 缺省 / 闭集外                 → 只进 Mods 页（并留一条解析诊断）
```

**就这一条，没有第二条。** 删除的：`placement` 字段、`trust==='local-dev'` 强制降级、组数/字段数/跨 domain 三条阈值、降级 info 诊断、每 tab 最多 3 块 + LRU 折叠、`ModSettingsGroup.category`。

**执行机制（K8 的结构性解决）**：`materializeModSettingsContributions` 只为**声明了合法 domain** 的组产出贡献；Mods 页详情不经贡献注册表，直接读 `overview.packs[].settings.groups` 渲染 `ModSettingsGroupSection`。两侧同一份数据、同一个组件，无需索引等价性证明（判决 2）。

**闭集外 domain 不再归一到 `extensions`** ——今天那条兜底是错误的宽容（把无关东西倒进扩展 tab）。注意：`scripts/checks/settingsRegistryWiring.mjs:418-432` 已把该行为钉成机械断言，**必须先改探针、后改行为**，且探针属 infra 簇要单独提交（见 §9 批 6 顺序）。

### 4.3 `ui.settings` DSL 变更

只有两处：

```ts
// packages/ipc/src/desktopModSettingsContracts.ts
// domain 从必填带兜底改为可选、无兜底：声明了 = opt-in 进功能域，没声明 = 只在 Mods 页。
domain?: ModSettingsDomain

// 闭集显式写元组 + satisfies 咬合子集关系。
// 不用 `.filter()` 派生 —— filter 不做字面量收窄，返回类型仍是全量联合，
// 会造成「类型说 agents 行、运行时 ModSettingsDomainSet 说不行」的分叉。
export const ModSettingsDomains = [
  'system', 'permissions', 'model', 'memory', 'agents', 'extensions',
] as const satisfies readonly SettingsTabRouteId[]
```

**保留 `agents`（K7）**：上一版要摘掉它，理由「工具目录由轴投影、不接受手工分区」不成立——工具目录是 builtin 贡献，与 mod 能否往这个领域贡献自己的分区是两件事。今天 `agents` 在闭集内且是真渲染 tab，摘掉会让已装第三方 mod 的设置在升级后**从设置页消失**。

**移除 `skills` / `connectors`**：它们今天在闭集内、却在重定向表里被折走，mod 声明它们会得到「点了 tab 跳走、分区永不渲染」的死路。改成 `satisfies readonly SettingsTabRouteId[]` 的显式渲染集子集后，**bug 被契约结构消灭**，不需要加门。（`DefaultModSettingsDomain` 常量随之删除。）

不做的 DSL 扩展：`label` 的 i18n 映射（见 §10-6）；第五第六种字段类型（DSL 的价值恰在它小到可以被搜索、被重置、被同步）。

---

## 五、内置模块骨架

### 5.1 统一描述骨架 —— 边界如实划清（R8）

六个内置 mod 的 manifest 已全有 `displayName` / `description` / `publisher`，问题在读取端（`readManifestIdentity` 那一跳丢掉），而这一跳**已在 Desktop 工作树修好**（`desktopSystemContracts.ts:104-105` 已有两字段）。骨架建设的绝大部分是接线，剩下的是 `visibility` / `axes[]` / `diagnostics` 三个新字段。

**声明与运算的界线**：
- 声明（manifest）：`id / version / displayName / description / publisher / trust / defaultEnabled / requiredAxes / contributes`。
- 运行时算（不声明）：`status / axes[].effective / diagnostics / grantedPermissions / visibility`。**声明了就会撒谎。**

**必须如实说清的一件事**：这套骨架覆盖的是**贡献轴身份**——`velaros.system` 等 6 个 bundled mod 与第三方 mod 用同一份描述子、同一套渲染。它**不覆盖**产品内建设置分区（`builtin.model` / `builtin.memory` 等 11 条）——那些不属于任何 mod，`velaros.system` 这个 mod 一条设置分区都没贡献。上一版把两者并称「骨架」，会让第三方作者对着 Mods 页找 `velaros.memory` 而找不到。本稿的判决：**不给设置贡献造第三套身份**（那正是判决 2 删掉的 `owner`），Mods 页只列真 mod；「记忆/模型」这类内建产品模块暂不 mod 化，也不在 Mods 页伪装成 mod。何时把它们 mod 化，是 kernel 演进路线的事，不在本批。

### 5.2 内置与第三方共用同一出口的验收线

三条（上一版的第 2 条随 `owner` 一起删除）：
1. **注册出口唯一**：`defineSettingsContribution` 的调用点集合 ⊆ `{builtinSettingsContributions.tsx, modSettingsContributions.tsx}`。
2. **无 mod 特判分支**：Mods 页与设置页的渲染路径上，`source !== null` 只允许出现在**来源标注**与**排序**两处，不允许出现在任何决定「渲不渲染 / 渲染成什么形状」的位置。
3. **Mods 页不得 import 任何 `sections/*SettingsSection`**（import 图规则，防止 Mods 页长出第二套设置渲染）。

---

## 六、内部模块的可见性分级

### 6.1 三档模型

| 档 | 内容 | 条件 |
|---|---|---|
| 档 1 · 常驻 | `visibility:'user'` 的 mod：名/描述/版本/作者/状态/贡献分类计数/设置/权限摘要 | 所有用户 |
| 档 2 · 开发者 | `visibility:'internal'` 的 mod **整组出现** | `debugFeaturesEnabled` |
| 档 3 · 开发者明细 | 裸 `modId`/`kind`/诊断正文/绑定信息/隔离记录/安装 specifier | `debugFeaturesEnabled` |

派生规则住单一函数：`(pack.kind === 'system' && pack.defaultEnabled) ? 'internal' : 'user'`。

**落地前提（K3，上一版漏）**：`defaultEnabled` 实测**不在 pack 记录里**——它只挂在 `DesktopBundledAgentModDefinition`（`AgentModPackStore.ts:167`），只在 `list()` 内被消费（`:319`、`:384`）。若照上一版字面实现，`pack.defaultEnabled` 恒 undefined → 六个内置 mod 全判 `user`，诉求 6 整条落空。正解：在 `AgentModPackStore.list()` 内（bundled 定义在作用域里）直接算出 `visibility` 并写进记录/视图；磁盘 pack 恒 `user`；`toBundledView`（`velaros.agent.builtin`，恒加载）判 `internal`。

### 6.2 排障通道（三条契约保证）

1. **headless 恒全量**：`System_ListMods` 与 hook `modOp list` **不读 `visibility`**，永远返回全集。这条写进 `desktopSystemContracts.ts` 的字段注释当契约。
2. **「复制诊断报告」在所有档可见**：把该 mod（或全部 mod）的完整字段导成纯文本进剪贴板。**隐藏是展示层的，不是数据层的；用户看不到不等于拿不到。**
3. **`debugFeaturesEnabled` 开关本身常驻可达**（住 system tab 的高级运行时区）。

顺带修一处今天的真泄漏：`useInstalledExtensionsOverview` 把 bundled + packs 全铺进**非 debug** 的扩展 tab，普通用户在那里看得到 `velaros.system` 的裸 id、版本和一个 disabled 的 Switch。该 section 整体删除。

---

## 七、契约改动清单

| 落点 | 改什么 | 破坏性 |
|---|---|---|
| `packages/ipc/src/desktopSystemContracts.ts` | 增 `visibility: SystemModVisibility`、`axes: SystemModAxisSummary[]`（`{axis, declared, effective}`，**无 entries**）；删 `activeAxes`/`absentAxes`/`unroutedAxes`/`contributionCount`；`reasons: string[]` → `diagnostics: { code, message }[]`。`description`/`publisher` **已在工作树**。**不加** `declaredPermissions` / `homepage` | 破坏（删字段+换类型），`Ipc.ts` 是直通无映射器 |
| `packages/ipc/src/desktopModSettingsContracts.ts` | `domain` 改可选无兜底；`ModSettingsDomains` 显式元组 6 值 + `satisfies readonly SettingsTabRouteId[]`；删 `DefaultModSettingsDomain` | 破坏（解析器行为变） |
| `packages/ipc/src/appSettingsWindowRoute.ts` | 新增 `RenderedSettingsTabIds`；`SettingsTabRouteRedirects` 加 `tools→agents`、`mods→extensions`；新增 `resolveSettingsTabExternalRoute`；`DebugOnlySettingsTabRouteIds` 置空 | 非破坏（旧签名保留） |
| `packages/ipc/src/desktopHookContracts.ts` | `VelarHookNavigatePageIds as const` 导出并加 `'mods'`；命令加 `modId?` | 非破坏 |
| `Platform/packages/kernel/src/contracts/abi/permissions.ts` | `KernelPermissionRequest` 加 `readonly callerModuleId?: string` | 非破坏 |
| `Platform/packages/kernel/src/runtime/host/KernelModuleHost.ts` | 透传 `callerModuleId` | 非破坏 |
| `Platform/packages/kernel/src/contracts/protocol/mods.ts` | **不改**（展示元数据是壳的关注点；`module` 节是 strictObject，多一字段整包拒载） | — |
| `Platform/packages/agent/src/mods/AgentModLoader.ts` | `AgentModActivationState` 三字段（**已在工作树**） | 非破坏 |
| `apps/desktop/src/main/storage/kernel/AgentModPackStore.ts` | `list()` 内算 `visibility` 写进记录 | 非破坏 |
| `apps/desktop/src/main/kernel/ModService.ts` | 视图扩 `visibility`/`axes`/`diagnostics`；分桶时**保真 code**（今天只取 message）；权限读取键改 modId | 破坏（视图形状） |
| `apps/desktop/src/main/kernel/AgentModRuntime.ts` | `unroutedAxes` 并入 `axes[].effective` | 非破坏 |
| `apps/desktop/src/main/kernel/ModPermissionBroker.ts` | 键取 `callerModuleId ?? moduleId`；`load()` 识别旧键格式则整体丢弃 + 落诊断 | **破坏（授权重置）** |
| `apps/desktop/src/main/kernel/{ModUiSettings,ModShellContributions}.ts` | 诊断改带粗粒度 code | 非破坏 |
| `apps/desktop/src/main/hooks/VelarHookCommandGateway.ts` | `validPages` 改从 IPC 常量派生（删第二份硬编码清单） | 非破坏 |
| `apps/desktop/src/main/hooks/DesktopHookControlPlaneHandlers.ts` | 导航入口先问 `resolveSettingsTabExternalRoute`；`resolved` 回报 `{page:'mods'}` | 非破坏 |
| `apps/desktop/src/main/pet/ProductManual.ts` | tab 正文措辞（系统→通用、权限条目指向修正） | 非破坏 |
| `apps/desktop/src/main/tools/collections/builtin/PetButler.tool.ts` | page 枚举加 `mods`（注意 `.catch('chat')` 会静默兜底） | 非破坏 |
| `Platform/packages/ui/src/product/layout/Settings.tsx` | `SettingsSection` 加 `level?: 1 \| 2`（零 className，不新增 form-closure 指纹）。`SettingsControlWidth` / `SettingsStatus` **已在工作树** | 非破坏 |
| `Platform/.../styles/{tokens,components/product.css,forms/select.css}` | 补 `--ui-font-size-heading-xs/body-lg`、`--ui-settings-measure`、`--ui-mods-rail-width`；`.velar-settings-row-control` 加 `max-width`；`.velar-select-trigger-content` 加 ellipsis | 非破坏 |
| 渲染层 | 新增 `pages/ModsPage.tsx` + `pageDefinitions/pageTypes`；`SidebarAccountMenu` 加条目；`ModsSettingsSection.tsx` **整删**；`InstalledExtensionsOverviewSection` + `useInstalledExtensionsOverview` **整删**；`SettingsEntityCard` 抽取；`settingsPageTabs` 删 `featureAccess`；`settingsRouteContract` 只改 6 条文案 | 破坏（tab 消失） |

**不改的三处**（相对上一版）：`SettingsContribution.source`（判决 2）、`SettingsContributionRenderContext` 不加 `openModsPage`（Mods 页链接走普通路由 hook）、`resolveSettingsTabRoute` 签名（S-C2）。

---

## 八、机械门

优先级：**能用类型咬合的绝不写 arch-guard**（门会腐，类型不会）。上一版的十道门砍到四道。

| # | 门 | 拦什么 | 手段 |
|---|---|---|---|
| 1 | 编译期三连 | ① `ModSettingsDomains satisfies readonly SettingsTabRouteId[]`（mod 不可能声明重定向 domain）② `RenderedSettingsTabIds as const satisfies readonly SettingsTabRouteId[]`（渲染集 ⊆ 路由集）③ `SettingsTabLabelKeys satisfies Record<SettingsTab, MessageKey>`（漏一个即红，11 条保留） | 类型 |
| 2 | `settings-control-slot`（强化） | ① renderer/Platform CSS 禁 `--settings-row-control-width` 字面量；② `product.css` 的 settings 段内，除 `.velar-settings-row[data-control=…] .velar-settings-row-control` 一层外，**禁止任何含 `[data-slot=` 的选择器再设 `width`/`max-width`**（上一版只禁后代选择器，挡不住直接子选择器补丁与 `:global([data-slot=`）；③ Desktop `styles/components/settings/**` 禁 `:global([data-slot='input'\|'textarea'\|'select-trigger']` | arch-guard `rendererStyles.ts` + Platform `scripts/ui/check/` |
| 3 | `settings-single-render-source` | Mods 页不得 import 任何 `sections/*SettingsSection`；`source !== null` 不得出现在决定形状的位置 | arch-guard 新检查（import 图 + AST） |
| 4 | 探针改造（非新建） | `settingsRegistryWiring.mjs`：改写组⑤「未知领域回落扩展区」断言为「未知领域不产出贡献 + 留诊断」；改写组②步骤名（今天叫「扩展聚合页由 builtin 总览占位」，总览删除后该名会说谎）。`agentModWiring.mjs`：加一条 `effective ≤ declared` 与轴计数一致性断言 | 构造级探针 |

**删除的三道**（S-B5）：门 6（`settings.extensionsInstalledCount` 单引用——该 key 今天就只有一处引用，且该 section 即将整删，守的是不存在的东西）；门 7（两索引等价——随 `owner` 一起消失）；门 9（tab 数组长度冻结——纯摩擦，该数组已有判决注释 + `satisfies` 咬合）。

门 2/3/4 属 **infra 簇**，**必须与 desktop 簇改动拆两笔提交**，否则 `velaros/workstream-ownership` 红。

---

## 九、落地分批

> 跨仓构建铁律：`@velaros-ai/ui` 在 Desktop 经 symlink 解析到 `dist/`，每笔 Platform 改动必须先 build 才在 Desktop 生效。顺序永远是：改 Platform → Platform `bun run check`（form-closure / color-literal / package-contracts / 图鉴四门）→ build → Desktop `rm -rf node_modules/.vite` → Desktop `bun run check` → 真机截图。
> **`packages/ipc` 同理**：其 exports 只指向 `./dist`，没有 src 条件。凡改 `packages/ipc/src/**`（批 3 与批 5 都改）**必须在跑 check 前重建 ipc**，否则构造级探针会拿陈旧 dist 核对新源码，红绿都不可信。

**批 1 · Platform 视觉基座收口（Platform 仓）** — 提交工作树里已改好的 `Settings.tsx` + `product.css`，补 `SettingsSection level`、两个字号梯级、`--ui-settings-measure`、控件槽 `max-width`、select ellipsis；重生成图鉴 `componentApi.generated.ts`（`SettingsStatus` 是新导出组件，`SettingsRow` 新增 `control`/`SettingsSection` 新增 `level`）。
验收：Platform check 全绿（**form-closure 不需动基线**，实测新增 props 不产生新指纹）；build 后 Desktop check 全绿；逐 tab + **图鉴 6 处示例**截图。

**批 2 · Desktop 控件档位标注（desktop 簇）** — 把 `control` 标到该标的行；`ModSettingsGroupSection` 强制 `md`。部分已在工作树。
验收：Base URL 不截断、附加提示词整宽 6 行、端口 148px。可独立回滚。

**批 3 · IPC 契约与主进程（Platform 一笔 + desktop 两笔）** — 3a：提交工作树里已完成的 description/publisher 贯通（Platform `AgentModLoader` 一笔 + Desktop 一笔）。3b：`visibility` + `axes[]` + `diagnostics{code,message}` + 诊断 code 保真。3c（**单独一笔，安全语义变更单独可回滚**）：`callerModuleId` + 权限账本键。
验收：`modOp list` 返回的六个内置 mod 每个都有真名真描述真作者；`Σ axes[].declared` 对 browser = 48、对 game = **11**（不是今天的 8）；`visibility` 对 game/remote-host 判 `user`。3b 分三跳：先加 optional 字段渲染层 fallback → 切显示 → 删旧字段。

**批 4 · Mods 页（desktop 簇）** — 新页 + 账户菜单 + `SettingsEntityCard` 抽取 + 四份重复 CSS 与五份 meta 拼串收敛 + i18n 双语。
验收：账户菜单可进；四类实体卡视觉一致；`navigate --page mods --mod velaros.browser` 可达并截图自证。

**批 5 · 设置页 IA 重组（desktop 簇）** — tab 6 格、hook 四处闭集、`resolveSettingsTabExternalRoute` 双侧接线、section 改名、tab 条重排、`ModsSettingsSection` 与 overview section 删除、工具目录默认常驻、tour 锚点 `settings-tab-plugins/skills` 重指 `extensions` 并改对应 tour 步（今天这两个锚点已死——`SettingsTabsFrame` 只给可见 tab 产出 `data-tour-id`，而这三格零贡献被滤掉，6 步高亮框已降级居中）、四处文档 + `ProductManual` 正文。
验收：冷启动 `/settings?tab=mods` 落 `/mods`；`--tab tools` 落 agents；`--tab skills/plugins/connectors` 落 extensions；6 tab 全有内容、无装配期 throw；桌宠「去设置 → 通用」话术与界面一致。

**批 6 · 机械门（infra 簇，单独提交）** — **必须排在批 5 之前**改探针⑤（否则批 5 一合并当场红在 infra 簇，而 infra 与 desktop 不能同笔提交），门 2/3 可在批 5 之后。
验收：故意退化一处（加回 `[data-slot=` 的 width 补丁）能被红。

**批 7 · 文档（共享白名单）** — `docs/mods-management.md`（新，挂索引）、`docs/kernel-contract.md` 并入判决 1/3/6（宪章要求新判决先并入再落地）、`docs/headless-driving.md`、`docs/ai-guide-control-plane.md`、`.claude/skills/velaros-control/SKILL.md`。**不写** `docs/mod-diagnostics.md`（推迟到有第三方作者，见 §10-7）。

---

## 十、明确不做的事

1. **不让 mod 建设置页 tab。** 理由改为诚实版：产品判断（导航一致性、200 mod 时顶栏噪音、VS Code 先例），不是技术不可能。列入 §11-1。
2. **不加 `declaredPermissions` 与「授权」按钮。** 交付即恒空（`AgentModPackStore` 给随包 mod 硬写 `permissions: []`，reader 不取 `module.permissions`），且无 grant IPC。恒空字段配恒不渲染的按钮，会让下一个读契约的人以为链路已通。
3. **不加 `homepage`。** 同上：manifest 今天没有这个字段。
4. **不把 App 资源插件与 CLI 连接器归并成 mod。** 插件产物是二进制/venv/浏览器运行时，而 mod pack 的 `loadBindings` 只读文本不执行代码，装不下；连接器则相反——我们根本没装任何东西，硬塞进 mod 生命周期等于给不存在的产物发明 enable/uninstall/回滚语义。统一的是展示骨架、计数口径与状态语言，不是安装器。
5. **不在 Mods 页之外再列一份 mod 清单。** 扩展 tab 顶部保留**一行**入口（`Mods · 已安装 N 个 →`），数字由唯一 selector 出。一行不是镜像，是入口。
6. **不给 mod 文案加 i18n 映射（v1）。** 要改协议层 + 解析器 + 探针三处，而今天真声明 `ui.settings` 的 mod 只有 remote-host 一个、4 个字段。v2 用宽容原语 `label: string | Record<AppLocale, string>` 一次性解决。
7. **不写 `docs/mod-diagnostics.md` 逐 code 一节（v1）。** 上游过半诊断今天没有 code（两个宽容解析器是手写中文句子），v1 只给两个粗粒度 code，逐条归档等有第三方作者时再做。
8. **不捡 `CollapsibleNav` 做 Mods 页左栏。** 形状逐字对口，但全仓零消费者（只有一行 re-export），是从未在真机跑过的代码；CSS 三处硬编码浅色（含 `#386ec8` 裸 hex），暗色必坏，修它要付 color-literal 基线代价。捡一个未验证的死组件不是复用，是把风险伪装成节省。
9. **不借权限页合并顺手统一 ToolPermission / OS 权限 / Ring 0 三套词汇。** 三套的授权者、落盘、生命周期完全不同，统一枚举会造出「在应用内撤销一个 OS 权限」这种做不到的操作。合的是页面不是枚举。
10. **不把内置模块的设置改写成 `ui.settings` DSL。** DSL 只有四型，装不下 model provider 卡、目录选择器、权限申请按钮；强行声明式化会逼 DSL 长成一门通用 UI 语言。DSL 的价值恰在它小到可以被搜索、被重置、被同步。

---

## 十一、需要用户拍板的裁决

**1 · mod 能不能建设置页 tab（诉求 3 后半段「也可以创建一页新的」）**
- **A（推荐）**：不能。mod 的「新一页」= Mods 页里它自己的详情页，结构就是「xxMod 下 xx分类 N 项」，能装的东西比设置页多（贡献/诊断/权限/生命周期）。代价：顶栏永远只有 6 格，mod 作者写文档时说「我的设置在 Mods 页 → 我的名字下」而不是「设置 → 我的 tab」。
- **B**：能。成本已核准：`SettingsTabRouteIds` 拆静态基集 + 运行期扩展集；`SettingsTabLabelKeys` 只覆盖基集，mod tab 走字面量 label（已有混排先例）；mod tab 自动进 `SettingsDomainsAllowedEmpty`（一行，否则停用即整应用白屏——`RenderErrorBoundary` 不覆盖 `useSettingsPageModel` 的 memo）。**主进程无需新增可见性通道**（它本来就持有 mod 的设置声明）。真实代价不是那 29 处，而是顶栏会随装了什么而变形。
- 理由：上一版把 A 说成「技术上不可能」是错的，我已改正。选 A 是产品判断，不是能力限制。

**2 · 内部模块的隐藏力度（诉求 6「不要对外进行展示」）**
- **A（推荐，已写进本稿）**：`internal` 的 mod 在非 debug 档**完全不渲染**，左栏连「系统内部模块 (4)」这一行都不出现。排障靠 headless 全量 + 复制诊断报告 + debug 开关三条通道。
- **B**：常驻折叠一行、点一下展开（上一版做法）。好处是非开发者排障时不用先找 debug 开关；坏处是用户看得见 `velaros.system` / `velaros.browser` 的存在，与你原话相左。
- 理由：你说的是「不要展示」，A 才是字面兑现；B 是「展示了但收起来」。

**3 · mod 设置项的默认落点（诉求 4「尽量按 MOd 组织」的力度）**
- **A（推荐，已写进本稿）**：默认只在 Mods 页该 mod 名下；mod 显式声明 `domain` 才**额外**在功能 tab 出现一份。
- **B**：默认进功能 tab（上一版做法），Mods 页只展示身份与贡献。好处是用户按「我要改记忆相关设置」这个心智找得到；坏处是一个 mod 的设置被打散到几个 tab，与你「集中到一起」相左。
- 理由：A 直接兑现你的原话，且保留了「登记进已有分区」这条能力作为 opt-in；两个诉求都不牺牲。

**4 · 权限账本 key 切换会清空既有授权**
- **A（推荐）**：v1 就切。不切则 Mods 页与权限 tab 的扩展授权区**恒为空表**（broker 按 provider 记账、UI 按 pack id 读），且「批准不跨 mod 泛化」这条不变量在装配上不成立（mod A 授权后 mod B 静默复用）。代价：升级后所有 mod 授权归零，下次能力调用时弹一次原生模态重授。今天实际在用的权限位只有 `agent:execute` 与 `browser:control` 两个。
- **B**：推迟。代价是本批交付一个假的权限区，且窗口越晚越贵（有付费插件后重置授权是事故级）。
- 理由：现在是迁移成本最低的窗口；不写迁移器是因为旧键是 provider 粒度、无法反推是哪个 mod 授的，猜测式迁移会**放大**授权面。

**5 · 工具目录并入「智能体」tab 后的默认展示范围**
- **A（推荐，已写进本稿）**：默认只渲染常驻集（44 项），「全部 122」这个分段选项由 `debugFeaturesEnabled` 门控。
- **B**：全量 122 条直接对普通用户开放。好处是不用做门控、工具页保持今天的形态（它是全设置页做得最好的一块）；坏处是普通用户会看到 `ns:tool` 形态的裸工具名与内部工具分类，与诉求 6 同源冲突。
- 理由：`ToolCatalogPanel` 已有该分段控件，A 改的只是默认值与选项可见性，成本一处；而合并本身**并不能**替代这笔内容整改——上一版把两者混为一谈是错的。
---

## 十二、官方插件 / 社区 Mod 边界判决（2026-08-07 追加，用户拍板）

**乱的根因**：「插件」「Mod」按两条轴各划了一半界——按出身（官方/社区）时 game/remote-host 是官方却住 Mods；按机制（产物运行时/声明注册）时技能与 CLI 连接器又各是一套。两条轴都解释不了全部现状。

**判决：唯一分界 = 会不会执行代码。**

- **插件（官方插件）** = 会执行代码的扩展：运行时二进制（venv/whisper.cpp/浏览器运行时）、模型 provider 注入、原生 UI（T3）、工具实现绑定。代码执行 = 供应链风险 ⇒ **只有官方能发**，只从官方源一键安装；付费能力落这里（免费本体+付费插件商业模型）。
- **Mod（社区/用户）** = 纯声明扩展：技能 / 提示词段 / 设置分区(T1) / 沙箱 UI(T2) / 空间 / 既有能力的工具编排。不能执行代码 ⇒ 安全上限低 ⇒ 对社区与用户开放（marketplace-signed / local-dev 两档照旧）。
- **内置基础设施**（velaros.system/project/browser/development 等 internal 档）两边都不是，恒不展示（§判决 6 已落地）。

这条线与既有安全架构**完全重合**：磁盘 mod 结构上带不了代码（`loadBindings` 只读文本，工具实现绑定只有随包档可得）、T3 原生档只认 `bundled-official`。因此**不改安全模型，只改归类与展示**。

**实施批次**（接看板 #8）：
1. 展示层：扩展页改名「官方插件」；`velaros.game` / `velaros.remote-host` 的启停从 Mods 页迁入（先迁后滤，防止再次失去唯一启停入口）；Mods 页只列非 bundled pack。
2. 术语：本判据（一句话：会不会执行代码）并入 kernel-contract 或 mod-architecture-blueprint；i18n 与注释统一。
3. 机械化：`AgentModLoader` 轴准入按 trust 分档（`PayloadRequiredAxes` 雏形已在）；高危 Ring 0 权限位的插件专属档表待定。
4. 终局（可选）：插件并入 mod manifest 家族，「代码轴」= 官方专属轴——单一注册机制、双档能力（接 modular AIOS 方向），当前不做。

**刻意不做**：不强行合并两套装载机制（产物下载运行时 vs 两级声明注册是真不同的东西，合并是为对称而对称）；CLI 连接器维持现状（本机既有工具的探测接入，不属两者）。

---

## 十三、技能与自定义 Agent 并入 mod 规范（2026-08-07 追加，用户拍板）

**判决**：技能与自定义子 Agent **不再是独立的扩展类别**——它们是 mod 的两根既有贡献轴（`skills` / `subAgentTypes`）。开发与分发统一按 mod 规范：`velaros.mod.json` + 按轴放 markdown 的纯数据 pack（`ModPackTextAssets` 通道，「装技能 ≠ 装代码」，与 §12 的声明式边界一致）。

**随之退役**：
- 设置页 **Agents tab** 与扩展页的**技能分区**（独立面板不再存在；管理入口 = Mods 页的社区/用户 pack，官方技能/子 Agent 包若有则走官方插件侧）。
- 技能市场 / 子 Agent 市场的**独立安装通道**——`ModMarketStaging` 本来就把裸 md 产物合成 pack 落轴，机制已在，只是收口。

**实施坑（接手必读）**：
1. `agents` 路由 id 不能删（深链/tour/手册），加进 `SettingsTabRouteRedirects`（→ extensions；`SettingsDomainsAllowedEmpty` 由重定向表派生，零贡献才不炸）。`skills` 已在重定向表。
2. `ModSettingsDomains`（mod 设置可落领域闭集）里的 `'skills'`/`'agents'` 要摘掉——tab 消失后声明这两个 domain 的分区会落进不可见领域；解析器回落 extensions 已有诊断通道。
3. 本地文件档（`storage/skills/*.md`、agents 目录 md）**保留为 local-dev 便利来源**（斜杠命令与手放文件的易用性），但注册面单源在 mod 轴——`ModSkillProvider`/`ModSubAgentTypeProvider` 已经在同一注册面合并且对重名有诊断，文件档只是又一个来源，不是第二套机制。
4. 待处置清单：`CustomAgentSettingsPanel` / `SkillSettingsPanel` / `useCustomAgentSettings` / `useSkillMarketplaceSettings` 及其 CSS、`builtin.agents` / `builtin.skills` 两条注册、tour 锚点 `skill-settings-options`、i18n。
5. **必须等 #8 批①（在飞）落地后再动**——同一批文件（builtinSettingsContributions / i18n / 扩展页），并行必踩踏。

> **§12 修订（2026-08-07 当日，用户裁决）**：官方可选能力包（velaros.game / velaros.remote-host）的启停入口**搬回 Mods 页**，「官方插件」页的「官方可选能力」分区已删。理由：它们走的就是 mod 装载链（贡献轴 / partial 激活 / 注册表），按机制归类应随 mod——§12 的分界是「会不会执行代码」，不是「官方还是社区」；把它们摆进插件页等于让出身压过机制，与本节自己的判据矛盾。Mods 页现状 = 社区/用户 pack + 官方可选 mod（不出卸载按钮，只能停用），internal 基础设施仍恒不显示。卸载一律保留数据（clearData 恒 false），「卸载并清除数据」已从界面移除。

---

## 十四、单一 mod 家族与账号分层市场（2026-08-07 追加，用户拍板）

**商业模型改版（权威口径）**：软件完全免费；当前唯一收费 = 远程 Velar 服务（暂只对官方成员开放）；付费官方插件是后续可能项，不是现在的门。

**判决**：
1. AirJelly Injector 与网页 Agent 桥改为 **mod**；后端建 **mod 市场**（工件 + 签名 + entitlement），Desktop 从市场下载。
2. 展示层**不再做官方/社区分类**；可用性只按**账号 entitlement** 区分。签名态照旧展示——那是安全事实（§12 的信任梯），不是品牌标签。
3. CloakBrowser 并入浏览器工作区 mod（打包版已内置 playwright-core 运行时，插件目录条目收口）；浏览器工作区 mod 与 game **机制并列**（可见、可启停）。
4. 本节 = **§12 批④提前**：mod 家族开「代码轴」，仅官方签名 + 账号授权可解锁。Mods 页「不执行代码」文案随之改为「社区 mod 不执行代码；带代码的 mod 需官方签名与账号授权」——界面不许说谎。

**两条实现修正（会话中已向用户说明）**：
- 「并列」不含默认态：browser 默认必须开。判决 6 的可见性**派生**规则（system && defaultEnabled → internal）改为壳持有的**显式 optional 位**（mod 仍不能自报），否则 browser 要么被藏要么默认关。
- 代码轴落地前，两个带码扩展留在原插件通道；**不许先改归类后补安全门**。

**批次**：
- **批A（Desktop，可先动）**：CloakBrowser 出插件目录、运行时可用性判定改挂 velaros.browser mod；可见性 optional 位；browser 进 Mods 页（默认开、可停、无卸载）。
- **批B（跨仓，重）**：mod manifest 代码轴（官方签名门 + 账号解锁复用 AirJelly 既有在线授权链），两扩展迁 mod 通道，含已装状态迁移器。
- **批C（后端/官网，协调 Platform-API 线）**：mod 市场服务；免费化——pluginMarketplace 计划门退役，改条目级账号 entitlement；官网文案。
- **批D（收口）**：徽章只剩「账号要求」+「签名态」两类；§12 文案与本节对齐。

依赖：A 独立；B 依赖代码轴设计定稿；C 的市场服务先行则 B 直接对接，否则 B 先走现有工件通道；D 最后。

> **批A 收口修订（2026-08-07 实施时核实后改判）**：CloakBrowser **不出插件目录**，真内置**延后到 0.2 打包批**。
> 实施前核实发现「打包版已内置」这个前提不成立，三重证据：① `electron-builder.yml` 的 `files:` 显式排除
> `out/resources/**` 且**故意不配 `extraResources`**（注释原话「资源插件和 Desktop 主体完全分离…都不进入应用包」）；
> ② `packageDistributionBundle.mjs` 把 `cloakbrowser` 列进 `SIDELOAD_PLUGINS`，走侧载/下载装进 userData；
> ③ 本机启动日志实证 `CloakBrowser 未安装(specifier 解析 miss) MODULE_NOT_FOUND`。
> **目录条目 = 唯一安装入口**：此刻摘掉它，用户就再没有任何装 CloakBrowser 的路径；而 `velaros.browser` 的激活态
> 只证明 mod 开着、**不证明运行时在盘上**，改挂过去会让后台浏览器代理被判「可用」却起不来，反而绕过
> `fallbackCapability: foreground-webview-browser` 那条兜底。等真内置进包（打包批）之后再摘条目、再改判定，
> 顺序不能倒——正是本节自己写的「不许先改归类后补安全门」。
> 批A 其余三项（可见性 optional 位 / browser 进 Mods 页默认开可停无卸载 / 浏览器空间 `runtimeGate` 门控）已落地。

> **批A 收口完成（2026-08-07 当日，用户拍板「直接内置使用」）**：上面那条「延后到 0.2 打包批」的
> 前提已解除——CloakBrowser 运行时现由 `electron-builder` 的 `extraResources` 真内置进
> `Contents/Resources/cloakbrowser/`（细节与代价见 [packaging.md](packaging.md) 的「CloakBrowser 内置」）。
> 顺序按本节要求执行：**先把运行时打进包，再摘插件目录条目**。因此本批同时做了：
> ① `cloakbrowser` 出 `BundledAppResourcePluginId` 闭集与插件目录（descriptor / 文案 / 安装目录 / 工具可见性全摘）；
> ② 「装了没」的可用性判定不再由插件安装态回答——运行时随包恒在，可用性挂 `velaros.browser` mod 的
> 激活态，而那道门**早已在空间层就位**（`DesktopCapabilityScopeDescriptors` 的
> `runtimeGate: { kind: 'agent-mod', modId: BrowserModId }`），不需要第二道；
> ③ `fallbackCapability: foreground-webview-browser` 那条兜底链**结构上原样保留**：浏览器默认页面
> driver 本来就是前台 WebView，CloakBrowser 只是后台代理这一路的加分项，删掉插件 descriptor 只删掉了
> 一份没有消费方的状态播报，没有动降级路径本身。

> **§14 口径刷新（2026-08-07 当日，用户原话）**：桌面版完全免费使用；「一些特殊的东西**可能未来**会付费下载」（未来项，不承诺）；付费物 = **API（远程 Velar 服务）**，但 **API 暂时不对外开放，对外开放还要好长时间**——对外呈现应是「暂未开放」，不是「申请制付费服务」。官网与继任章程按此口径。

---

## 十五、Ring 0 权限位分档（2026-08-07 追加，用户拍板；§12 批③落地）

**要解决的问题**：分档前所有权限位共用一条判定路径——默认 deny → 弹原生模态 → 用户点同意 → 记住。
对 `fs:read` 这是对的；对 `process:exec` 就等于把「要不要让一个社区 mod 在你机器上起进程」这种
供应链问题原样丢给用户，靠一句对话框文案兜底。§12 已判过分界（**会不会执行代码**），本节把那条
判决落到权限位粒度。

### 15.1 分档表

| 档 | 权限位 | 判定 |
| --- | --- | --- |
| **社区可申请** | `fs:read`、`browser:control` | 现状机制不动：默认 deny + 用户当场授权 + 可撤销 |
| **官方专属** | `process:exec`、`fs:write`、`agent:execute` | 调用方信任级非 `bundled-official` → **直接 denied，不弹授权框** |
| **表外未知位** | 其余一切（含现役的 `process:exec:unsafe`） | 按官方专属处理（fail-closed） |

**为什么官方专属位不弹框**：弹框本身就是一句「你可以点同意」。这一档不存在同意这条路，
弹了只会训练用户对权限框继续无脑点确认，还顺带把「这位到底能不能给」的判断责任转嫁出去。
拒绝文案固定为「此权限位仅官方扩展可用」，把档位说破，不伪装成用户自己拒的。

**为什么白名单而不是黑名单**：执法判据是「**不在**社区白名单里」。写成黑名单的话，将来任何新增
权限位都会静默掉进社区档，而没人会记得回来补表——`process:exec:unsafe` 就是现成的例子，
它从没被判决点过名，靠这条从严规则才落在正确的一侧。放开一位必须显式改表，是有意的摩擦。

### 15.2 执法点

单一常量表与判据函数：`apps/desktop/src/main/kernel/ModPermissionBroker.ts`
（`CommunityRequestablePermissions` / `OfficialOnlyPermissions` / `isOfficialOnlyPermission`）。
执法在 `DesktopModPermissionBroker.request` 内，位置有两处讲究：

1. **在 prompt 之前** —— 判决的字面要求；
2. **在查已落盘授权之前** —— 分档上线前社区 mod 可能已攥着一张 `fs:write` 的旧批准。放在
   `isGranted` 之后的话新规则对存量恰好失效；放在前面等于让那些旧账本条目当场变成死条目
   （撤销入口仍在，用户可自行清掉）。

**信任级从哪来**：`ports.resolveTrust(modId)` → `DesktopModService.resolveShellCapabilityOrigin`
的激活态报告。**不读 `request.details.trust`**——`details` 属于 `KernelModulePermissionRequest`，
是调用方自己填的字段（能力调用可经 `permissionContext.details` 原样透传），拿它判档等于让社区
mod 自称 `bundled-official`。宿主持有、模块无法命名的只有 `callerModuleId`（ABI 刻意把它排除在
模块侧请求类型之外），所以这里拿**身份**去回查信任级，而不是收信任级。查不到回 `null`，按非官方处理。

装配上 broker 必须早于 `new Kernel(...)` 就位，而 `modService` 依赖 Kernel，直连会成环；
`Composition` 因此传一个延迟解引用的闭包（`modServiceRef`），装配窗口内的判定回 `null` 仍 fail-closed。

### 15.3 机械门

`scripts/checks/shellSlotBrokerWiring.mjs` 第 ⑧ 组（8 个断言点）：分档表自洽、官方专属位 ×
三种社区信任级恒 denied 且 **prompt 端口零调用**、表外未知位从严、存量旧授权救不了社区档、
官方档仍须过授权面（分档没架空默认 deny）、社区档机制不变、broker 不读 `details` 取信任级且
执法排在查账本之前、装配层信任级单一来源。
