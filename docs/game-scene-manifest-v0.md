# 游戏场景清单格式 v0

> **状态：v0 已实现（2026-07-30），后续实现者仍有裁量权。** 本文是方向参考,不是命令。
> **实现者能动性 mandate**:实现者的一手判断高于本方案。觉得别扭就按自己思路改,
> 除安全铁律(权限门/命令执行审批/不绕审批通道)外,本文任何设计都可推翻——推翻时把新判决写回本文。
> **上游主文档**:[game-engine-phase1-blueprint.md](./game-engine-phase1-blueprint.md)——第三产品第一阶段交接主文档
> (定位/定案清单/包簇架构/空间接入清单/实施序)。本文只管**场景清单格式**这一层。
> 平级配套:[game-tools-v0.md](./game-tools-v0.md)(game_* 工具族规格;场景清单的唯一**语义**
> 写路径在那边；工作区文本工具仍可修复损坏文件与玩法 TS)。

## 0. 前置:已拍板的定案(不得改动)

游戏能力域是品牌第三产品「AI 游戏引擎」的工程基底。与本文相关的定案:

1. **护城河 = AI 闭环质量(写→跑→看→修)**,不是引擎功能面。清单格式的唯一评价标准是
   「LLM 能否可靠地读/改/不改坏」,不是表达力。
2. **第一阶段全线 web-only**。游戏全部是 web 游戏,浏览器即引擎。
3. **运行时:2D 首发 Phaser 4;3D 押注 Babylon(仅锁选型,不进第一阶段)**。否决 Godot 外挂与自研渲染;
   Godot 仅留作远期「毕业导出」方向。
4. **工程格式分工:玩法逻辑 = TS 代码(吃 LLM 先验);场景/资产 = 声明式清单**(Bevy BSN 思想:
   基底+补丁+继承、扁平分块、稳定人类可读 slug id、**禁生成式数字引用**——Unity YAML 的
   GUID/fileID 间接层是反面教材)。**schema 从 v0 起渲染器无关**:同一声明层将来投影 Phaser/Babylon 双后端。
   ForgivingSchema 宽容铁律延续到场景 schema。
5. **形态**:第一阶段不做独立宿主 app;做 Desktop 第四空间 `game`(binding='root'),
   中央舞台 = webview 跑游戏 dev server,右侧复用 Desktop 现成富聊天。
6. **能力域进 Platform 仓包簇**(包先行壳后置):单发布包 `@velaros-ai/game` 的
   `./core`(域模型+场景清单 schema+契约,零渲染依赖)/ `./runtime`(Phaser 4 投影+dev server 集成+
   debug overlay)/ `./tools`(game_* 工具族)/ `./composition`(装配门面,对外唯一入口)。
   本文的 schema 与解析器归 **core 分区**。
7. **路线**:V0 = 包簇+工具+在 system/project 会话以 game 自有隔离 BrowserRuntime page session
   跑通闭环+journey-game 电池(Desktop 壳零改动);
   V1 = game 空间接入+webview 舞台+turn-context 三源+工具卡+overlay;V2 = Cloud 托管发布+云资产生成+模板/remix 市场。
8. **不做**:不自研渲染/物理;3D 不进第一阶段;无可视化脚本;无时间线动画编辑器;
   不追平 Godot 功能面;不兼容 Unity/Godot 工程;无 Steam/原生导出。
9. **命名未定**(候选 VelarForge / VelarPlay / Velar Arcade),文档一律用中性表述「游戏空间/游戏能力域」,
   包名与工具名用 `game` 域中性名。

## 1. 仓内事实底料(已逐一核实存在)

写本文时核实过的权威路径,实现时以这些文件为准:

| 用途                                            | 路径                                                                                                                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宽容铁律与单源契约(必读)                        | `docs/agent-execution-hardening.md`                                                                                                                                                                                                               |
| 截断/预算/失败分类铁律(必读)                    | `docs/tool-result-truncation-root-cure.md`                                                                                                                                                                                                        |
| ForgivingSchema 七原语(**实际路径**)            | `../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts`                                                                                                                                                                                  |
| 数量钳制共享原语                                | `../VelarOS-Platform/packages/core/src/utils/ToolInputBounds.ts`                                                                                                                                                                                  |
| 编辑 intent 数组先例(`operations`)              | `../VelarOS-Platform/packages/workspace/src/tool-schemas.ts`(`editOperationsSchema`,第 779 行)                                                                                                                                                    |
| 稳定协议工具名单源先例                          | `../VelarOS-Platform/packages/workspace/src/workspace-tool-names.ts`                                                                                                                                                                              |
| slug id + 宽容 frontmatter 解析先例             | `../VelarOS-Platform/packages/agent/src/skills/SkillFileStore.ts`(`slugify` 第 123 行、`parseFrontmatterList` 第 87 行)                                                                                                                           |
| 分层能力包先例(browser:单发布包 + 分区 subpath) | `../VelarOS-Platform/packages/browser/package.json`(exports 六个:`./core` `./core/contracts` `./tools` `./tools/cli` `./composition` `./runtime`;源码分层在 `../VelarOS-Platform/packages/browser/src/` 的 core/runtime/tools/composition 四目录) |
| 空间 descriptor 单源                            | `apps/desktop/src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts`                                                                                                                                                                       |

