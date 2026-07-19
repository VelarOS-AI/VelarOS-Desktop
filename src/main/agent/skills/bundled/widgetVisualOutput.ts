const widgetVisualOutputSkillMarkdown = `---
name: Widget 操作
description: 当 Widget 能力已开启，且需要用 show_widget 渲染复杂图表、数据驱动界面、多状态交互、仪表盘、计算器、小游戏、Canvas 或 WebGL 组件时使用。
version: 1.0.0
---

# Widget 操作

Widget 是对话内的 sandboxed 可视化输出。它适合需要直接观看、操作或继续钻取的复杂视觉产物；普通说明、表格和代码仍然使用 Markdown 或专门工具。

## 使用时机

- 用户需要图表、结构图、界面草图、计算器、交互演示、小游戏或 Canvas/WebGL 片段。
- 静态说明不足以表达状态、布局、数据关系或交互结果。
- 需要让按钮、行项目或热点通过 sendPrompt(text) 触发下一轮更具体的视图。
- HTML 实时预览同时开启时，简单页面、卡片、落地页、静态内容和轻交互交给 HTML 实时预览；复杂图表、数据状态、多步交互、Canvas/WebGL 才使用 Widget。
- 默认不要和 HTML 实时预览重复展示同一份内容；只有用途确实不同或用户明确要求时才同时使用。

## 生成规则

1. 先把解释文字放在普通回复里，widget_code 只放可渲染片段。
2. SVG 从 <svg> 开始；HTML 不包含 DOCTYPE、html、head、body；直接传原始片段，不要用 <![CDATA[ ]]>、markdown 代码围栏或额外转义包裹。
3. HTML 按 <style>、可见内容、<script> 的顺序组织，方便流式展示和后续修改。
4. 使用稳定 class、id 和 data-* 属性；修改旧 widget 时保留结构和命名，除非用户要求重做。
5. 避免嵌套滚动、厚重阴影、装饰性渐变、大号营销布局和无意义动画。
6. UI 类 widget 使用系统 CSS 变量：--color-text-primary、--color-text-secondary、--color-background-primary、--color-background-secondary、--color-border-tertiary、--border-radius-md。

## 图表与交互

- 图表可用 Chart.js CDN；canvas 容器要设置明确高度，并使用 responsive: true。
- 结构图优先用 SVG viewBox 和 width="100%"，文字必须留在 viewBox 内。
- 本地交互只处理筛选、计算、展开收起等纯前端状态。
- 需要模型继续思考、生成详情或重绘时，用 sendPrompt(text) 传短指令，不要把所有层级塞进一个巨大 widget。
- openLink(url) 只用于用户明确要打开的外部链接。

## 输出契约

调用 show_widget 时提供稳定 title、可读 display_title、完整 widget_code，以及必要的 width/height。show_widget 的工具结果不返回源码；源码由前端从 tool call payload 渲染。
`

export { widgetVisualOutputSkillMarkdown }
