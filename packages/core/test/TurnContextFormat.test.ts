import { describe, expect, test } from 'bun:test'

import {
  stripTurnContextBlocks,
  TurnContextMidRunNoteLead,
} from '../src/utils/TurnContextFormat'

describe('stripTurnContextBlocks', () => {
  test('keeps the real user request and removes appended environment context', () => {
    expect(
      stripTurnContextBlocks(
        [
          '只修改 app.js 的第一行。',
          '<environment-context>',
          '当前环境：',
          '- 当前活跃项目根：/tmp/demo。',
          '</environment-context>',
        ].join('\n')
      )
    ).toBe('只修改 app.js 的第一行。')
  })

  test('removes a standalone mid-run environment note completely', () => {
    expect(
      stripTurnContextBlocks(
        [
          TurnContextMidRunNoteLead,
          '<environment-context>',
          '环境变化：',
          '- 相关记忆进入 collecting-context。',
          '</environment-context>',
        ].join('\n')
      )
    ).toBe('')
  })

  test('drops an unclosed host context block instead of treating it as user intent', () => {
    expect(
      stripTurnContextBlocks(
        ['检查当前文件。', '<environment-context>', '环境变化：'].join('\n')
      )
    ).toBe('检查当前文件。')
  })
})
