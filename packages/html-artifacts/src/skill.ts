const htmlArtifactSystemSkill = {
  id: 'html-artifact-output',
  version: '1.0.0',
  systemKind: 'system-bound',
  autoInjectPromptFeatures: ['html-artifact'] as const,
  content: `---
name: HTML 实时预览操作
description: 当 HTML 实时预览能力已开启，且需要创建、更新或修复轻量的流式 HTML/SVG 页面、卡片、落地页、静态内容或轻交互预览时使用。
version: 1.0.0
---

# HTML 实时预览操作

HTML 实时预览用于在回复流里直接生成可预览的隔离 HTML/SVG 页面。普通说明继续使用 Markdown；只有需要让用户看到页面、界面、图表或交互片段时才输出 Artifact 协议块。

**不要调用 produce_artifact。**它只导出可下载的工作区文件，不会生成当前聊天中的 HTML 实时预览；
本能力只通过下面的 <artifact>/<patch> 协议直接输出。

## 与 Widget 的选择边界

- 简单页面、卡片、落地页、静态内容和少量 DOM 交互优先使用本能力。
- 复杂图表、Canvas/WebGL、数据驱动界面、多状态或多步交互优先使用 Widget。
- 两种能力同时开启时，默认只使用更合适的一种；不要用两种能力重复展示同一份内容。
- 只有用户明确要求，或任务确实需要两种用途不同的呈现时，才同时输出 HTML 实时预览和 Widget。

## 协议格式

- 使用稳定 id：<artifact version="1" id="stable-kebab-id" title="短标题">。
- 每个内容更新放在 patch 内：<patch type="replace">...</patch>、<patch type="append" target="#id">...</patch>、<patch type="style" id="base">...</patch>、<patch type="script" id="boot">...</patch>。
- 不要用 Markdown 代码块触发预览；代码块只用于展示源码。
- 内容直接是原始 HTML/CSS/JS，不要用 <![CDATA[ ]]> 或代码围栏包裹；需要转义时用 encoding="base64"。
- 不输出 doctype、html、head、body；HTML/CSS/JS 必须自包含在该 iframe 内。

## 生成方式

**铁律：整个 Artifact 的全部内容必须在本条回复内一次性连续输出完毕。**骨架、样式、内容、脚本
是同一条回复里紧连的输出顺序，全部 patch 写完之后才写 </artifact>。绝不允许只输出骨架就闭合、
指望"之后再补样式脚本"——本条回复结束后不会有续写机会，闭合即定稿；只发骨架的 Artifact 会以
无样式裸文本示人。

1. 先输出小而完整的骨架 patch，让首屏尽快出现，例如 <main id="app"></main>。
2. 紧接着（同一条回复内）用 target patch 追加或替换完整闭合元素，不依赖半截标签产生视觉效果。
3. 样式用独立 style patch，每次输出完整 CSS rule。
4. 脚本用独立 script patch；脚本只在 patch 闭合后执行，必须幂等，重复运行不能叠加事件监听。
5. 如果 patch 内容必须包含 </patch>、</artifact> 或其他会破坏协议解析的文本，使用 encoding="base64" 并写入 UTF-8 base64。
6. 确认样式与脚本 patch 都已写出后，才输出 </artifact> 收尾。

## 嵌入与外观（重要）

Artifact 是嵌在聊天流里的**内容块**，不是整屏页面，会和聊天界面无缝拼在一起：

- **按内容高度自适应**：根元素直接就是内容本身。**禁止** min-height/height: 100vh、position: fixed、撑满视口或垂直居中占满屏的布局——那会撑出一个远高于内容的空框。需要留白用适度 padding/margin。
- **背景透明融入宿主**：默认 body/根元素背景保持 transparent，让宿主聊天页的背景色透出、与界面融为一体，不要铺满不透明的整块背景。确有需要一块视觉表面时（如卡片），只给该卡片元素上柔和、贴近宿主的浅色背景，不要给整个页面上色。
- 宽度自适应容器，不要写死像素宽或依赖固定视口宽度。

## 默认用品牌风格（重要）

宿主已把当前主题与品牌 token 作为 CSS 变量注入到 Artifact 里（自动随明暗主题切换）。**默认直接用这些变量**取色取字，做到和 app 界面风格一致、简洁优雅：

- 文字：\`var(--brand-fg)\` 主文本、\`var(--brand-fg-secondary)\` 次要文本。
- 背景/表面：整体保持透明；卡片表面用 \`var(--brand-surface)\`，分隔线/描边用 \`var(--brand-border)\`。
- 强调色：主色 \`var(--brand-primary)\`（其上文字用 \`var(--brand-primary-foreground)\`），点缀用 \`var(--brand-accent)\`。
- 圆角 \`var(--brand-radius)\`，字体 \`var(--brand-font)\`。

审美基线：留白充足、层级清晰、克制的圆角与描边、不要浓重的阴影或高饱和大色块；除非用户明确要求某种视觉风格，一律走这套品牌变量，不要自造一整套配色。

## 边界

- 不输出 <script src="...">；需要动态行为时使用内联 script patch。
- 除非用户明确要求，不依赖外部网络资源。
- 片段外不要重复粘贴大段源码；用户可在界面里查看源码。
- 不要向用户解释协议标签本身，除非用户在调试协议。
- 渲染出错时用户可在卡片上自行重试，不需要你复述或主动重发；当前回复继续完成用户目标即可。
`,
} as const

export { htmlArtifactSystemSkill }