> **路径口径(2026-07-30 QD 文档总清理后)**:上表是核实过的现存路径。sibling 目录只有
> Platform / Workbench / Extension / Cloud / Website / Arch-Guard / HTML-Artifacts / Release-Archive,
> 能力包全在 `../VelarOS-Platform/packages/**`(Desktop 的 `node_modules/@velaros-ai/*` 符号链接
> 逐个指向那里)。并仓时**合包改名**(`browser-tools`→`browser/src/tools` 等),旧名对照见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md);原先本处登记的
> `agent-execution-hardening.md` 死路径勘误**已于 QD 修实,不再需要换算**。

## 2. 设计原则

### 2.1 为 LLM diff/编辑最优(五条硬约束)

1. **扁平分块**:一个实体 = 一个块,块之间无嵌套父子。父子关系用 `parent: "entity:<slug>"` 字段表达,
   **不用物理嵌套**。理由:嵌套让「改一个实体」变成「改一棵树的缩进」,LLM 越深越容易改坏;
   扁平化后每次编辑的文本窗口是常数级。
2. **稳定人类可读 slug id**:所有 id 是 kebab-case slug(`player`、`enemy-slime`、`platform-01`),
   由作者/模型命名,**永不由系统生成**。改名是一个显式操作(工具层 `rename_entity` 连带改所有引用),
   不是重生成。派生规则抄 `SkillFileStore.ts` 的 `slugify`(中英文保留,其余折叠成 `-`)。
3. **禁生成式数字引用**:引用一律 `"<kind>:<slug>"` 命名空间形式——`asset:player-idle`、
   `prefab:enemy-slime`、`entity:player`、`scene:level-1`。**任何 GUID / fileID / 自增数字 id 一律不许出现在清单里**。
   反面教材是 Unity YAML:不透明 id + 深嵌套 = 幻觉高发区,还必须靠专用 merge 工具。
   正面参照是 Godot `.tscn`:纯文本分节、无 GUID 间接层——但它的资源 id 保存时可能重排,产生非语义 diff,这条也要避开。
4. **补丁/继承语义(Bevy BSN 思想)**:场景 = 基底 + 补丁。prefab 是基底,实体块是补丁;
   场景也可继承场景。这样「加一个敌人」的 diff 是 5 行而不是 50 行,冲突面最小。
5. **规范化写盘(canonical formatter)**:清单由解析器统一定稿输出(键序固定、2 空格缩进、
   数组元素一行一项、数值不带多余精度)。**格式规范化是 diff 友好的前提**——否则每次工具写盘都产生
   噪音 diff,git review 与模型二次编辑都被污染。规范化器**不得**重排实体顺序、不得重命名 id、
   不得删除 `notes` 等人写注解字段(见 §4 铁律⑦)。

### 2.2 渲染器无关边界(用 Phaser/Babylon 双投影做思想实验)

**三问判据**,每个候选字段都过一遍:

1. 同一字段在 **Phaser 4(2D)** 与 **Babylon 8(3D)** 都能被合理投影吗?
2. 字段值是「世界语义」(位置/尺寸/层/动作名)还是「引擎 API 参数」(pipeline/blendMode/materialId)?
3. 只有一个后端能实现的,能否降级为命名空间逃生舱 `backendHints.<backend>`(投影层可忽略)?

判定结果(v0):

