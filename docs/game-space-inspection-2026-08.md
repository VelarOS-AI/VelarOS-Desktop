# game 空间真机巡检 + agent 首跑报告（2026-08-08）

> **2026-08-08 复盘更新**：当天连修四条并全部真机复验——
> AGENT-1（序列化）、AGENT-2（陈旧状态）、UI-1（工具条塌陷）、AGENT-11（脚本契约静默失败）。
> 见各条目的「已修复 / 已定位并处置」小节。
>
> **2026-08-08 第二批**：见「七、静默失败族清扫」——AGENT-13（键位归一成 Phaser 键码表里
> 不存在的名字 → 恒 false 的空 Key；逐项核表核出 20 处错）外加同族 13 条已修 / 3 条挂账。
> 到此这一族在 game 空间已连出三条，共同形状：
> **查表 / 归一 / 转换后不校验结果，拿着空值继续跑，回执照报成功**。
>
> **这一轮最值得记住的不是任何单条 bug，而是它们的排列**：
> 序列化坏 → 坐标读不出来 → 没人能发现输入其实没生效 → 输入没生效又被脚本的防御式
> early return 捂成"零报错"。**每修好一层观测，下一层的假象就现形一次。**
> 最后 `game:input` 被证明**从来没坏过**，坏的是无处可查的玩法脚本契约。

**总判（修复后）：闭环通了——AI 能建、能跑、能观察、能自证。**

首跑时的判断是"能跑通，但闭环验证是断的"：AI 从空目录建出真能玩的 2D 游戏并渲染出画面，
却因为 `game:query_state` 读不出坐标而无法自证"方块动了没有"，空转 20 余次调用后被执行门拦停。
修完 AGENT-1 / AGENT-11 之后，同一条闭环实测走通：
`game:input` 长按 1 秒 → 坐标 320 → 520（+200px，与 200px/s 吻合）→ 截图可见位移。

**剩下的欠账主要是"可发现性"而非"能力"**：契约无处可查（AGENT-4）、
schema 报错没信息量（AGENT-3）、`game:run` 会挂死（AGENT-12）。

- 巡检环境：本机运行中的 dev app，mod `velaros.game` 已启用（v0.1.0）
- 会话：`game-inspect-1`（space=game，root=`/Users/mac/VelarOS-Playground/game-inspect-1`）
- 截图目录：`/Users/mac/VelarOS-Playground/shots/`（本机产物，未入库）
- 工具链：`node scripts/tools/velar-hooks.mjs`

---

## 一、结论速览

| 分级 | UI | Agent/工具 | 合计 |
|---|---|---|---|
| P0 | 0 | 3 | **3** |
| P1 | 4 | 5 | **9** |
| P2 | 4 | 4 | **8** |
| 合计 | 8 | 12 | **20** |

其中 **4 条已修复**（AGENT-1 / AGENT-2 / AGENT-11 / UI-1）；
AGENT-11 与 AGENT-12 都是修完前面几条之后才暴露出来的——**每修好一层观测，下一层的假象就现形一次**。

最严重三条（均已修复，见各条「已修复」小节）：

1. ~~**P0** `game:query_state` 的嵌套字段全被序列化成 `"[object Object]"`~~ → 已修复（AGENT-1）
2. ~~**P0** 回合上下文把过期的「游戏已停止」注入模型，模型据此跑去重启~~ → 已修复（AGENT-2）
3. ~~**P1** 运行态工具条身份区被挤没、调试按钮被裁~~ → 已修复（UI-1）

**修完后的头号欠账**：**AGENT-4 —— 补一份 game 脚本/场景编写 skill**。
它是 AGENT-11 的上游（契约无处可查才会猜错），也是 AGENT-3 的上游；
模型第一步就主动去找 `skill:game-scene-authoring`，而它不存在。
~~其次是 **AGENT-12**：`game:run` 能无限期挂起把会话焊死，abort 都救不回来。~~
→ **已修复**（2026-08-08，见该条「已修复」小节）：根因是每会话串行队列被一个永不 settle 的
页面求值占死，不是 game 包自己的问题。

---

## 二、UI 巡检

### UI-1（P1）运行态工具条：身份区被挤没 + 右端按钮被裁

**现象**：未启动时工具条是「游戏开发 ＋ 未启动药丸 ＋ 缩放」（`crop-stage-header.png`）。
一旦游戏跑起来，控件从 1 个涨到 8 个，左侧的**工程名与运行状态药丸整块消失**
（`g4-toolbar-left.png`：面板左缘紧挨着「停止」按钮，什么都没有），
同时最右侧的调试(bug)按钮**被面板右缘裁掉一半**（`g3-toolbar-right.png`）。

**疑似落点**：`apps/desktop/src/renderer/src/styles/features/game/GameWorkspaceStage.module.css`
`.toolbar`（`justify-between`）/ `.identity`（`min-w-0`，可压到 0）/ `.controls`（`shrink-0`，不让步）。
控件总宽超过面板时，identity 先被压没，controls 再溢出被裁。

**建议**：这正是 `GameStageToolbar.tsx` 头注释声称要解决的问题（"标题删掉，改成工程名 + 当前场景"），
运行态却恰好把它丢了。需要一条窄宽度降级策略。

#### ✅ 已修复（2026-08-08，Desktop）

`GameWorkspaceStage.module.css`：`.identity` 给出宽度地板
（`flex-basis: 10rem; min-width: 8rem` + 可收缩，工程名 truncate、状态药丸本就 `shrink-0` 恒在）；
`.controls` 去掉 `shrink-0` 改 `flex: 1 1 auto`，放不下时用它自己那条 `flex-wrap` **换行**，
不再挤掉身份区、也不再溢出被裁。

**证据**：真机截图 `fix-toolbar-full.png` —— 左侧「**game** ＋ 绿色"运行中"药丸」回来了，
控件分两行（停止/重启/重载/Main ＋ 缩放/截图/DevTools/调试），
**最右侧调试按钮完整可见**（修复前被面板右缘裁掉一半）。

### UI-2（P1）侧栏聊天：末条消息被 composer 压住

**现象**：长回合结束后，最后一条 assistant 消息的标题行**半截压在 composer 卡片下面**
（`g5-bottom.png`），滚动没有停在"贴着输入框上沿"的位置。短回合（单工具调用）能正常钉底，
说明是长内容流入时的钉底判定问题，不是恒定缺失 padding。

**建议**：查 game/browser 侧栏 chat pane 的滚动容器底部留白与钉底判定。

### UI-3（P1）浮动滚动导航遮挡正文

**现象**：聊天区右侧的浮动导航（置顶/上/下/置底 + 定位）**压在正文上**，
遮住表格右列与行尾文字（`crop-chat-overlap.png`、`g6-chatpane.png`：
"预制卡片：插件开启、表单、确…" 的"确"被吃掉，"200px/s 速…动"被截断）。

**注意**：**不是 game 专属**——browser 空间侧栏同样如此（`g8-browser.png`）。
但 game 空间恒定是"画面在左、聊天在右"的窄栏布局，所以这里必然撞上。

