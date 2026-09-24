import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { UserActionCard } from '@velaros-ai/agent/protocol'

import { projectHookPendingConfirmation } from '../../../../../src/main/platform/domain/rules/InspectionProjections'

void describe('hook pending confirmation projection', () => {
  void test('preserves form fields and action input constraints for headless drivers', () => {
    const card: UserActionCard = {
      id: 'ask_user',
      title: '输入测试',
      description: '请输入',
      tone: 'info',
      icon: 'message',
      blocking: true,
      actions: [{ kind: 'submit_form', label: '提交' }],
      form: {
        presentation: 'wizard',
        fields: [{ id: 'q0', type: 'text', label: '请输入 TEST', required: true }],
      },
      createdAt: 1,
    }

    const projection = projectHookPendingConfirmation('确认详情', [card], 'observed-confirmation')

    assert.equal(projection.confirmationId, 'observed-confirmation')
    assert.equal(projection.userActionCards[0]?.actions[0]?.kind, 'submit_form')
    assert.equal(projection.userActionCards[0]?.form?.fields[0]?.id, 'q0')
    assert.equal(projection.userActionCards[0]?.form?.fields[0]?.required, true)
  })
})
