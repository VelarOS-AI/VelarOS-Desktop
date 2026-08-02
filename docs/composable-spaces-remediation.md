# composable spaces 重构收口清单

**这份文档是一次性的返工清单，不是长期契约。** 甲乙丙三档清完、真机验收通过之后，把结论并进对应的常驻文档（[code-standard.md](./code-standard.md) 附录 A、[ecosystem-repo-topology.md](./ecosystem-repo-topology.md) §2、[archive/readme.md](./archive/readme.md) 的物理删除表），然后删掉本文。

## 被审对象

| 仓 | 提交 | 规模 |
| --- | --- | --- |
| VelarOS-Platform | `fbfba54` replace workspace tools with composable spaces | 594 文件，+9562 / −28365 |
| VelarOS-Desktop | `4eaa3e359` compose project system and browser spaces | 478 文件，+8857 / −34350 |

改前 HEAD 分别是 `cd60625` / `011d008d3`。合计净删约 4.4 万行。

**两仓八道门全绿**（Platform build/typecheck/lint/test/check:gates，Desktop typecheck/lint/check，均为直接取值的真实退出码，非管道遮挡）。下面每一条都是门看不见的东西——**删掉一整个能力，门一样绿**。

## 产品判决：clean break

**不给旧版本留兼容层。** 旧工具名就是死了，不做别名映射，不做旧会话兼容。

### 这条判决省掉的（不做，直接接受后果）

| 本来要做 | 决定 |
| --- | --- |
| `toolAliases` 注册旧名→新名映射 | 不做 |
| 迁移里的「工具名旧→新」映射表 | 不做（但见 甲-3，方向要反过来） |
| `'workspace-auto-approval'` 会话判别串留旧值分支 | 不做。接受老会话那条便签丢失 |
| `shared/constants/toolRendering.ts` 的历史会话兼容渲染名 | 不做。接受翻旧对话时工具卡退化成通用行 |
| `@velaros-ai/project@2.0.0` 的对外 UPGRADE 迁移说明 | 不做。外部消费者为零 |

### 这条判决**不**豁免的三件事

1. **崩不是断。** 抛未捕获异常把会话永久锁死，不叫「不兼容旧版本」，叫缺陷。断要断得用户看得见、还能继续用。
2. **权限变宽不是断。** 名字对不上时的正确方向是 fail closed，不是回落默认值。
3. **门空转不是断。** 删掉检查、留下只认灭绝旧名的正则，是把探照灯关了。

---

## 甲 · 必修（开不了机 / 断得不干净 / 权限反向）

### 甲-1 主进程启动即崩

`packages/workspace` 拆成四个包，但两份「内联打包」名单只做了 3 条 1:1 改名（`office-tools→office` / `system-tools→system` / `workspace→project`），**新增的第四个包一个字没加**。

| 落点 | 改什么 |
| --- | --- |
| `electron.vite.config.ts:57-70` | 加 `'@velaros-ai/development'` |
| `scripts/dev/devFast.mjs:44-55` | 同上 |
| `scripts/dev/devFast.mjs:286` | fail-fast 改双向 |

证据链（可复现）：

```
$ grep -o 'require("@velaros-ai/[^"]*")' out/main/index.js | sort -u
require("@velaros-ai/development/composition")
require("@velaros-ai/development/runtime")          # 唯二残留的外部 require

$ node -e 'require("@velaros-ai/development/composition")'
ERR_PACKAGE_PATH_NOT_EXPORTED
```

名单里的包被 vite 内联进 bundle，运行期不走 `require`；`development` 不在名单里 → 被外部化 → 而它的 `exports` 每个子路径只声明 `types` + `import`，**没有 `require` 条件**，CJS 在条件解析阶段就死，走不到 Node 22.12+ 的 `require(esm)`。`bun run dev` 与打包版都崩在开窗之前。

`devFast.mjs:286` 的 fail-fast 只查「名单 ⊆ package.json 依赖」单方向，`:278` 注释明写反方向「刻意不判」——所以这条回归无人拦截。改双向。

**不修这条，后面所有真机验收都做不了。**

### 甲-2 老会话：要断得干净，不是崩