**建议**：窄栏下浮动导航应移出内容列（贴面板外缘/滚动条槽），或给内容列留出对应右内边距。

### UI-4（P1）Mods 页：game 恒显「部分加载 / 1 项异常」且无从得知原因

**现象**（`velaros-window-window-1786161902120.png`）：卡片标「部分加载」，
页头计数「1 项异常」。卡面**没有任何展开项说明为什么**。

**真实原因**（headless `mod list` 才读得到）：
> mod「velaros.game」贡献了 turnContextSources 轴，但 Desktop 还没有把这条轴接进任何运行时消费者：
> 本轴的贡献已被裁剪，今天不会生效。

**落点**：`ModsPage.tsx` 的 `issueCount` 把 `status === 'partial'` 计入异常；
`overview.packs[].reasons` 已有完整人话解释，但页面不渲染它。

**建议**：两条独立处置——① 把 `reasons` 摊在卡上（或折叠区）；
② 见 AGENT-2，这个 partial 本身是真欠账，不该长期挂在用户眼前当噪音。

### UI-5（P2）空态短提示悬在顶部

**现象**：空目录时画面区只有两行字，却顶在整块区域的最上沿，下方一大片空白（首屏截图）。

**落点**：`GameWorkspaceStage.module.css` `.emptyOverlay` 是 `flex justify-center`（只水平居中），
没有垂直居中；`.emptyState` 被拉满高度。长摘要档需要顶对齐+滚动，短提示档不需要。

**建议**：`EmptyNotice`（三档短提示）单独给垂直居中，摘要档保持顶对齐。

### UI-6（P2）未启动时缩放控件仍可点

**现象**：没有工程、没有画面时，工具条仍渲染「− 53% ＋」，53% 是对一块并不存在的画布算出来的适应值。

**落点**：`GameStageToolbar.tsx` 的 `.zoomGroup` 无条件渲染（其余控件都按 `running`/`canStart` 收敛）。

**建议**：与其它控件同口径，无画面时不渲染。

### UI-7（P2）行内代码 chip 折行后背景断成两块

**现象**：窄栏下 `interaction:show_action_cards` 从中间折行，chip 圆角背景裂成上下两个错位方块
（`crop-chat-overlap.png`）。

### UI-8（P2）`Agent execution was blocked.` 是未翻译的英文裸串

**现象**（`g7-card.png`）：中文界面里弹出这一句英文 + 红叉，**不说为什么被拦、也不给下一步**。

**建议**：走 i18n，并带上拦截原因（步数上限/循环检测）与补救建议。

### 巡检过程中排除的项（**不是 bug**）

- **会话行图标**：gamepad 图标正确（`c-sidebar.png`），走通用 `WorkspaceSpaceIcon` + descriptor `iconName: 'game-controller'`。
- **设置页无 game 残留入口**：8 个 tab（偏好/系统/权限/AI 模型/记忆/桌面宠物/扩展/工具）均无 game 专属项；
  「工具」tab 下「AI 游戏引擎 已启用 6/6 · 常驻 6」是正常的分类展示（`c5-tools-lower.png`）。
- **顶栏那条孤零零的蓝色小横条**：system 空间同样存在（`c3-top-system.png`），是全局窗口 chrome，非 game 问题。
- **工具调用折叠成「已处理 N 秒 / 调用了 N 次工具」**：browser 空间行为一致（`g8-browser.png`），全局设计，非 game 掉队。
  （代价是 game 空间看不出"AI 刚对我的游戏做了什么"，可作为产品议题另议。）
- **暗色模式**：renderer 全仓 `prefers-color-scheme` 命中 0 处，应用目前只有浅色，此轴 N/A。
  舞台的深色画布区是刻意的 surface，不是暗色主题。
- **空态文案本身**：三档前置（未读回/未绑目录/清单缺席或损坏）各说各话，符合 `GameStageEmptyState.tsx` 的设计判决，做得好。

---

## 三、Agent 首跑

任务：「创建一个最小可运行的 2D 游戏项目：一个方块用方向键移动。建好后运行它并截图确认画面。」

**结果：游戏真的建出来并渲染了**（`velaros-window-game-inspect-1-1786162587583.png`：
深色画布上一个蓝色方块，调试角标 `scene:main · entities 1 · visible 1 · selection:none · errors 0`，
120 FPS，零运行时错误）。产物落在 `/Users/mac/VelarOS-Playground/game-inspect-1/`：
`game.project.json` / `scenes/main.scene.json` / `scripts/player.js` / `assets/assets.json`。

**但代价是 62 次工具调用，其中 20 次失败**，末尾被执行门拦停。

### AGENT-1（P0）`game:query_state` 读不出坐标：`"[object Object]"`

**现象**：`select=entity` 返回

```json
"transform":{"position":"[object Object]","rotation":0,"scale":"[object Object]"},
"tags":"[Circular]",
"body":{"kind":"dynamic","velocity":"[object Object]","blocked":"[object Object]"}
```

标量（`rotation`/`layer`/`order`/`gravityScale`/`kind`/`shape`）**全对**，只有嵌套对象和数组坏掉。
模型自己在 `context:distill` 里记下了这条："position 序列化为 [object Object]，无法直接读数值坐标"。

**后果**：这是**闭环验证的死穴**。模型为了确认方块移动，反复
`game:input` → `game:query_state` → `game:screenshot` 循环了 **6 轮**（调用 45–61），
每轮拿到一模一样的 `[object Object]`，最后被执行门拦停，任务以 `Agent execution was blocked.` 收场。
game 空间的核心价值主张（AI 写 → 跑 → 观察 → 自证）在这里断掉。

**根因**（已定位到行）：
`/Users/mac/WebstormProjects/VelarOS-Platform/packages/browser/src/core/BrowserEvaluateScriptBuilder.ts`
的 `buildEvaluateScript()` 内联进页面的 `simplify()`（第 76–114 行），两个独立缺陷：

1. **深度上限**（第 96 行）`if (depth >= 4) return Object.prototype.toString.call(value)`。
   路径 `root`(0) → `entity`(1) → `components`(2) → `transform`(3) → `position`(**4**) 正好撞线，
   而标量分支（第 79 行）排在深度检查**之前**就 return 了——这精确解释了"标量全活、嵌套全死"。
2. **环检测误报**（第 98–99、101、106 行）：`seen` 是**一个 WeakSet 沿整棵树传递**，
   记的是"访问过的所有对象"而非"当前路径上的祖先"。`entitySnapshot()` 里 `entity.tags` 与
   `components.tags` 是同一个数组引用，先到先得，后者被误判成 `'[Circular]'`。DAG 不是环。

**链路**：`game:query_state` → `GameProjectRuntime.query()` →
`apps/desktop/src/main/agent/context/GameTools.ts:869 DesktopGamePageHost.query()` →
`browserRuntime.evaluateScript()` → 页面内 `simplify()`。
**Desktop 侧零自研序列化**（`GameTools.ts:940` 原样透传），改动不落本仓。

#### ✅ 已修复（2026-08-08，Platform）

`simplify()` 从内联字符串**提成真函数** `simplifyBrowserEvaluatedValue`（页面侧靠 `toString()`
内联同一份实现），于是它第一次变得可被单测直接调用：

