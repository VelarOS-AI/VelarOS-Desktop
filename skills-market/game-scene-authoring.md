---
name: 游戏场景清单编写
description: 当你要用 game:scene_edit 建工程、写场景/prefab/资产清单，或遇到「组件没生效」「工程被摘掉了一份清单」「继承成环」「appliedAdjustments 里有归一记录」这类清单问题时使用：讲清语义操作 DSL、归一规则、工程拓扑与破损容忍语义。
argument-hint: 要做的场景编辑（例如「建一个平台跳跃的入口场景」「给 player prefab 加碰撞体」）
spaces: game
version: 1.0.0
---

# 游戏场景清单编写（game:scene_edit）

`game:scene_edit` 是**清单编辑器**，不是文件写入器。你提交的是语义操作，它负责解析、校验、
归一、原子落盘。

**玩法脚本代码不归它管**——脚本文件用 `project:write` 落盘，运行时契约见
`skill:game-behavior-scripts`。**写 `update` 之前先读那一份**：`update` 只收 `delta`（毫秒）
一个参数，契约猜错不会报错，只会让实体每帧原地返回、静默不动
（脚本只能是 `.js` / `.mjs`，运行时不转译 `.ts`）。

## 铁律

- **解析不了就当场失败，零文件落盘。** 报错正文会写清「你写的是什么 / 这一格要的是什么 /
  怎么改」。所以 `ok: true` 意味着落盘内容里没有任何一条被悄悄扔掉——不需要事后回读验证。
- **`warnings` 里写着「不会生效」的一律要改。** 那一项确实不会产生任何画面或行为，
  通常是把内容写在了信封的错名键下。
- **`changedFiles` 是这次真正落盘的权威清单。** 看到 `skipped write` 行就别当成已经改好了。
- **一个稳定 id 只许有一个载体。** 你事后用 `project:edit` 手写的第二份同 id 文件不会被加载。

## 空目录起步

一次调用就够：

```
game:scene_edit(target="scene:level-1", operations=[…])
```

它会连 `game.project.json`、资产清单、这个入口场景一起建出来，之后 `game:run` 即可用。
**不需要先手写任何 JSON**，也不需要先建工程再建场景。

`target` 本身就是 upsert，分两步：工程里已经有文件携带这个稳定 id（不管放在哪个目录、
有没有被声明）就采纳它并登记进 `game.project.json`；一个都没有才新建
`scenes/<id>.scene.json`（prefab 落在 `prefabs/<id>.prefab.json`），
工程还没有入口场景时一并设为 `entryScene`。

## 操作 DSL

### upsert 档：`set_*`

每一级都是 upsert + merge patch：target、实体、组件、资产都是不存在就创建。
`set_component` 带一个还不存在的 `entityId` 会先把该实体建出来。
显式 `null` 清除字段，**数组整体替换**。

| action | 用在哪 | 关键点 |
| --- | --- | --- |
| `set_entity` | scene | 带 `entityId`；`from: "prefab:<slug>"` 从 prefab 实例化 |
| `set_component` | scene / prefab | scene 上**必须**带 `entityId`，prefab 上**不带** |
| `set_asset` | 资产清单 | 按 id upsert |
| `set_project` | `target="project"` | 改工程拓扑与 `runtime.*` 设置 |
| `set_extends` | scene / prefab | 继承的唯一写路径 |

### 要求已存在档：`remove_*` / `rename_*`

它们**不会新建 target**。判定按 `operations` 的先后发生：批内在先的 `set_*` 已经把 target
建出来时，随后的 `rename_entity` / `remove_entity` 照样成立。target 打错字而这一批以
`remove_*` / `rename_*` 开头时，你拿到的是「找不到编辑目标 …。可用 scene：…」，照着改一次即可。

`rename_entity` 会同步继承场景中的引用。

### 空 `operations`

= 「确保这份清单存在并被工程登记」。磁盘上已经有就登记进 `game.project.json` 并规范化成
canonical 格式：已有内容一条不丢（真正未知的字段与 notes 原样保留、实体顺序不变），
但键序会按 canonical 重排，并把 schema 缺省字段显式写出来（`kind`、`extends: null`、
每个实体的 `components: {}`）。什么都没有就建一份空清单。

### `set_extends` 与继承链