| 概念                                                                                                     | 进 schema?                              | Phaser 4 投影                      | Babylon 8 投影                            | 判据说明                                           |
| -------------------------------------------------------------------------------------------------------- | --------------------------------------- | ---------------------------------- | ----------------------------------------- | -------------------------------------------------- |
| `transform`(position/rotation/scale)                                                                     | ✅                                      | `setPosition/setRotation/setScale` | `TransformNode.position/rotation/scaling` | 世界语义;2D 忽略 `z`,3D 用之                       |
| `visual`(判别联合 `kind: sprite\|mesh\|text\|shape`)                                                     | ✅                                      | `Sprite/Text/Graphics`             | `Sprite/Mesh/GUI`                         | kind 是判别字段,**必须严格**(唯一例外,见 §4 铁律④) |
| `body`(`kind: static\|dynamic\|kinematic` + `shape` + 尺寸 + `gravityScale`)                             | ✅                                      | Arcade/Matter body                 | 物理 impostor                             | 只写物理**语义**,不写求解器配置                    |
| 碰撞层 `layer` / `collidesWith`(**具名**)                                                                | ✅                                      | 由投影算 collision bitmask         | 由投影算 mask/group                       | **禁把 bitmask 数字写进清单**——数字就是生成式引用  |
| 渲染层 `layer`(具名) + `order`(整数)                                                                     | ✅                                      | `setDepth`                         | `renderingGroupId`                        | 具名层在工程清单里声明顺序,数字换算是投影私有      |
| `camera`(`kind: follow\|fixed\|perspective\|orthographic` + `target: entity:*`)                          | ✅                                      | `camera.startFollow`               | `FollowCamera/ArcRotate`                  | 语义中性                                           |
| `animation`(clip 名 + 资产引用 + fps + loop)                                                             | ✅                                      | `anims.create/play`                | sprite/skeleton 动画                      | 声明"播哪个",不声明"怎么插值"                      |
| `script`(module 路径 + params)                                                                           | ✅                                      | 由 runtime loader 绑定             | 同                                        | 与 TS 的唯一接缝(§2.3)                             |
| `tags`(字符串数组)                                                                                       | ✅                                      | 查询用                             | 同                                        | 玩法逻辑按 tag 选实体                              |
| Phaser `scene key` / Matter 引擎配置 / Babylon material shader / WebGL blendMode / tween easing 引擎枚举 | ❌                                      | —                                  | —                                         | 一方能表达另一方不能 = 投影层私有                  |
| 画布尺寸 / pixelArt / 抗锯齿                                                                             | ❌(不进**场景**,进**工程清单**)         | —                                  | —                                         | 是运行时配置不是场景内容                           |
| 输入键位映射                                                                                             | ❌(不进场景,进工程清单 `input.actions`) | —                                  | —                                         | 场景引用**逻辑动作名**,不引用键码                  |

**逃生舱规则**:`backendHints: { phaser?: {...}, babylon?: {...} }` 允许存在,但
①投影层可以整段忽略;②**玩法正确性不得依赖它**;③它出现在 diff 里就是一个"该不该进 schema"的复审信号。

### 2.3 与 TS 玩法代码的分工线

| 归清单(声明)                               | 归 TS 代码(行为)             |
| ------------------------------------------ | ---------------------------- |
| 场景里有哪些实体、实体的初始组件与初始参数 | 每帧更新、状态机、AI、寻路   |
| 资产引用与元数据(帧尺寸/切片)              | 规则、胜负条件、计分         |
| prefab 继承与补丁                          | 系统(system)注册与执行顺序   |
| 层、相机、输入动作名映射                   | 事件响应、伤害结算、生成逻辑 |
| 入口场景、dev 配置                         | 一切 if/else                 |

**接缝两条,v0 只启用第一条为主**:

1. **运行时装载(主路径)**:`@velaros-ai/game/runtime` 读清单 → 建实体 → 按 `script` 组件把
   `module` 里导出的系统挂上,并把 `params` 作为该实体的初始配置注入。清单是数据,代码是行为,零代码生成。
2. **codegen(仅产类型)**:清单 → `src/game.generated.ts`,只导出 id 联合与参数类型
   (`SceneId`/`EntityId`/`AssetId`/`ActionId`/`ScriptParams`),让 TS 侧编译期引用 id 不写裸字符串。
   **绝不生成逻辑代码**——生成物与手写代码互相覆盖是经典自伤。

铁律:**清单只有一条写路径**(`game_scene_edit`)。运行时不得把场景改动写回清单;
overlay 里点选实体只上报 selection(见 game-tools-v0.md §4),改参数也走工具。

## 3. v0 草案

### 3.1 文件布局

```
<project-root>/
  game.project.json            # 工程清单:唯一入口,声明后端/画布/层/输入/dev/场景列表
  scenes/
    main-menu.scene.json
    level-1.scene.json
  prefabs/
    player.prefab.json
    enemy-slime.prefab.json
  assets/
    assets.json                # 资产清单
    sprites/… audio/… maps/…
  src/
    systems/player-movement.js # 玩法逻辑(浏览器直送,见下)
    systems/enemy-ai.js
    game.generated.ts          # codegen 产物:只有类型与 id 常量
```

**格式选 JSON**(v0 定档,裁量点见 §6):理由是 ①LLM 写 JSON 的先验最强(工具参数本身就是 JSON);
②zod + ForgivingSchema 解析链现成;③无缩进歧义(YAML 的缩进对 LLM 是坑)。
代价是不能写注释——用 `notes` 字段承载人写注解,解析器必须保留它。

一场景一文件、一 prefab 一文件:让「改一个场景」的 blast radius 等于一个文件,
也让 `game_scene_edit` 的 target 与文件一一对应。

