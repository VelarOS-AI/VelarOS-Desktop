# VelarOS 代码写法标准

> **性质**：判决书 + 可执行清单双层。上层给**判据**（为什么这么写、否决了什么），下层给**可核对
> 的条目**（现行/新立、有门/无门、error/warning）。它不是新规则的发明地，是把散落在 CLAUDE.md、
> kernel-contract §12/§15、rules.md、js-ts-code-style.md、service-rules.md、renderer-rules.md、
> agent-execution-hardening.md、mod-architecture-blueprint §10.10–10.12 与近百条 commit 判决里的
> **既有 house rules 编成一部**，并把「哪些还没有门」明码标出来（附录 A）。
>
> **建立缘由**：终局质量清理战役（Q 系列）要按同一把尺深读扫码。没有这把尺，每一批的"该不该改"
> 都会退化成个人口味。
>
> **本文不重复的三块**（各有权威 owner，改动去那里）：CSS 与布局 →
> [frontend/css-standard.md](./frontend/css-standard.md)；工具参数宽容八铁律 →
> [agent-execution-hardening.md](./agent-execution-hardening.md) §1；组件形态封闭（variant 闭集 /
> 不开 className 逃生口）→ [kernel-contract.md](./kernel-contract.md) §12.9。

---

## 0. 总纲

### 0.1 三条不可协商

任何条款与这三条冲突时，条款让路。

1. **架构检查立得住** —— 规则要么有机械门，要么写成**判据可复核**的形状（有反例、有边界）。
   靠人格权威维持的规则会随实例更替腐坏；新违规必须由机器拦，人只负责判难题。
   _推论_：写规则的同时要回答"这条怎么机械化"（附录 A 是这个问题的活账本）。
2. **人与 AI 协作可读** —— 同一类逻辑只允许一种写法。代码要像**一个人写的**，不是十七个模型
   实例各写一版。禁防御性堆砌（为绕开类型报错加的分支）、禁散落的一次性 helper。
   _判据_：一段代码换个实例来读，能不能在不问人的情况下判断"该往哪加"。
3. **失败方向安全** —— 缺省 deny、缺席回落官方件、坏输入降级成占位而不是整体消失、任何降级
   都要留痕。**最坏失败模式决定设计**，不是最常见路径。

### 0.2 适用面

| 面                          | 范围                                                                                                                                     | 差异                                                                                                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **VelarOS-Desktop**（本仓） | `apps/desktop/src/**`（main / preload / renderer / shared）+ 本仓 `packages/**`（`ipc`、`arch-guard-velaros`）+ `scripts/**`、`tools/**` | 有 renderer 层附加规则；**不设单测层**                                                                                                                                                                 |
| **VelarOS-Platform**        | 单版本火车 monorepo：kernel / agent / core / model / capabilities / memory / ui / html-artifacts                                         | 各域自持域门（`check:<domain>-arch` / `-schemas`，**全量矩阵见 Platform `docs/gate-coverage-matrix.md`**）+ 与本仓同源的 `code-style/*` 写法门（`check:code-style`）；**保留 maintained 测试与 probe** |
| 三宿主                      | Desktop（Electron）/ Workbench（sibling 仓）/ `velaros serve`（headless）                                                                | 宿主专属能力一律 app 侧 `extends`，不往包接口加必选成员（会 break `LocalSystemKernel`）                                                                                                                |

两仓共用同一套 eslint 本地风格插件（`velaros-style/explicit-public-methods`、
`velaros-style/no-braced-return-guard`），本文条款默认两仓同效；**只在一仓成立的条款逐条标注**。