| 落点 | 改什么 |
| --- | --- |
| `apps/desktop/src/main/tools/ToolRegistry.ts:361` | `historyToolNames` 进 `createToolTransportNamePlan` 前先按 `isCanonicalToolId` 过滤 |
| Platform `packages/agent/test/toolIdentity.test.ts:31` | 断言改双层语义：注册表来源必须 canonical，历史来源允许未知 |

现在的形状：

```ts
const transportPlan = createToolTransportNamePlan([
  ...visibleEntries.map(([name]) => name),
  ...(options.historyToolNames ?? []),   // ← 不过滤
])
```

`createToolTransportNamePlan`（`packages/agent/src/tools/ToolIdentity.ts:56-61`）对每一项 `assertCanonicalToolId`，非 canonical 即抛。

**关键：这不是加兼容层，是让已有的降级路径能跑。** 同一文件 `:383` 的 `appendHistoryOnlyToolPlaceholders` 本来就是为「历史里有、注册表里没有」的名字写的（`:431` 的 `canonicalToProvider[toolName] ?? toolName` + 空 schema 占位），Platform `ExecutionPolicy.ts:445-448` 的注释直说它存在的理由之一就是接住旧会话残留的历史工具名。它现在**永远跑不到**。

存量实测（两个数据根，`~/Library/Application Support/velaros-desktop/storage/chat` 与 `.data/storage/chat`）：

```
275 个文件含工具调用记录
 64 个 distinct 工具名
  0 个 canonical
top: browser_act / browser_inspect_page / tool_map / tool_read / ws_read / game_scene_edit
```

拿磁盘上真实的名字跑构建产物，6/6 全抛：

```
createToolTransportNamePlan(['project:edit'])                → OK
createToolTransportNamePlan(['project:edit','browser_act'])  → THROW invalid canonical tool id "browser_act"
```

工具名来自不可变归档，每次发送重算，**不自愈**。不过滤 = 每个用过工具的老会话必砖，子 agent 派发与辅助模型任务（压缩 / 起标题 / 转交简报）一并失败。

### 甲-3 权限静默变宽（两处，方向都反了）

| 落点 | 现在的行为 | 应该的行为 |
| --- | --- | --- |
| `SystemConfig.disabledToolNames` | 用户刻意关掉的工具（含 `system:run` / `project:run` 这类破坏性的）名字对不上 → **全部恢复启用**，界面看不出发生过 | clean break 不做名字映射，但要给用户一次可见提示：「你此前关闭的 N 个工具因改名已失效，请重新确认」 |
| `apps/desktop/src/main/agent/custom-agents/CustomAgentFileStore.ts:40` `parseToolCategories` | 旧类别 id 全不认识 → 过滤后全空 → 返回 `null` → 语义变成「没声明」→ 回落 base 默认类别集。**用户显式收窄成只读的自定义 agent，升级后权限反而变宽** | 「全不认识」必须与「没写过」区分：前者保守收窄（空集），后者才回落默认 |

第二条与 clean break 无关，是纯粹的缺省值分档缺陷——同一个 `null` 表达了「没写过」和「写了但一个都不认识」两种含义。

### 甲-4 `interaction:ask_user` 漏改名（四处 + 一处）

工具真名本次从 `ask_user` 改成 `interaction:ask_user`（`UserActionCard.tool.ts:335`），四个白名单字面量没跟：

```
Platform packages/agent/src/agent/SoloRunPlanPreparer.ts:172 / :192 / :214
Platform packages/agent/src/execution-modes/ExecutionModeRegistry.ts:62
Platform packages/agent-lab/src/detect/Builtins.ts:43   InteractiveToolNames
```

`isCanonicalToolId('ask_user') === false`，而 `defineToolContract` 无条件 `assertCanonicalToolId`——**这个字面量永久死了，不可能有工具叫这个名**。同一批数组里所有兄弟成员都换成了 canonical id（`update_plan→plan:update`、`tool_read→tooling:read`…），只有它漏了。

后果：每个新会话的**第一轮**（bootstrap 阶段）拿不到追问卡，恰恰是需求最含糊那一轮；方案模式下曝光集里一个交互工具都不剩，而 `Proposals.tool.ts:102` 仍明写「先用 `interaction:ask_user` 收集会改变方案主方向的信息」。

> `UserActionCard.tool.ts:297` 与 `:385` 的 `'ask_user'` 是 **cardId** 不是工具名，两者自洽，**不要动**。