> **玩法脚本写 `.js` / `.mjs`,不要写 `.ts`(2026-08-01 判决)。**
> 缺省的宿主内置静态服务把工程当纯清单看待、**零安装零网络**地直送浏览器,因此**不转译 TS**——
> 在宿主里放一个编译器就把「零安装」这条产品判据还回去了。
> 写成 `.ts` 不会报错也不会崩:画面照常出来,但那条脚本进 `scriptIssues`,
> **所有带该脚本的实体全无行为**——这是最难自己发现的一档失败,所以文档层面直接不给这个示例。
>
> 真要写 TS,就让工程自己声明 `dev.server.command`(Vite 一类),那条路照常支持;
> 或等 `game_eject`(见 game-engine-phase1-blueprint §8.3.1)把工程弹成独立 web 工程。
> §2.3 说的「与 TS 的唯一接缝」指的是**类型与 id 常量的 codegen 产物**(`game.generated.ts`),
> 那是给你在编辑器里写脚本时用的,不是运行时投递的形态。

### 3.2 工程清单

```json
{
  "name": "starfall",
  "schemaChannel": "v0",
  "runtime": { "profile": "web-2d", "canvas": { "width": 960, "height": 540 }, "pixelArt": true },
  "entryScene": "scene:main-menu",
  "scenes": ["scenes/main-menu.scene.json", "scenes/level-1.scene.json"],
  "prefabs": ["prefabs/player.prefab.json", "prefabs/enemy-slime.prefab.json"],
  "assets": "assets/assets.json",
  "layers": ["background", "platforms", "actors", "fx", "ui"],
  "collisionLayers": ["ground", "player", "enemy", "pickup", "hazard"],
  "input": {
    "actions": {
      "move-left": ["ArrowLeft", "KeyA"],
      "move-right": ["ArrowRight", "KeyD"],
      "jump": ["Space", "KeyW"]
    }
  },
  "dev": {
    "server": { "command": "bun run dev", "readyText": "Local:", "port": 5173 },
    "overlay": { "colliders": true, "entityBounds": true, "logs": true }
  },
  "notes": "层顺序即渲染顺序;collisionLayers 只用名字,bitmask 由投影层算。"
}
```

- `layers` / `collisionLayers` 的**数组下标就是顺序/位序**,但清单里任何地方只用名字引用——
  这是「具名进 schema、数字留投影」的落点。V0 Arcade Physics 投影只接受最多 31 个互异
  `collisionLayers`；超出时明确校验失败并建议合并语义层，绝不静默截断清单。
- `scenes` / `prefabs` 是浏览器运行时可直接加载的显式清单，不依赖目录枚举。Desktop 编辑端口
  可以扫描 `prefabs/` 找到刚由工作区工具创建的候选文件，但只有加入 `project.prefabs` 后才进入
  resolver 与 runtime；这样新增 prefab 可分两步安全完成，也不会出现 Desktop 能跑、静态 Vite
  页面却漏载的双真值。
  **2026-08 修实**：把一份草稿**指名为 `game_scene_edit` 的 target** 也算显式激活——编辑器当场
  把它登记进 `project.prefabs`（判据与全套 upsert 语义见
  [game-tools-v0.md](./game-tools-v0.md) §2.1）。「未被指名的草稿留在拓扑外、坏草稿不阻塞无关
  编辑」这一半不变。**第八轮补**（取代第七轮的批次意图判据）：
  ①「工程里有没有文件携带这个 id」按**整个工程**判，不只 `prefabs/` `scenes/` 两个目录——
  模型手写 `.scene.json` 是本文明确保留的路，它并不受目录约束；有载体一律**采纳**，不另起一份。
  ②一个载体都没有时，**创建与否由到达的那条操作决定**（`set_*` 建、`remove_*`/`rename_*` 不建），
  不是由「这一批里出现过什么」预判。两条都见 game-tools-v0.md §2.1.1 与闭集层级语义总表。
  **第九轮补（边界，未增不变量）**：①判①的取证发生在**要采纳或要创建**的那一刻，编辑一份
  已声明的清单不扫工程目录，所以事后手写的第二份同 id 文件在那条路径上发现不了（它也不会被
  工程加载）；②「声明了却缺文件」的装载站点同样走采纳——载体在别处就把声明接过去，接不上就
  摘掉那条悬空声明，**装载期不许抛错**，否则一次 id 冲突会让整个工具族不可用。
- `runtime.profile` 写**产品语义档**而不是具体后端名：V0 的 `web-2d` 由 `game-runtime` 投影到
  Phaser 4.2.1。后端选择归 runtime/composition，core 清单不写 `phaser4`；这是 V0-2 为兑现
  「core 渲染器无关」作出的实现修正。
