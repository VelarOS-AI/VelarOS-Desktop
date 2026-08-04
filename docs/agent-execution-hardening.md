# Agent 执行链路统一优化沉淀

> 目的:固化 2026-07 四轮统一优化战役的产出——宽容铁律、单源契约、测试基建、否决判决与坑清单。写新工具、动 agent 链路、或想合并"看起来重复"的代码之前,先读本档。实证基础:288 会话/1460 工具调用的摩擦挖掘 + 每片改动过真机摩擦回归门(10 任务电池零调用失败)。

## 1. 八条宽容铁律(工具参数设计的强制约定)

模型调工具失败的最大来源不是模型,而是苛刻的 schema。以下八条来自真机实证,已代码化为 `@velaros-ai/core` 的
`src/utils/ForgivingSchema.ts`(真身 `../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts`;
7 原语 + 8 语义锁测试),**新工具一律用这套原语拼参数,不要手写硬拒**:

1. **引用集合参数 miss 要回带有效项清单 + 可引用句柄**(1-based 序号;`buildValidItemsHint`)。别让模型瞎猜 id。
2. **互斥参数都传时按优先序收下**(`preferFirst`);**空输入是 no-op 不是错误**(`emptyIsNoop`)。
3. **数量参数(limit/maxChars/maxDepth)一律钳制不拒绝**(`clampedInt`;既有共享原语在 `core/utils/ToolInputBounds.ts`)。传 999 收下当上限,不报错。
4. **模型面 schema 用 `.strip()` 不用 `.strict()`**,判别功能性(discriminated union 判型)除外。
5. **条件必填给安全默认**(`withDefaultNote`),默认值写进参数描述。
6. **缺判别字段从 action 专属字段推断**(`inferActionFromFields`);唯一命中才推断,歧义不猜。
7. **自动过滤器/scaffold 不得静默否决显式意图**(例:计划合并器不得用脚手架步骤覆盖模型手写计划——靠 origin 标记区分)。
8. **系统替模型做的调整要回显**(`buildAppliedAdjustments`):钳了值/给了默认/采了别名,结果里告诉模型。

推论:**完成态引用一律幂等**——`complete_step` 指向已 skipped/已 resolved 的步骤是"确认收尾"不是错误(StepRefs 引擎已实现,真机 F5 五连拒事故的教训)。

### 1b. 可用性分档铁律（工具可见性的强制约定，2026-08 真机事故的判决）

宽容铁律管**参数**，这一条管**可见性**。两条，都来自 game 空间「有分类没工具」那次事故：

1. **`hideWhenUnavailable` 只用于「需要用户动手」的门**——装插件、给系统权限（computer-control
   就是这一档）。隐身是为了不让模型对着自己解决不了的门空转。要动手的是**模型自己**时，
   正解是 **留在发现层 + 给可执行原因**：模型看到「工具在、缺一个前置」，而不是得出
   「这个产品没有这个能力」。反例实锤：六个 game 工具一律 `hideWhenUnavailable: true` +
   可用性合取「工程已存在」，空工程根上整族从 `tooling:map` 消失——模型连搜 8 次
   （game / 3d / scene / cube / engine）零命中、耗时 59 秒，最后退回 `ui:show_widget` 手搓 Three.js。
2. **自举工具不得被自己的前置条件隐身**。一族工具里那个「用来满足前置条件」的工具（`game:scene_edit`
   之于「工程还不存在」），可用性**不许合取**该前置——那是死锁：唯一的出路被出路的前置挡住。
   与 2026 年「浏览器空间未绑站点」那次同形（绑站点需要 browser 工具，而 browser 工具因未绑站点
   隐身）。判据一问：**这个前置条件，模型能不能只用当前可见的工具满足？** 答不能就是死锁。

配套的宿主侧形状：能力工厂对「前置未满足」这一档要**如实回答而不是整体不可用**
（`DesktopGameToolContext.buildGame` 的 bootstrap 档：语义编辑器可用、运行端口 fail-closed），
读路径三态（就绪 / 待自举 / 不可信）不许折叠成 `Source | null`——折叠后「还没建」会被当成
「不可信」拒掉。