---

## 乙 · 应修（能力与质量防线）

### 乙-1 `project:edit` 写盘前恢复校验

旧路径 validate 失败就不写盘；新路径直接落盘。已机械复现：同一笔改动 `validate()` 报 `ok:false / JSON 校验失败`，`applyEdit()` 照样把 `{ "name":"demo",,,BROKEN }` 写进磁盘。

- 把 `validate` 调回 `applyEdit` 之前（至少 adapter 级语法校验）
- 重新注册 `validationPlugin`——现在**零注册点**，`tscValidator`（`validation/command.ts:97`）因此是死代码，即便把 validate 调回来 tsc 诊断也不会回来
- 恢复 `confirmRisk` 对破坏性操作的门控：`create_file` + `overwrite:true` 现在**一次调用无声覆盖**已有文件
- 恢复 `SCOPE_VIOLATION` 自动拆分：现在 21 个文件硬失败、无 nextActions、无降解重试，而 schema 自己写着 `.max(100)`

旧执行体 `commitGating.ts`（342 行）整删无替身，全套门控词汇（`needs_model_review` / `confirmRisk` / `editPreflight` / `autoApply` / `split`）在两仓已零命中。

> `autoFix` 删除**无实质损失**（`registerFixer(` 全仓零命中，FixerRegistry 恒空，旧分支永远 no-op），不用补。

### 乙-2 `project:edit` schema 补回 4 种真能力

判别联合 17 → 9。这 4 种是真能跑出 patch 的活能力，现在模型永远够不着：

- `replace_symbol`（mode=body）
- `insert_around_symbol`
- `add_import`
- `remove_import`（named-only 移除也对）

模型现在给 TS 文件加一条 import 只能靠 `prepend_text` 或锚点插入猜位置——**能改成、不报错、用户看不见异常，但同模块会产出重复 import 行**。

> 另外 4 种（`insert_text` / `insert_before_symbol` / `insert_after_symbol` / `custom`）改前就是死面：三者都要 `targetId`，而 `targetId` 唯一来源 `resolveTarget` 从来没有模型面工具，调用必然 100% 失败；`custom` 无 handler。**删这 4 个是净收益，不要补回来。**

### 乙-3 `project:diff` 暴露回来

内核 `project-kernel.ts:1554` 实现现成，只是没人暴露。现在 `project:edit` 只回 `changedFiles + revisions`（无 diff、无 changedLines），而 `project:rollback` 又要 `transactionId`——「改完看看到底改了什么，不对就回滚」这条闭环里**中间那一步物理上不存在**。

`ProjectKernelPort` 同样仍声明 `stat` / `listSymbols`（`:437` / `:665` 实现俱在），按需再暴露。

### 乙-4 System 空间补回环境自述入口

8 个诊断/项目发现工具整族删除：`get_system_overview` / `discover_projects` / `list_recent_projects` / `infer_active_project` 等。后端一起蒸发 1421 行（`system/domain/{Project,ProjectScoring,DevEnvironment}.ts` + `system/storage/Logs.ts`），`ToolContext['system']` 的 8 个契约方法全消失。

**减损项**：8 条里 7 条在整个录制语料中零调用，只在每轮白吃 schema token。所以：

- 补 `get_system_overview` 等价物（或给 System 空间加一个 System-scope 的 roots/capabilities turn-context 源）
- 其余 7 条作为 page-in 面而非常驻面，或不补
- **必须同时改回 agent-lab 的判据**：`dev/agent-lab/Catalog.ts` 里 SYS1-diagnose / SYS3-summarize-dev 两条 leg 的 prompt 一字未改（仍写「诊断当前开发运行时环境」），`requiredTools` 却被同批改软了。**那是把账做平，门以后永远发现不了这个缺口。**

`ProjectDiscoveryService` 活着但只挂 IPC 给 UI（`DesktopSpaceService.ts:389` 一处），模型零入口；最近活跃度打分（吃命令流水 + 后台任务 + git status）没进幸存的 store，只留 `mtimeMs`。

### 乙-5 改名漏改簇

逐条都小，合起来面不小。同一根因：145+ 个工具全域改名，人工替换有遗漏。**下列名字我逐个验过 `isCanonicalToolId`，全部 `false`，即永久死名。**