- **`dev.server` 整块是可选的，而且缺席才是常态（2026-08-01 判决）**：不声明 `command` 时，
  宿主起一份自带运行时的 loopback 静态服务把这个工程跑起来，工程根**不需要 `package.json`、
  不需要装依赖、不需要联网**（上面示例里那三格是「工程自带 dev server」那条路的样子，
  不是缺省）。判决与形态见
  [game-engine-phase1-blueprint.md](./game-engine-phase1-blueprint.md) §8.3.1。
- **安全铁律**:`dev.server.command` 由 `game_run` 执行时,必须走既有命令执行权限门
  (`process:exec` 权限 + 破坏性命令硬门化),**清单不得成为绕过审批的通道**。
  一个从模板/市场下载来的工程,其 `command` 与任何不可信输入同等对待。
  内置服务那条路不 spawn 任何进程，因此不经过这道门，也不需要——它执行的是宿主自己的代码，
  工程只贡献**数据**（清单）与**被声明过的**静态文件。

### 3.3 场景与实体块(三个真实感示例)

`scenes/level-1.scene.json`:

```json
{
  "id": "level-1",
  "kind": "scene",
  "extends": null,
  "meta": { "title": "第一关", "background": "#101018", "gravity": { "y": 900 } },
  "entities": [
    {
      "id": "player",
      "from": "prefab:player",
      "components": {
        "transform": { "position": { "x": 64, "y": 320 } },
        "script": {
          "module": "src/systems/player-movement.js",
          "params": { "moveSpeed": 180, "jumpVelocity": 420 }
        }
      },
      "notes": "出生点靠左;其余属性全继承 prefab:player。"
    },
    {
      "id": "enemy-slime-01",
      "from": "prefab:enemy-slime",
      "components": {
        "transform": { "position": { "x": 520, "y": 320 } },
        "script": { "params": { "patrolRange": 120, "speed": 40 } },
        "tags": ["enemy", "damageable", "patrol"]
      }
    },
    {
      "id": "platform-ground",
      "components": {
        "transform": { "position": { "x": 480, "y": 500 }, "scale": { "x": 1, "y": 1 } },
        "visual": {
          "kind": "shape",
          "shape": "rect",
          "width": 960,
          "height": 40,
          "color": "#2b2b3a"
        },
        "body": {
          "kind": "static",
          "shape": "rect",
          "width": 960,
          "height": 40,
          "layer": "ground",
          "collidesWith": ["player", "enemy"]
        },
        "layer": "platforms",
        "order": 0
      }
    }
  ]
}
```

`prefabs/player.prefab.json`(基底):

```json
{
  "id": "player",
  "kind": "prefab",
  "extends": null,
  "components": {
    "transform": { "position": { "x": 0, "y": 0 }, "rotation": 0, "scale": { "x": 1, "y": 1 } },
    "visual": { "kind": "sprite", "asset": "asset:player-idle", "anchor": "center" },
    "animation": {
      "clips": [
        { "name": "idle", "asset": "asset:player-idle", "fps": 8, "loop": true },
        { "name": "run", "asset": "asset:player-run", "fps": 12, "loop": true }
      ],
      "autoPlay": "idle"
    },
    "body": {
      "kind": "dynamic",
      "shape": "capsule",
      "width": 24,
      "height": 44,
      "gravityScale": 1,
      "layer": "player",
      "collidesWith": ["ground", "enemy", "pickup", "hazard"]
    },
    "camera": { "kind": "follow", "lerp": 0.12 },
    "script": {
      "module": "src/systems/player-movement.js",
      "params": { "moveSpeed": 160, "jumpVelocity": 400 }
    },
    "tags": ["player", "damageable"],
    "layer": "actors",
    "order": 10
  }
}
```

要点:

- 实体块只写**与基底不同的部分**(`player` 只覆盖出生点与两个数值),这是补丁语义的直接收益。
- `platform-ground` 没有 `from`,是裸实体——prefab 不是强制的。
- `visual.kind` 是判别字段(严格);其余键宽容(§4)。

### 3.4 资产声明

`assets/assets.json`:

```json
{
  "assets": [
    {
      "id": "player-idle",
      "kind": "spritesheet",
      "path": "assets/sprites/player-idle.png",
      "frame": { "width": 32, "height": 48, "count": 6 }
    },
    {
      "id": "player-run",
      "kind": "spritesheet",
      "path": "assets/sprites/player-run.png",
      "frame": { "width": 32, "height": 48, "count": 8 }
    },
    { "id": "jump", "kind": "audio", "path": "assets/audio/jump.wav" },
    { "id": "tiles-basic", "kind": "texture", "path": "assets/sprites/tiles-basic.png" },
    {
      "id": "level-1-map",
      "kind": "tilemap",
      "path": "assets/maps/level-1.json",
      "tileset": "asset:tiles-basic"
    }
  ]
}
```