3. **运行态前置不许进 `isAvailable`**（第二轮补齐，对抗校验抓出来的）。`ToolContext` 是
   **每一轮只装配一次**的快照（`AgentRunner` 在轮开头调 `buildToolContext`），能力端口对象还被
   `Object.freeze`。所以把「工程已存在 / 运行时已就绪」合进 `isAvailable` 的净效果是：模型在
   turn 1 用自举工具把前置满足了，turn 2 想用的工具**仍然整轮不在工具清单里**，且换页也过同一道
   门（`tooling:map` / `tooling:replace` 一样被拦），只能等用户再发一条消息。更糟的是可用性在轮内翻转
   还会与轮规划快照的失效判据（注册指纹，**不含**运行态）打架——指纹没变，缓存的规划快照会被复用。
   正解两半：
   - **发现层只留会话级门**（「这条会话接入了这族能力吗」），运行态前置改由执行期抛**可执行错误**
     （错误正文必须点名用哪个工具、传什么参数才能解除）；
   - **宿主侧的端口要后期绑定**：`buildGame` 回的是转发门面（`createLateBoundGameToolApi`），
     轮内档位可以从「待自举」翻成「就绪」，于是同一轮里建完工程紧接着就能跑。
     只把某个谓词改成实时读盘**不够**——不可用的运行端口对象本身要换掉。

4. **`hideWhenUnavailable: false` 必须配 `unavailableReason`**。页表上只给一句泛化的
   「工具注册存在，但当前运行态不可用。」，模型读到的就是「此路不通」，于是去搜别的工具或退回
   手搓——与整族隐身同一个结局。留在发现层要成立，就必须同时说清**缺什么、谁来解除**
   （工具契约的 `unavailableReason?: (ctx) => Nullable<string>`，由
   `ToolCapabilityRegistry.listCapabilityPages` 带进页表的 reasons）。

## 2. 单源契约与"别再复制"清单

以下每一处都曾双份/多份维护并**实际发生过漂移 bug**(一边修了 bug 另一边没修)。权威定义已收敛,文件内有警示注释;想复制前先看这张表:

> 包位置提醒：下表所有 `packages/**` 路径都住 **VelarOS-Platform 单仓**——
> `../VelarOS-Platform/packages/{browser,core,agent}` 与 `packages/system`。
> 2026-07-29 并仓时发生**合包改名**（`browser-tools` → `browser/src/tools`、
> `agent-runtime` → `agent`），旧名对照见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。

| 契约/逻辑                         | 唯一权威                                                  | 曾经的漂移                                                                              |
| --------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| ToolBrowserApi / BrowserPageState | `packages/browser/src/tools/Types.ts`                     | getTurnContextSnapshot 单边缺失                                                         |
| SystemToolSystemApi               | `packages/system/src/Types.ts`(app 侧 extends 加宿主专属) | sendNotification 单边、terminateBackgroundTask 签名分叉                                 |
| WorkspaceAuthorizationDecision 系 | `packages/core/src/types/workspace.ts`                    | 四份并存,一份把 notice 退化成 unknown,一份含零读者死字段                                |
| 浏览器坐标恢复                    | `packages/browser/src/tools/TargetActionRecovery.ts`      | 双份双向漂移(covered 短路/异常降级/abort 检查各修一边)+ 双倍截图副作用;增强层只留纯注解 |
| 折叠桩标记                        | `packages/agent/src/agent/context/contextRefEnvelope.ts`  | 曾有 8 种皮各自嗅探,互认缺失导致双重折叠                                                |
| 步骤生命周期引擎                  | `packages/agent/src/tool-library/builtin/StepRefs.ts`     | Plans/Goals 双份;语义差异(failed 是否算已解决)走参数                                    |
| 代码理解运行时                    | `../VelarOS-Platform/packages/development/src/runtime/**` | 语言服务、缓存与路由由 Development 包单一拥有；Desktop 仅注入代码索引宿主 API           |
| 工具事件发射                      | `packages/agent/src/tools/Executor.ts`(emitTool*Event)    | Executor/ControlToolRunner 双份                                                         |

约束两条:

- 包接口加**必选**成员前想清楚:`LocalSystemKernel`(CLI)implements 包接口,会被 break;Electron 宿主专属能力一律 app 侧 `extends`。
- 语义差异**参数化而非静默统一**。四战役修的漂移 bug,多半源于当年"看着一样就复制,后来各改各的"。

## 3. 测试与验证基建(怎么用)

