import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ConversationTransactionChangesNotice } from '@shared/conversation/ConversationTransactionChanges'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { applyNoticeToSession } from '@/hooks/chat/state/stream/chatStreamConversationState'

void test('commit notice before scripts creates a card and replay across persistence does not duplicate', () => {
  const notice = {
    type: 'notice' as const,
    kind: ConversationTransactionChangesNotice,
    payload: {
      runId: 'run',
      root: 'D:/one',
      transactionId: 'tx',
      lifecycle: 'applied',
      changedFiles: ['a.ts'],
      omittedFiles: 0,
      diff: '',
      patchOmitted: true,
    },
  }
  const first = applyNoticeToSession(createSession(), notice)
  assert.equal(first.messages.length, 1)
  assert.equal(first.messages[0].transactionChanges?.length, 1)
  const restored = JSON.parse(JSON.stringify(first))
  assert.equal(applyNoticeToSession(restored, notice), restored)
  const multi = applyNoticeToSession(restored, {
    ...notice,
    payload: { ...notice.payload, root: 'D:/two' },
  })
  assert.equal(multi.messages[0].transactionChanges?.length, 2)
  const undo = applyNoticeToSession(multi, {
    ...notice,
    payload: { ...notice.payload, lifecycle: 'rolled_back' },
  })
  assert.equal(undo.messages[0].transactionChanges?.length, 3)
})

void test('preview cleanup preserves transaction-only messages', async () => {
  const { withoutConversationPreviews } =
    await import('@/hooks/chat/state/stream/chatStreamConversationState')
  const session = applyNoticeToSession(createSession(), {
    type: 'notice',
    kind: ConversationTransactionChangesNotice,
    payload: {
      runId: 'run',
      root: 'D:/one',
      transactionId: 'tx',
      lifecycle: 'applied',
      changedFiles: ['a.ts'],
      omittedFiles: 0,
      diff: '',
      patchOmitted: true,
    },
  })
  const message = {
    ...session.messages[0],
    blocks: [{ type: 'text' as const, text: 'preview', preview: true }],
  }
  const clean = withoutConversationPreviews([message])
  assert.equal(clean.length, 1)
  assert.deepEqual(clean[0].blocks, [])
  assert.equal(clean[0].transactionChanges?.length, 1)
  assert.deepEqual(withoutConversationPreviews([{ ...message, transactionChanges: undefined }]), [])
})

void test('transaction cards render localized text and escaped real patches through the host boundary', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { I18nContext } = await import('@/i18n/core/I18nContext')
  const { translateMessage } = await import('@/i18n/core/i18n.shared')
  const { projectProductConversationMessageForUi } =
    await import('@/runtime/conversation/projectProductConversationForUi')
  const { desktopConversationRenderSlots } =
    await import('@/runtime/conversation/desktopConversationRenderSlots')
  const message = projectProductConversationMessageForUi({
    id: 'conversation:run:r',
    role: 'assistant',
    timestamp: 1,
    blocks: [],
    transactionChanges: [
      {
        root: 'D:/one',
        transactionId: 'tx',
        lifecycle: 'applied',
        changedFiles: ['a.ts'],
        omittedFiles: 2,
        diff: '<script>not markup</script>',
        patchOmitted: false,
      },
    ],
  })
  for (const locale of ['zh-CN', 'en-US'] as const) {
    const element = desktopConversationRenderSlots.renderMessageBoundary({
      message,
      children: null,
    })
    const html = renderToStaticMarkup(
      createElement(
        I18nContext.Provider,
        {
          value: {
            locale,
            setLocale: async () => {},
            t: (key, params) => translateMessage(locale, key, params),
          },
        },
        element
      )
    )
    assert.match(html, locale === 'zh-CN' ? /AI 事务已提交/ : /AI transaction committed/)
    assert.match(html, /&lt;script&gt;not markup&lt;\/script&gt;/)
    assert.match(html, locale === 'zh-CN' ? /另有 2 个文件/ : /2 additional files/)
    assert.equal((html.match(/<details/g) ?? []).length, 1)
  }
})
