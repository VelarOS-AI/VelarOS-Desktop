---
name: 游戏玩法脚本编写
description: 当你要给 game 空间的实体写玩法脚本——让实体响应方向键移动、让实体每帧自己动、读写位置与速度、判断落地或撞墙，或遇到「脚本不报错但实体一动不动」「game:input 回执成功却看不见位移」时使用：给出可直接抄改的最小可运行范例、context 的完整可用面、以及证明脚本真的生效的自检闭环。
argument-hint: 要实现的玩法（例如「方向键控制角色移动」「敌人来回巡逻」「平台跳跃」）
spaces: game
version: 1.0.0
---

# 游戏玩法脚本编写

玩法脚本是**实体行为**，与 `game:scene_edit` 管的清单是两回事（清单怎么写见
`skill:game-scene-authoring`）。这份讲的是脚本文件里那段 JS 的运行时契约。

**契约不许猜。** 这一整份 skill 的存在理由是一次真实事故：模型把 `update` 的形参猜成
`(dt, entity)`，撞到 `undefined` 后加了一道 `if (!entity) return` 防御，于是**每帧原地返回**——
画面照常渲染、`select:'errors'` 干干净净、`game:input` 回执 `appliedSteps:3 / droppedSteps:0`，
而实体一动不动。没有任何一处在说谎，合起来却完全看不出坏在哪。详见下面「反面教材」。

## 三条铁律

1. **脚本文件必须是 `.js` 或 `.mjs`。** 内置运行时只直送浏览器可 `import` 的 ESM，**不转译 `.ts`**。
   写成 `.ts` 不会中断运行，只会让所有引用它的实体安静地没有行为。
2. **只有 `export default` 的工厂函数会被装配**：`(context) => behavior`。具名导出一律被忽略。
3. **`update` 只收一个参数 `delta`，单位是毫秒。** 没有第二个参数，没有 `entity`，没有 `context.input`。
   按秒算位移必须 `delta / 1000`。

```js
// scripts/player.js
export default (context) => ({
  update(delta) {
    /* delta 是毫秒 */
  },
})
```

生命周期只有三个成员，全部可选：`create?()` / `update?(delta)` / `dispose?()`。
**不存在** `init` / `start` / `destroy` / `onCollision` / `fixedUpdate` / `lateUpdate`。

## 最常猜错的五处（实测每一条都有人踩）

| 你大概想写 | 真正的写法 |
| --- | --- |
| `update(dt, entity)` | `update(delta)` —— 单参，**毫秒** |
| `context.input.isActionDown('x')`<br>`context.input.getAction('x')` | `context.isActionDown('x')` —— **`context.input` 根本不存在**，点上去就是 `undefined` |
| `entity.transform.position.x += 1` | `const { x, y } = context.getPosition()`<br>`context.setPosition(x + 1, y)` |
| 组件 `script.src` | 组件 `script.module` |
| 组件 `visual.type` | 组件 `visual.kind` |

后两条写错时 `game:scene_edit` **会**在 `warnings` 里明说「不会生效」，但它 `ok:true` 照常落盘——
**看到「不会生效」就必须改**，别当成警告放过去。

## 范例一：方向键控制的移动实体

三件东西缺一不可：**动作声明**（工程清单）→ **脚本文件**（磁盘）→ **script 组件**（实体清单）。

### ① 在 `game.project.json` 声明输入动作

```
game:scene_edit(target="project", operations=[{
  "action": "set_project",
  "values": {
    "input": {
      "actions": {
        "move-left":  ["ArrowLeft",  "KeyA"],
        "move-right": ["ArrowRight", "KeyD"],
        "move-up":    ["ArrowUp",    "KeyW"],
        "move-down":  ["ArrowDown",  "KeyS"]
      }
    }
  }
}])
```

`input.actions` 是**对象**（不是数组）：键 = 动作名，值 = 物理按键绑定数组。
动作名必须是 **kebab-case slug**（至少含一个字母，`move-right` ✔，`move_right` ✘，`2` ✘）。
不声明动作，`isActionDown` 永远返回 `false`——而且**一声不吭**。

**按键绑定只有这几种写法是活的**：`ArrowLeft/Right/Up/Down`、`KeyA`–`KeyZ`、
`Space`、`Enter`、`Tab`、`ShiftLeft/ShiftRight`。
**`Digit0`–`Digit9`、`Escape`、`ControlLeft/Right` 会静默失效**——它们归一后得到的名字
（`0`、`ESCAPE`、`CONTROL`）在 Phaser 的键码表里不存在（表里是 `ZERO`、`ESC`、`CTRL`），
绑定会变成一个永远 `isDown === false` 的空 Key，没有任何报错。要数字键/退出键就先换成字母键。

### ② 写脚本文件（用 `project:write` 落盘）

