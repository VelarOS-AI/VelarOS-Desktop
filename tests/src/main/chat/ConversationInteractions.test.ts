import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  awaitingState,
  confirmationDetail,
  isQuestion,
  questionAnswer,
  questionCard,
  questionCardId,
} from '@main/application/runtime/ConversationInteractions'

const choice = {
  id: 'ask-1',
  runId: 'run-1',
  kind: 'input' as const,
  message: '改动先应用到哪个环境？',
  detail: {
    options: [
      { id: 'staging', label: '预发环境', recommended: true },
      { id: 'production', label: '生产环境' },
    ],
    allowText: true,
  },
}
const form = {
  id: 'ask-2',
  runId: 'run-1',
  kind: 'input' as const,
  message: '请填写发布信息。',
  detail: {
    fields: [
      { id: 'version', label: '版本号', kind: 'text', required: true },
      { id: 'notify', label: '通知团队', kind: 'boolean' },
    ],
  },
}
const plain = { id: 'ask-3', runId: 'run-1', kind: 'input' as const, message: '文件在哪？' }

void test('questions with options or fields become one blocking form card; plain questions stay in the composer', () => {
  assert.equal(isQuestion(choice), true)
  assert.equal(isQuestion(plain), false)
  const card = questionCard(choice, 'en-US')
  assert.equal(card?.id, questionCardId(choice))
  assert.equal(card?.blocking, true)
  assert.deepEqual(
    card?.form?.fields.map((field) => [field.id, field.type, field.required]),
    [
      ['choices', 'radio', false],
      ['text', 'textarea', false],
    ]
  )
  assert.equal(card?.form?.fields[0]?.options?.[0]?.recommended, true)
  assert.deepEqual(
    card?.actions.map((action) => [action.kind, action.label]),
    [
      ['submit_form', 'Submit'],
      ['reject', 'Skip'],
    ]
  )
  assert.deepEqual(
    questionCard(form)?.form?.fields.map((field) => [field.id, field.type]),
    [
      ['version', 'text'],
      ['notify', 'checkbox'],
    ]
  )
  assert.deepEqual(awaitingState('run-1', plain), {
    kind: 'awaiting-input',
    executionId: 'run-1',
    question: '文件在哪？',
  })
  const state = awaitingState('run-1', choice)
  assert.equal(state.kind, 'awaiting-confirmation')
  if (state.kind === 'awaiting-confirmation') assert.equal(state.userActionCards?.length, 1)
})

void test('card results come back as the answer shape Platform expects', () => {
  const submitted = (values: Record<string, string | boolean | string[]>) => ({
    cardId: questionCardId(choice),
    actionKind: 'submit_form' as const,
    approved: true,
    values,
  })
  assert.deepEqual(questionAnswer(choice, submitted({ choices: 'staging', text: '先试一下' })), {
    choices: ['staging'],
    text: '先试一下',
  })
  assert.deepEqual(questionAnswer(form, submitted({ version: 'v2', notify: true })), {
    values: { version: 'v2', notify: true },
  })
  assert.deepEqual(
    questionAnswer(choice, {
      cardId: questionCardId(choice),
      actionKind: 'reject',
      approved: false,
      message: '稍后再定',
    }),
    { declined: true, reason: '稍后再定' }
  )
  assert.deepEqual(questionAnswer(choice, undefined), { declined: true })
})

void test('approvals that carry an operation get an authorization detail for the confirmation card', () => {
  const dangerous = {
    id: 'confirm-1',
    runId: 'run-1',
    kind: 'confirmation' as const,
    message: '这条命令会删除目录，确认执行？',
    detail: {
      approvalRisk: 'high',
      operation: { key: 'shell-command:abc', label: 'rm -rf build', target: '/tmp/project' },
    },
  }
  assert.deepEqual(confirmationDetail(dangerous), {
    kind: 'operation-authorization',
    authorization: { label: 'rm -rf build', target: '/tmp/project', scope: 'call' },
  })
  assert.equal(confirmationDetail({ ...dangerous, detail: undefined }), undefined)
  const state = awaitingState('run-1', dangerous)
  assert.equal(state.kind, 'awaiting-confirmation')
  if (state.kind === 'awaiting-confirmation') {
    assert.equal(state.confirmationId, 'confirm-1')
    assert.equal(state.userActionCards, undefined)
    assert.equal(state.confirmationDetail?.kind, 'operation-authorization')
  }
})
