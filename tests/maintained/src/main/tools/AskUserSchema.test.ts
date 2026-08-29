import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { askUserSchema } from '../../../../../src/main/tools/collections/builtin/UserActionCard.tool'

void describe('interaction:ask_user schema', () => {
  void test('rejects duplicate option labels before rendering a misleading card', () => {
    const parsed = askUserSchema.safeParse({
      questions: [
        {
          question: '请选择',
          options: [{ label: 'CARD' }, { label: ' card ' }],
        },
      ],
    })

    assert.equal(parsed.success, false)
    assert.match(JSON.stringify(parsed.error?.issues), /选项文案必须互不重复/u)
  })

  void test('rejects multiple recommended options in one question', () => {
    const parsed = askUserSchema.safeParse({
      questions: [
        {
          question: '请选择',
          options: [
            { label: 'A', recommended: true },
            { label: 'B', recommended: true },
          ],
        },
      ],
    })

    assert.equal(parsed.success, false)
    assert.match(JSON.stringify(parsed.error?.issues), /最多标记一个推荐选项/u)
  })
})
