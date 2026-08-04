import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { scheduleProposalInputs } from './CorpusRuntime'

void describe('Desktop corpus runtime schedule proposal projection', () => {
  void test('reads canonical toolName call records and ignores results or legacy shapes', () => {
    const proposal = {
      name: '每日收尾提醒',
      prompt: '整理当天未完成事项',
      rrule: 'FREQ=DAILY;BYHOUR=18;BYMINUTE=30',
      timezone: 'Asia/Shanghai',
      space: 'system',
    }
    const captured = scheduleProposalInputs({
      turns: [
        {
          assistantResponse: [
            { type: 'tool-call', toolName: 'schedule:propose', input: proposal },
            { type: 'tool-result', toolName: 'schedule:propose', output: { proposed: true } },
            { type: 'tool-call', name: 'schedule:propose', input: { name: 'legacy' } },
          ],
        },
      ],
    })

    assert.deepEqual(captured, [proposal])
  })
})