| 落点 | 坏了什么 |
| --- | --- |
| `apps/desktop/src/main/agent/DesktopAgentRoles.ts:28` / `:62` `include: ['grep','bash']` | 真名是 `system:search` / `system:run`，下游只 filter 不报错 |
| Platform `packages/agent/src/agent/CodingSessionTracker.ts:1365` `toolName !== 'bash'` | 同一行的 `ws_run_command` 改成了 `project:run`，`bash` 没改。System 空间的验证命令不计入 `passedVerification` |
| `toolCallRenderGrouping.ts:8` `'request_confirmation'` | 真名 `interaction:confirm`。确认卡失去「永不折叠」保证，可能被折进折叠组——用户看不到要点的确认，会话看起来卡住 |
| `messageFileChangeSummary.utils.ts:49` `toolName !== 'write'` | System 空间写文件的内联 diff 预览永不生成 |
| `appResourceToolVisibility.ts:8` `codegraph: ['code_graph']` | 插件页「装了才解锁」映射匹配不到任何工具（16 个 `code_*` 已收敛成 `development:query-code`） |
| Platform `packages/ui/.../toolPresentationCatalog.ts` 缺 `system:*` 精确名条目 | `system:run` 不再出终端卡（stdout/退出码），`system:write` / `system:edit` 不再出 diff 卡 |
| `ScheduledTask.tool.ts` 8 处模型可见散文 | `:465` 是 taskId 找不到时回给模型的错误消息「请先用 `list_scheduled_tasks` 核对」——模型照做 → 第二次失败 → 一步可恢复变打转 |

**一条系统性结论**：传输名是每次请求的编译产物（canonical `x:y` → provider `x__y`），**任何在提示词里硬编码工具名的写法现在都对不上**，写 canonical 也不行。`apps/desktop/src/main/tools/**` 里这类串约 48 处。这正是丙-1 那道门要守的。

### 乙-6 下划线服务器名的 MCP server 整台静默跳过

`Platform packages/agent/src/tool-library/mcp/mcpToolTranslation.ts:64 buildMcpToolName` 给 server 段用了允许下划线的字符类，但 canonical id 的 **namespace 段不许下划线**：

```
my_server/search → mcp.my_server:search → isCanonicalToolId=false → 整台 server 的工具一个都不出现
```

用户配了 MCP、进程也连上了，工具全无，界面零诊断。

- server 段字符类去掉 `_`（改用 `-` 归一）
- catch 把原因回给 UI，不要静默

---

## 丙 · 门与账（防同类再发生）

### 丙-1 补回「工具名引用必须真实存在」这道门

本次删掉了 `packages/arch-guard-velaros/src/checks/prompts/`（`workspaceToolNameReferences.ts` + `index.ts`）整组，无替身。在一场把工具全改名的重构里删掉它，等于把最该开的探照灯关了。

**不能原样恢复**——那份硬编码的是 `velaros_workspace_*` 这批已灭绝的旧名，恢复了也是空转。要重写成：

> 任何模型可见字符串里出现的工具名，必须 `isCanonicalToolId` 且能在注册表里查到。

**这一道门能同时抓住 甲-4、乙-5，以及丁档里一半的条目。** 优先级高于本档其余各条。

顺带：策略白名单成员（`SoloRunPlanPreparer` / `ExecutionModeRegistry` 那批数组）也该进同一道门——`assertCanonicalToolId` 是现成的。

### 丙-2 `toolFileBoundaries.ts:403` 现在是绿的但什么也不检查

`findWorkspaceToolNameDescriptionViolations` 的正则只认 `velaros_workspace_*` / `ws_*` 这批已灭绝旧名，全仓零命中。**要么更新成 canonical 语义，要么删掉——不能留着假装在守。**

### 丙-3 基线棘轮往回拨

Platform `.arch-guard/baseline.json` 新增 12 条，7 条是纯改名（旧路径同名同规则被移走），**5 条是真·新冻结**。其中 3 条落在**路径没变**的文件上，是新写的违规被冻进去而不是改掉：

```
packages/game/src/core/editor.ts:937 / :1336   prefer-table-branching   (改前该文件零冻结条目)
packages/game/src/runtime/phaser-projection.ts prefer-table-branching
packages/serve-host/src/permission-policy.ts   prefer-table-branching
```