- `kind` v0 闭集:`spritesheet | texture | audio | tilemap | font | mesh`(可加,见 §5)。
- 引用一律 `asset:<slug>`；`path` 是使用 `/` 的可移植工程相对路径，**不许出现绝对路径、
  反斜杠、空路径段、`.` / `..` 段或 Windows 保留字符**。schema 先拒绝跨平台歧义，Desktop
  文档端口再做 realpath + symlink + path-containment 检查，两层职责不互相替代。
- V2 的云资产生成只在条目上加 `"origin": { "generatedBy": "...", "prompt": "...", "createdAt": ... }`,
  **不改引用形态**——生成来源是元数据,不是新的引用机制。

### 3.5 补丁 / 继承语义(精确规则)

**合并算法(v0,单继承、可链式,深度 ≤ 4)**

1. 解析 `extends` / `from` 链 → 线性展开成基底列表(不支持多重继承,避免 diamond)。
2. **组件 map 浅合并**:子层出现的组件键覆盖/新增。
3. **组件内字段一层深合并**:`transform.position.x` 可单独覆盖(`position` 是值对象,整体替换其内字段前先合并一层)。
4. **数组整体替换**,不做元素级合并(`tags`、`collidesWith`、`animation.clips` 都是整体替换)。
   理由:元素级合并没有无歧义的键。追加语义留给工具层(`game_scene_edit` 的 op),清单文件本身不引入 `+`/`-` 语法。
5. **三态语义**(必须写进解析器与文档,这是最容易出歧义的地方):
   - 键**不存在** = 继承基底;
   - 键 = 具体值 = 覆盖;
   - 键 = `null` = **显式清除**(移除该组件 / 把字段置空),不回落基底默认。
6. 场景继承场景时,实体列表按 `id` 合并:同 id 合并组件,新 id 追加,
   继承来的实体要删除就在子场景写 `{ "id": "enemy-slime-01", "remove": true }`。
7. 环检测:继承成环 → 解析失败,错误信息带完整链路(`prefab:a → prefab:b → prefab:a`)。

例:`scenes/level-2.scene.json` 继承 level-1,只换出生点、删一个敌人、加一个平台:

```json
{
  "id": "level-2",
  "kind": "scene",
  "extends": "scene:level-1",
  "meta": { "title": "第二关" },
  "entities": [
    { "id": "player", "components": { "transform": { "position": { "x": 32, "y": 120 } } } },
    { "id": "enemy-slime-01", "remove": true },
    {
      "id": "platform-floating",
      "components": {
        "transform": { "position": { "x": 300, "y": 360 } },
        "visual": {
          "kind": "shape",
          "shape": "rect",
          "width": 160,
          "height": 16,
          "color": "#3a3a52"
        },
        "body": {
          "kind": "static",
          "shape": "rect",
          "width": 160,
          "height": 16,
          "layer": "ground",
          "collidesWith": ["player"]
        },
        "layer": "platforms"
      }
    }
  ]
}
```

## 4. 宽容解析策略(八条铁律 → 清单解析)

来源:`docs/agent-execution-hardening.md` §1 的八条宽容铁律 + `ForgivingSchema.ts` 七原语。
逐条映射,**解析器与 `game_scene_edit` 共用同一套**(不许两份,漂移史见该文档 §2):

| 铁律                                                                 | 在清单解析里的落法                                                                                                                                                                                       |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 引用集合 miss 回带有效项清单 + 1-based 句柄(`buildValidItemsHint`) | 未知 `asset:` / `prefab:` / `entity:` 引用**不静默丢弃**:报错信息带「本工程可用 asset id(1. player-idle 2. jump …)」,让模型直接引用序号纠正                                                              |
| ② 互斥参数按优先序收下(`preferFirst`);空输入 = no-op(`emptyIsNoop`)  | `"entities": []` 是合法空场景不是错误;同时给了 `visual.asset` 与 `visual.color` 时按 kind 优先序取一个并回显                                                                                             |
| ③ 数量参数钳制不拒绝(`clampedInt`)                                   | **只钳制结构性数值**:`order`、`animation.fps`、`frame.count`、画布尺寸。实体数组不静默截断；玩法数值(moveSpeed/hp/damage)一律不钳——那是设计意图,钳了就是静默否决(违铁律⑦)                                |
| ④ 用 `.strip()` 不用 `.strict()`;判别字段除外                        | 未知组件键/未知字段**不整文件拒载**:收进 `unknown` 旁路 + warning(前向兼容:新版写的场景在旧运行时跑残缺版而不是白屏)。唯一严格处:`visual.kind` / `body.kind` / `camera.kind` / op 的 `action` 等判别联合 |
| ⑤ 条件必填给安全默认(`withDefaultNote`)                              | 缺 `transform` → 原点;缺 `visual.anchor` → `center`;缺 `body.kind` → `static`;缺 `layer` → 工程首层。**默认值写进 schema 描述与本文档表格**,别只活在代码里                                               |
| ⑥ 缺判别字段从专属字段推断(`inferActionFromFields`)                  | `visual` 有 `asset` 且资产 kind=spritesheet → `kind:'sprite'`;有 `mesh` → `'mesh'`;有 `text` → `'text'`。**唯一命中才推断,歧义不猜**(两个都在 → 报错列出候选)                                            |
| ⑦ 自动过滤器/scaffold 不得静默否决显式意图                           | 规范化器不许重排实体顺序/重命名 id/删 `notes`;补丁合并不许用默认值覆盖显式写入值(区分「键不存在」与「显式 null」,§3.5 三态);模板脚手架生成的实体带 `origin` 标记,与模型手写实体区分,合并时手写优先       |
| ⑧ 系统替模型做的调整要回显(`buildAppliedAdjustments`)                | 解析结果带 `appliedAdjustments[]`:钳了哪个值、补了哪个默认、推断了哪个 kind、收进 unknown 旁路的键。`game_scene_edit` 与运行时加载都把它回给模型                                                         |

