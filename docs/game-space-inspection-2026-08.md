# game 空间真机巡检 + agent 首跑报告（2026-08-08）

**总判：能跑通，但闭环验证是断的。**

AI 从空目录建出一个真能玩的 2D 游戏并渲染出画面——这条主链是通的，画面、输入、截图都真实生效。
但 **`game:query_state` 读不出实体坐标**（P0），导致 agent 无法自证"方块动了没有"，
在首跑里空转 20 余次工具调用后被执行门拦停。**游戏能造出来，agent 却看不懂自己造的东西。**

- 巡检环境：本机运行中的 dev app，mod `velaros.game` 已启用（v0.1.0）
- 会话：`game-inspect-1`（space=game，root=`/Users/mac/VelarOS-Playground/game-inspect-1`）
- 截图目录：`/Users/mac/VelarOS-Playground/shots/`（本机产物，未入库）
- 工具链：`node scripts/tools/velar-hooks.mjs`

---

## 一、结论速览

| 分级 | UI | Agent/工具 | 合计 |
|---|---|---|---|
| P0 | 0 | 2 | **2** |
| P1 | 4 | 4 | **8** |
| P2 | 4 | 4 | **8** |
| 合计 | 8 | 10 | **18** |

最严重三条：

1. **P0** `game:query_state` 的嵌套字段全被序列化成 `"[object Object]"` —— 坐标读不出来，闭环验证不成立。
2. **P0** 回合上下文把过期的「游戏已停止」注入模型，模型据此判断"游戏停了"并跑去重启——**实际游戏正在运行**。
3. **P1** 运行态下舞台工具条的「工程名 + 状态药丸」被挤成零宽消失，最右侧调试按钮被裁掉一半。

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
运行态却恰好把它丢了。需要一条窄宽度降级策略：identity 至少保 `shrink-0` 的最小宽 + truncate，
controls 允许收缩/溢出滚动，或按优先级折进「更多」菜单。**这是布局策略决策，未动手。**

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

**为什么没顺手修**：改动虽只 5–10 行，但 `simplify()` 是**所有** `evaluateScript` 的公共出口
（`browser:evaluate`、Extraction/Inspection/PageData 工具、`TargetActionRecovery`、`RecipeSteps`
以及 game 的 query/input/screenshot 探针）。提高深度会放大真实 DOM 输出体积，
唯一兜底闸门是 `maxResultChars`（game 侧传 200_000）；`packages/browser/test/` 下目前
**没有** `buildEvaluateScript` 的测试接住回归。跨仓 + 共享接缝 + 无测试网 = 按巡检纪律记录不动手。

**修复配方**（给接手的人）：① 深度上限提到 8 左右或改走 `maxResultChars` 预算截断，
上限返回值换成可辨识的 `'[Truncated]'`；② `seen` 改路径集（递归返回后 `delete`，或每层克隆祖先集）。
**两条都要改**——只提深度的话 `components.tags` 仍是 `[Circular]`。
改完**必须重建 Platform `packages/browser` 的 dist**：Desktop 的 `node_modules/@velaros-ai/browser`
是指向源码目录的 symlink，而 `exports` 全指 `./dist/*`，不 build 就吃旧产物。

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
至少覆盖：脚本必须 `.js/.mjs`、`export default (context) => ({ update(dt, entity) })` 工厂契约、
`visual`/`body` 的判别值枚举。**副作用**：首跑在磁盘上留下了废弃的 `scripts/player.ts`，
模型自己在交付清单里标了"（历史残留，已弃用）"却没删。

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

---

## 四、六件套覆盖情况

| 工具 | 跑到了 | 结论 |
|---|---|---|
| `game:scene_edit` | ✅ 18 次 | 通，但 `visual` schema 报错拖了 8 次往返（AGENT-3） |
| `game:run` | ✅ 6 次 | 通；顶层 status 与 runtimeErrors 口径待议（AGENT-9） |
| `game:screenshot` | ✅ 8 次 | 通，1920×1080 落盘正常，`overlay:true` 生效 |
| `game:query_state` | ⚠️ 12 次 | `select=scene` 好；**`select=entity` 坐标不可读（P0）** |
| `game:input` | ⚠️ 6 次 | 键盘输入生效；命名不宽容 + 部分应用（AGENT-5） |
| `game:stop` | ❌ 0 次 | 本轮未触发，未验证 |

---

## 五、欠账清单（按建议处置顺序）

1. **AGENT-1**：修 `BrowserEvaluateScriptBuilder.simplify()` 的深度上限与环检测（Platform，跨所有 browser 工具，需重建 dist + 真机复验 browser 族）。
2. **AGENT-2**：`game.scene-state` 改"状态取代"语义，别把历史停止投给下一回合。
3. **AGENT-3**：`visual` 顶层 schema 报错补齐判别值枚举与必填字段。
4. **AGENT-4**：补 game 脚本/场景编写 skill（`skill:game-scene-authoring` 这个名字模型会自己找）。
5. **UI-1**：舞台工具条窄宽度降级策略。
6. **UI-4 + turnContextSources 欠账**：Desktop 把 `turnContextSources` 轴接上消费者（接上后 partial 自然消失），
   在此之前先让 Mods 页把 `reasons` 显示出来。
7. **AGENT-5 / AGENT-6**：`game:input` 宽容 + 全有或全无；`project:write` 补 diagnostics。
8. **UI-2 / UI-3**：侧栏钉底留白与浮动导航避让（影响 browser 空间，不只 game）。
9. 其余 P2 按批处理。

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
