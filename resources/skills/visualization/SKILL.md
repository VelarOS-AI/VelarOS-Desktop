# 可视化

用户选择本能力时，按本次任务的实际结果选择合适的呈现方式，并用简短文字说明主要结论。数据、关系和步骤以已有结果为准。

- 流程、状态、时序和依赖关系，用最终答复正文中的 `mermaid` 围栏。聊天会用内置 Mermaid 渲染器直接展示。
- 数量、趋势、比例和点之间的关系，用最终答复正文中的 `echarts` 围栏。Desktop 会直接渲染为可悬停查看数据的图表。图上标明含义和单位。
- 精确数值、维度对照和简短方案比较，优先用 Markdown 表格。
- 专用渲染器无法表达、确实需要自定义 Canvas 或复杂交互时，再调用 `velaros:widget.show({title, code, key})`。同一轮校正原卡时沿用 `key`，保留多个独立版本时使用不同的键或省略键。

ECharts 围栏内写一份 JSON 数据。各类型都可以提供 `title`。

- `bar`、`line` 使用 `categories` 字符串数组和 `series: [{name, values}]`。每组数值应与类别一一对应，缺失值写 `null`。可加 `xLabel`、`yLabel`。
- `pie` 使用 `slices: [{name, value}]`。数值应为非负数，至少有一项大于零。
- `scatter` 使用 `series: [{name, values}]`，每个值是 `[x, y]` 数对。可加 `xLabel`、`yLabel`。

单图最多 8 组数据，分类最多 120 项，散点图每组最多 240 个点，饼图最多 24 片。

```echarts
{"type":"bar","title":"月访问量","categories":["一月","二月"],"yLabel":"次","series":[{"name":"访问量","values":[420,537]}]}
```

生成和展示完成后直接汇总。只有收到生成或渲染错误时才修正，或换成能表达同样信息的形式。