- 深度上限 4 → 8，到顶返回 `'[Truncated Object]'` 这类**一眼可辨的截断标记**，
  不再返回长得像真值的 `'[object Object]'`；标量分支仍排在深度检查之前（这一条原本就是对的）。
- `seen` 全树 `WeakSet` → **路径栈**（进对象 push、出对象 pop）：DAG 共享引用不再误判，真环照旧拦住。

**证据**：Platform `packages/browser/test/core/browser-evaluate-simplify.test.mjs` 新增 11 例
（深层真值 / 上限边界 / 标量穿透 / DAG 共享 / 真环 / 间接环 / 条目上限 / 内联一致性），
browser 42 例全绿；真机 `game:query_state` 现在返回
`"position":{"x":320,"y":240}`、`"scale":{"x":1,"y":1}`，模型直接读出「x=320, y=240」；
浏览器空间 `browser:inspect_page` 复验无回归（example.com 结构化输出 1108 字符，
`[object Object]` / `[Circular]` / `[Truncated` 均零命中，未见体积膨胀）。

<details><summary>当时判断「不顺手修」的理由（保留存档）</summary>

改动虽只 5–10 行，但 `simplify()` 是**所有** `evaluateScript` 的公共出口
（`browser:evaluate`、Extraction/Inspection/PageData 工具、`TargetActionRecovery`、`RecipeSteps`
以及 game 的 query/input/screenshot 探针）。提高深度会放大真实 DOM 输出体积，
唯一兜底闸门是 `maxResultChars`（game 侧传 200_000）；`packages/browser/test/` 下目前
**没有** `buildEvaluateScript` 的测试接住回归。跨仓 + 共享接缝 + 无测试网 = 按巡检纪律记录不动手。

**修复配方**（给接手的人）：① 深度上限提到 8 左右或改走 `maxResultChars` 预算截断，
上限返回值换成可辨识的 `'[Truncated]'`；② `seen` 改路径集（递归返回后 `delete`，或每层克隆祖先集）。
**两条都要改**——只提深度的话 `components.tags` 仍是 `[Circular]`。
改完**必须重建 Platform `packages/browser` 的 dist**：Desktop 的 `node_modules/@velaros-ai/browser`
是指向源码目录的 symlink，而 `exports` 全指 `./dist/*`，不 build 就吃旧产物。

</details>

### AGENT-2（P0）过期的「游戏已停止」被注入模型，导致误判误动作

**现象**：游戏**正在运行**（工具条是「停止」按钮、画布出帧、`query_state` 回 `running:true`），
composer 上方的回合上下文 chip 却并排挂着两枚互相矛盾的芯片（`g2-chips.png`）：

> 〔游戏已停止〕　〔main · 1 个实体 · 可见 1〕

**这不是显示问题**。下一轮模型的思考原文（`velaros-window-game-inspect-1-1786163017341.png`）：

> 游戏已经停止了，需要先启动它，然后再做测试。让我先启动游戏。

模型据此多跑了一次 `game:run`（调用 41）。**错误状态直接变成了错误动作。**

**落点**：`/Users/mac/WebstormProjects/VelarOS-Platform/packages/game/src/composition/turn-context.ts:95`
`observeStop()` 往 `game.scene-state` 账本 append「游戏已停止」。该账本是 delta 账本，
把历史状态迁移**逐条**投给下一回合，于是早先某次停止的记录与当前运行态并列出现。

**建议**：`game.scene-state` 语义上是**状态**不是**事件**——同一 source 内新状态应当**取代**旧状态，
而不是与之并列。要么让 scene-state 只投最新一条，要么把"停止"拆成独立的事件源并带时序标注。

#### ✅ 已修复（2026-08-08，Platform）

关键认识：那条「已停止」**在写下的一刻是对的**（能力重建后游戏确实停着），
是随后的 `game:run` 让它变成了谎话。**陈旧不是记错，是没失效**——所以修在"源的新鲜度"，
不在消费端过滤。

- `@velaros-ai/agent` 的 `TurnContextLedger` / `TurnContextSessionLedgers` 新增
  **`replaceLatest`**：状态型 source 的「后来者取代」写入口。纯新增，
  `append` 一个字节没动，其余四源行为不变；刻意不动 `droppedBeforeSeq`
  （容量淘汰是"你漏看了"，取代是"那条不成立了"，不是缺口）。
- `game.scene-state` 的两个写入点（`observeScene` / `observeStop`）改走 `replaceLatest`。
  `game.runtime-errors` 与 `game.selection` 仍是事件流，继续 `append`。

**证据**：Platform `packages/agent/test/turnContextStateSource.test.ts` 新增 7 例
（取代 / 未读到的陈旧态不投 / 旧 cursor 仍收得到新态 / 不误报缺口 / 事件型 source 不受影响 /
跨 source 不牵连 / 跨会话隔离），agent 363 例全绿。
真机：跑一次真实的 `game:stop` → `game:run`（回执 `wasRunning:true`），
同一份 `get_debug` 转储里三个 `<environment-context>` 块形成对照——
修复前的块同时投出「已停止」和「正在运行」两句自相矛盾的话，
**修复后的块只剩一句「游戏场景"main"当前正在运行」**。

### AGENT-3（P1）`visual` 组件 schema 的报错没有信息量：8 次失败才蒙对

**现象**：调用 3、4、6、9、10、16、18、19 全栽在同一个字段上，错误恒为：

> `scenes/main.scene.json 清单校验失败：$.entities.0.components.visual：Invalid input`

**"Invalid input" 四个字什么都没说**——不说期望什么判别值、不说缺哪个必填字段。
直到第 18 次（走了继承合并那条分支）才终于吐出有用的话：

> `Expected 'sprite' | 'mesh' | 'text' | 'shape'`

拿到这句之后模型**一次就过**（调用 20）。

**建议**：顶层 schema 校验失败也要把判别值枚举和必填字段摊出来，与合并分支同口径。
这一条的收益可能是本报告里最高的：**8 次往返换 1 行错误文案**。

### AGENT-4（P1）玩法脚本契约不可发现：3 次运行时失败才摸清

模型第一步就试着读 `skill:game-scene-authoring`——**这个 skill 不存在**（调用 1）。
于是只能靠撞：

| 调用 | 撞到的墙 |
|---|---|
| 25 | `.ts 不可用：内置运行时只直送浏览器可 import 的 ESM（.js/.mjs），不转译 .ts` |
| 28 | `Cannot read properties of undefined (reading 'transform')` |
| 30 | `Cannot read properties of undefined (reading 'update')` |
| 33 | `没有 default 导出的工厂函数（(context) => behavior）` |

四条错误文案本身**都写得不错**（尤其 25 和 33，直接给了修法），问题是**它们只能在失败后才被看到**。

**建议**：补一份 game 脚本/场景编写 skill（模型主动找的正是这个名字），
至少覆盖：脚本必须 `.js/.mjs`、`export default (context) => ({ update(delta) })` 工厂契约、
`visual`/`body` 的判别值枚举。**副作用**：首跑在磁盘上留下了废弃的 `scripts/player.ts`，
模型自己在交付清单里标了"（历史残留，已弃用）"却没删。

