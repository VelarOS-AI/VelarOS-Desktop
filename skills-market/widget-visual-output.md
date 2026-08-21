---
name: Widget 可视化输出
description: 当 Widget 能力已开启，要用 ui:show_widget 渲染复杂图表、数据驱动界面、多状态交互、仪表盘、计算器、小游戏或 Canvas/WebGL 组件时使用：讲清参数契约、代码组织顺序、可用的主题变量与交互桥，以及和 HTML 实时预览的分工。
argument-hint: 要渲染的可视化（例如「季度营收对比图」「贷款计算器」）
spaces: [system, project, browser, game]
version: 1.0.0
---

# Widget 可视化输出（`ui:show_widget`）

Widget 是对话内的 sandboxed 可视化输出。它适合需要直接观看、操作或继续钻取的**复杂**视觉
产物；普通说明、表格和代码仍然使用 Markdown 或专门工具。

## 使用时机

- 用户需要图表、结构图、界面草图、计算器、交互演示、小游戏或 Canvas/WebGL 片段。
- 静态说明不足以表达状态、布局、数据关系或交互结果。
- 需要让按钮、行项目或热点通过 `sendPrompt(text)` 触发下一轮更具体的视图。

**与 HTML 实时预览的分工**（两者同时开启时）：简单页面、卡片、落地页、静态内容和轻交互
交给 HTML 实时预览（读技能 `html-artifact-output`）；复杂图表、数据状态、多步交互、
Canvas/WebGL 才用 Widget。默认**不要**用两种能力重复展示同一份内容，只有用途确实不同或
用户明确要求时才同时使用。

## 参数契约

| 参数 | 要求 |
| --- | --- |
| `title` | 必填。短 snake_case 标识（≤80），**不展示给用户**，只做稳定 id |
| `display_title` | 可选。`{ "zh-CN": …, "en-US": … }`，显示在 widget 工具栏，尽量两种都给 |
| `widget_code` | 必填。要渲染的 HTML 或 SVG **片段**（≤120000 字符） |
| `width` / `height` | 可选。建议初始尺寸（px），缺省 800×400，上限 1400×1000 |

`ui:show_widget` 的**工具结果不返回源码**——源码由前端直接从这次 tool call 的入参渲染。
所以别指望在结果里读回 `widget_code`，也不必为了"留档"再把源码贴进正文一遍。

## 生成规则

1. 解释文字放在普通回复里，`widget_code` 只放**可渲染片段**。
2. SVG 从 `<svg>` 开始；HTML **不含** DOCTYPE、`html`、`head`、`body`。
3. 直接传**原始片段**：不要用 `<![CDATA[ ]]>`、markdown 代码围栏或额外转义包裹。
   HTML 解析器会把 `<![CDATA[` 当 bogus comment 一路吞到下一个 `>`，恰好吃掉 `<style>`
   开标签——用户会看到满屏 CSS 文字。
4. HTML 按 `<style>` → 可见内容 → `<script>` 的顺序组织，方便流式展示和后续修改。
5. 使用稳定的 class、id 和 `data-*` 属性；修改旧 widget 时保留结构和命名，
   除非用户要求重做。
6. 避免嵌套滚动、厚重阴影、装饰性渐变、大号营销布局和无意义动画。

## 主题变量

沙箱不继承 app 的 CSS，宿主会把当前主题的 token 注入进来（自动随明暗主题切换）。
UI 类 widget **默认用这些变量**，不要自造配色：

| 用途 | 变量 |
| --- | --- |
| 主文本 / 次要 / 更弱 | `--color-text-primary` / `--color-text-secondary` / `--color-text-tertiary` |
| 分隔线、描边 | `--color-border-primary`（同 `--brand-border`） |
| 页面背景 / 卡片表面 | `--brand-bg` / `--brand-surface` |
| 主色（其上文字） | `--brand-primary`（`--brand-primary-foreground`） |
| 点缀色 | `--brand-accent` |
| 圆角 / 字体 | `--brand-radius` / `--brand-font` |

body 默认透明背景 + 16px padding（SVG 类除外，它会铺满）。需要一块视觉表面时只给卡片
元素上 `--brand-surface`，不要给整页上色。

## 图表与交互

- 图表可用 Chart.js 之类的 CDN；canvas 容器要设**明确高度**，并使用 `responsive: true`。
- 结构图优先用 SVG `viewBox` + `width="100%"`，文字必须留在 viewBox 内。
- 本地交互只处理筛选、计算、展开收起等**纯前端**状态。
- 需要模型继续思考、生成详情或重绘时，用 `sendPrompt(text)` 传一句短指令——
  不要把所有层级塞进一个巨大 widget。
- `openLink(url)` 只用于用户明确要打开的外部链接。

## 边界

- 脚本要幂等：widget 可能被重新渲染（历史回读、重试），重复执行不能叠加事件监听。
- 不做内部滚动区；高度不够就调 `height`，或把内容拆成可钻取的多个视图。
- 不要向用户解释 widget 机制本身，除非用户在调试它。
