import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  guidedUserActionCardsSchema,
  presetUserActionCardsSchema,
  userActionCardsSchema,
} from '../../../../../src/main/tools/collections/builtin/UserActionCard'

void describe('interaction:show_action_cards placement ownership', () => {
  void test('rejects model-provided card placement in every input surface', () => {
    const inputs = [
      [
        userActionCardsSchema,
        {
          cards: [
            {
              title: '确认',
              description: '继续吗？',
              tone: 'warning',
              icon: 'warning',
              blocking: true,
              actions: [{ kind: 'acknowledge', label: '批准' }],
              position: 'sticky',
            },
          ],
        },
      ],
      [
        guidedUserActionCardsSchema,
        {
          cards: [
            {
              title: '确认',
              description: '继续吗？',
              tone: 'warning',
              icon: 'warning',
              blocking: true,
              actions: [{ kind: 'acknowledge', label: '批准' }],
              placement: 'dock',
            },
          ],
        },
      ],
      [
        presetUserActionCardsSchema,
        {
          cards: [
            {
              kind: 'confirm',
              title: '确认',
              description: '继续吗？',
              blocking: true,
              location: 'top',
            },
          ],
        },
      ],
    ] as const

    for (const [schema, input] of inputs) assert.equal(schema.safeParse(input).success, false)
  })
})
