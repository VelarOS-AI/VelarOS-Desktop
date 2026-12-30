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
        ? '答复中的 mermaid 代码围栏可直接渲染，无需额外工具。'
        : 'Chat renders mermaid fences in the reply directly, without extra tools.',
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