> **勘误（2026-08-08）**：本条上一版建议里写的是 `({ update(dt, entity) })`——
> 那**正是 AGENT-11 的错误契约本身**。真契约是 `update(delta)` 单参，已就地改正。
> 一份说「去补文档」的欠账条目自己带着错契约，恰好说明这条欠账有多真。

#### ✅ 已处置（2026-08-08，Desktop）：新增 `skill:game-behavior-scripts`

**根因其实有两层，只补内容不够**：

1. **内容层**：已有的 `skill:game-scene-authoring` 只讲 `game:scene_edit` 清单，
   全文零处提及玩法脚本运行时——它开篇甚至写着「玩法 TypeScript 代码不归它管」，
   而运行时**根本不收 `.ts`**。玩法脚本契约在本仓与 Platform 都无处可查。
2. **可达层**（首跑那句「skill 不存在」的真因）：技能运行时**只扫 `<userData>/storage/skills`**
   （`apps/desktop/src/main/agent/skills/index.ts:15`→`PathService.ts:238`）。
   `skills-market/**` 既不打进包也没有首次运行播种，**必须用户在技能市场点安装才落地**。
   所以首跑时 `game-scene-authoring` 明明已入库却照样 404——它从来没被安装过。
   而 `check:tool-budget` 只校验 `skills-market/<id>.md` **存在**
   （`scripts/checks/toolDescriptionBudget.mjs:102`），门是绿的、运行时是 404 的。
   > 2026-08-08 已修：加了随包技能供应方这条来源，门也改成验可达。见「五、欠账清单」第 2 条。

**已落地**：新增 [`skills-market/game-behavior-scripts.md`](../skills-market/game-behavior-scripts.md)
——契约逐条核对到 Platform 源码（非转述），以两个可直接抄改的最小可运行范例为主体
（方向键受控实体 / 每帧自走的巡逻实体），并写清 AGENT-11 那条反面教材与「怎么证明脚本真生效」
的自检闭环。同时在 `game-scene-authoring.md` 开篇加了指向它的强指针
（模型读得到的正是那一份，靠它转跳）。

**核对过程中发现的三处「文档/建议与代码不符」**（一律以代码为准）：

| 说法 | 代码事实 |
| --- | --- |
| `update(dt, entity)`（本条旧建议） | `update(delta)` 单参，且 `delta` 是**毫秒**不是秒（`phaser-projection.ts:89`、`:529`） |
| 「`input.actions` 的数组格式」（第五节欠账清单旧写法） | 是 **record 对象**：键=kebab slug 动作名，值=绑定数组（`schemas.ts:222`） |
| 「做纯色方块要绕道资产系统」（AGENT-7） | **不需要任何资产条目**：`visual.kind:"shape"` 直接给 `color` 即可 |

**真机验证**（会话 `game-skill-1`，root `/Users/mac/VelarOS-Playground/game-skill-1`，刻意未清理）：
skill 的范例一**逐字照抄**落盘后，`game:run` → `select:'errors'` 空 →
`key_down ArrowRight / wait 1000 / key_up` → 坐标 **320 → 519.998**（+200.0px，与 200px/s × 1s 吻合）；
再跑一轮 1.5s 版本，`before`/`after` 两张截图里方块横移 600 screenshot px
（1920 画布 = 960 逻辑宽的 2 倍，即 **+300 逻辑 px** = 200px/s × 1.5s），overlay 恒 `errors 0`。

**这一轮还测出 skill 本身的一个缺陷并已修**：首跑里模型带着 skill 仍先写了
`context.input.isActionDown(...)`、`visual.type`、`script.src` 三个「像是对的」名字——
正确写法在 skill 里都有，但都埋在范例和表格里。已在铁律正下方补一张
**「最常猜错的五处」对照表**（错写法 → 正写法），把否定式知识提成正面 API。
**教训**：契约文档里只写「没有 X」不够，必须同时把「那就用 Y」摆在同一屏。

**未能干净归因的一段**：首跑第一次验证时模型写出了契约正确的脚本、`runtimeErrors` 为空，
但 `press` 后坐标不变。同一时刻并行实例正在改 Platform game 运行时并重建了 `dist`
（`packages/game/dist/**` mtime 落在该次 `game:run` 与查询之间），
用同一条 `press` 调用复测本 skill 的范例则稳定通过——**故不排除是撞上了半成品构建**，
此处不下结论，记账备查。

**顺带查出一条新的静默失效**（未修，记账）：`normalizePhaserKeyBinding`
（`phaser-projection.ts:388`）把 `Digit0-9`/`Escape`/`ControlLeft` 归一成
`0`/`ESCAPE`/`CONTROL`，而 Phaser 键码表里叫 `ZERO`/`ESC`/`CTRL`——
`addKey` 拿到 `undefined` 不报错，直接造出一个恒 `isDown:false` 的空 Key。
这类绑定**永远不会触发**且全程无声。skill 里已列为禁用写法，修法在 Platform 侧。

### AGENT-5（P1）`game:input` 违反宽容原语铁律，且部分应用

**现象**（调用 44）：模型传 `keyDown`/`keyUp`（camelCase），工具只认 `key_down`/`key_up`：

```json
{"appliedSteps":1,"droppedSteps":[
  {"index":0,"reason":"Invalid discriminator value. Expected 'press'|'key_down'|'key_up'|'tap'|'move'|'wait'"},
  {"index":2,"reason":"..."}]}
```

两个问题：

1. **camelCase 变体该被宽容接受**——这正是 `ForgivingSchema` 铁律要覆盖的场景
   （见 `docs/agent-execution-hardening.md`）。
2. **更糟的是部分应用**：3 步里只执行了中间那步 `wait`，`key_down`/`key_up` 双双被丢。
   输入序列是有时序语义的整体，**丢头丢尾比整批拒绝更危险**（想象只丢 `key_up`：按键卡死）。
   这里侥幸只是空转，但机制本身是隐患。

**建议**：① `action` 走宽容原语吃 camelCase/kebab；② 输入序列改**全有或全无**，
任一步判别失败就整批拒绝并给出可复制的修正示例。

### AGENT-6（P1）`project:write` 让模型看不存在的 diagnostics

**现象**（调用 31、34）：

```json
{"error":"tool_execution_failed","reason":"事务校验失败，未写入磁盘：tx_c75e9653bce249ad",
 "nextActions":["请根据 diagnostics 修正编辑操作，然后重新准备事务。"]}
```

**回执里根本没有 diagnostics 字段**，`reason` 也只有一个事务号。模型无从下手，
只能原样重试（调用 32、35 侥幸成功）。

**建议**：要么把 diagnostics 真的带上，要么别在 `nextActions` 里指向不存在的东西。

### AGENT-7（P2）做一个纯色方块需要绕道资产系统

调用 13 试 `kind:"rect"` → 只接受 `'texture'|'spritesheet'|'audio'|'font'|'mesh'|'tilemap'`；
调用 14 补 `color` 又被要求必填 `path`。"一个纯色方块"这种最小用例
（也正是新手引导最可能的第一个例子）目前没有直达路径。

