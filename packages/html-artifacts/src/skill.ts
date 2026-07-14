const htmlArtifactSystemSkill = {
  id: 'html-artifact-output',
  version: '1.0.0',
  systemKind: 'system-bound',
  autoInjectPromptFeatures: ['html-artifact'] as const,
  content: `---
name: HTML Artifact 操作
description: 当 HTML Artifact 能力已开启，且需要创建、更新或修复隔离的流式 HTML/SVG 预览块、页面片段、图表或交互演示时使用。
version: 1.0.0
---

# HTML Artifact 操作

HTML Artifact 用于在回复流里直接生成可预览的隔离 HTML/SVG 产物。普通说明继续使用 Markdown；只有需要让用户看到页面、界面、图表或交互片段时才输出 Artifact 协议块。

## 协议格式

- 使用稳定 id：<artifact version="1" id="stable-kebab-id" title="短标题">。
- 每个内容更新放在 patch 内：<patch type="replace">...</patch>、<patch type="append" target="#id">...</patch>、<patch type="style" id="base">...</patch>、<patch type="script" id="boot">...</patch>。
- 不要用 Markdown 代码块触发预览；代码块只用于展示源码。
- 不输出 doctype、html、head、body；HTML/CSS/JS 必须自包含在该 iframe 内。

## 生成方式

1. 先输出小而完整的骨架，让首屏尽快出现，例如 <main id="app"></main>。
2. 后续用 target patch 追加或替换完整闭合元素，不依赖半截标签产生视觉效果。
3. 样式用独立 style patch，每次输出完整 CSS rule。
4. 脚本用独立 script patch；脚本只在 patch 闭合后执行，必须幂等，重复运行不能叠加事件监听。
5. 如果 patch 内容必须包含 </patch>、</artifact> 或其他会破坏协议解析的文本，使用 encoding="base64" 并写入 UTF-8 base64。

## 边界

- 不输出 <script src="...">；需要动态行为时使用内联 script patch。
- 除非用户明确要求，不依赖外部网络资源。
- 片段外不要重复粘贴大段源码；用户可在界面里查看源码。
- 不要向用户解释协议标签本身，除非用户在调试协议。
- 运行时报错时，系统可能异步发起修复；当前回复继续完成用户目标，不要把协议修复当成主任务说明。
`,
} as const

export { htmlArtifactSystemSkill }