> **V0-2 实现判决（2026-07-30）**：
>
> 1. 场景/prefab 的补丁解析阶段**不补 transform/layer/order 等运行态默认值**；只有继承链和实体
>    prefab 补丁全部合并后，resolver 才一次性补默认。否则子块只写 `position.y` 时，解析器补出的
>    `position.x=0` 会静默覆盖基底，直接破坏本文 §3.5 的继承语义。
> 2. 实体数量不在清单读写路径做截断式“钳制”。截断实体等于删除模型显式写入，违反铁律⑦与
>    “写盘永远全保真”。数量上界放在工具单次 operations 与模型视图分页；若未来必须设工程硬上限，
>    应明确校验失败并给拆分建议，不能静默丢实体。
> 3. 运行时未知字段用 `z.looseObject` 保留并发 warning；模型调用的 `game_*` 入参仍按
>    `.strip()`。前者是工程资产的前向兼容，后者是工具调用面的抗噪，两者不是同一条数据边界。
> 4. body/camera 的 `kind` 缺省也只在 prefab/scene 补丁合并完成后补成 `static` / `fixed`；
>    解析子补丁时提前补判别字段会把继承来的 `dynamic` / `follow` 偷换掉。`visual.mesh` 是宽容
>    输入别名，规范化为通用 `visual.asset` 并回显 adjustment。visual 在清单里允许只写
>    `anchor/color` 等最小实例补丁；resolver 在继承合并后再用完整判别联合严格校验，避免为了改
>    一个 anchor 被迫复制 prefab 的 `kind + asset`。
> 5. resolver 对未被场景实例化的 prefab 也验证资产类型、渲染层、碰撞层与 animation clip；
>    scene 内实体 patch id、工程 scene path、具名层必须唯一，`parent` 不得成环。此类歧义或
>    不可投影结构明确失败，不以 Map 后写覆盖或静默降级掩盖作者意图。
> 6. V0 的 `parent` 只表达稳定实体关系并参与引用/环校验；`transform` 坐标仍统一解释为世界坐标，
>    Phaser 投影不会因 `parent` 暗中换算局部坐标。层级 transform、随父移动和销毁传播要作为后续
>    明示能力进入 schema/runtime，不能在同一份 V0 清单上产生宿主相关的隐式语义。
>
> **V0-4 语义编辑判决（2026-07-30）**：
>
> 1. `rename_entity` 在一个 write batch 内同步目标场景、继承子场景以及 `parent` /
>    `camera.target` 等实体引用；稳定 slug 的义务由编辑器兑现，不让模型手工全局替换。
> 2. 子场景删除继承实体写 `{id, remove:true}` tombstone；直接删除子块会让基底实体重新出现，
>    所以不是同义操作。
> 3. 空 operations 是不写盘的成功 no-op；`dryRun` 完成全量解析/引用校验但不调用 writeBatch。
> 4. Desktop 文档端口先验证整批 SHA-256 revision，再用同目录临时文件 + rename 替换，失败时
>    best-effort rollback 已替换文件；这是诚实的单文件原子 + 批次失败回滚，不宣称跨文件 crash
>    transaction。文件、日志尾读和 runtime 产物目录统一归
>    `apps/desktop/src/main/storage/game/GameProjectStore.ts`；Agent context 只装配窄端口，不跨层
>    直接持有 `node:fs`。
> 5. `project.prefabs` 是 prefab 进入编辑/解析/运行拓扑的唯一激活清单。`prefabs/` 下未声明文件只作
>    惰性候选，内容损坏不阻塞无关编辑；把候选路径加入 `project.prefabs` 的同一批编辑会立即解析并
>    校验，失败则整批不写盘。这样既允许工作区工具先创建文件，也不让未激活草稿污染工程真值。

