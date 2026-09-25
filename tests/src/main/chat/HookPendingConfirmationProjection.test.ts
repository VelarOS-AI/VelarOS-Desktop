import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { projectHookPendingConfirmation } from '../../../../src/main/domain/rules/InspectionProjections'

void describe('hook pending confirmation projection', () => {
  void test('keeps the card kind, option ids and field ids a headless driver answers with', () => {
    const projection = projectHookPendingConfirmation({
      kind: 'confirmation',
      executionId: 'run-1',
      confirmationId: 'ask-1',
      message: '请填写发布信息。'.repeat(100),
      cardKind: 'form',
      fields: [{ id: 'version', label: '版本号', kind: 'text', required: true }],
    })

    assert.equal(projection.confirmationId, 'ask-1')
    assert.equal(projection.cardKind, 'form')
    assert.equal(projection.fields?.[0]?.id, 'version')
    assert.equal(projection.fields?.[0]?.required, true)
    assert.equal(projection.message.length, 600)
    assert.equal('executionId' in projection, false)
  })
})