```js
// scripts/player.js
const SPEED = 200 // 像素/秒

export default (context) => ({
  update(delta) {
    const step = (SPEED * delta) / 1000 // delta 是毫秒，务必除以 1000
    const { x, y } = context.getPosition()
    let dx = 0
    let dy = 0
    if (context.isActionDown('move-left')) dx -= step
    if (context.isActionDown('move-right')) dx += step
    if (context.isActionDown('move-up')) dy -= step // +y 朝下，向上是「减」
    if (context.isActionDown('move-down')) dy += step
    if (dx !== 0 || dy !== 0) context.setPosition(x + dx, y + dy)
  },
})
```

### ③ 把脚本挂到实体上

```
game:scene_edit(target="scene:main", operations=[
  { "action": "set_component", "entityId": "player", "component": "transform",
    "values": { "position": { "x": 320, "y": 240 } } },
  { "action": "set_component", "entityId": "player", "component": "visual",
    "values": { "kind": "shape", "shape": "rect", "width": 40, "height": 40, "color": "#38bdf8" } },
  { "action": "set_component", "entityId": "player", "component": "script",
    "values": { "module": "scripts/player.js" } }
])
```

`script.module` 是**工程相对 POSIX 路径字符串**，不是 `asset:` 引用、不是 id。
`"scripts/player.js"` ✔，`"./scripts/player.js"` ✘（前导 `./` 过不了路径校验）。
**清单不校验这个文件是否存在**——路径打错的唯一症状就是实体没行为。

## 范例二：不受控、每帧自己动的实体

演示 `create()` 取初值 + 闭包存状态（左右往返巡逻）：

```js
// scripts/drifter.js
const SPEED = 120 // 像素/秒
const RANGE = 160 // 距出生点的最大偏移

export default (context) => {
  let originX = 0
  let direction = 1

  return {
    create() {
      // create 阶段所有实体的显示对象都已建好，读初始位置是安全的
      originX = context.getPosition().x
    },
    update(delta) {
      const { x, y } = context.getPosition()
      const next = x + (direction * SPEED * delta) / 1000
      if (next > originX + RANGE) direction = -1
      else if (next < originX - RANGE) direction = 1
      context.setPosition(next, y)
    },
  }
}
```

同一个模块被 N 个实体引用时，工厂会被调用 N 次、各自拿到自己的 `context`，
所以上面的 `originX` / `direction` 是每个实体独立的。**模块顶层的变量才是共享的。**

## `context` 完整可用面（就这 10 个，没有第 11 个）

| 成员 | 签名 | 要点 |
| --- | --- | --- |
| `entityId` | `string` | 自己的实体 id |
| `params` | `Readonly<Record<string, unknown>>` | 来自 `components.script.params`，缺省 `{}`。**给脚本传参、传别的实体 id，只有这一条路** |
| `getPosition()` | `() => { x, y }` | 读的是显示对象的**实时**坐标，不是清单里的值 |
| `setPosition(x, y)` | `(number, number) => void` | 两个参数都必填 |
| `setVelocity(x?, y?)` | 只对 **dynamic** body 生效 | 没有 body 或 static body 时**静默 no-op**；省略某轴则该轴不动 |
| `isBlocked(side)` | `'up'\|'down'\|'left'\|'right'` | 只对 dynamic body 有意义；无 body 恒 `false`，与「没撞上」无法区分 |
| `isActionDown(action)` | `(string) => boolean` | 未声明的动作名恒 `false`，无报错 |
| `getEntity(id)` | 返回快照或 `null` | **只读快照**，拿不到别的实体的写句柄 |
| `getState(key)` / `setState(key, value)` | 场景级共享 Map | **整幕所有脚本共用一张表**，不是每实体一份。这是跨脚本通信的唯一通道 |

明确**不存在**的东西：`context.input`、`context.scene`、`context.time`、`entity` 形参、
`setRotation` / `setScale` / `getVelocity`、按 tag 查实体、生成/销毁实体、动画播放 API、
碰撞回调。需要这些就换设计，别猜 API 名。

**坐标系**：原点在画布左上角，**+x 向右、+y 向下**，单位像素。
`shape` 与 `sprite` 视觉默认**以中心为锚点**（`transform.position` 是中心点），
但 `text` 是**左上角**为锚点——同一份坐标在两种视觉下含义不同。

## 反面教材：形参猜错 + 防御式 early return = 静默空转

```js
// ❌ 真实事故（AGENT-11）里的写法：不报错、不崩溃、永远不动
export default (context) => ({
  update(dt, entity) {
    // 运行时不传第二个参数，entity 恒为 undefined
    if (!entity || !entity.transform) return // ← 就是这行把错误捂死了
    entity.transform.position.x += 2
  },
})
```

**为什么它比崩溃更糟**：崩溃会进诊断表，被 `game:query_state({select:'errors'})` 看到；
而 `return` 让每一帧都「正常结束」。于是四路信号同时报平安——画面在渲染、错误表是空的、
`game:run` 说 `running`、`game:input` 说 `appliedSteps:3 / droppedSteps:0`——
唯一的异常是那个方块不动，而**在坐标读得出来之前，没有任何人能看见这一点**。