推论(对齐 `docs/tool-result-truncation-root-cure.md`):

- **截断 ≠ 失败**。状态集合用 `limit/offset/nextOffset` 真分页；工具大结果由 Kernel 通用 payload
  paging 换出并提供召回引用，不为 game 复制私有句柄协议。
  (该文档记录的四缺陷之一正是"把 truncated 记成工具失败"造成系统自我攻击,已修,别复发。)
- **任何"为省上下文"的裁剪禁止发生在写盘路径**:清单落盘永远全保真,预算收敛只在模型视图。
- **裁剪必须带可用的续读通道**:加截断标记前先确认对应工具真的接受 `offset`。

解析失败只用于无法忠实解释或投影的结构：文件不是合法 JSON、判别字段非法、继承/parent 成环、
引用不存在或资产类型不匹配、稳定命名空间重复、碰撞类别超过运行时可表达上限。其余一切
(未知键、可安全补的缺字段、结构数值可钳制、类型可无歧义强转)一律宽容 + 回显；绝不靠后写覆盖、
数组截断或删字段“修好”清单。

## 5. 演进规则(不搞版本大爆炸)

- **加字段**:一律 optional + 有默认值 + 写进本文档字段表。新增组件类型/新增 `asset.kind`/新增
  `visual.kind` 成员 = 直接加,**不动 `schemaChannel`**。旧运行时遇到新字段走 `.strip()` 旁路(铁律④),
  跑出残缺但不崩的版本。
- **改字段语义**:不许原地改。加新字段 + 读时归一化旧字段 + `appliedAdjustments` 回显,老字段进 deprecated 列。
- **废字段三步走**:①标 deprecated,**继续读**并在读时归一化到新字段(回显调整);
  ②新写入不再产生该字段;③一个产品大版本后删读取路径,同时提供一次性迁移
  (`game_scene_edit` 的迁移 op 或一支 codemod 脚本)。
- **判据**:能用「读时归一化」表达的改动**就不算破坏性改动**,不许因此升版本。
- **`schemaChannel` 是最后手段**:只在「不可归一化的整体重写」时动它,正常演进永远是 `v0`。
  不允许出现 v1/v2 双解析器并存(那是漂移工厂)。
- **一次改动必须同步三处**:`packages/game/src/core` 的 zod schema(单源)+ 本文档字段表 +
  journey-game 电池断言。
  少一处就是下一个漂移 bug。
- **不许**:平行的"兼容层"包、按版本分叉的加载器、清单里的 `version` 数字自增。

## 6. 本文标注的裁量空间(实现者自行拍板)

1. **载体格式**:v0 定 JSON。备选是 TOML/INI 式分节(Godot `.tscn` 路线,人读 diff 更干净、可写注释),
   代价是要自己写解析器 + LLM 先验略弱。若实现者实测 LLM 编辑 JSON 的括号噪音难忍,可换。
2. **包物理形态**:已追裁(2026-07-30,`docs/kernel-contract.md` §16.1 裁决一)——**单包
   `@velaros-ai/game` + 四分区 subpath**(照 browser 现役形态),不再是裁量点;分区名
   `./core` / `./runtime` / `./tools` / `./composition` 是分区身份。目录已落
   `packages/game`(browser/computer/memory/model 同款位置)。
3. **codegen 要不要做**:v0 建议只产类型。也可以完全不做(纯运行时装载 + 字符串 id),看 TS 侧手感。
4. **数组追加语义**:v0 决定"数组整体替换 + 追加交给工具 op"。若实测模型频繁想追加 tag,
   可在工具层加 `add_tag`/`remove_tag` op(**不要**在文件格式里加 `+`/`-` 语法)。
5. **`remove: true` 的写法**:V0 已定 tombstone。语义编辑器在子场景删除继承实体时写
   `{ id, remove: true }`，不会复制基底或另造 `removedEntities` 平行格式。
6. **三态里的 `null` 语义**:v0 定「显式清除」。若实测模型爱乱写 `null`,可改成必须写
   `{"$clear": true}` 之类显式标记——但那引入 sigil,要权衡。
7. **`dev.server.command` 是否入清单**:入清单让 `game_run` 声明式;也可以改成工具参数
   (更难被下载来的工程投毒)。安全铁律不变:一律过权限门。
8. **`backendHints` 逃生舱要不要开**:开了方便,但会被滥用成"实质绑定 Phaser"。
   可以 v0 先不开,等真撞到需求再开。
9. **物理/碰撞抽象深度**:v0 只抽了 kind/shape/尺寸/层。摩擦力、弹性、传感器(sensor)、关节(joint)
   要不要进 v0,由实现者按第一个真实游戏的需要定。