`editor.ts:937` 的原文：`"target" maps 2 outcomes through repeated if branches ('project','assets'). Use switch for repeated explicit outcomes.` —— **改成 switch，不是冻。**

另两条（`packages/project/src/core/project-kernel.ts`、`packages/office/src/wordTool.ts`）是文件整体搬家带来的，可接受。

同时：**Platform 侧的 `arch-guard run` 还没加 `--no-prune-stale-baseline`**（Desktop 四个入口已加）。`run` 默认 prune 会把指纹失配的冻结条目删掉并回写，是「报告绿、实测红」的机制来源。Platform 的 `check:code-style` 已经是只读的 `verify`，但 `check:code-style:report` / `:fix` 仍走 `run`。

### 丙-4 恢复「模型可见工具契约快照」为 check 链的一道门

Platform 共删 193 个 test case，其中 6 组是**机械证明归零但代码全活着**：

| 归零的不变量 | 代码状态 | 回归后表现 |
| --- | --- | --- |
| 模型可见工具契约快照（工具名清单 + editOperationTypes + 40000 chars 预算）+ 5 条提示词-schema 护栏 | — | schema 漂移、描述膨胀、typed example 与自身 schema 不一致，全部无机械信号 |
| GB18030 / 无 BOM UTF-16LE 往返 + LF↔CRLF 自适应（11 条） | `utils/text.ts` 262 行逐字节相同 | 对中文 GB18030 源码或 Windows CRLF 文件编辑时静默写坏编码/换行 |
| 事务原子性 / 回滚 / 并发写队列 / rebase（10 条） | `lock-manager.ts` 108 行 + kernel 全在 | 崩在中途留半写文件；并发两轮编辑互相覆盖 |
| batch 调度器：依赖图 / 并发上限 / worker 回填 / 环检测（6 条） | `batch/runner.ts` 276 行，挂在内核公开接口 | 多文件批量乱序、死锁或静默跳过依赖任务 |
| `revisionStrategy` 双策略（4 条） | 6 处仍在用 | 无护栏 |
| system 工具「不得写进 active project root」双闸（3 条） | 断言函数整体不存在了 | 替身是空间隔离，而那条替身路径全仓零测试 |

**第一行是门不是单测**（仓库文档自己写死的门禁），必须恢复进 check 链。其余五组按仓库既定策略（不设单测层）不回填单测，进丁档留账。

### 丙-5 计数锚点对齐

`docs/code-standard.md` 两处写「71 条注册检查」，实测已是 70；CLAUDE.md 写 70（歪打正着变对）。两份文档现在互相矛盾。**这类计数正是发现「门被悄悄摘掉」的锚点**，不能让它烂着。

### 丙-6 文档三件事

**① 把三份被就地改写的历史档改回去。** 这次不只是删，还有**就地改写执行记录**：

- `docs/superpowers/plans/2026-07-07-bundled-skills.md`：记的是一条**实际执行过的 rg 命令**并附结论 `(no matches)`，命令里的 `show_widget` 被改成 `ui:show_widget`——结论是旧命令的结论，这条 `[x]` 验收记录现在是假的
- `docs/superpowers/plans/2026-07-03-ipc-runtime-validation.md:218` 的 `Observed:` 段记的是当天真实跑 typecheck 观察到的报错文件，路径被改
- Platform `docs/memory/memory-tree-revision-notes.md` 的评审结论 `save_memory` 改成 `memory:save`

[archive/readme.md](./archive/readme.md) 的铁律「历史档里的路径与包名不修实……改掉等于伪造历史」本次一个字没动，但执行记录本身被改写了。**以后追溯「当时到底是什么形态、当时验过没有」时，档案会说谎——而这正是这批档案存在的唯一理由。**

**② 归档注册表补账。** `docs/superpowers/` 从 39 份掉到 11 份（删 28 份 13643 行），另有 13 份 `docs/` 活文档整份删除；而 [archive/readme.md](./archive/readme.md) 的「已物理删除」表仍只有 1 行。其中两份是**三天前刚做过明确保留判决**的（`multi-workspace-crew-runtime.md` 654 行「正文保留作历史决策记录」、`tool-surface-profiles.md`）。