### AGENT-8（P2）`logicalAction` 是个永远为空的入口

调用 42：`{"action":"press","logicalAction":"right"}` →
`未知 logicalAction right；可用动作：当前为空`。
schema 暴露了这个参数，但没有任何机制往里填动作表，**默认工程下它恒不可用**。
错误文案诚实（说了"当前为空"），但参数本身对模型是个陷阱。

### AGENT-9（P2）`game:run` 带着运行时错误仍报 `status:"running"`

调用 25/28/30/33 顶层都是 `"status":"running"`，真相在 `runtimeErrors[]` 里。
dev server 确实起来了，但"游戏能玩"和"服务在监听"是两回事，顶层摘要容易骗过粗读。
另：所有 run 结果的 `readyMs` 恒为 `0`，疑似没接上。

### AGENT-10（P2）被拦停后模型收到"上下文仪表盘"并困惑

`Agent execution was blocked.` 之后的一轮，模型的思考（**英文**，中文会话里）是：

> The user hasn't asked a new question - the system is just showing a context dashboard with usage stats.
> There's no actual user task to execute right now.

拦停后注入的东西让模型以为"没有用户任务"，回了一句"状态健康，随时可接新任务。"
拦停的善后路径值得单独看一眼。

### AGENT-11（P0，**修完 AGENT-1 之后才浮出来**）`game:input` 报成功但方块不动

**现象**：坐标能读了之后，第一件被看清的事就是——`game:input` 回执一切正常：

```json
{"appliedSteps":3,"droppedSteps":[]}
```

而 `game:query_state` 前后两次的 `position.x` **一模一样**（320 → 320）。
按住右方向键 1 秒，方块纹丝不动。

**关键澄清（别追错方向）**：这不是模型把工程改坏了。第一次复现发生在**重启后的第一条任务**，
当时 `scripts/player.js` 还是首跑那份能正常渲染的 `window.addEventListener` 版本，
一行未改。模型后来改脚本、改 `game.project.json` 的 input actions，
**都是在这条现象之后的排查动作，不是成因**。

**为什么以前没人发现**：首跑的"成功"判据只有"画面渲染出来了 + 零运行时错误"。
方块到底动没动，从来没有人（也没有模型）真的验证过——因为 `position` 是 `[object Object]`。
**AGENT-1 不只是一个序列化 bug，它是一块遮羞布。**

#### ✅ 已定位并处置（2026-08-08）：**`game:input` 没坏，坏的是玩法脚本契约**

三条嫌疑逐一证伪：

| 嫌疑 | 结论 |
|---|---|
| ① 投递目标错（发给了别的 frame/宿主） | **证伪**。`dispatchKeyboardInput` 在游戏页面内 `window.dispatchEvent`，与脚本监听同一个 window；`ArrowRight` 映射出的 `code/key/keyCode(39)` 全对 |
| ② 焦点/合成时序 | **不适用**。派发发生在页面内，不经过 `sendInputEvent`/CDP，与窗口焦点无关；`press` 走 keydown→等待→keyup，`key_down/wait/key_up` 也留足了帧 |
| ③ 回执语义 | **坐实**。`appliedSteps` 数的是**派发次数**，从来不是生效确认 |

**真正的根因**：运行时的玩法脚本契约是
`factory(context) → { update(delta) }`——**`update` 只收 `delta` 一个参数**，
读写位置走 `context.getPosition() / setPosition(x, y)`，读输入走 `context.isActionDown(action)`。
模型三处全猜错：写成 `update(dt, entity)`、用 `context.input.getAction(...)`、
改 `entity.transform.position.x`。

**最狠的一环是它自己的"修复"**：`entity` 恒为 `undefined`，模型撞到
`Cannot read properties of undefined (reading 'transform')` 之后，选择加一道防御
`if (!entity || !entity.transform) return` ——于是**每帧原地返回**。
从此画面照常渲染、`select:'errors'` 干干净净、`game:input` 回执
`appliedSteps:3 / droppedSteps:0`，而方块一动不动。
**没有任何一处在说谎，合起来却让人完全看不出坏在哪。**

**决定性实验**：只把脚本按真实契约重写（未改任何产品代码），
`key_down ArrowRight → wait 1000 → key_up` 后 `x: 320 → 521.67`，
位移 201.67px ≈ 200px/s × 1s。**输入链路本来就是通的。**

**已落地的修法**（Platform game）：新增 `describeBehaviorContractMisuse`，
`createBehaviors` 装配脚本时检查 `update` 形参个数——声明了第二个参数就报一条诊断，
把正确契约、以及"防御式 early return 会让这个错误彻底静默"一次讲清。
不阻断运行（形参没用上是合法写法），只让它出声：进 `game:query_state({select:'errors'})`、
overlay 与 `game.runtime-errors` 回合上下文。

**验证**：单测 5 例（形参 2/3 个要报、单参/零参/无 update 不报、错误文案必须含
`context.getPosition`/`setPosition`/`isActionDown` 与"静默"因果），game 156 例全绿；
真机故意写回错误契约 → `select:'errors'` 如实吐出该诊断；
换回正确契约后**长按与连发两种形态各验一次**：
`x0=320 →（长按 1s）x1=520.0（+200px）→（5×press 100ms）x2=614.91（+94.9px ≈ 200px/s×0.5s）`，
三张 `game:screenshot` 可见方块逐步右移。

**仍未做（留给 owner）**：
- **回执语义**：`appliedSteps` 建议改名或补一格"生效证据"（如输入前后的实体位置摘要）。
  机制上工具确实无法断言"游戏逻辑响应了"，但至少不该让模型把"我发出去了"读成"它生效了"。
- **AGENT-4 仍是这条的上游**：模型第一步就找 `skill:game-scene-authoring` 而它不存在。
  本条根因整个就是"契约无处可查"，补 skill 的收益直接体现在这里。
  （连带澄清 **AGENT-8**：`logicalAction` 并非永远为空——工程声明了 `input.actions`
  之后 `press(logicalAction:'move-right')` 实测生效；空表只是因为默认工程没声明动作。）

### AGENT-12（P1，追 AGENT-11 时撞上）`game:run` 可以无限期挂起，把整个会话焊死

**现象**：`game:run` 发出后 **14 分钟没有 `tool-done`**，会话 `running:true` 卡在工具里，
既不超时也不报错。舞台停在「正在接管」的 attach 覆盖层上（`hang-stage.png`），画布全黑。
`abort` 之后再发一次 `game:run`，**照样挂**——进程内的卡死状态不会自愈。
**只有重启 app 才恢复**（重启后同一条任务 51 秒跑完）。

**触发条件**（本轮实测）：在游戏运行期间**从 app 外直接改动 `scripts/player.js`**，
随后 `game:run(restart)`。不敢断言这是唯一入口——但"卡住之后 abort 也救不回来"这一点与触发方式无关。

**疑似落点**：`GameProjectRuntime.run()` 里 `pageHost.open()` / `withFirstFrame()` 这两步
都没有超时；首帧永远不来就永远 await 下去
（`/Users/mac/WebstormProjects/VelarOS-Platform/packages/game/src/runtime/project-runtime.ts`）。