- **真实任务审计**:`bun run agent-lab audit --session <id>` —— 不调用模型，读取生产 span、真实产物、确定性验收与用户反馈；任务结果和执行健康分开判。
- **按需问题复现**:只有高价值问题补齐验收契约与隔离快照后才 `promote` / `replay` 单案例；固定产品电池与 `friction` 门已退役。能力在 Platform 的 `@velaros-ai/agent-lab` 包，本仓薄接入在 `dev/agent-lab/`（见 [agent-lab.md](./agent-lab.md)）。
- **velar-hooks CLI**(`scripts/tools/velar-hooks.mjs`):headless 驱动真实 app(发任务/批准/截图/运行态/压缩/转交),自驱测试遥控器。
- **schema 完整性检查**:原 `bun run check` 链内的 `check:schemas`(旧 `tools/agent-lab/check-schemas.mjs`)已随
  单源硬切整链退役(2026-07-24 B2)——对应包级工具 bundle 构建校验/零参数退化拦截/browser 工具模型面哈希基线
  现归 **Platform 各域自持**(`VelarOS-Platform` 的 `check:<domain>-schemas` + `baselines/`),本仓 `check` 链不再包含该步骤。
- 质量策略:结构规则内置为 check；产品行为从真实任务中评测并按需固化单案例。本仓**不设单测层**(`tests/` 已退役、不要新增)。

## 4. 否决判决存档(别再捡起来)

以下候选经深查后**判定不做**,证据一并存档;重新提起前先推翻当时的证据:

- **tooling:map 结果瘦身**:map 主体是真实工具清单,裁了丢信息;两轮独立分析同结论。
- **browser schema 全量片段化**:审计估计"逐字 5 份",深侦察实测=真重复约 15 字段 + 刻意语境变体约 8 + 分层 transform 差异 3 + 措辞漂移 8;静默统一陷阱密布(判别功能性/语境措辞/钳制与硬拒分层)。快照锁保留为保形基建。
- **exact 层 timeout 硬拒改钳制**:`browserActExactSchema` 全仓零外部消费者,模型面 flat 层已钳制,exact 只见钳后值——死防线,不动。
- _*web_* 蛇形参数改 camelCase_*:`source_id` 入参镜像结果字段名,是自洽岛;单改入参反而制造新的不一致。改要连结果字段+渲染器整链一起(待产品决策)。
- **编辑前置召回门**(ContextCodeEditRecallGuard):已删除,死锁根因见档;**别再给编辑加前置激活门**。

## 5. 坑清单(真踩过的)

- `z.toJSONSchema` 遇到带 transform 的 schema 必须传 `{ io: 'input' }`,否则抛错并让工具**静默退化成零参数兜底**(模型看到没有参数的工具)。
- `export type { X } from '...'` **不把名字带进本地作用域**;本文件还要用的,import 和 export 分开写。
- `@velaros-ai/core` 的正式消费必须先在 **Platform 单仓**通过门禁并随火车发版；跨仓源码联调时运行
  `bun run link:local`（`scripts/dev/link-local-packages.mjs`，权威源写死 `VelarOS-Platform`）后
  **仍需先构建本地包**，避免陈旧 dist 进入验证。
- 并行开发的另一实例(codex)会把 WIP **暂存进 git index**:提交前必查 `git diff --cached --name-only`,pre-commit 钩子还会整文件重暂存,共改文件用 hunk 级过滤 + `--no-verify`。
- renderer 的 HMR 会杀 hook 桥:headless 电池跑一半 fired=0 多半是并行实例在编辑 renderer,不是产品 bug。
- 子 agent 的系统提示词**不进会话归档**(worker-thread-details 只存生命周期);断言提示词内容一律走段渲染层单测,别跟异步归档赛跑。
- 注意力路由的折叠桩 `ref` 必须保持 toolCallId/message:N 形式,否则召回结果回学(blockIdsByRecallRef)静默失联。

## 6. 待裁决与欠账

- **待产品裁决**:工具合并候选(get_browser_workspace_manifest→browser:files、capture_region→export_page、`interaction:confirm` 与 action cards 语义)、改名候选(task/job 混用、get_project_context vs project:read)、web_* 参数风格整链统一。
- **欠账**:并行实例安静后补跑一次干净的摩擦电池(战役四收尾时电池被并行 HMR 干扰,有效案例全部零失败但未取得单跑 10/10)。
- **候选(证据在,可拾起)**:语言导航新语言接入直接用 LanguageService 脚手架;ForgivingSchema 存量工具回迁(低优先,实证摩擦大头已修)。