**③ 三份活文档的唯一记载要捞回来**（这三份主题今天仍活着）：

| 已删文档 | 仍在跑的东西 | 失去的唯一记载 |
| --- | --- | --- |
| `tool-surface-profiles.md`（270 行） | `ToolSurfaceProfile` 横跨 Platform 8 个文件仍在运行 | 三条正交轴、「表面复杂度不得做成第二套外层控制面」判决、Surface fallback 表、「normalize 只做参数转换不得有副作用」 |
| `office-tools-hardening.md` | Office 工具族仍在（只是改名） | 「分类 `scope:'system'` × 可用性 `hasWorkspaceRoot()` 互斥导致整族在任何空间都不可达」的判据；「授权门只做根路径全等比较导致子目录写入误拒」与 `isPathInsideRoot` 修法 |
| `dev-environment-context-plan.md`（555 行） | agent-lab SYS1/SYS3 编排链（见 乙-4） | `:477` 的编排链定义 |

**④ [ecosystem-repo-topology.md](./ecosystem-repo-topology.md) §2 包名对照表补三条改名**（`workspace`→`project`/`system`/`development`、`office-tools`→`office`、`system-tools`→`system`）。CLAUDE.md 指着它当权威全表，而现在**既没有旧名残留可 grep、也没有对照表可查**——codex 把 docs 里所有旧包名全量替换掉了（改前 18 份文档 40+ 处 → 改后零命中）。这是最容易让下一个人（或下一个 AI 实例）全找不到的一条。

**⑤ Platform 两处 `system-control` 字面量**：`packages/system/src/Types.ts:183`、`packages/serve-host/src/tool-gateway.ts:199`。文档已全改成 `system`，代码没跟——文档跑到代码前面了。

---

## 丁 · 看板（不阻塞，但要留账）

1. `run_verification_plan` 删除，`ProjectVerificationService` 成零调用死服务但仍在 `Runtime.ts:126` 被 new。模型失去分档收尾验证，只能自拼命令串
2. git 三工具删除（**有成文判据，方向对**），但沙箱模式下 `executionRootBranch` / `sourceRootBranch` / `sourceRootHead` 三字段无替身，git 专用工具卡失去输入
3. `suggest_system_tool_install` 蒸发（改名时只搬了兄弟工具），下游 IPC + 渲染卡 + `createSystemToolInstallSuggestion` 端口全留成孤儿。模型发现缺 rg/jq/ffmpeg 时无法申请安装
4. `projectProductConversationForUi.ts:86` 的 UI 类别闭集漏 4 个 system 子类（TS 抓不到，Set 装子集合法）→ `categoryId` 静默置 undefined → 设置页这四类中文界面显示英文
5. `@velaros-ai/project` exports 17→9，但 `src/{mcp,presets,providers,testing,velaros,cli}` 六个子树仍编进 dist = 不可达死负载；`./mcp` 对外能力面无声消失
6. `system/storage/Logs.ts`（237 行，三源日志聚合 + `readRecentLogs` 端口）整删无替身，属 乙-4 的叶子
7. CLI 连接器三工具（`github_cli` / `lark_cli` / `gmail_cli`）整族摘除。**有成文判据**且被 canonical 规则逼着必须动手，但 i18n 仍写「就绪后无需开关即可使用」在说谎
8. office/system CLI 入口删除但 `bun.lock` 仍声明两个 bin，`node_modules/.bin` 留悬空软链
9. 新包 `@velaros-ai/development` 连 `check` / `lint` 都没有，也无 `check:development-arch` 挂链——它装的是从 Desktop 主进程搬过去的语言导航 / TS 宿主，在 Desktop 时受全套 arch-guard 覆盖，搬过去只剩包集合冻结
10. Platform 18 份包内文档（2195 行）删除，4 份新 README 合计 134 行。API 类删除与既有判决一致，接不住的是 `BATCH_CONCURRENCY.md`
11. 丙-4 表中后五组归零的机械证明（编码往返 / 事务原子性 / batch 调度 / revisionStrategy / system 双闸）——按仓库策略不回填单测，但要有人知道它们没了

---

## 删得对的部分（别让人以为整场重构都有问题）

净删 4.4 万行，**大部分是真冗余，方向正确**。以下已机械确认无损：