> **仓拓扑现况（写路径前必读）**：`@velaros-ai/*` 的唯一权威源是 **`../VelarOS-Platform`**
> （`scripts/dev/link-local-packages.mjs` 里写死 `canonicalRepoName = 'VelarOS-Platform'`）。
> 旧的 `../VelarOS-Kernel` / `-Capabilities` / `-Memory` / `-Model` / `-UI` / `-Agent` / `-Core`
> **已不在磁盘上**（2026-07-29 并入 Platform 并 bundle 归档）。并仓同时**合包改名**——包名对照表
> 见 [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。**docs/ 与 `workstreams.json`
> 的死路径已于 QD 文档总清理（2026-07-30）清零**；`scripts/package-scripts/registry.mjs` 的注释与
> `probe:memory` 描述仍留旧仓名（脚本簇欠账，见附录 B.3）。
> 代码侧禁引 sibling 源码（`门：check:sibling-sources`）。

### 0.3 优先级（冲突怎么办）

- **判决冲突（该不该这么设计）→ 以 [kernel-contract.md](./kernel-contract.md) 为准**（§12 九条法、
  §15 五原则五层）。契约没覆盖的新判决，先并入契约再落地。
- **事实冲突（现在到底是怎么写的）→ 以机械门与代码实况为准**，文档随后修正。文档写着"全局
  `optionalWhen`"而代码已改成具名 import，是文档欠修，不是代码违规（见附录 B 漂移表）。
- **本文 vs 分层细则** → 本文是总纲，细则是展开；细则更具体时按细则执行，细则与本文矛盾时按
  附录 B 的裁定。

### 0.4 怎么读这份文档

每条规则的形状固定：

> **规则**（一句话）
> **判据**：为什么。**反例**：写成什么样算违规。
> `[现行|新立]` `[门：规则 ID/severity | 无门]`

- `现行` = 仓内已生效（有门、或已成文、或代码实况已一致）。
- `新立` = 本文首次成文，目标态；若与存量不一致，同条给出**现状差距**。
- 门的 severity 直接映射语气：**error 门 = 必须**；**warning 门 = 应当**（存量冻结在
  `.arch-guard/baseline.json`，只降不升）；**无门 = 靠评审**（附录 A 给落点建议）。

---

## 1. TypeScript 层：类型即契约

### 1.1 类型是执法媒介，不是装饰

本仓无单测层，**TS 是唯一静态防线**（端口非空、协议快照、多实例并行咬合全靠它）。所以：
类型不许被 cast 压平，也不许被类型体操架空。

> **规则**：写不出朴素类型 = 设计有问题，改设计，不加类型技巧。
> **判据**：契约§12.4「类型朴素」。类型体操让编译器满意但让下一个读者失去判断力，等于把防线
> 换成装饰。**反例**：三层条件类型推一个字段；为绕开报错造 `DeepPartial<Omit<...>>` 链。
> `现行` `无门（靠评审）`

- 所有函数写返回类型（`现行`，rules.md）。推断能兜住的**局部变量**不写注解。
- 类方法显式写 `public`（`现行`，`velaros-style/explicit-public-methods` / error，两仓同款）。

### 1.2 `any`：限，不是禁

**现状差距（必须知道）**：`@typescript-eslint/no-explicit-any` 在两仓都是 `'off'`；本仓
`apps/desktop/src` + `packages` 现存约 **150 处** `any`（`: any` 105 / `<any>` 22 / `any[]` 14 /
`as any` 9，分布 69 个文件）。所以本文**不写"禁 any"**——那会是一条第一天就被违反的条款。

> **规则**：`any` 只用于**动态运行时边界**，范围最小、贴近来源、当场收窄。
> **判据**：白名单场景 = 第三方事件回调、工具注册表、AST/patch 元数据、`.d.ts` 环境声明、测试
> 夹具。这些位置的"真实类型"由外部决定，硬编一个假类型比 `any` 更坏（假类型会骗下游）。
> **反例**：函数签名收 `any` 再在函数体内当业务对象用（把边界推给调用方）；`Record<string, any>`
> 当通用载荷在层间传递。
> `现行` `无门` → 附录 A A-1（建议棘轮）

### 1.3 双 cast 全仓禁绝（硬规则，已实锤为零）

> **规则**：`as unknown as` 一处都不许有。
> **判据**：`as` 不是判定堆的药方，是骗编译器；双 cast 是"擦掉类型再捏一个"，把类型系统的
> 保护完全关掉且不留痕。真需要承接动态值 → 小范围 `any` 贴近来源，或 zod / ForgivingSchema 解析。
> **反例**：`payload as unknown as Record<string, unknown>`（信任区内 erase-then-reshape）；
> `x as unknown as ProviderScriptDefinition`（该走 zod）。
> `现行` `门：velaros/code-style/forbid-double-cast-bridge / error，baseline 零豁免`

**核实结论**：产品代码内真实出现 **0 次**（仅规则自身的文档字符串命中 grep）。这条可以当铁律写。

### 1.4 单 `as` 白名单

> **规则**：bare `as` 只在四类位置合法：① 解析后桥接（zod/ForgivingSchema 出口）；②
> 无泛型的原生驱动返回（`better-sqlite3` 的 `.get()/.all() as Row[]`）；③ 闭集字面量收窄
> （配 `satisfies` 用）；④ 测试/探针夹具。其余一律先补类型、schema 或 context 返回类型。
> **判据**：契约§12.5。`as` 不产生检查，只关闭检查；关闭得越远离数据来源，越难在出事时定位。
> **反例**：用 `as` 压掉业务模型缺口（缺的是类型定义，不是断言）。
> `现行`（成文于 §12.5，存量 bare `as` 见 debt-census §1） `无门` → 附录 A A-2

### 1.5 缺席值：按代码位分档，边界只归一一次

这是仓内**唯一有真实分层差异**的规则，必须按位读，不能一句"只用 null"或"只用 undefined"了事。

**原语现况（核实过，与部分旧文档表述不符）**：

- **纯类型别名是 ambient 全局，不需要 import**：`types/velaros-globals.d.ts` 声明
  `Nullable<T> = T | null`、`LooseOptional<T> = T | Nullish`、`Nullish`、`PlainObject`。三处
  三斜杠引用 + 三份 tsconfig `include` 把它铺到 main / renderer / packages（实测 `LooseOptional`
  全仓零 import 语句）。
- **运行时原语一律具名 import**：`AppError`（`@velaros-ai/core/error`）、`Log`、`isPresent` 系语义
  guard、`toNullable` / `toOptional` / `optionalWhen` / `mapDefined`（`@velaros-ai/core`）。
  `core/extensions` 全局原型污染入口**在本仓已拔**（契约§11 处决清单「两颗库化毒丸」之一），
  `apps/desktop/src/shared/extensions.ts` 已不存在，Desktop 侧零消费者。
- **禁 `globalThis.Log` / `globalThis.isString` 这类写法**（`forbid-global-this-velaros-globals`）。

| 位置                                       | 缺席怎么表达                             | 类型怎么写               |
| ------------------------------------------ | ---------------------------------------- | ------------------------ |
| **省略位**（可选参数、可选属性、"未提供"） | 语言原生 `undefined` + `?`               | `field?: T`              |
| **值位**（作为值传递/存储/跨层携带）       | `null`                                   | `Nullable<T>`            |
| **对外契约上"既可省略又可能收到显式缺席"** | 二者都收                                 | `LooseOptional<T>`       |
| **renderer 内部缺省态**                    | 优先 `undefined`，不在同一条前端接口混用 | `?` / `LooseOptional<T>` |

> **规则**：`?? undefined` 与内联 `x === null ? undefined : x` 全仓禁绝；null↔undefined 归一
> **只在边界发生一次**（`toNullable` / `toOptional` 是唯一合法转换点）。
> **判据**：契约§12.6。出现来回转换链 = 相邻两层约定不一致的信号——**修约定，不加转换**。
> 每加一个转换器就多一个"哪一侧是真相"的问题。
> **反例**：`toNullable(x) ?? undefined`（往返）；组件里为拼一个 prop 写 `cond ? v : undefined`。
> `现行` `门：velaros/code-style/forbid-undefined-coalescing / error（零豁免，实测 0 违规）`

**缺席值是全仓门最密的一族（八条，写代码前先知道它们存在）**：`forbid-undefined-coalescing`、
`forbid-explicit-undefined-union`、`forbid-nullish-churn`（`isPresent(x) ? x : null` → `toNullable(x)`）、
`prefer-optional-when-over-conditional-undefined`（`cond ? v : undefined` → `optionalWhen`）、
`prefer-is-present-loose-nullish`（`x != null` → `isPresent(x)`）、`prefer-loose-optional`、
`forbid-single-property-conditional-spread`（`...(cond ? { f } : {})` → `f: optionalWhen(...)`）、
`prefer-double-bang-over-nullish-false`（`expr ?? false` → `!!expr`）。**写法只有一种，别自创第九种。**

> **规则**：声明位不手写 `| undefined`。
> `现行` `门：velaros/code-style/forbid-explicit-undefined-union / error`
> **门的实际口径（写规则前必读）**：该检查**只覆盖非可选的 prop/参数声明位**，不管返回类型、
> 类型别名、嵌套泛型和局部变量。全仓 `.arch-guard/baseline.json` 当前**只有这 9 条冻结违规**。
> 所以"430 处 `| undefined`"不是违规数——别把 raw grep 当基线，否则会写出与门矛盾的条款。

### 1.6 守卫单源，禁内联判定堆

> **规则**：`isFoo` / `parseFoo` 与 `Foo` 类型**同居一份**；边界之内信任类型系统，禁散落的
> `typeof` / `in` / `instanceof` 复制块。
> **判据**：契约§12.5。判定堆的每一份复制都是一次未来的漂移点（debt-census 实测：`.status`
> 判定散 305 处、`.role` 102 处仅 6 个字面量）。判定集中在一处，改语义才只有一个改点。
> **反例**：在渲染组件里写 `typeof v === 'string' && v.trim().length > 0` 而全局已有
> `isNonBlankString`。
> `现行` `门：velaros/code-style/forbid-raw-runtime-type-guards / error`
> **合法例外**：`core/typeGuards.ts`、`utils/optionalWhen.ts` 这类**守卫本家**——原始判定的
> 正解归属地，不是债。

### 1.7 闭集优先：联合 + `satisfies`，不是 `string`

> **规则**：可枚举的东西写**字面量联合**；把它铺成表时用 `satisfies` 咬合，**漏一个即红**。
> 需要向前兼容的对外轴才放开成 `string` + `satisfies` 保内置映射完整。
> **判据**：闭集才能被静态审计、被序列化、被穷举检查。这是本仓反复用的同一招：`when` 闭集五键
> （而非谓词函数——谓词=任意代码，进不了 manifest）、T1 文本位根位闭集六条、意图集封闭四条、
> `AppResourcePluginId` 由闭集 7 放开成 `string` 时用 `satisfies` 兜住 bundled 映射。
> **反例**：用 `Record<string, Handler>` 当分派表却没有任何机制保证"新增枚举值一定接线"（新增
> 空间那次真机 bug 就是这么漏的：改名时值降级成 `[]`，无人喊红）。
> **实况**：`satisfies` 103 / `as const` 208 —— 已是活实践但比例约 1:2，所以本文写作
> **"闭集处必须咬合"**，不写"所有常量都要 satisfies"。
> `现行`（多处判决） `部分有门：velaros/no-enum-dispatch-regression（棘轮：WorkspaceSpaceKind 硬分派
的文件集合只准缩小）` → 附录 A A-3（把该棘轮的形状推广到其他闭集）

> **规则**：穷举分派用**物理穷举**替代"忘了就静默跳过"。
> **判据**：设置页 mod 化那批的先例——`SettingsTabRenderers` 穷举 map 物理删除，改成唯一注册
> 出口 + `id` 重复 / 未知领域 **fail-fast**。静默跳过让"忘了接线"看起来像"这个轴不存在"。
> `现行`

### 1.8 边界解析一次，之内信任

> **规则**：外部输入（IPC 入参、磁盘、env、模型输出、第三方返回）只在**边界解析一次**
> （zod / ForgivingSchema / 共享守卫），解析后不再重复校验。
> **判据**：契约§12.5。重复校验制造"到底哪一层负责"的模糊，且两层校验必然逐渐不一致。
> **反例**：service 里已 zod 解析过，tool 里再 `typeof x.id === 'string'` 兜一遍。
> `现行` `无门`

- `unknown` 只适合"入口校验前"，校验后必须收窄；不要把 `unknown` 推给调用方（`现行`）。
- 内部链路已保证存在的值用局部 `!` 表达不变量（**`no-non-null-assertion` 两仓都是 `off`，`!`
  是被认可的写法**）；缺失说明链路损坏，应 fail-fast，不要写一串 `if (!x) return` 把 bug 藏成
  静默空转（`现行`，js-ts-code-style）。
- 跨函数/跨异步/需要携带上下文的不变量用 `assertPresent` / `required` / `assertInvariant`，
  让失败点带明确信息（`现行`）。

### 1.9 导出面最小化

> **规则**：目录出口（`index.ts`）是**唯一对外面**；页面和同层模块从出口导入，不直接引深层文件。
> 包对外只保留少数门面分区，内部原子是实现细节（不进公开文档、不背 semver、外部禁直依）。
> **判据**：契约§12.3「门面收口」。导出面 = 冻结面；导出得越多，能改的越少。debt-census 记录
> 979 个死导出候选——每一个都是"看起来可以用"的假公开面。
> **反例**：为了一次复用把内部 helper 加进 barrel，从此没人敢删。
> `现行` `门：架构边界系检查（导入边界 / canonical import）`
> **附带纪律**：`export type { X } from '...'` **不把名字带进本地作用域**；本文件还要用就 import
> 和 export 分开写（真踩过的坑）。
> **附带纪律（出口是挣来的，不是摊派的）**：本条说"出口是唯一对外面"，指的是**已有出口时**
> 消费者走出口、不引深层文件；不等于每个目录都得先摆一个 `index.ts`。无人消费的出口是最坏的
> 一种假公开面——它让 `index.ts` 成为死文件唯一的"消费者"，静态可达性分析于是判它们活着。
> 实证：清扫删掉 10 个零消费桶后，**立刻暴露出 9 个此前被桶撑着的二层死文件**。所以出口按
> 「确实存在跨目录消费者」创建，零消费的出口连同它撑活的东西一起删。

### 1.10 收窄谓词与泛型克制

> **规则**：收窄写成**类型谓词**（`function isFoo(x: unknown): x is Foo`）放在 `Foo` 旁边，
> 让收窄结果能被编译器带下去；不要写"返回 boolean 然后调用方自己 `as`"。
> **判据**：谓词把"判定"与"收窄"绑成一件事，`as` 会让两者脱钩——判定改了，`as` 不会跟着报错。
> 这也是 §1.6 守卫单源在函数签名上的形态。
> **反例**：`if (checkFoo(x)) { const foo = x as Foo }`。
> `新立（成文）`（判定单源本身是 `现行`，有 `forbid-raw-runtime-type-guards` 门） `无门`

> **规则**：泛型只在**调用方真的需要携带类型**时出现；能用具体类型或联合表达的不上泛型，
> 泛型参数不超过两个，禁条件类型链与递归类型做业务表达。
> **判据**：契约§12.4 类型朴素。泛型的成本全落在读者与报错信息上——一个三参数泛型的类型错误
> 是没人愿意读的。**判据一问**：删掉这个泛型，改成具体类型，会丢什么信息？答不出就删。
> **反例**：`function wrap<T, K extends keyof T, R = T[K]>(...)` 只被一处调用且实参恒定。
> `现行`（§12.4 已成文） `无门（靠评审）`

---

## 2. 错误与失败：方向必须安全

### 2.1 错误信封：`AppError` + code

> **规则**：业务代码不 `new Error(...)`；用 `AppError`（renderer 侧 `RendererError`），带 code。
> **判据**：code 是可分类、可 i18n、可在 UI 上给出"用户能自救的下一步"的唯一抓手；裸 Error 只有
> 一句英文字符串。**实况**：`new AppError(` 551 处 vs `apps/desktop/src` 内 `new Error(` **1 处**
> （`main/tools/collections/richOutput/WebRead.ts:91`，可顺手清）——比例 551:1，规则是真的。
> `现行` `无门（比例已成事实）` → 附录 A A-4

### 2.2 fail-closed 是地板，不是待办

> **规则**：安全判定的缺省值是**拒绝**。宿主没注入策略时 = DenyAll，这是**设计地板**不是 TODO。
> **判据**：ApprovalPort 默认 deny 的判决；broker 五类结果 fail-closed；能力 broker 在端口注入前
> 恒 `denied` 而**不给直连**。默认允许的门，在"忘了接线"时看起来一切正常，直到出事。
> **反例**：`const allowed = policy?.check(x) ?? true`。
> `现行` `门：velaros/require-approval-port-for-confirmation（`awaitConfirmation*`必须走`ctx.approval`，不许走 `ctx.execution`）`

### 2.3 安全门无默认值

> **规则**：安全相关入参（trust 级别、签名结果、权限位）**必填，无默认值**。
> **判据**：蓝图 §10.12①原文判据——安全门有默认值会让**「忘了接线」与「不受信」长得一样**。
> T3 信任级门开在解析期、`trust` 由激活态描述符必填传入；非白名单信任级的载荷**不存在于任何
> 下发数据**（不是"下发了但前端不渲染"）。
> **反例**：`trust = params.trust ?? 'bundled'`。
> `现行`

### 2.4 失败方向：坏输入降级，不整体消失

> **规则**：局部坏了降级成占位；**替换**类失败整格回落官方件；**新增**类冲突可先到先得。
> **判据**：蓝图 §10.11②/§10.12⑥。老壳遇新词条**整卡消失是最坏失败模式**，所以未知子件 →
> `unsupported` 占位而不是拒载整卡；槽位是"替换产品核心件"，失败方向必须安全**且与加载顺序无关**，
> 所以争抢 = 整格回落官方。
> **反例**：解析到一个不认识的字段就 `throw`，让整块 UI 空白。
> `现行`

### 2.5 吞异常须理由

> **规则**：`catch` 不许静默。四条合法出路：重新抛出、返回显式错误结果、展示用户消息、
> 或 `Log.tag(...).debug/warn/error` 记录 fallback 原因。确需静默的写
> `// arch-guard:silent-catch-ok <理由>`。未知错误取消息用 `AppError.getMessage`
> （`prefer-app-error-message`），日志一律 `Log.tag(scope)`，**禁裸 `console.*`**
> （`forbid-console`；`scripts/**` 与 renderer debug 工具豁免）。
> **判据**：静默 catch 把"功能没生效"变成"看起来没发生任何事"，是本仓最贵的一类 bug（真机
> 遛弯 stop 丢失卡死、种子搁浅都属此类）。**实况**：941 处 catch，**138 处**带
> `arch-guard:silent-catch-ok <reason>` 标注——逃生口形状已是既成惯例，用它，不要裸空 catch。
> `现行` `门：velaros/code-style/forbid-swallowed-errors + require-error-logging / warning`
> **已知门缺口**：`.catch()` 链式形态与"把 logging 当 handled"两种绕法未覆盖 → 附录 A A-5。

### 2.6 不静默降级：降级要记账

> **规则**：任何降级/跳过都要留一条可查的痕：诊断 reason、账本行、或 telemetry 计数。
> **判据**：本仓一整套先例——未接线轴入 `desktop.mod.axis-unrouted` 账（不静默吞）、签名复验
> 篡改即隔离 + `listQuarantine` 记账、四条归属诊断（shadowed / binding-missing / binding-invalid /
> kind-downgraded）经 sinks 回传进注册表 reasons。**轴账答"哪根轴接住"，reasons 答"哪条贡献为何
> 没落地"**——两个问题都要能被回答。
> **反例**：`if (!handler) return`（谁也不知道少了什么）。
> `现行`

### 2.7 诊断可读：错误要指向自救动作

> **规则**：面向用户/开发者的失败必须给可执行下一步（装什么、登录哪里、改哪个文件）。
> **判据**：CLI connector 的执行期探针自愈（missing → 装引导 / 未鉴权 → 登录引导 / ready → 跑）、
> mod 命中 `requiredAxes` → 拒载并给**可读诊断**。"失败了"不是诊断，"缺 X，装法是 Y"才是。
> `现行`

### 2.8 一处刻意的反向裁决：启动期降级 vs 运行期 fail-fast

> **规则**：**启动路径**上的可选组件失败要降级并记账（不许 brick 启动）；**运行路径**上的
> 不变量破损要 fail-fast。
> **判据**：`Runtime.start` 吞异常降级是**刻意的**——旧版裸 `await` 抛 `NOT_FOUND` 是潜伏启动
> brick；同理单 pack 加载失败逐 pack 隔离不拖崩宿主。反之运行期缺内部不变量应立刻炸，因为
> 继续跑只会把损坏扩散到存储。
> **判据边界**：问"失败后用户是否还有可用产品"——有 → 降级 + 记账；没有 → 立刻炸带上下文。
> `现行`

### 2.9 副作用排序：可能失败的动作必须排在副作用之前（2026-07-30 新立）

> **规则**：一段逻辑里若既有**可能抛/可能失败的动作**（校验、验签、落盘、IPC 广播、跨进程调用），
> 又有**已产生副作用的动作**（写注册表、占配额、置状态位、发广播），**失败面必须排在副作用之前**。
> 顺序错了就是"先声明成功、再去验证"。
> **判据**：typecheck 与 lint **都看不见这类错误**，它只在异常路径上现形，真机电池也未必覆盖——
> 因此只能靠写法纪律与评审。Q5c 一批 8 个 bug 里 **4 个是同一形态**：
>
> - `rollback` **先写注册表后验目标目录** → 验不过时注册表已指向装不起来的版本，mod 从清单里消失；
> - 车道调度 **先占配额后翻状态**，而释放挂在"还没被创建的 promise"的 `finally` 上 → 一次 DB
>   抖动就让队列**永久卡死**且无指向性报错；
> - 自定义 agent 存储 **先广播后解析** → 解析失败时世界已经动过；
> - 摘要/签名链上同类顺序问题见 §2.3。
>   **正确形状**：`校验/验签/试算 → （全部通过后）写状态 → 广播`。若副作用不可避免地先发生，
>   必须提供**幂等回滚**并在现场注释写清回滚路径（不是"应该不会失败"）。
>   **释放要挂在真正持有资源的那个作用域**：`finally` 挂错对象等于没挂。
>   **可机械化的一部分**（附录 A-18）：检测"注册表/计数器写入"与其后 `await` 可失败调用的相对位置。
>   `新立` `门：无（靠评审；候选见附录 A-18）`

### 2.10 剥离后不许继续宣称：能力被搬走时，对外声明必须同步收回（2026-07-30 新立）

> **规则**：把一块能力/知识从某层**剥离**出去时（下沉、外移、中立化、改由注入），该层**对外的声明面**
> 必须同步收回或改接新来源——不许留下"schema 仍描述、参数仍接受、实现已退化成常量/空集"的面。
> **判据**：这类缺陷**没有门能喊红**。中立化的门只管"别写具体能力名"，管不了"剥完之后还声称支持"；
> 而 typecheck 也不会红——参数照收、类型照过，只是**永远不生效**。它在用户侧的表现是最糟的一种：
> 调用能通过校验、返回结构完整、结果是空的。
> **实例**（Q2c 一批在 agent 主干实测抓到 **5 处同形态**）：
>
> - `domainIds` 过滤：四个模型面工具的 schema 都写着"按能力域过滤"，展开函数拿到 `domainIds` 就丢，
>   `filters` 还照原样回显 → 调用成功、一个都没导入；
> - 唯一能看到域的出口把域名硬编码成 `'injected'` → 域名不可发现；
> - usage/examples 教模型传两个**真实分类表里不存在**的域名；
> - 两处委派门退化成恒空 Set + 永真 refine（**空壳门比没有门更坏**：读者以为边界在 schema 层把着）。
>   **正确处置三选一**：① 能从新来源恢复的就**恢复**（如从注入端口取域数据）；② 恢复不了就**删声明面**
>   （参数、schema 段、文档、examples 一起删）；③ 确实要保留成常量的，**在现场标明"为何是常量"**，
>   防止下一个读者当成"没写完的洞"去补一张本地表。
>   **重构清单纪律**：做剥离型重构时，把"对外声明面"列进 checklist 与代码改动一起过——剥离的
>   完成标志不是"实现搬走了"，是"没有人还在宣称它在这儿"。
>   `新立` `门：无（靠评审；这类形态难机械化——机器判不出"声称"与"实现"是否对齐）`

---

## 3. 函数与模块

### 3.1 一个文件一个主题

> **规则**：类型/常量/函数住进**所属域**的文件；禁"杂物箱文件"（无主题的 `types.ts` /
> `constants.ts` / `utils.ts` 什么都收）。域契约文件（如 browser-tools 的 `Types.ts`）合法——
> 判据是"一个主题"而非文件名。
> **判据**：契约§12.7。按语法形态堆积的文件没有 owner，改动无法定位责任，也无法判断"新东西
> 该不该进"。**实况**：debt-census 记 42 处形态堆积（`core/types/system.ts` 3009 行 / 408 导出
> 是最坏样本）。
> `现行` `无门` → 附录 A A-6

**文件内固定次序**（`现行`，契约§12.7）：imports → 类型 → 常量 → 主导出 → 私有辅助。

### 3.2 恒等转发禁令

> **规则**：无域语义的一行转发函数禁止——**有含义才配有名字，否则内联**。
> **判据**：契约§12.5 + §15.4 裁决四。点名先例 `createChatStreamScopeKey(id) => id` 三连转发，
> 已整体删除、13 个消费文件内联。转发函数的成本不是那一行，是它让读者以为"这里发生了转换"。
> **保留判据**（做这三件事之一才留）：① 归一化（改形状/改单位）；② 校验（会拒绝）；
> ③ 收窄（改类型）。**别名导出**是纯透传的合法形态。
> **反例**：`getScopeId(s) { return s.sessionId }`；`function toArray(x) { return x }`。
> `现行` `门：velaros/code-style/forbid-trivial-function-wrapper / warning`

### 3.3 嵌套上限 4 层

> **规则**：`if` 嵌套不超过 4 层；超了用**早返**或抽函数。
> **判据**：早返把"什么情况下不干活"提到函数顶部，读者一眼看完前置条件；深嵌套要求读者在脑内
> 维护一个栈。T1 卡片 DSL 的嵌套上限同样定在 4 层（超出降级成占位），是同一把尺。
> **反例**：五层 `if` 里藏唯一的 happy path。
> `现行` `门：velaros/code-style/prefer-early-return（MaxIfNestingDepth=4）/ warning`
> **配套**：单语句 guard return 不包大括号（`velaros-style/no-braced-return-guard` / error，两仓）。

### 3.4 纯函数优先 + IO 注入

> **规则**：判定与组装写成纯函数，IO（fs / net / Electron / 时钟 / 随机）从外面注入。
> **判据**：这是**探针能存在的前提**（§6.2）。本仓所有构造级探针都靠"零 Electron / IO 全注入"
> 才能 bun 直驱跑；一个函数里只要 `import { app } from 'electron'`，它就永远只能靠真机验证。
> **反例**：在解析函数内部直接 `readFileSync`。
> `现行`

### 3.5 文件规模：给信号，不设硬闸

> **规则**：**不设全仓行数硬上限**；拆分判据是"这个文件有几个主题、几个 owner"。单文件超
> **~800 行**当**信号**：停下来数主题，多于一个就拆。局部守卫（如 browser-runtime 1950 行上限）
> 由所属模块自持。
> **判据（为什么不设硬闸）**：核实过——全仓**没有任何行数门**；`apps/desktop/src` 现有 14+ 个
> 文件超 1000 行（最大的两个是 i18n locale 表 3991/3749 行，它们**天然该大**）。设一个 1000 行
> 硬闸会当天造出十几条假违规，逼人为压行数机械拆文件——那是把可读性换成了合规。
> **反面判据**：renderer-rules 已明写"组件是否拆分以职责边界和可读性为准，不设固定行数硬限制"。
> `新立（信号阈值）+ 现行（不设硬闸）` `无门` → 附录 A A-7（建议只对**新增**文件设棘轮）

### 3.6 命名

`现行`（rules.md / service-rules.md 汇总，两仓同效）：

- 类型/类/组件 `PascalCase`；函数/变量/实例 `camelCase`；常量 `UPPER_SNAKE_CASE`。
- 布尔用 `is` / `has` / `can` 前缀；事件回调用 `on` 前缀；函数名用**动词短语**。
- `apps/desktop/src/main/**` 与 `preload/**` 除 `index.*` 外文件名 `PascalCase.ts`；renderer 组件
  `PascalCase.tsx`，hooks/utils `camelCase`（含 JSX 用 `.tsx`）；`docs/**` 文件名小写。
- **禁弱语义名**：`Support`、`Manager2`、`NewXxx`、`TempXxx`。
- **禁同名异义**：一个词在仓内多个不相干含义（契约§12.1；先例：kernel 四义撞名、memory 三义撞名
  已判正名）。**名字本身就不该需要解释**——靠注释澄清的名字是错名字，直接改名。
- 常量与闭集：魔法字符串/数字不许散在业务代码；运行时默认值/阈值/文件名收敛进
  `AppRuntimeConfig` 分组对象（`门：velaros/centralized-runtime-config`）；枚举值进闭集联合（§1.7）。
- **声明工具的文件必须叫 `*.tool.ts`**（`门：velaros/tool-file-boundaries`）——文件名即"这里有
  模型面契约"的信号，扫码与门都靠它定位。
- 模型面提示词里的工具名从 `ProjectKernelToolNames` 注入，**不许硬编字符串或写退役别名**
  （`门：velaros/prompts/workspace-tool-name-references`）。

### 3.7 转换器单源

> **规则**：两个表示之间**最多一个转换器**，且与目标类型同居；禁转换链（A→B→C 而 A→C 应直达），
> 禁各调用点自写重复映射。
> **判据**：契约§12.7。debt-census 实测 44 个重名转换器——每一对都在等着漂移。
> **同名字段搬运用 spread + 只写真正变化的字段**，不逐字段抄（`门：velaros/code-style/forbid-field-remap`，
> ≥8 个同名字段复制即红）；跨边界 DTO 映射允许显式列字段（mapper / normalizer / adapter /
> repository / schema 文件），因为契约需要可审计。
> `现行` `部分有门：forbid-field-remap（字段抄写）+ canonical-unknown-json-record（禁本地
asRecord/readRecord 克隆，单源 unknownJsonRecord.ts）` → 附录 A A-8（转换器配对检查仍缺）

### 3.8 新增机制前先证明现有机制不能表达

> **规则**：新模式/新工具/新会话参数/新协调器落地前，回答"为什么现有机制表达不了"。答案若只是
> "更方便接线"或"语义稍有不同"，默认不新增。
> **判据**：[design-principles.md](./design-principles.md)。五套并行扩展系统的教训——每加一个
> 能力域成本 ×5，且**五份安全门里最弱的那份决定实际安全水位**。
> `现行`

---

## 4. React / 渲染层

（样式与 token 规则见 [frontend/css-standard.md](./frontend/css-standard.md)；分层与目录见
[renderer-rules.md](./renderer-rules.md)。这里只放**写法判决**。）

### 4.1 数据 + 回调走投影，环境走注入端口

> **规则**：组件收**按域投影的 view model + 回调**；环境能力（IPC、capabilities、i18n）走
> **注入端口**（context / hooks 层 `*/ipc/**` effects），不在展示组件里 `import @/ipc`。
> **判据**：契约§12.8 + css-standard 决策 3。穿传超过两层 = 该状态放错了家的信号，**搬家不加中继**。
> **反例**：把 51 成员的扁平总线（`UseChatReturn` 先例）逐层透传。
> `现行` `门：架构边界检查（settings render-only / chat 不直调 preload 等）`

### 4.2 状态单一 owner，禁影子 state

> **规则**：一份状态一个权威源；能从权威源推导的一律推导（selector / 派生），不复制副本。
> **判据**：契约§12.8 + §15.1 原则三。同一份状态两个 owner **必然长出同步补丁链**，而补丁只会
> 掩盖权威模型本身的错——renderer pending 积压回放就是先例（真机实锤：从没被看的会话答案永不落盘）。
> **反例**：组件里存一份 `localTitle` 跟 store 的 `title` 同步。
> `现行`

### 4.3 揭示层唯一权威

> **规则**：屏显节奏只有一个权威（`ChatStreamPacer`）。**组件层不许再加逐字揭示 / 影子
> `visibleText` 层**；调手感只改 `DefaultStreamPaceTuning`。
> **判据**：[frontend/chat-stream-serial-rendering.md](./frontend/chat-stream-serial-rendering.md)。
> 第二层打字机追不上第一层，就会出现"思考和正文并行打字"（跨服务商复现，根因全在 renderer）。
> 这条已升格为跨 mod 渲染档三铁律之一：**禁自带揭示层**。
> **反例**：`useStreamingRevealDisplayText`（已删，别再造）。
> `现行`

### 4.4 memo / 引用稳定 / lazy

- 纯展示组件默认 `memo()`（`现行`）。
- 传给 memo 组件的对象/回调保持引用稳定，否则 memo 是纯开销（`新立`，无门）。
- **重件必 lazy**（跨档三铁律之一）：沙箱 frame、预览器、语法包等按需 chunk，不进入口
  （`现行`；先例：`HtmlPreviewFrame` 独立 19.5KB async chunk，实测不进入口）。
- 定时器不裸用：React 内用 `useTimerScope`，模块级用 `TimerScope`（`现行`）。

### 4.5 错误边界逐贡献

> **规则**：可独立失败的渲染单元各自包错误边界，坏一个降级一个。
> **判据**：跨档三铁律之一 + 设置页先例（逐分区 `RenderErrorBoundary`，坏分区降级不拖垮整页）。
> `现行`

### 4.6 依赖表必须诚实（闭包会持有过期身份）

> **规则**：`useEffect` / `useCallback` / `useMemo` 的依赖表**列全回调体真正用到的外部值**。
> 要刻意少订阅（只跟某几个字段走）、或目标本来就稳定（ref / store action），**写
> `// eslint-disable-next-line react-hooks/exhaustive-deps -- <原因>` 显式声明**，不许靠"忘了写"
> 造成的沉默。
> **判据**：漏依赖不是性能问题，是**身份问题**——闭包停在上一次渲染，于是拿旧身份去写新数据。
> 两个真 bug 都是这么来的：
>
> - `1f50cec7b`：`ChatCommandConsoleSurface.handleHumanCommandSubmit` 依赖表漏 `sessionId`，
>   而回调体内用它做授权与定位——切会话后拿**上一个会话的 id** 跑当前会话的命令（跨会话串台）。
> - `81f959ce2`：`flushAllPendingText` 绕过 store 单写路径，靠"beforeunload 紧随其后读到同一
>   引用"碰巧生效——同一类闭包时序赌博，赌输就是**数据丢失**。
>
> **风险判据**（决定该修还是该棘轮）：依赖项参与**身份判定 / 授权 / 路由 / 落盘 key**的，一律
> 当 bug 修；纯展示派生值的进棘轮分批清。
> **假阳性口径**（允许 disable，但必须写原因）：① 目标是 ref（`*Ref`、`*Latest`），它本来就不该
> 触发重跑；② 只挂一次的 mount effect（`[]`）；③ 刻意细粒度订阅 `obj.a`、`obj.b` 而规则要整个
> `obj`；④ store action / dispatch 等结构上稳定的函数。
> **反例**：为了消警告把 ref 塞进依赖表——那会让 effect 每帧 detach/attach（浏览器舞台附着链的
> 已知踩坑）。
> `新立` `门：check:hook-deps 基线棘轮（规则本体 warn，见附录 A-15）`

### 4.7 组件规模与拆分判据

> **规则**：以**职责边界**拆分，不以行数拆分；页面只做路由/组合，长期逻辑进 `features/**` 或
> 业务 hook。大型 hook 先把共享类型、持久化、trace 拼装、stream reducer 拆出去。
> **判据**：renderer-rules 明写"不要为了压行数机械拆文件"。
> `现行`

---

## 5. 注释与文档

### 5.1 语言与内容口径

> **规则**：注释写**中文**；说**约束**，不说**流程**。
> **判据**：流程注释复述代码（代码一改就成谎言）；约束注释承载代码看不出来的信息——为什么不能
> 这么改、平台差异、临时桥接的退场条件、安全边界。
> **反例**：`// 遍历 items 并累加`（噪音）。
> **该写的**：`// better-sqlite3 无泛型，行类型断言是 §12.5 白名单边界`。
> `现行` `门：code-style/require-chinese-comments（解释性注释必须中文；两仓同门）`
>
> **中文口径分档（2026-07-30 QI 主控裁决，两仓同效）**：
>
> | 面                                                            | 语言                     | 判据                                                                                    |
> | ------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------- |
> | 两仓 `src/**` 实现代码注释                                    | **中文**（有门）         | 团队语言，与"这段代码发布给谁"无关                                                      |
> | **公开 API 的 JSDoc 块**（挂在导出声明及其成员上的 `/** */`） | **英文合理**（门已豁免） | 那是写给外部 mod / 包消费者看的 API 文档；豁免由 `exemptExportedJsDoc` 选项实现，默认开 |
> | README / docs / CHANGELOG 等 Markdown                         | 不受本门约束             | 本来就在扫描面外（门只扫 `.ts/.tsx`）                                                   |
>
> **存量与力度（两仓不同，别混）**：一次性把存量改成中文的成本远大于收益，故一律冻结不清。
>
> - **Platform**：severity 钉 **error**，存量 **84 条**一次冻结进 `.arch-guard/baseline.json`，
>   **新增即红**（负向自检见 QI 批记录）。
> - **Desktop**：沿用本仓「code-style 统一降一级」策略，该门停在 **info**（软计数器，当前 74 条），
>   不入基线也不拦提交。要把它提成硬门，在 `arch-guard.config.mjs` 钉 `severity: 'error'`
>   并同步冻结存量——**这是一条明确的待办，不是遗漏**。
>
> 两处数字都是**豁免公开 API JSDoc 之后**的口径（豁免前 Desktop 149 条）。
> （内容口径见 rules.md：非显而易见的业务规则/权限判断/状态迁移/平台差异/临时桥接/安全边界要写
> 简短解释；自解释代码不写复述实现的噪音）
> **脚本另有硬形状**：`scripts/**/*.{js,mjs}` 首行必须是 `// 用途：…`（`门：check:scripts`）。

### 5.2 责任注释：文件头一句话职责

> **规则**：模块/文件头写一句话"我负责什么"；职责变了同步改。
> **判据**：这是"改动该往哪加"的最快答案，也是**唯一有门的注释规则**。
> `现行` `门：velaros/code-style/responsibility-comment-drift / warning`

### 5.3 判决注释：为什么 + 否决了什么

> **规则**：非直觉的形态选择在原地留一句"为什么这么做 + 否决了什么"。
> **判据**：本仓最贵的返工是"后来的实例把上一轮的判决当成疏漏顺手改回去"。判决注释是防复辟的
> 最低成本手段（先例：单源契约表旁的"想复制前先看这张表"警示注释）。
> **规模纪律**：判决注释只写**结论 + 一句判据**；长论证进 `docs/`，注释里给指针。
> `现行`

### 5.3b 复杂核心的导览注释（2026-07-30 用户令新立）

> **规则**：**复杂 / 核心 / 重要**的代码处必须让读者**一眼看懂**——文件头写一段「导览」（这个文件
> 解决什么问题、怎么组织、从哪读起、关键不变量），关键分支处写**判据注释**。
> **该写的六类**（判据，不是"重要的都写"）：
>
> 1. **算法与协议实现** —— 不变量 + 为什么这样算（canonical/哈希/签名/编码顺序）；
> 2. **状态机与生命周期** —— 状态与合法迁移、谁驱动、终态是什么；
> 3. **并发与时序** —— 竞态点、顺序要求（谁必须早于谁）、失败方向；
> 4. **安全门** —— 挡什么威胁、为什么门在这一层、绕过后果（先例：签名门无默认值、broker DenyAll 地板）；
> 5. **跨层接缝** —— 谁拥有什么、方向铁律、越界会红在哪；
> 6. **非显然的妥协** —— 性能/兼容/平台取舍，以及**替代方案为何被否**。
>    **仍然禁**（与 §5.1 不冲突）：逐行流程翻译、复述函数签名、`// 这里调用 X`。
>    **一句话判据**：注释回答「**为什么这样而不那样**」与「**改它会破什么**」；「代码在做什么」由代码
>    自己说，说得比注释准。
>    **为什么新立**：本仓已有大量"判决藏在实现里"的地方（Q 战役与 mod 收敛各批的报告即证据：多处
>    关键裁决只存在于 commit message 与批次报告里，代码现场无痕）。人与 AI 协作时，现场无痕 =
>    下一个读者（人或模型）只能靠猜或考古。
>    **执行面**：Q 战役各深读批（Q1–Q5）**随批补齐**自己领地内的六类现场，不另起遍历批；
>    判断"算不算复杂核心"的标准是：**新读者读它需要先在别处翻材料**。
>    `新立` `门：无（靠评审；候选机械化=附录 A-14）`

### 5.4 长期规则必须出注释、进文档

> **规则**：注释描述的若是**长期规则、限制、坑、平台差异或后续删除路径**，必须同步到对应文档；
> 只解释局部实现细节的不用。
> **判据**：rules.md + CLAUDE.md 文档约定——`.claude` 私有记忆互不相通，**别人可能需要的结论必须
> 落仓库文档，否则等于没写**。
> `现行`

### 5.5 TODO 纪律

> **规则**：TODO 必须带**批次或条件**，形如 `TODO[<批次>-<序号>]:`；不许裸 `TODO`；`FIXME` 不用。
> **判据**：无条件的 TODO 没有退场机制，会永久沉淀成噪音。**实况**：全仓 7 处 TODO，**7/7**
> 都是 `TODO[主链路-NN]:`（01–07，一条刻意的主链路阅读轨迹），`FIXME` 0 处——现状已经合规，
> 本文只是把既成形状写死。
> **注意**：既有形状**不含 owner 字段**，本文不新增 owner 要求（会当天造出 7 条假违规）。
> `现行` `无门` → 附录 A A-9

### 5.6 i18n：双语齐，文案不内联

> **规则**：用户可见文案一律进 locale 表并**双语齐**（`zh-CN` 为 canonical）；不在组件里写
> `isZh ? '中文' : 'English'`。
> **判据**：`locale-key-parity` 是 error 门，且它不只比键——**还校验每个键的 `{param}` 插值集合
> 相等**，所以"翻译了但漏了参数"也会红。内联三元把文案锁死在组件里，第三种语言进来时要改代码
> 而不是改数据。
> **实况**：`zh-CN` / `en-US` 各 **3406** 键，零缺零多。
> `现行` `门：generic/i18n/locale-key-parity / error + velaros/code-style/forbid-iszh-locale-copy-ternary`
> **配套**：清理无用键有现成脚本 `scripts/maintenance/cleanupUnusedI18nKeys.mjs`；mod 侧文案 v1
> 允许字面量，locale 链按蓝图 §3.8 留到 M5。

---

## 6. 测试与门

### 6.1 本仓不设单测层（Platform 不同）

> **规则（Desktop）**：`tests/` 已整体退役；**不要新建测试目录**。需要锁的规则做成 **check 链
> 检查**或 **agent-lab 旅程**。
> **判据**：产品演化快，临时测试很快过时，过时测试的维护成本会转嫁给每一次重构；而 check 链
> 检查与真机电池锁的是**契约与行为**，抗结构变更。
> **规则（Platform）**：Platform 保留 `tests/**/maintained` 与各包 `probe:*`，域门经
> `check:gates` 串起。**Desktop 的"不设单测层"判决不外溢到 Platform。**
> `现行`

### 6.2 探针形态

> **规则**：新门写成**构造级探针**：`bun` 直驱 TS、零 Electron、IO 全注入、断言**不写死枚举**。
> **判据**：零 Electron 才能在 CI 与本地无头跑；IO 注入才能构造边界场景；**断言不写死枚举**是
> 真机教训——`kernelAssembly` 探针第 ⑥ 段 12/12 断言从白名单反查，新增空间自动纳入，而写死枚举
> 的断言在改名那次没能喊红（值降级成 `[]` 无人察觉）。
> **反例**：探针里 `expect(spaces).toEqual(['system','project','browser'])`。
> `现行`（现存七个构造级探针：`check:agent-mods`、`check:kernel-assembly`、`check:mod-installer`、
> `check:settings-registry`、`check:shell-contributions`、`check:shell-renderers`、
> `check:shell-slots-broker`，实现全在 `scripts/checks/*.mjs`）
> **形状硬约束**：探针本体写 `.mjs`（`scripts/` 下不许放 `.ts`，`门：check:scripts`），但可以 bun
> 直驱导入 TS 源码；探针不进 eslint 覆盖面（`scripts/**` 被 ignore），所以探针自身的质量靠
> `check:scripts` 与评审。

### 6.3 门必须机械化，且必须真的挂进链

> **规则**：能自动判的不靠人；新探针必须**挂进 `bun run check`** 并登记进根脚本 pin 契约。
> **判据**：真踩过——`check:agent-mods` 曾**从未挂进 check 链**（根脚本 pin 缺项，文档假声称
> 已入链）。**没挂链的门等于没有门，还多骗一层安全感。**
> `现行`
>
> **链路实况（立门前必须知道它跑在哪）**：
>
> - `bun run check` = **14 个门 + lint + typecheck**，`&&` 串联、fail-fast：`check:architecture` /
>   `check:scripts` / `check:migrations` / `check:sibling-sources` / `check:renderer-model` + 七个
>   构造级探针 + 两条棘轮探针（`check:hook-deps` / `check:dead-exports`，附录 A-15/A-16）。
> - `lint` 自 QG 补门批起是 `eslint . --quiet`（只收 error）——因为唯一的 warn 级规则
>   `react-hooks/exhaustive-deps` 走基线棘轮而不是零警告纪律。**别把 `--max-warnings=0` 改回来**：
>   那会让 49 条存量违规当场把全链打红。零警告纪律没丢，它搬进了 `check:hook-deps`（该探针断言
>   eslint 配置里不许出现别的未登记 warn 规则）。
> - 命令字符串单源 = `scripts/package-scripts/full-root-scripts.mjs`（根 `package.json` 只留少数
>   入口，经 `scripts/package-scripts/run.mjs` 派发）；中文说明表 = `registry.mjs`。**新门要同时
>   登记这两处**，否则 `bun run scripts:help` 报"还没有登记中文说明"。
> - **CI PR 门只跑 `lint` + `check:architecture:verify` + `typecheck`（不是全链）**，全链在 nightly。
>   所以"只挂 check 不挂 PR 的门"要到夜里才喊红——立门时明确它属于哪一档。
> - `release:1.0` 用 `--no-baseline` 跑变更面架构检查：**发布不吃存量豁免**。
>
> **现状差距**：`check:agent-mods` / `check:kernel-assembly` / `check:mod-installer` 已在
> `full-root-scripts.mjs`（会跑），但**未登记进 `registry.mjs`** → 附录 A A-12。

### 6.4 基线只减不增（棘轮）

> **规则**：存量违规冻结进 `.arch-guard/baseline.json` / `docs/debt-census-2026-07.md` §6 数字看板；
> **数值只准降**。每完成一波清扫，把该面的裸门补成棘轮。
> **判据**：棘轮让"新代码免疫"与"存量偿还"解耦——不必等清完存量才立门。
> **配套铁律**：新增豁免不是清扫的合法出口；往 baseline 追加条目要在 commit message 说明理由。
> `现行`
>
> **三种棘轮载体（选哪种看违规的形状）**：
>
> | 载体                              | 形态                          | 适用                                   | 实例                                                                         |
> | --------------------------------- | ----------------------------- | -------------------------------------- | ---------------------------------------------------------------------------- |
> | `.arch-guard/baseline.json`       | fingerprint 逐条              | arch-guard 能表达的 AST 规则           | `forbid-double-cast-bridge`                                                  |
> | `scripts/checks/baselines/*.json` | 逐文件计数 / 逐名单           | 需要跑外部引擎（eslint）或跨全仓索引的 | `react-hook-deps.json`（计数）、`dead-exports.json`（名单）                  |
> | 软性计数门                        | 无基线，plugin 默认降 warning | 存量大且假阳性风险高、只求"新增可见"   | `forbid-swallowed-errors`、`prefer-is-plain-object-over-guarded-record-cast` |
>
> **棘轮必须双向咬合**：只拦增长不管缩小，基线就会永远停在最初那个数。两条 `scripts/checks`
> 棘轮都在"实际违规少于基线"时**也报红**，逼你跑 `--update` 收紧（照 eslint
> `--prune-suppressions` 的判据）。

### 6.5 行为门 = agent-lab friction

> **规则**：动过 agent 链路（工具/提示词/上下文/派发）必过
> `bun run agent-lab run --suite friction`，基线 = 零调用失败。测试形态只写"同一会话持续推进一个
> 任务"的连续旅程，不写散装单测。
> `现行`（CLAUDE.md / [agent-lab.md](./agent-lab.md)）

---

## 7. 提交与协作

### 7.1 簇所有权（机械门）

> **规则**：一次提交的暂存文件只许落**一个簇 + 共享白名单**（`docs/**`、`release-notes/**`、
> `.arch-guard/**`、`scratchpad/**`、`.vscode/**`、`.idea/**`、根级文件）。
> **判据**：[workstreams.json](../workstreams.json) —— 把"并行实例把 WIP 暂存进 index"的坑变成
> 机械红。簇 = 终局分仓的目录镜像集合（kernel / memory / browser / workbench / ui / desktop / infra）。
> `现行` `门：velaros/workstream-ownership（对 git diff --cached --name-only）`

### 7.2 精确 pathspec

> **规则**：提交前必查 `git diff --cached --name-only`；共改文件用 **hunk 级过滤 + `--no-verify`**；
> 用精确 pathspec，不 `git add -A`。
> **判据**：可能有并行实例（codex）在同仓工作，它会把 WIP 暂存进 index，且 pre-commit 钩子会
> 整文件重暂存。
> **不够——精确 pathspec 挡不住竞态**：并行实例是**持续**往 index 写的，你 `git add` 到
> `git commit` 之间那几秒它照样能塞进来，而无 pathspec 的 `git commit` 吃的是**整个索引**。
> 真踩过：一笔本该只含 5 个 docs 文件的提交卷走了对方 30+ 件 game 引擎在飞代码（其中构建是红的）。
> `git commit --only <paths>` 也不是解——它按 **工作树**内容重取那些路径，会把对方刚写进同一文件
> 的 hunk 一起带走。
> **两条真正管用的**：① 提交前把「暂存集必须逐字等于我的清单」写成硬闸，不符就中止（它当场
> 拦下过一次）；② 对方写得太频繁时改用**临时索引**——`GIT_INDEX_FILE=<tmp> git read-tree HEAD`
> 后只 `git add` 自己的件，`git write-tree` + `git commit-tree` + `git update-ref HEAD`。
> 真索引一个字节不碰，对方的暂存状态原样保留，竞态窗口归零（代价：pre-commit 钩子不跑，
> 簇所有权要自己核）。
> **已经卷错了怎么办**：`git reset --soft HEAD~1` 再 `git reset`（混合）。工作树零损失，
> 对方只丢暂存状态不丢代码。**别用 `git stash`**——并发写盘期间 stash 的 push/pop 是在拿对方
> 未落盘的工作成果赌命。
> `现行` `门：velaros/workstream-ownership 只在钩子跑时生效，临时索引路径下须手工核簇`

### 7.3 commit message 形态

> **规则**：`type(scope): 中文 subject`，`type` 限 `feat|fix|refactor|style|chore|docs`；一次提交
> 只做一件事（不混 feat 与 refactor）。**body 写判决要点与门证据**：改了什么形态、为什么、
> 否决了什么、跑了哪些门（探针数/EXIT）。
> **判据**：本仓的 commit message 是**判决的第一现场**——Q 系列战役从 commit body 里挖回了大量
> 未成文判决。message 写清楚，等于给未来的实例留下可检索的判据。
> `现行` `门：.husky/commit-msg（拒绝 `wip`/`暂存`/`临时`/`update`/`test`/`.`/`-`这类
无内容 subject；放行`fixup!`/`squash!`）+ .husky/pre-commit（对暂存文件跑 eslint --fix）`
> **默认中文**：用户没要求英文时 subject 用中文。

### 7.4 文档同步义务

> **规则**：改动使模块职责、入口、主流程、协议、状态或扩展点变化 → 同步对应 `docs/modules/*.md`
> 与专题文档。实现期定形的判决**回灌契约**（先例：蓝图 §10.10–10.12 三节都是"落地时定形，
> 升格为契约"）。
> `现行`

---

## 附录 A：可机械化清单（Q 战役的门扩展路线图）

**状态口径**：`已有门` = 现在就会红；`可加门` = 本文给落点建议，**未实装**；`靠评审` = 判据类
规则，机械化代价高于收益。
**两仓覆盖状态（2026-07-30 QI 劈包后，先看这段再挑落点）**：原来住在本仓私有插件的 44 条
`velaros/code-style/*` 已按判据分家——

- **通用族 37 条**（判据只认识 TS/JS 语言构件 + 一套可配置 helper 词表）已劈进公开包
  **`@velaros-ai/arch-guard/checks/code-style`**，id 由 `velaros/code-style/*` 改成 **`code-style/*`**，
  **两仓共依同一份实现**（Desktop 经私有插件装配、Platform 经 `arch-guard.config.mjs` 直装）。
  本仓**不留副本**——改判据只改公开包（§3.7 单源）。
- **专属族 7 条**（`canonical-coercion` / `canonical-unknown-json-record` /
  `forbid-global-this-velaros-globals` / `forbid-iszh-locale-copy-ternary` /
  `forbid-manual-core-extensions-import` / `prefer-app-error-message` /
  `prefer-tool-context-non-null-assertion`）判据认识本产品概念（前后端分层、渲染层 barrel、注入式
  全局、i18n 字典、桌面进程入口、`AppError` 具体类型、`ToolContext` 能力面），**留本仓自持**。
- **Platform 侧**：`bun run check:code-style`（→ `arch-guard verify`），存量 **1915 条**一次冻结在
  `.arch-guard/baseline.json`，新增即红；扫描面坐标在 `arch-guard.config.mjs` 一处声明。
  Platform 各域门的全量矩阵见该仓 `docs/gate-coverage-matrix.md`（**门覆盖问题先查那张表**）。

**落点约定**（本仓；Platform 侧对应 `eslint/<domain>.config.mjs` + `scripts/<domain>/check-*.mjs`）：

- **语言级通用写法检查** → **公开包** `VelarOS-Arch-Guard/src/checks/code-style/<name>.ts`，注册进
  该目录 `index.ts` 的 `codeStyleChecks`；仓库坐标一律走 options，**不许在规则里硬编码目录名**。
- **产品专属写法检查** → `packages/arch-guard-velaros/src/checks/code-style/<name>.ts`，注册进
  `.../src/index.ts`，severity 在 `arch-guard.config.mjs` 钉。
- **架构/边界检查** → `.../src/checks/architecture/<name>.ts`；策略数据（禁止导入表、barrel 表、
  层定义、注释漂移规则表）住 `.../src/policies.ts`。
- **构造级探针** → `scripts/checks/<name>.mjs`，命令进
  `scripts/package-scripts/full-root-scripts.mjs` **且**说明进 `registry.mjs`（§6.3）。
- **扫描面提醒**：arch-guard 只扫 `apps/desktop/src` 与 `packages` 的 `.ts/.tsx`；`scripts/`、
  `docs/`、`.mjs`、`*.d.ts`、生成物**在扫描面外**（`scripts/` 由 `check:scripts` 单独管）。写门前
  先确认目标文件在哪个面内，否则会写出一条永不触发的规则。

| #    | 规则                                           | 状态                             | 门 / 落点建议                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---- | ---------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-1  | `any` 限白名单边界（§1.2）                     | **可加门**                       | 新增 `code-style/limitAnyToBoundaries`：按目录白名单（`*.d.ts` / 探针 / 注册表 / AST 元数据）+ **fingerprint 棘轮**冻结现存约 150 处；eslint `no-explicit-any` 保持 off（它无法表达白名单）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A-2  | bare `as` 白名单（§1.4）                       | **可加门**                       | 扩 `forbidDoubleCastBridge` 同族新检查：只对**非白名单目录**的 `as` 计数并棘轮；先补基线再收紧（debt-census §1 已有热区排名可当首批基线）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A-3  | 闭集穷举咬合（§1.7）                           | **部分有门 → 可推广**            | 已有 `velaros/no-enum-dispatch-regression`（`WorkspaceSpaceKind` 硬分派文件集合只准缩小）。推广两条路：① 把该棘轮的"闭集 → 硬分派文件集"参数化，逐个闭集登记；② 构造级探针断言"闭集键集合 == 分派表键集合"，形状照 `kernelAssembly` 探针 ⑥ 段（从白名单反查，不写死枚举）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A-4  | 禁裸 `new Error`（§2.1）                       | **可加门（低成本，接近零违规）** | eslint `no-restricted-syntax` 或 code-style 检查；**先清 `WebRead.ts:91` 一处**即可 error 级零豁免落地                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A-5  | 吞异常门缺口（§2.5）                           | **已有门（有缺口）**             | 扩 `forbidSwallowedErrors`：① 覆盖 `.catch()` 链式形态；② 不把"只 log 不处理"当 handled；③ 注入到页面的 JS 模板字符串内的 catch 现为 AST 盲区（`useBrowserPageStageActions.ts` 4 处），需按字符串字面量扫或明确豁免                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A-6  | 杂物箱文件（§3.1）                             | **可加门**                       | 检查"单文件导出数 + 顶层主题数"启发式，或简化成**清单式**：把已认定的域契约文件登记白名单，其余 `types.ts`/`utils.ts`/`constants.ts` 命名文件的**新增**一律红                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A-7  | 文件规模信号（§3.5）                           | **可加门（限新增）**             | 只对 `git diff` 中**新增文件**设上限（建议 800 行），存量与 i18n locale 表豁免；**不要**对全仓设闸（会当天造 14+ 假违规）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A-8  | 转换器单源（§3.7）                             | **可加门**                       | 检查"同一对类型间存在 ≥2 个转换函数"（按函数签名的入/出类型名配对）；debt-census 记 44 个重名转换器可当首批基线                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A-9  | TODO 带批次（§5.5）                            | **可加门（零违规可直接 error）** | eslint `no-warning-comments` 定制或 code-style 检查：`TODO` 必须匹配 `TODO\[[^\]]+\]:`，`FIXME` 一律红。实况 7/7 已合规、FIXME 0，落地即零豁免                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A-10 | 引用稳定性（§4.4）                             | **靠评审**                       | 需要跨渲染比较引用，静态不可判；靠 review 与 profiling。（相关但不同的已有门：`prefer-meaningful-use-memo` 拦"返回字面量却挂长依赖表"的假 memo）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| A-11 | 判据类条款（§0.1、§1.1、§3.8、§4.7）           | **靠评审**                       | "类型朴素""职责边界拆分""新增机制先证明"本质是设计判断；机械化会退化成行数/复杂度代理指标，代价高于收益                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A-12 | 门自身的登记完整性（§6.3）                     | **可加门（低成本）**             | `check:scripts` 或新增小检查：断言 `full-root-scripts.mjs` 的 `check:*` 键集合 ⊆ `registry.mjs` 说明表键集合。**当前缺 3 条**（`check:agent-mods` / `check:kernel-assembly` / `check:mod-installer`）——这正是"门骗一层安全感"的同族问题                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A-13 | 文档链接与索引完整性                           | **已有门**                       | `generic/docs/markdown-link-integrity`（死链）、`docs/markdown-path-lowercase`（文件名小写）、`docs/module-docs-index`（`docs/modules/readme.md` 索引齐）。**本文自身受这三条约束**，改链接后跑 `check:architecture`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A-14 | 复杂核心的导览注释（§5.3b）                    | **靠评审**（弱机械化候选）       | 可机械化的只有**存在性**：为登记在册的「核心文件清单」断言文件头有导览段（≥N 行注释且含不变量/所有权关键词）。**刻意不做强门**：注释质量无法机械判定，硬门只会催生凑字数注释——比没注释更坏（它让读者信任一段没信息的文字）。清单驱动、随 Q 战役各批把自己领地的核心文件登记进去                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A-15 | 依赖表诚实（§4.6）                             | **已有门（warn + 棘轮）**        | `react-hooks/exhaustive-deps` 在 `eslint.config.mjs` 停在 **warn**（假阳性对 ref / 稳定函数有名，直接 error 会逼人写错代码）；硬门是 `check:hook-deps` → `scripts/checks/reactHookDeps.mjs`，存量逐文件记在 `scripts/checks/baselines/react-hook-deps.json`，**只准缩小**（清完要 `--update` 收紧）。配套改动：`lint` 从 `--max-warnings=0` 改 `--quiet`（只收 error），该探针**兼守**「eslint 配置里不许出现别的未登记 warn 级规则」，否则 `--quiet` 会把新规则静默吞掉。存量 49 条 / 28 文件，清理路线见 A-15 备注。**Platform 侧同形态已落地**（QH 批）：门名 `check:ui-hook-deps` → `scripts/ui/check/reactHookDeps.mjs`，基线 `baselines/ui/react-hook-deps.json`（存量 **15 条 / 11 文件**，只准缩小），`lint` 同样走 `--quiet` 并由该探针兼守「eslint 配置里不许出现未登记的 warn 级规则」。**两仓判据已一致**，差别只剩存量规模 |
| A-16 | 死导出（只在本文件内用却 export）              | **已有门（清单棘轮）**           | `check:dead-exports` → `scripts/checks/deadExports.mjs`：标识符级全文索引，某导出名在**除自身文件外**全仓源码都不出现即计入。基线 `scripts/checks/baselines/dead-exports.json` **逐名单只准缩小**；逃生门 `// check:dead-export-ok <原因>`（形态照 `arch-guard:silent-catch-ok`）。存量 792 条 / 352 文件（main 317 / renderer 475）。**刻意不逐条删**：收益低且与并行实例频繁撞车，价值在"新写的代码不许再多一个"                                                                                                                                                                                                                                                                                                                                                                                                                      |
| A-17 | `isObject` + `as Record` 惯用式（§1.4 / §1.6） | **已有门（软性计数）**           | `velaros/code-style/prefer-is-plain-object-over-guarded-record-cast`：`isObject(x)` 只保证"非 null 的 object"（含数组 / Date / 类实例），所以之后必然还要 `x as Record<string, unknown>` 才能读字段——断言把 TS 踢出这一步。改用 `isPlainObject`（= `isRecord`，core 已有）直接收窄成 `Record<string, unknown>`，断言整条删掉。**不覆盖 `isObject` 的合法用法**（真要接受数组/类实例且之后没有 Record 断言的）。走 plugin 默认降级为 warning（软性计数门，避免误伤"断言目标不是 Record 形态"的边界写法）                                                                                                                                                                                                                                                                                                                                 |
| A-18 | 副作用排序（§2.9）                             | **可加门（AST，中成本）**        | 检测同一函数体内「注册表 / 计数器 / 状态位写入」与其**后续** `await` 可失败调用的相对位置：写入在前、可失败调用在后 → 报。判据来源 = Q5c 一批 8 个 bug 里 **4 个同形态**（先写后验 ×2、先占后翻 ×1、先播后解析 ×1）。**假阳性面**：确实需要"先占位再校验"的乐观并发写法（应带幂等回滚注释豁免）。**为什么值得做**：这类错误 typecheck 与 lint **全盲**，只在异常路径现形，是本战役发现的最隐蔽形态                                                                                                                                                                                                                                                                                                                                                                                                                                      |

**已有门（Q 战役扫码时直接引用，勿重复造）**

arch-guard 侧现共 **71 条**注册检查（`bun run check:architecture:list` 为准）：14 条 architecture +
5 条 bridged legacy + **44 条 `velaros/code-style/*`** + 1 条 prompts + 6 条 generic policy
（README 写"39 条 code-style"已陈旧）。另有 `scripts/checks/*.mjs` 侧的构造级探针与棘轮（§6.2）。
下表只列与本文条款直接对应的：

| 本文条款                  | 规则 ID / 门                                                                                                                                                                                                                                                                                                                                                                                                           | severity                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| §1.3 双 cast              | `velaros/code-style/forbid-double-cast-bridge`                                                                                                                                                                                                                                                                                                                                                                         | error（零豁免）                                                                   |
| §1.5 缺席值（八条一族）   | `forbid-undefined-coalescing`、`forbid-explicit-undefined-union`、`forbid-nullish-churn`、`prefer-optional-when-over-conditional-undefined`、`prefer-is-present-loose-nullish`、`prefer-loose-optional`、`forbid-single-property-conditional-spread`、`prefer-double-bang-over-nullish-false`                                                                                                                          | 前两条 pin 到 error（后者 9 条 baseline，仅覆盖非可选 prop/参数位），其余 warning |
| §1.5 禁 `globalThis.X`    | `forbid-global-this-velaros-globals`、`forbid-manual-core-extensions-import`                                                                                                                                                                                                                                                                                                                                           | warning 级家族                                                                    |
| §1.6 守卫单源             | `forbid-raw-runtime-type-guards` + 12 条 `prefer-*-guard` 归一检查（`prefer-is-plain-object-over-object-array-guard`、**`prefer-is-plain-object-over-guarded-record-cast`（A-17，守卫后仍断言）**、`prefer-is-finite-number-guard`、`prefer-is-non-blank-string-guard`、`prefer-semantic-guard-helpers`、`prefer-boolean-literal-guards`、`prefer-emptiness-helpers`、`forbid-redundant-strict-literal-comparison` …） | `forbid-raw-runtime-type-guards` error，其余 warning                              |
| §1.7 闭集不回潮           | `velaros/no-enum-dispatch-regression`（棘轮）                                                                                                                                                                                                                                                                                                                                                                          | error                                                                             |
| §1.9 导入/导出面          | `velaros/source-layer-boundaries`、`velaros/publishable-package-boundaries`、`velaros/renderer-portable-package-boundary`、`velaros/shared-core-single-source`                                                                                                                                                                                                                                                         | error                                                                             |
| §2.1 错误信封             | `prefer-app-error-message`                                                                                                                                                                                                                                                                                                                                                                                             | warning                                                                           |
| §2.2 fail-closed          | `velaros/require-approval-port-for-confirmation`                                                                                                                                                                                                                                                                                                                                                                       | error                                                                             |
| §2.5 吞异常               | `forbid-swallowed-errors`、`require-error-logging`、`forbid-console`                                                                                                                                                                                                                                                                                                                                                   | warning                                                                           |
| §3.2 恒等转发             | `forbid-trivial-function-wrapper`（config 里显式钉 warning）                                                                                                                                                                                                                                                                                                                                                           | warning                                                                           |
| §3.3 嵌套                 | `prefer-early-return`（MaxIfNestingDepth=4）、`forbid-redundant-else`、`forbid-useless-conditional`、`prefer-table-branching`                                                                                                                                                                                                                                                                                          | warning                                                                           |
| §3.6 魔法值               | `velaros/centralized-runtime-config`                                                                                                                                                                                                                                                                                                                                                                                   | error                                                                             |
| §3.6 工具文件名           | `velaros/tool-file-boundaries`（`*.tool.ts`）                                                                                                                                                                                                                                                                                                                                                                          | error                                                                             |
| §3.6 提示词工具名         | `velaros/prompts/workspace-tool-name-references`                                                                                                                                                                                                                                                                                                                                                                       | error                                                                             |
| §3.7 转换器/字段抄写      | `forbid-field-remap`（≥8 同名字段）、`canonical-unknown-json-record`                                                                                                                                                                                                                                                                                                                                                   | warning                                                                           |
| §3.x 显式转换             | `canonical-coercion`（前端 `!!`/`+`、后端 `Boolean()`/`Number()`；禁 `new Boolean/Number/String`）                                                                                                                                                                                                                                                                                                                     | warning                                                                           |
| §4.1 大对象/扁平总线      | `velaros/object-assembly`（bridged legacy）                                                                                                                                                                                                                                                                                                                                                                            | error                                                                             |
| §4.4 定时器               | `forbid-raw-timers`（须 `TimerScope`/`useTimerScope`）                                                                                                                                                                                                                                                                                                                                                                 | warning                                                                           |
| §4.6 依赖表诚实           | eslint `react-hooks/exhaustive-deps` + `check:hook-deps` 基线棘轮（A-15）                                                                                                                                                                                                                                                                                                                                              | warn + 探针 error                                                                 |
| §6.4 死导出棘轮           | `check:dead-exports`（`scripts/checks/deadExports.mjs`，A-16）                                                                                                                                                                                                                                                                                                                                                         | 探针 error                                                                        |
| §4.x JSX 形态             | `prefer-conditional-jsx-and`、`prefer-boolean-data-attributes`（两条 pin 到 error）、`forbid-class-name-join-arrays`、`prefer-meaningful-use-memo`                                                                                                                                                                                                                                                                     | 前两条 error                                                                      |
| §4.x renderer 样式/注册表 | `velaros/renderer-styles`、`velaros/renderer-registries`                                                                                                                                                                                                                                                                                                                                                               | error                                                                             |
| §5.1 中文注释             | `require-chinese-comments`                                                                                                                                                                                                                                                                                                                                                                                             | warning                                                                           |
| §5.2 责任注释             | `comments/responsibility-comment-drift`（config 显式降为 warning）                                                                                                                                                                                                                                                                                                                                                     | warning                                                                           |
| §5.x i18n                 | `generic/i18n/locale-key-parity`（canonical `zh-CN`，**并校验每键 `{param}` 插值集合相等**）、`forbid-iszh-locale-copy-ternary`                                                                                                                                                                                                                                                                                        | error                                                                             |
| §6.x 迁移/脚本/隔离       | `check:migrations`（版本号唯一且从 001 连续）、`check:scripts`（`// 用途：` 头 + 禁 `.ts`）、`check:sibling-sources`（禁 `../VelarOS-*` 路径引用）、`check:renderer-model`（renderer 不得拉 Node-only 子路径）                                                                                                                                                                                                         | error                                                                             |
| §7.1 簇所有权             | `velaros/workstream-ownership`                                                                                                                                                                                                                                                                                                                                                                                         | error                                                                             |
| — eslint（两仓同款）      | `velaros-style/no-braced-return-guard`、`velaros-style/explicit-public-methods`、`@typescript-eslint/no-floating-promises`、`consistent-type-imports`、`return-await(in-try-catch)`、`unused-imports/*`、`simple-import-sort/*`、`no-console`、`eslint-comments/require-description`（**`eslint-disable` 必须带理由**）、`eslint-comments/no-unused-disable`、`no-restricted-imports`（extensions 入口白名单）         | 全 error（`--max-warnings=0`）                                                    |

**两处刻意 `off`，别当成疏漏**：`@typescript-eslint/no-explicit-any`（`any` 由白名单纪律管，见
§1.2）、`@typescript-eslint/no-non-null-assertion`（`!` 是 house style，另有
`prefer-tool-context-non-null-assertion` 把 `ctx.execution!` 钉成**推荐**写法）。
`no-unnecessary-type-assertion` 也是 off——它的 autofix 会破坏
`optionalWhenLazy(value, () => value!)` 这类回调内的守卫断言。

**两条口径提醒**（写新门前必读）：

1. **棘轮优先于封杀**。arch-guard 插件默认把 `code-style` 系整体**降一级**，
   `arch-guard.config.mjs` 再把个别规则钉回 error。所以"必须"与"应当"在本仓有精确映射：
   error = 必须，warning = 应当（存量冻结、只降不升）。新门默认从 warning + baseline 起步，
   清完存量再钉 error。
2. **别把 raw grep 当基线**。多条门有刻意收窄的作用域（最典型：`forbid-explicit-undefined-union`
   只管非可选 prop/参数声明位）。Q 系列扫码报数时，必须区分"门口径违规数"与"grep 命中数"，
   否则会得出与门矛盾的结论。

---

## 附录 B：与既有文档的关系

### B.1 条款来源（本文每章提炼自哪里）

| 本文章节        | 主要来源                                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §0 总纲         | CLAUDE.md（质量门两层 / 文档约定 / 簇纪律）、kernel-contract §12·§15、design-principles.md                                                                |
| §1 TypeScript   | kernel-contract §12.4/§12.5/§12.6/§12.7、js-ts-code-style.md、rules.md、`types/velaros-globals.d.ts` 实况、mod-blueprint §10.10①·§10.11①                  |
| §2 错误与失败   | js-ts-code-style.md（错误处理）、kernel-contract §4 ApprovalPort·§13、mod-blueprint §10.11②·§10.12①⑤⑥、arch-guard silent-catch 惯例                       |
| §3 函数与模块   | kernel-contract §12.1/§12.5/§12.7/§15.4 裁决四、rules.md（命名）、service-rules.md、design-principles.md                                                  |
| §4 React/渲染层 | renderer-rules.md、frontend/chat-stream-serial-rendering.md、frontend/css-standard.md、mod-blueprint §10.1 跨档三铁律、kernel-contract §12.8·§15.1 原则三 |
| §5 注释与文档   | rules.md（注释要求）、CLAUDE.md 文档约定、agent-execution-hardening §2（单源警示注释）、`responsibility-comment-drift` 门                                 |
| §6 测试与门     | CLAUDE.md 质量门两层、agent-execution-hardening §3、desktop-agent-mod-wiring §探针、debt-census §7 免疫声明                                               |
| §7 提交与协作   | rules.md（Git 规则）、workstreams.json、agent-execution-hardening §5（并行实例坑）                                                                        |

### B.2 优先级与冲突裁定

1. **kernel-contract.md** —— 架构/边界/包组织判决的唯一裁决依据。本文与它冲突处以它为准。
2. **本文** —— 写法总纲（跨层、跨仓）。
3. **分层细则** —— rules.md（通用硬规则）、js-ts-code-style.md（JS/TS 表达细则）、
   service-rules.md（main/preload/IPC 边界）、renderer-rules.md（renderer 分层与目录）、
   frontend/css-standard.md（样式）、agent-execution-hardening.md（工具参数与单源契约）。
   更具体时按细则执行。
4. **机械门与代码实况** —— **事实**层面高于一切散文：门怎么判，事实就是那样。

### B.3 已知冲突与漂移（本文的裁定）

| 冲突点                            | 各方表述                                                                                                                                                                                                                                                                       | 本文裁定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 缺席值用 `null` 还是 `undefined`  | kernel-contract §12.6：值的缺席**只用 `null`**（`Nullable<T>`）；rules.md：对外契约用 `LooseOptional<T>`；renderer-rules.md：renderer 内部**优先 `undefined`**；`types/velaros-globals.d.ts` 头注释：新代码**优先 `undefined`**，仅 JSON/IPC/DOM ref/序列化用 `null`           | **按代码位分档**（§1.5 表）：省略位 = `?`+undefined；值位 = `null`/`Nullable<T>`；renderer 内部缺省态 = undefined；跨界一次归一（`toNullable`/`toOptional`）。三方不是矛盾而是**说的不是同一个位**；唯一真禁令是 `?? undefined` 与来回转换链（有 error 门）。                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 缺席/守卫原语是"全局"还是具名导入 | rules.md、js-ts-code-style.md、renderer-rules.md 多处写"用**全局** `optionalWhen`/`toOptional`/`isPresent`"、"业务日志默认使用全局 `Log.tag(...)`"；rules.md 另写"运行时代码优先使用 `src/shared/extensions.ts` 提供的原型扩展"                                                | **分两半，以代码为准**：① **纯类型别名确实是 ambient 全局**（`Nullable`/`LooseOptional`/`Nullish`/`PlainObject`，实测 `LooseOptional` 零 import）；② **运行时原语一律具名 import**——实测 195 处 `import { AppError } from '@velaros-ai/core/error'`、243 处从 `@velaros-ai/core` 导入缺席原语与 `Log`；`apps/desktop/src/shared/extensions.ts` **已不存在**，`core/extensions` 全局原型污染入口按契约§11 处决清单已拔，Desktop 侧零消费者。故三份文档里"全局运行时原语 / shared/extensions 原型扩展"字样属**文档欠修**（eslint 仍留 5 条 extensions 入口白名单是历史兜底，不代表现行写法），Q 系列顺手修正；`forbid-global-this-velaros-globals` 禁的是 `globalThis.X` 写法，不是要求你改成 import——两件事别混。 |
| "禁 `any`"                        | 多处口头判决                                                                                                                                                                                                                                                                   | **不成立为禁令**：两仓 eslint `no-explicit-any` 均 `off`，存量约 150 处。本文写成"限白名单边界 + 建议加棘轮"（§1.2 / A-1）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `!` 非空断言                      | 直觉上"应禁"                                                                                                                                                                                                                                                                   | **明确许可**：两仓 `no-non-null-assertion` 均 `off`；js-ts-code-style 明写内部不变量优先用局部 `!`，且**不要**为回避 `!` 写一串 guard return。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 文件行数上限                      | 直觉上"应设"                                                                                                                                                                                                                                                                   | **不设全仓硬闸**：全仓无任何行数门，14+ 文件超 1000 行且最大两个是 i18n locale 表。改为 800 行**信号** + 建议只对新增文件设棘轮（§3.5 / A-7）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 单测层                            | Desktop"不设单测层" vs Platform 有 `tests/**/maintained` + `probe:*`                                                                                                                                                                                                           | **按仓分档**（§6.1）：Desktop 判决**不外溢** Platform。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 门覆盖按仓分档                    | 本文附录 A 的门大多以 Desktop 落点书写，易被读成「两仓同覆盖」                                                                                                                                                                                                                 | **按仓分档**：语言级 `code-style/*` 37 条**两仓共依公开包**（判据单源，力度可各自钉）；`velaros/*` 架构族**只在 Desktop**；Platform 的域门（`check:*-arch` / `-schemas` / `probe:*`）**只在 Platform**，本仓无对应物。任何「我们有门吗」先查 Platform `docs/gate-coverage-matrix.md` 与本文附录 A 两张表，别按单仓印象推断。                                                                                                                                                                                                                                                                                                                                                                                     |
| `check:schemas`                   | 部分文档仍列在本仓 check 链                                                                                                                                                                                                                                                    | **已退役**（2026-07-24 拆仓硬切）：schema 完整性门归 Platform 各域自持（`check:*-schemas`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| sibling 仓路径                    | CLAUDE.md（`../VelarOS-Kernel/.../ForgivingSchema.ts`）、`workstreams.json`、`scripts/package-scripts/registry.mjs`、service-rules.md / renderer-rules.md / agent-execution-hardening.md 的"包位置提醒"均指向 `../VelarOS-Kernel`、`-Capabilities`、`-Memory`、`-Model`、`-UI` | **全部是死路径**：磁盘上只有 `../VelarOS-Platform`（唯一权威单仓）。ForgivingSchema 真身 = `../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts`。**已处置（QD 文档总清理，2026-07-30）**：CLAUDE.md、`workstreams.json` 与 `docs/**` 活文档全部修实为 Platform 路径 + 合包新名；`docs/archive/**` 与已归档目录（superpowers / maintenance / refactor）**刻意不动**——路径是历史事实。**剩余欠账**：`scripts/package-scripts/registry.mjs` 第 28 行注释与 `probe:memory` 描述仍写旧仓名（脚本簇领地，无门覆盖，因为 docs/ 与注释都在 arch-guard 路径检查面外）。                                                                                                                                       |
| arch-guard 规则数                 | `packages/arch-guard-velaros/README.md` 写"39 条 code-style"，并列 `prefer-prototype-extensions`                                                                                                                                                                               | **实况（2026-07-30 QI 劈包后实测 `velarosPlugin({}).checks`）：注册总数 71 条**，其中 code-style 家族 **44 条 = 公开包 `code-style/*` 37 条 + 本仓 `velaros/code-style/*` 7 条**、`docs/*` 3 条（link-integrity / path-lowercase / module-docs-index）、其余为架构与领域边界检查。`prefer-prototype-extensions` 已改名 `prefer-emptiness-helpers`，`forbid-double-as-any` 是 legacy opt-in **未注册**（现由公开包导出但不入默认数组）。以 `src/index.ts` 注册数组为准，README 已随 QI 批修正。**注意口径**：这 71 是"注册检查数"，不等于 grep 命中数，也不等于会报违规的检查数（一次全量跑只有 ~28 个检查产出违规）。                                                                                            |
