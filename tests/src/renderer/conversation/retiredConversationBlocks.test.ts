import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { replaceRetiredConversationBlocks } from '../../../../src/shared/conversation/RetiredConversationBlocks'

function blocksOf(...blocks: unknown[]): unknown[] {
  return replaceRetiredConversationBlocks({ id: 'm', blocks }).blocks
}

void describe('retired conversation blocks', () => {
  void test('a streamed HTML artifact becomes its title and an html code block', () => {
    assert.deepEqual(blocksOf({ type: 'html-artifact', title: ' 仪表盘 ', html: '<div>1</div>' }), [
      { type: 'text', text: '仪表盘\n\n```html\n<div>1</div>\n```' },
    ])
    assert.deepEqual(blocksOf({ type: 'html-artifact', html: 'a ``` b' }), [
      { type: 'text', text: '````html\na ``` b\n````' },
    ])
  })

  void test('an old question card becomes a form card with the answers it got', () => {
    const [card] = blocksOf({
      type: 'user-action-card',
      card: {
        id: 'ask-1',
        title: '发布前确认',
        description: '',
        form: {
          presentation: 'wizard',
          fields: [
            {
              id: 'env',
              type: 'radio',
              label: '环境',
              options: [
                { value: 'staging', label: '预发', recommended: true },
                { value: 'prod', label: '生产', description: '直接上线' },
              ],
            },
            {
              id: 'tags',
              type: 'checkboxes',
              label: '标签',
              options: [{ value: 'a', label: 'A' }],
            },
            { id: 'notify', type: 'checkbox', label: '通知' },
            { id: 'count', type: 'number', label: '数量' },
            { id: 'note', type: 'textarea', label: '备注' },
          ],
        },
      },
      resolution: {
        actionKind: 'submit_form',
        approved: true,
        values: { env: 'staging', notify: true, bad: { nested: 1 } },
        settledAt: 1,
      },
    })
    assert.deepEqual(card, {
      type: 'interaction',
      id: 'ask-1',
      kind: 'form',
      message: '发布前确认',
      status: 'answered',
      fields: [
        {
          id: 'env',
          label: '环境',
          kind: 'choice',
          options: [
            { id: 'staging', label: '预发', recommended: true },
            { id: 'prod', label: '生产', description: '直接上线' },
          ],
        },
        {
          id: 'tags',
          label: '标签',
          kind: 'choice',
          options: [{ id: 'a', label: 'A' }],
          multiple: true,
        },
        { id: 'notify', label: '通知', kind: 'boolean' },
        { id: 'count', label: '数量', kind: 'number' },
        { id: 'note', label: '备注', kind: 'text' },
      ],
      answer: { values: { env: 'staging', notify: true } },
    })
  })

  void test('an old card nobody answered expires; a rejected one keeps the reason', () => {
    const [expired, rejected] = blocksOf(
      {
        type: 'user-action-card',
        card: { id: 'c1', title: '确认删除？', description: '不可恢复' },
      },
      {
        type: 'user-action-card',
        card: { id: 'c2', title: '确认发布？' },
        resolution: { actionKind: 'reject', approved: false, message: '再等等', settledAt: 1 },
      }
    )
    assert.deepEqual(expired, {
      type: 'interaction',
      id: 'c1',
      kind: 'confirm',
      message: '确认删除？\n不可恢复',
      status: 'expired',
    })
    assert.deepEqual(rejected, {
      type: 'interaction',
      id: 'c2',
      kind: 'confirm',
      message: '确认发布？',
      status: 'declined',
      answer: { declined: true, reason: '再等等' },
    })
  })

  void test('product cards without a source are dropped, everything else is kept as is', () => {
    const text = { type: 'text', text: 'hi' }
    assert.deepEqual(
      blocksOf(
        text,
        { type: 'scheduled-task-proposal' },
        { type: 'flagged-task' },
        { type: 'system-tool-install-suggestion' },
        { type: 'project-auto-approval' },
        { type: 'capability-auto-approval' },
        { type: 'user-action-card', card: { title: 'no id' } }
      ),
      [text]
    )
  })

  void test('blocks this version does not know, or that have no type, are dropped instead of breaking the session', () => {
    const widget = { type: 'widget', id: 'w', title: '图', code: '<svg></svg>', height: 200 }
    assert.deepEqual(
      blocksOf({ type: 'console', id: 'task-1', command: 'bash' }, widget, null, {
        text: 'no type',
      }),
      [widget]
    )
  })
})
