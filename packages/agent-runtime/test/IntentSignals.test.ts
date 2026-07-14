import '../../core/src/extensions'

import type { ModelMessage } from 'ai'
import { describe, expect, test } from 'bun:test'

import {
  detectAgentIntentSignals,
  extractLatestUserTextFromMessages,
} from '../src/agent/IntentSignals'

describe('intent signal input boundary', () => {
  test('skips a newer host-injected environment message', () => {
    const messages: ModelMessage[] = [
      {
        role: 'user',
        content:
          '只修改 app.js：在第一行添加注释。\n<environment-context>\n当前环境：\n- 项目根：/tmp/demo\n</environment-context>',
      },
      {
        role: 'user',
        content:
          '以下为运行期间用户环境的实际变化（系统自动注入，非用户输入）：\n<environment-context>\n环境变化：\n- 相关记忆进入 collecting-context。\n</environment-context>',
      },
    ]

    const latestUserText = extractLatestUserTextFromMessages(messages)

    expect(latestUserText).toBe('只修改 app.js：在第一行添加注释。')
    expect(detectAgentIntentSignals(latestUserText ?? '').domains.map(({ id }) => id)).toEqual([
      'workspace',
    ])
  })
})