`target` 决定种类，传 `scene:<slug>` / `prefab:<slug>`（裸 slug 也收，会按 target 补前缀），
传 `null` 清除继承。继承成环或超过 4 层时报错正文会点名整条链，
用它把环上任意一条改成 `null` 即可解开。

## 归一与形状宽容

写错名字/位置但**无歧义**的键会被归一到 canonical 形态，每一次都在 `appliedAdjustments` 里点名：

| 你写的 | 归一到 |
| --- | --- |
| `components.sprite` / `components.text` | `components.visual` |
| `components.collider` | `components.body` |
| 组件直接写在实体块上 | 搬进 `components` |
| 工程顶层 `pixelArt` / `canvasWidth` / `canvasHeight` | `runtime.*` |
| 场景顶层 `gravity` / `background` | `meta` |

**canonical 那一格已经有值时不归一**——那是两种意图，`warnings` 会点名两边让你自己合并。

形状也宽容：`components` 可以写成 ECS 风数组（每项用 `type` 或 `component` 指明组件名）；
`entities` / `assets` / `animation.clips` 可以写成按 id（clips 按 name）分组的对象，
键会写进条目的 `id` / `name`。两种都在 `appliedAdjustments` 里点名。

## 工程拓扑（`target="project"`）

- **`set_project` 的数组是整体替换。** 重发 `scenes` / `prefabs` / `assets` 时漏掉一条 =
  把那份文档摘出工程。被摘掉的文件在磁盘上有内容时本次调用会被**拒绝并点名它**，
  空清单则放行并在 `diffSummary` 里留一行 `undeclared`。只想改别的字段时就别重发这几项。
- `game.project.json` 不能出现在自己的 `scenes` / `prefabs` / `assets` 声明里（它是拓扑的根）。
  装载时就有的那一档会被就地摘掉并留一行 `dropped self-declaration`，
  本次编辑写进去的当场失败、零文件落盘。

## 破损容忍（为什么坏工程也能编辑）

`target="project"` 在任何工程状态下都可用：工程在你动手之前就已经坏掉时，编辑照常写入，
那处破损随 `warnings` 原文送达而不是拦住你——否则唯一能修拓扑的 `set_project`
会需要一个已经健康的工程。

- 读不出来的子清单被排除在本次编辑之外（声明与文件都保留、**绝不覆盖**）；
  一条路径被两个角色声明时，那条路径这次一个字节都不写。
- 但**触碰破损点本身仍然当场失败并点名文件**：同一个 id 有两份载体、资产清单或场景这次读不出来。
  这不是把工程锁死——其余 target 与 `set_project` 照常可用，报错正文里就有出路。
- 声明指向的文件不在磁盘上时，工程会被**就地修好**而不是整个编辑不动：该 id 的载体在别处就把
  声明接过去（`redeclared` 行），实在接不上（同 id 两份载体 / 文件名推不出 slug）就摘掉那条悬空
  声明并在 `warnings` 里说明怎么接回来（`dropped dangling` 行，`entryScene` 指着它时一并撤下）。
  这些修复只发生在「声明指向的文件本就不存在」这一档，不会动任何有内容的文件。
- 整体校验只拦本次编辑**新引入**的破损；装载时就已经存在的（继承环、同 id 双载体、悬空引用、
  角色冲突……）一律随 `warnings` 报出而不阻断。工程原本健康时任何新破损照旧当场失败、零文件落盘。

## 读结果

`changedFiles` 与 `diffSummary` 逐条对应：

- `created: …` / `declared: …` —— 新建与采纳。
- `skipped write` —— 写盘被保护挡下，这次对那份文件的改动**没有生效**；照 `warnings` 修好冲突后重发。
- `wrote` —— 落盘却没有语义行的文件会补上这一行。

落点路径已被别的清单占用且 id 对不上、同一个稳定 id 在工程里有两份载体、或声明指向 A 而载体在 B 时，
一律当场报冲突并点名文件，**绝不覆盖也绝不孤立**。

## 与 game:run 的配合

改完清单用 `game:run` 起服务。结果里的 `firstFrame.renderedEntities` 是真的画出来的实体数：
`renderedEntities=0` 而 `entityCount>0` = 跑起来了但画面上只有调试叠加层，**别据此报告成功**，
`runtimeErrors` 里会逐实体说明原因（通常是组件名没被认识——回到上面的归一表检查）。

需要预览而不落盘时给 `game:scene_edit` 传 `dryRun: true`。
