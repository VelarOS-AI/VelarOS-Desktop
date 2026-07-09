import { describe, expect, test } from 'bun:test'

import { getThinkingStageLabel } from '../../../src/renderer/src/utils/chat/thinkingStageLabel.pure'

describe('getThinkingStageLabel', () => {
  test('空文本返回 null', () => {
    expect(getThinkingStageLabel('')).toBeNull()
    expect(getThinkingStageLabel('   \n  ')).toBeNull()
  })

  test('取首行首句作为阶段名', () => {
    expect(getThinkingStageLabel('分析用户的问题。然后再看代码。')).toBe('分析用户的问题')
  })

  test('剥离 markdown 标题井号', () => {
    expect(getThinkingStageLabel('## 检查边界条件\n展开细节...')).toBe('检查边界条件')
  })

  test('剥离粗体与冒号小标题', () => {
    expect(getThinkingStageLabel('**Step 1: 收集上下文**')).toBe('Step 1: 收集上下文')
  })

  test('跳过前导空行取第一段有意义内容', () => {
    expect(getThinkingStageLabel('\n\n- 先定位相关文件\n- 再改')).toBe('先定位相关文件')
  })

  test('英文句子在句号处截断', () => {
    expect(getThinkingStageLabel('Let me inspect the parser. It looks off.')).toBe(
      'Let me inspect the parser'
    )
  })

  test('超长首句截断加省略号', () => {
    const long = '这是一段非常非常非常非常非常非常非常非常非常非常非常非常非常长的思考开头没有任何标点符号一直写下去'
    const label = getThinkingStageLabel(long)
    expect(label).not.toBeNull()
    expect(label!.length).toBeLessThanOrEqual(48)
    expect(label!.endsWith('…')).toBe(true)
  })

  test('去掉行内代码反引号', () => {
    expect(getThinkingStageLabel('检查 `parseThinkTag` 的边界')).toBe('检查 parseThinkTag 的边界')
  })

  test('内容过短（去标记后不足两字）返回 null', () => {
    expect(getThinkingStageLabel('#')).toBeNull()
    expect(getThinkingStageLabel('*a*')).toBeNull()
  })
})