- **工具改名 1:1 无增减**：browser 61（57 个 `browser_*` + 4 个 site）、computer 6、office 9、memory 4、knowledge 3、scheduling 6、goal 3、plan 2、job 3、directive 3、tooling 3、context 2
- **能力收敛而非删除**：16 个 `code_*` → 1 个 `development:query-code`，22 个 action 逐个实现且 `parsed satisfies never` 咬合
- **删的是真死码**：`ControlToolRunner.ts`(452) + `tool_reflect`（改前无任何注册）；9 个 `ws_*` 两步预备/提交仪式工具（改前 Desktop 就没注册）；`autoFix`（FixerRegistry 恒空）；`treeSitterPlugin`（原注释写明是占位适配器）；`project:run` 的 `allowRepeat`（依赖的 `validationInterpreters` 本就无提供方）
- **Desktop 删掉的 25 条测试全部读已搬走的 `extensions/velaros-web-agent/**`**，旧 HEAD 上已经全是 ENOENT 失败。删了反而解开一条 bun `node:test` 级联
- **契约面做得干净**：IPC 通道 269 → 269，52 删 52 增逐条 1:1，全部走枚举无字面量旁路；`SenderSecurity` 高危白名单 16 删 16 增无一漏；`RequestValidation` 22 删 22 增
- **config 迁移 003 是正面样板**：按 `configSchemaVersion` 游标只跑一次，已登记进 migrations 表，编号连续

---

## 执行顺序与真机验收

```
甲-1 → 启动 → 甲-2 / 甲-3 / 甲-4 → 真机一轮 → 乙 → 丙 → friction 门
```

甲-1 不修什么都验不了。修完甲之后的真机顺序：

| 步骤 | 验哪条 | 看什么 |
| --- | --- | --- |
| 启动 app | 甲-1 | 开得了机 |
| 打开一个改名前的老会话，发一句话 | 甲-2 | 不抛异常，旧工具卡退化成占位而非锁死 |
| 新开一个会话，看第一轮工具面 | 甲-4 | `interaction:ask_user` 在列 |
| System 空间跑一条命令 | 乙-5 | 出终端卡（stdout + 退出码） |
| project 空间做一次故意写坏语法的编辑 | 乙-1 | **不落盘**，返回诊断 |
| 最后 | 全部 | `bun run agent-lab run --suite friction` |

## 本轮审查的边界（哪些结论需要真机才能确认）

全程只读、未启动 app、未跑 `arch-guard run`、未跑 friction 门。以下缺最后一跳：

1. 甲-1 的 Electron 崩溃现场——抛错在模块解析层已由 plain node 实证，但没有 Electron 内的崩溃日志
2. 甲-2 抛出后用户看到的是报错卡、白屏还是静默失败，未验
3. `project:edit` 新返回形状下的工具卡渲染：`FileChangeToolRender.tsx:86/105/128` 仍在渲染 `needs_model_review` 分支，而新返回既无该 status 也无 `transactions[]`——是否成死渲染，缺一次真机截图
4. `DesktopAgentRuntimePolicy.ts:230-257` 的新 `getResidency` 把非本空间常驻的 mod 工具整体塞进 `excludedToolNames`，比旧行为更紧。可能是有意的，需真机确认 Project 空间里 System 工具还换不换得进来
5. 仓库外的用户数据：userData 下 `storage/skills/*.md` 的 `allowed-tools` frontmatter、项目级 `.velaros/skills`、已安装的第三方 mod manifest——都按工具名/类目名写死，在这次改名射程内，仓内无法验证

## 审查方法（可复现）

- 六维并行找（能力删除 / 运行期链路 / 契约与落盘 / 文档与门 / 测试覆盖 / 静默降级）→ 跨维去重 → 前 8 条过两视角对抗复核（证伪视角 + 影响视角，任一票 REFUTED 即毙）
- 51 条去重发现中**只有 8 条过了对抗复核**（全部存活、0 条被毙），其余 43 条是单报告者自评，**严重度未经复核**
- 甲档三条由人工独立复现，命令与输出见各条正文
- 门的真实退出码必须直接取值：`cmd > log 2>&1; code=$?`。写成 `cmd | tail -N; echo $?` 取到的是 `tail` 的退出码，**恒为 0**——本轮第一次采集正是栽在这里，八道红门全报成绿