**建议**：① 给 `open`/`withFirstFrame` 加超时并转成结构化失败（附 startupLogTail），
`game:run` 宁可如实报"起不来"也不能吊死；② `abort` 应当能把卡住的 pageHost 拆掉重建，
而不是把坏状态留到下次；③ 顺带看一眼工具层有没有统一的执行超时——
一个工具能无声吊死整条会话，是比"这个工具坏了"更值钱的一条。

#### ✅ 已修复（2026-08-08，Platform `fdf2631` + Desktop `6dcce9af4`）

**挂点不在 game 包**，怀疑只对了一半。真正的承载是**每会话串行队列**：

1. `BrowserPageDataEngine.evaluateScript` 主进程侧零超时。传进去的 `timeoutMs` 只是被内联进
   页面脚本里的 `Promise.race`——渲染进程被玩法脚本同步卡死、或页面在求值途中导航走时，
   那道 race 永远没机会跑，主进程的 promise **也永远不 settle**。
2. 这个求值占死 `BrowserSessionActionQueue` 的队头，而 `presentPage` / `openPage` /
   `closeSession` 全都排在它后面 —— `game:run` 那 14 分钟里**根本没被调度过**。
3. `abort` 解不开：`abortSignal?.throwIfAborted()` 写在排队闭包**内部**，闭包压根没执行。
4. 放大器是舞台选中轮询：固定 400ms 无条件重投，入队速率永远高于出队速率，积压排不空。

**超时层**：新增 `BrowserWebContentsEvaluator`（page-data / screenshot / interaction 三个引擎
19 处 `executeJavaScript` 全部收口，主进程自己拿上限）；`GameProjectRuntime` 给
`open` 90s / 首帧 20s / `screenshot`·`query`·`input`·`close` 各 60s，超时翻成带出路的终态
错误并**回滚运行态到「未启动」**；内置静态服务的 `server.close` 加 5s 上限。

**自愈层**：队列把「名额」与「动作 settle」拆开——动作超 150s 未返回即放行队伍，
排队期间收到中止信号立刻退出排队；`closeSession` 先丢队列链再排拆卸动作；
轮询补在飞守卫且导航前先停表；探针超时过就用 `forcefullyCrashRenderer` 回收那块 webview
的渲染进程再试一次；运行端口加连续失败熔断（与 `BrowserTools` 视图未接入同形）。

**真机验收**（会话 `game-fix-12`，玩法脚本植入死循环制造"承载起不来"）：
① `game:run` 90s 内返回终态失败并回滚，**会话仍活**，紧接着的 `project:run` 照常执行；
连续第二次触发熔断措辞。② `abort` 在飞的 `game:run` 后会话**立刻**空闲（`running:false`、
`waitedMs:0`），紧接着 `game:run` 成功（`restarted:true`、`firstFrame 1/1`），**没有重启 app**。
③ 正常路径无回归：`game:run` 3/3 实体渲染 + `game:screenshot` 落 1920×1080 真 PNG。

机械证明：队列三条契约（死结放行 / 排队中止 / `clear` 绕过）+ game 运行时三条
（承载不就绪返回终态且回滚、上一次挂死不污染下一次、首帧卡住只丢观测）。

---

## 四、六件套覆盖情况

| 工具 | 跑到了 | 结论 |
|---|---|---|
| `game:scene_edit` | ✅ 18 次 | 通，但 `visual` schema 报错拖了 8 次往返（AGENT-3） |
| `game:run` | ⚠️ 12 次 | 通；~~可无限期挂起焊死会话（AGENT-12）~~ 已修复；顶层 status 与 runtimeErrors 口径待议（AGENT-9） |
| `game:screenshot` | ✅ 8 次 | 通，1920×1080 落盘正常，`overlay:true` 生效 |
| `game:query_state` | ⚠️ 12 次 | `select=scene` 好；**`select=entity` 坐标不可读（P0）** |
| `game:input` | ✅ 30+ 次 | 链路本就是通的（AGENT-11 根因在玩法脚本契约，非输入层）；长按与连发两形态实测生效；仍有命名不宽容 + 部分应用（AGENT-5） |
| `game:stop` | ✅ 1 次 | 复测时补跑，回执 `wasRunning:true` 正常 |

---

## 五、欠账清单（按建议处置顺序）

0. ~~**AGENT-1** 序列化~~ / ~~**AGENT-2** 状态失效~~ / ~~**AGENT-11** 脚本契约静默失败~~ /
   ~~**UI-1** 工具条~~ —— **均已修复并真机复验**。
1. ~~**AGENT-4**：补 game 脚本/场景编写 skill~~ —— **已处置**，见该条的「已处置」小节：
   新增 [`skills-market/game-behavior-scripts.md`](../skills-market/game-behavior-scripts.md)
   （`factory(context) → { update(delta) }` 单参契约、`context` 十个成员全表、`visual`/`body` 判别值、
   脚本必须 `.js/.mjs`、`input.actions` 的 **record 对象**格式与 kebab-case slug 要求）。
   可达层随后一并处置，见下条。
2. ~~**技能送达（AGENT-4 拆出的新条目，P1）**~~ —— **已修复并真机复验**（2026-08-08）。
   断点是三处而不是一处：技能库只装了 mod + 用户文件两条来源
   （`apps/desktop/src/main/execution/Runtime.ts:184`）、`electron-builder.yml` 的 `files:`
   不收 `skills-market/**`、`bun run dev` 重建的 `dist-skills/` 只是**市场目录源**
   （`scripts/dev/devFast.mjs:1037`）而不是播种通道——所以"点安装才有"三种形态下都成立。
   修法不是播种而是**加第三条来源**：随包技能供应方
   （`apps/desktop/src/main/agent/skills/BundledSkillProvider.ts`）直接把 `skills-market/`
   并进技能库，目录随 `files:` 进 ASAR，开发与打包共用 `app.getAppPath()` 一个表达式。
   优先级 **用户文件 > mod/市场 > 随包内置**；随包技能可停用（启停位落用户技能目录的状态文件）不可删。
   门同步改判据：`check:tool-budget` 从"文件存在"改成**走运行时同一个枚举器验可达**，
   并新增第⑤步核对打包纳入；顺带补上第三个内嵌指针源（技能正文互相指路）——
   `skill:game-behavior-scripts` 只被另一份技能的正文引用，旧门对它挪走完全无感。
   真机：干净路径（`storage/skills/` 空、零手动安装）会话 `skill-delivery-1` 的
   `tooling:read({ids:['skill:game-behavior-scripts'],detail:'full'})` 回
   `sourceKind:'builtin' / sourceId:'bundled-skills'` 全文。
3. ~~**AGENT-12**：`game:run` 无限期挂起焊死会话（abort 不解，只能重启 app）。~~ —— **已修复并真机复验**。
4. **AGENT-3**：`visual` 顶层 schema 报错补齐判别值枚举与必填字段。
5. **UI-4 + turnContextSources 欠账**：Desktop 把 `turnContextSources` 轴接上消费者（接上后 partial 自然消失），
   在此之前先让 Mods 页把 `reasons` 显示出来。
