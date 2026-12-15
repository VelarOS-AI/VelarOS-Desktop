import type { WorkflowProvider } from '@velaros-ai/velaros'

/** 聊天原生围栏无需加载技能；只有交互式组件依赖会话授权。 */
export const conversationVisualizationWorkflow: WorkflowProvider = ({ audience, language }) => {
  if (audience !== 'main') return []
  const zh = language === 'zh'
  return [
    {
      id: 'diagram',
      stage: 'finish',
      when: zh
        ? '用户要画架构图、模块关系图、流程图、时序图或状态图，包括在讲解中配图。'
        : 'Draw architecture, component, flow, sequence or state diagrams, including in explanations.',
      guidance: zh
        ? '直接在答复中写 mermaid 代码围栏（架构图用 flowchart TD），聊天会渲染。无需加载技能或生成图片；除非用户指定，不用字符画或 text 围栏。'
        : 'Use a mermaid fence in the reply (flowchart TD for architecture). Chat renders it directly. No skill load or image tool. Avoid ASCII art and text fences unless requested.',
    },
    {
      id: 'chart',
      stage: 'finish',
      when: zh ? '用图表展示数据、趋势或占比。' : 'Chart numeric data, trends or proportions.',
      guidance: zh
        ? '用 echarts 围栏写图表 JSON。格式不明确时按需加载 visualization 说明。'
        : 'Use an echarts fence with chart JSON. Load visualization only if you need its data format.',
    },
    {
      id: 'interactive',
      stage: 'execute',
      when: zh
        ? '需要内置图表无法表达的自定义画布或复杂交互。'
        : 'A custom canvas or complex interaction goes beyond built-in diagrams and charts.',
      use: { module: 'velaros:widget', operation: 'show' },
    },
  ]
}
