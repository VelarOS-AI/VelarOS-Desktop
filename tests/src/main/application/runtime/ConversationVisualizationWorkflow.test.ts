import { expect, test } from 'bun:test'

import { conversationVisualizationWorkflow } from '../../../../../src/main/application/runtime/ConversationVisualizationWorkflow'

for (const language of ['zh', 'en'] as const) {
  test(`${language} 主会话架构图直接使用正文围栏，不要求额外工具调用`, async () => {
    const branches = await conversationVisualizationWorkflow(
      { sessionId: 's', audience: 'main', language },
      new AbortController().signal
    )
    const diagram = branches.find(({ id }) => id === 'diagram')
    expect(diagram?.when).toContain(language === 'zh' ? '架构图' : 'architecture')
    expect(diagram?.guidance).toContain('mermaid')
    expect(diagram?.guidance).not.toContain('flowchart TD')
    expect(diagram?.stage).toBe('finish')
    expect(diagram?.use).toBeUndefined()
    const chart = branches.find(({ id }) => id === 'chart')
    expect(chart?.guidance).toContain('echarts')
    expect(chart?.use).toBeUndefined()
    expect(branches.filter(({ use }) => use).map(({ use }) => use)).toEqual([
      { module: 'velaros:widget', operation: 'show' },
    ])
  })
}

test('不向工作子任务注入聊天展示规则', async () => {
  expect(
    await conversationVisualizationWorkflow(
      { sessionId: 'worker', audience: 'worker', language: 'zh' },
      new AbortController().signal
    )
  ).toEqual([])
})