6. **AGENT-5 / AGENT-6**：`game:input` 宽容 + 全有或全无；`project:write` 补 diagnostics。
   连带把 `appliedSteps` 的语义校准成"派发数"，或补一格生效证据。
7. **UI-2 / UI-3**：侧栏钉底留白与浮动导航避让（影响 browser 空间，不只 game）。
8. 其余 P2 按批处理。

## 六、复现入口

```bash
node scripts/tools/velar-hooks.mjs send --session game-inspect-1 --space game \
  --workspace-root /Users/mac/VelarOS-Playground/game-inspect-1 "<任务>"
node scripts/tools/velar-hooks.mjs stream  --session game-inspect-1
node scripts/tools/velar-hooks.mjs transcript --session game-inspect-1 --limit 4
node scripts/tools/velar-hooks.mjs mod list        # 读 velaros.game 的 partial reasons
```

注意：game 空间 `binds a project root`，`send` 不带 `--workspace-root` 会被直接拒（错误文案已给出补救，做得对）。
测试会话 `game-inspect-1` 与其 dev server 本轮**刻意未清理**（清理需停 app），留给收尾批。

---

## 七、静默失败族清扫（2026-08-08 第二批）

这一批的起点是第三条同族缺陷（AGENT-13），收尾时把整族在 `packages/game/**` 里扫了一遍。
**族的形状**：查表 / 归一 / 转换之后不校验结果，拿着空值继续跑，回执照报成功。
game 空间到此已连出三条：脚本契约猜错静默空转（AGENT-11）、`appliedSteps` 数派发不数生效（AGENT-5）、
键位归一成空 Key（AGENT-13）。

**处置原则（本批统一）：出声，不是阻断。** 一条都没有把能跑的路径改成抛错——
全部只往 `game:query_state({select:'errors'})` / overlay / `game.runtime-errors` 里加一句话。
理由与 AGENT-11 相同：映射表和 enum 分支以后还会漏，漏了必须有人喊。

### AGENT-13（P0）键位归一成 Phaser 键码表里不存在的名字 → 恒 false 的空 Key

**现象**：工程 `input.actions` 里声明 `Digit1` / `Escape` / `ControlLeft`，
游戏里按下去毫无反应，`select:'errors'` 干干净净，`game:input` 回执 `appliedSteps` 正常。

**根因**：`normalizePhaserKeyBinding`（`phaser-projection.ts:388`，修前）把这些 DOM `code`
归一成 `'1'` / `'ESCAPE'` / `'CONTROL'`，而 Phaser 的 `KeyCodes` 表里对应的是
`ONE` / `ESC` / `CTRL`。`KeyboardPlugin.addKey` 的实现是
`key = KeyCodes[key.toUpperCase()]` → 未知名字得到 `undefined` → `new Key(this, undefined)`：
**一个 keyCode 为 undefined 的 Key，永远 `isDown === false`，全程不抛不报。**

**逐项核表的结果：整张表 98 个键码，核出 20 处错**（不止线索里那三个）：

| 类别 | 修前产物 | Phaser 真实名字 |
|---|---|---|
| 数字键 ×10 | `'0'`…`'9'` | `ZERO`…`NINE` |
| 小键盘 ×12 | `'NUMPAD0'` / `'NUMPADADD'` … | `NUMPAD_ZERO` / `NUMPAD_ADD` … |
| `Escape` | `ESCAPE` | `ESC` |
| `ControlLeft/Right` | `CONTROL` | `CTRL` |
| `PageUp` / `PageDown` | `PAGEUP` / `PAGEDOWN` | `PAGE_UP` / `PAGE_DOWN` |
| `CapsLock` / `PrintScreen` | `CAPSLOCK` / `PRINTSCREEN` | `CAPS_LOCK` / `PRINT_SCREEN` |
| `BracketLeft` / `BracketRight` | 都被 `(?:Left\|Right)$` 削成 `BRACKET` | `OPEN_BRACKET` / `CLOSED_BRACKET` |
| `Slash` / `Backslash` / `Quote` / `Backquote` / `Equal` | 直译 | `FORWARD_SLASH` / `BACK_SLASH` / `QUOTES` / `BACKTICK` / `PLUS` |

字母 `KeyA–KeyZ`、方向键、`Space/Enter/Tab/Shift*/Alt*`、`F1–F12` 修前就是对的，未回归。
`Meta` / `Command` / `Win` 一族 Phaser 压根没有——不再假装能绑，改成明说。

**修法**：三个坐标系（DOM `code` / Phaser 名字 / legacy `keyCode`）收进**一张表**
（`GamePhaserKeyBinding`），`resolvePhaserKeyBinding()` 返回 `Nullable` 而不是「一定有」的字符串——
调用方再也无法忽略「查不到」。派发侧（合成 `KeyboardEvent` 的 `keyCode`）与查表侧从此同源，
不会各错各的（修前 `browserKeyCode('ControlLeft')` 静默返回 `0`，是同一坑的第二个洞）。
顺带收了无歧义的宽容写法：`space` / `SPACE` / `esc` / `CTRL` / `a` / `1` 都认，认不出的一律出声。

**出声落点**：`describeUnknownKeyBinding()`（纯函数，形状照 `describeBehaviorContractMisuse`）→
`reportError` → `select:'errors'` + overlay + `game.runtime-errors`。三处新增诊断：
① 单条键位归一失败；② 某动作**所有**键位都归一失败（否则只看到 `isActionDown` 恒 false）；
③ `game:input` 的键位步骤归一失败改记 `droppedSteps`，不再当成 `appliedSteps` 照发一个送不到的事件。

### 同族清扫：已修 13 条

全部在 `packages/game/src/`，全部是「加一句诊断」，无行为阻断：

| # | 位置 | 静默的样子 |
|---|---|---|
| F1 | `composition/turn-context.ts` | 首帧观测失败被填成 `0/0/0`，回合上下文对模型**断言**「包含 0 个实体，其中 0 个产生可见画面」——而 `blind` 判据 (`entityCount > 0`) 恰好在这时失效，唯一会喊「去看 errors」的那句话被一并吞掉。改成如实说「首帧没读到，别当成 0」 |
| F2 | `runtime/diagnostics.ts` | 只拦 `console.error`；Phaser 的「贴图 key 不存在」「动画 key 不存在」整族走 `console.warn`，全部在表外。补 `console.warn` 拦截 |
| F3 | `runtime/phaser-projection.ts` `preload` | 资产文件缺失时只有 Phaser 的占位棋盘格，无任何诊断。补 `load.on('loaderror')` |
| F4 | `attachBody` | 只声明 `body.layer` 不声明 `collidesWith` → 类别位改了、掩码仍是 Arcade 默认的 `1`，两个实体**永远撞不上**（角色穿过地面），而 collider 照建、overlay 照画 |
| F5 | `attachBody` | `body.shape:'capsule'`、以及 `'circle'` 缺 `radius`，都静默变成矩形碰撞体（overlay 画的也是矩形，视觉证据跟着一起错） |
| F6 | `createShapeVisual` | `visual.shape:'rounded-rect'` 是 schema 合法值但没有分支，静默画成直角矩形 |
| F7 | `createVisual`（text） | `visual.font` 被 resolver 严格校验成真实字体资产（全包最严的一处），运行时既不加载也不应用 |
| F8 | `createEntityObject` | `entity.parent` 被校验存在性 + 无环，运行时**根本不投影层级**：子实体仍是绝对坐标 |
| F9 | `createAnimations` | `animation` 挂在非 sprite 上，整个组件蒸发 |
| F10 | `createAnimations` | 动画片段名是**整幕共享**的，唯一性只在单实体内校验过；撞名时 `continue` 看着像幂等，实际是本实体会播上另一个实体的帧 |
| F11 | `configureCamera` | `camera.kind:'orthographic'/'perspective'` 是 schema 合法值，在 web-2d 里静默 `continue` |
| F12 | `createScriptContext` | `isActionDown('jmp')`（动作名打错）返回 `false`，与「这一帧没按」完全同形——AGENT-13 的同族，高一层 |
| F13 | `bindInputActions` | `if (!keyboard) return`：概率极低、影响全灭，且新增的那些诊断全在早返回之后 |

