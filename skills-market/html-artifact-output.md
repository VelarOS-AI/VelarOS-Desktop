---
name: HTML 实时预览操作
description: 当 HTML 实时预览能力已开启，要在回复里直接生成可预览的 HTML/SVG 页面、卡片、落地页、静态内容或轻交互演示时使用：讲清 <artifact>/<patch> 流式协议怎么写、一条回复必须写完的铁律、嵌入聊天流的外观约束和品牌变量。
argument-hint: 要呈现的页面（例如「做个报价对比卡片」「画一张流程示意」）
spaces: [system, project, browser, game]
version: 1.0.0
---

# HTML 实时预览操作

HTML 实时预览用于在回复流里直接生成可预览的隔离 HTML/SVG 页面。普通说明继续使用 Markdown；
只有需要让用户**看到**页面、界面、图表或交互片段时才输出 Artifact 协议块。

**不要调用 `artifact:produce`。** 它只导出可下载的工作区文件，不会在当前聊天里生成实时预览；
本能力**只**通过下面的 `<artifact>` / `<patch>` 协议直接输出。

## 与 Widget 的选择边界

- 简单页面、卡片、落地页、静态内容和少量 DOM 交互优先使用本能力。
- 复杂图表、Canvas/WebGL、数据驱动界面、多状态或多步交互优先使用 Widget（`ui:show_widget`，
  读技能 `widget-visual-output`）。
- 两种能力同时开启时，默认只使用更合适的**一种**；不要用两种能力重复展示同一份内容。
- 只有用户明确要求，或任务确实需要两种用途不同的呈现时，才同时输出实时预览和 Widget。

## 协议格式

- 使用稳定 id：`<artifact version="1" id="stable-kebab-id" title="短标题">`。
- 每个内容更新放在 patch 内，共四种 `type`：

  | patch | 写法 | 语义 |
  | --- | --- | --- |
  | `replace` | `<patch type="replace">…</patch>` | 替换根内容；带 `target="#id"` 则替换该节点 |
  | `append` | `<patch type="append" target="#id">…</patch>` | 追加到目标节点末尾 |
  | `style` | `<patch type="style" id="base">…</patch>` | 一块具名 CSS，同 id 再发即整块覆盖 |
  | `script` | `<patch type="script" id="boot">…</patch>` | 一块具名 JS，patch 闭合后执行 |

  省略 `type` 按 `replace` 处理；`style` / `script` 的 `id` 是这块样式/脚本的稳定名字。
- 不要用 Markdown 代码块触发预览；代码块只用于展示源码。
- 内容直接是原始 HTML/CSS/JS，**不要**用 `<![CDATA[ ]]>` 或代码围栏包裹；需要转义时用
  `encoding="base64"`。
- 不输出 doctype、`html`、`head`、`body`；HTML/CSS/JS 必须自包含在这一个 iframe 内。

## 生成方式

> **铁律：整个 Artifact 的全部内容必须在本条回复内一次性连续输出完毕。**
> 骨架、内容、样式、脚本是同一条回复里紧连的输出顺序，全部 patch 写完之后才写 `</artifact>`。
> 绝不允许只输出骨架就闭合、指望"之后再补样式脚本"——本条回复结束后**不会有续写机会**，
> 闭合即定稿；只发骨架的 Artifact 会以无样式裸文本示人。

1. 先输出小而完整的骨架 patch，让首屏尽快出现，例如 `<main id="app"></main>`。
2. 紧接着（同一条回复内）用带 `target` 的 patch 追加或替换**完整闭合**元素，
   不依赖半截标签产生视觉效果。
3. 样式用独立 `style` patch，每次输出完整的 CSS rule。
4. 脚本用独立 `script` patch；脚本只在 patch 闭合后执行，必须**幂等**——重复运行不能叠加
   事件监听。
5. 如果 patch 内容必须包含 `</patch>`、`</artifact>` 或其他会破坏协议解析的文本，
   用 `encoding="base64"` 并写入 UTF-8 base64。
6. 确认样式与脚本 patch 都已写出后，才输出 `</artifact>` 收尾。

> 顺序刻意是「骨架 → 内容 → 样式」而不是「骨架 → 样式 → 内容」：全量样式前置会让预览
> 长时间整片空白、随后内容成块砸出，观感不如逐块渐进的生长感。这条已实测并定稿，别改。

## 嵌入与外观（重要）

Artifact 是嵌在聊天流里的**内容块**，不是整屏页面，会和聊天界面无缝拼在一起：

- **按内容高度自适应**：根元素直接就是内容本身。**禁止** `min-height`/`height: 100vh`、
  `position: fixed`、撑满视口或垂直居中占满屏的布局——那会撑出一个远高于内容的空框，
  且会触发宿主的视口耦合冻结。需要留白用适度的 padding/margin。
- **背景透明融入宿主**：默认 body/根元素背景保持 `transparent`，让聊天页背景透出。
  确需一块视觉表面时（如卡片），只给该卡片元素上柔和背景，不要给整个页面上色。
- **宽度自适应容器**，不要写死像素宽或依赖固定视口宽度。
- 不要做内部滚动区。宿主按内容高度平铺，内部再套一层滚动等于把内容藏起来。

## 默认用品牌风格（重要）

宿主已把当前主题与品牌 token 作为 CSS 变量注入进来（自动随明暗主题切换）。
**默认直接用这些变量**取色取字，做到和 app 界面风格一致：

| 用途 | 变量 |
| --- | --- |
| 主文本 / 次要文本 | `var(--brand-fg)` / `var(--brand-fg-secondary)` |
| 卡片表面 | `var(--brand-surface)` |
| 分隔线、描边 | `var(--brand-border)` |
| 主色（其上文字） | `var(--brand-primary)`（`var(--brand-primary-foreground)`） |
| 点缀色 | `var(--brand-accent)` |
| 圆角 / 字体 | `var(--brand-radius)` / `var(--brand-font)` |

审美基线：留白充足、层级清晰、克制的圆角与描边；不要浓重阴影或高饱和大色块。
除非用户明确要求某种视觉风格，一律走这套品牌变量，不要自造一整套配色。

## 交互桥

预览沙箱里有两个全局函数，需要时直接调用：

- `sendPrompt(text)`——把一句短指令投回对话，让下一轮生成更具体的视图。
  不要把所有层级塞进一个巨大页面，钻取交给它。
- `openLink(url)`——只用于用户明确要打开的外部链接。

## 边界

- 不输出 `<script src="...">`；需要动态行为时用内联 `script` patch。
- 除非用户明确要求，不依赖外部网络资源。
- 片段外不要重复粘贴大段源码；用户可在卡片工具条里查看源码、复制、下载。
- 不要向用户解释协议标签本身，除非用户在调试协议。
- 渲染出错时用户可在卡片上自行重试，不需要你复述或主动重发；当前回复继续完成用户目标即可。