运行时有一道 `describeBehaviorContractMisuse` 会在 `update` 声明了第 2 个形参时报一条诊断
（进 `select:'errors'`、overlay 与 `game.runtime-errors` 回合上下文），**但它拦不住变体**：
`update(dt, entity = null)` 和 `update(dt, ...rest)` 的 `Function.length` 都是 `1`，
检查会放行，坑照踩。**别依赖这道网，按契约写。**

同理，**不要给玩法脚本加防御式 early return**。脚本每帧抛出的异常会被运行时捕获、
去重记进诊断表、其余实体照常运行——**抛错是安全且可见的，静默返回才是灾难**。

## 自检：怎么证明脚本真的生效

**`game:input` 的 `appliedSteps` 数的是「派发了几步」，不是「游戏响应了」。**
回执 `appliedSteps:3 / droppedSteps:[]` 与「实体纹丝不动」完全可以同时成立。
唯一算数的证据是**坐标前后对比**：

```
1) game:query_state({ select: "entity", entityId: "player" })
   → 记下 transform.position.x（例：320）

2) game:input({ steps: [
     { "action": "key_down", "key": "ArrowRight" },
     { "action": "wait", "ms": 1000 },
     { "action": "key_up", "key": "ArrowRight" }
   ]})

3) game:query_state({ select: "entity", entityId: "player" })
   → x 必须变了，且变化量 ≈ SPEED × 1s（SPEED=200 时约 +200px）

4) game:query_state({ select: "errors" })   → 必须为空
5) game:screenshot()                        → 肉眼确认位移
```

数值对不上也是信号：**差一个 1000 倍**通常就是把 `delta` 当秒用了。

用 `press` 步骤时写 `{ "action": "press", "logicalAction": "move-right", "ms": 200 }`
（注意是 `logicalAction`，值为动作名 slug）。
**`press` 只会合成该动作绑定数组里的第一个键**，所以 `["ArrowRight","KeyD"]` 只会发 `ArrowRight`；
`isActionDown` 则任一绑定按下都为真。

改完脚本文件后要让改动生效，必须 `game:run({ restart: true })`——**没有 HMR**，
不带 `restart` 且场景没变时 `game:run` 会直接短路返回，页面根本不重载。

## 静默陷阱清单（都不报错，只是不工作）

| 症状 | 真因 |
| --- | --- |
| 实体完全没行为 | `script` 组件缺 `module`；或 `module` 路径打错（清单不校验文件是否存在） |
| 同上 | 脚本写成了 `.ts`——只装 `.js` / `.mjs`，不转译 |
| `isActionDown` 恒 `false` | 动作没在 `input.actions` 里声明；或动作名拼错；或绑定用了 `Digit*` / `Escape` / `Control*` |
| `setVelocity` 无效 | 实体没有 `body`，或 `body.kind` 是 `static` |
| `isBlocked` 恒 `false` | 同上——无 body 时返回 `false`，与「没碰到」无法区分 |
| 移动了 static 实体，碰撞穿透 | `static` body 不会每帧跟随显示对象；会动的平台要写 `kind: "kinematic"` |
| 两个实体不碰撞 | 只给其中一个声明了 `body.layer`：另一个的默认碰撞掩码只认第 1 位，两边要么都声明 `layer` + `collidesWith`，要么都不声明 |
| `update` 里的位移被重置 | 实体有 dynamic body，重力/速度仍在累加；要么改用 `setVelocity`，要么把 `body.kind` 换掉 |
| 视觉是圆角矩形/胶囊却画成直角矩形 | `visual.shape: 'rounded-rect'` 与 `body.shape: 'capsule'` 过得了 schema，运行时没有实现，静默降级 |
| `components.parent` 不起作用 | 运行时没有变换父子层级，`parent` 只被校验、从不被应用 |

## 组件判别值速查

- `visual.kind`：`'sprite' | 'mesh' | 'text' | 'shape'`
  （`sprite` 需 `asset`；`text` 需 `text`；`shape` 需 `shape`；**`mesh` 不投影**，只画占位块并报诊断）
- `visual.shape`：`'circle' | 'ellipse' | 'rect' | 'rounded-rect' | 'triangle'`
- `body.kind`：`'static' | 'dynamic' | 'kinematic'`（缺省 `static`）

**一个纯色方块不需要任何资产条目**，`visual.kind: "shape"` 直接给 `color` 即可：

```json
{ "kind": "shape", "shape": "rect", "width": 40, "height": 40, "color": "#22c55e" }
```

`color` 接受 `#rgb` / `#rrggbb` / `#rrggbbaa` / `0x` 前缀 / `rgb()` / `rgba()`
以及浏览器认得的 CSS 颜色名。