### 同族清扫：看过、认为无需动

- **`manifest-parser.ts` 整体**：每个缺省走 `defaulted()`、每次强转 push 一条 `AppliedAdjustment`、
  每个未知键按后果分级出警告、读不动的形状直接抛而不是塌成 `[]`。它算得很对——
  问题不在它（见下条挂账）。
- **`shapeColor` / `cssColorText` / mesh 占位 / `describeUnrealizedVisual`**：回落**并且**出声，
  是本族的正面样板，本批照它们的形状抄。
- **`layers.indexOf(...)` 与 `collisionLayers.indexOf(...)` 的 `>= 0` 守卫**：resolver 已对这两个字段
  做过 `assertKnownSlug` 且每次 boot/编辑都跑，属纵深防御，不是本族。
- **9 处 `arch-guard:silent-catch-ok` 逐条复核**：`reportError` 那几处、`decodeRequestPath`、
  `stop` 超时、`readProjectName`、`closePageQuietly` / `stopDevServerQuietly`、`notifyObserver`、
  `parseOrReport`、`overview.ts` —— 理由**都成立**（错误确实到达了某个接收者）。
  唯一不成立的是 `project-runtime.ts` 的 `withFirstFrame`，已按 F1 处置。
- **`editor.ts` 的 `ok/changedFiles/operationsApplied`**：名字没有超出它测量的东西——
  装不上的操作直接抛且零写入，被否决的写入走 `recordSuppressedWrite` 大声报告。
- **`renderedEntities` / `invisibleEntities`**：单一事实源 `RuntimeEntityRecord.rendered`，
  与 overlay 逐字共享。本仓这一格是标杆。

### 本批挂账（没修，记在这里）

1. **`appliedSteps` 语义仍未完全对齐**（承 AGENT-5 第 6 条）。本批把「键位归一不了」「动作没声明」
   「动作没键位」三种情况从 `appliedSteps` 里摘出去改记 `droppedSteps`，但它**仍然是「派发数」不是「生效数」**：
   打空的 `tap`/`move`、没人读的动作、`wait`，都仍然 +1。要真兑现字面语义只有两条路——
   改名 `dispatchedSteps`，或者前后取一次 `query({select:'scene'})` 做差。
   **两条都动到 `GameInputResult` 契约（Desktop 侧在消费），属产品裁决，不由本批单方改。**
2. **清单解析告警在 `game:run` 路径上被整体丢弃**（`builtin-host.ts` 四处 `.value`）。
   `GameManifestParseResult` 带着 `warnings` / `appliedAdjustments`，`editor.ts` 两个都消费，
   而 boot 路径只取 `.value`；`GameBootPayload` 里也没有承接它们的口子（有 `scriptIssues`，
   正是为这类事准备的，但没有清单侧的对应物）。丢掉的正是解析器写来喊人的那些话，例如
   「`body.bounce` 不会生效：投影层不会去看它」。手写清单 + `game:run` 的路径上，
   这些话一句都到不了模型。**修法是加一条 `GameBootPayload` 通道，改到契约，留给下一批。**
3. **`tools/Schemas.ts` 的 `label` 归一不留痕**（`normalizeGameSlug` 可能把全标点标签改写成 `capture`），
   与同文件八行之上的 `GameRunSchema.scene` 归一留痕不一致。不算本族（`path` 回执直接可观测），
   但违反本包自己的「归一必须留痕」规矩，记一笔。

### 验证

**单测**（`packages/game/test/runtime-key-bindings.test.ts`，11 例）：
直接 require 出 Phaser 自己的 `src/input/keyboard/keys/KeyCodes.js`（纯常量表，无 DOM 依赖，
Node 里立得起来；走 `require.resolve('phaser/package.json')` 定位，不被依赖提升位置绑架），
对**整张表逐项**断言 ①能声明的每个名字都归一得到 ②归一出的 Phaser 名字在真表里存在
③我们派发的 `keyCode` 等于 `KeyCodes[该名字]`。外加一条反向锁：
`'1'` / `'ESCAPE'` / `'CONTROL'` / `'BRACKET'` / `'PAGEUP'` / `'NUMPAD0'` / `'META'`
在 Phaser 表里**确实不存在**——既是「修前为什么是静默的」的机械证据，
也挡住「往表里补个 ESCAPE 别名」式的假修。game 包 170 例全绿。

**真产物 A/B**（headless Chromium + 真 Phaser + 刚构建的 `dist/browser/page.js`，
工程 `/Users/mac/VelarOS-Playground/game-keys-1`，`boost→Digit1` 推 +x、`sink→Escape` 推 +y，
脚本 200px/s）：同一套 harness、同一个工程、只换页面产物——

| | 修前（HEAD 产物） | 修后 |
|---|---|---|
| `Digit1` 按住 1 秒 | x `320.0 → 320.0`（**Δ0**） | x `320.0 → 523.6`（Δ+203.6） |
| `Escape` 按住 1 秒 | y `240.0 → 240.0`（**Δ0**） | y `240.0 → 440.0`（Δ+200.0） |
| 故意写 `JumpButton` / `MetaLeft` | `errors` **共 0 条**（完全静默） | `errors` 5 条，逐条点名并给出可用写法 |
| 合法工程误报 | — | `errors` 0 条（不误报） |

修前那一列就是这条缺陷的完整样子：**键位声明了、按下去纹丝不动、日志一个字都没有。**

**未做**：app 内 `game-keys-1` 会话的走查。`@velaros-ai/game` 被 devFast 整包打进
`out/main/index.js`，`out/main` 已随本次改动重建（15:38），但 `autoRestartElectron` 默认关闭，
运行中的 Electron 仍是旧进程。按 `docs/frontend-development.md` 的做法，
需要在跑 `bun run dev` 的终端里敲 `r` + 回车重启 Electron 才会生效
（外部杀进程会触发 devFast 的 `onElectronClose` → `process.exit`，把整个 dev 会话一起带走，
所以没有那么做）。上面的真产物 A/B 用的就是 app 将要服务的同一份字节。
