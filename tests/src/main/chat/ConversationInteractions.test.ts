import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ConversationInteractionProjection } from '@velaros-ai/host-runtime/ConversationContracts'
import {
  awaitingState,
  ConversationInteractionBoard,
  interactionKind,
  interactionView,
  LoginConfirmation,
  platformAnswer,
} from '@velaros-ai/host-runtime/ConversationInteractions'
import { pendingSnapshot } from '@main/application/runtime/ConversationPendingSnapshot'

const choice = {
  id: 'ask-1',
  runId: 'run-1',
  kind: 'input' as const,
  message: '改动先应用到哪个环境？\n预发环境没人在用。',
  detail: {
    options: [
      { id: 'staging', label: '预发环境', recommended: true },
      { id: 'production', label: '生产环境', description: '直接上线' },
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
const login = {
  id: 'confirm-2',
  runId: 'run-1',
  kind: 'confirmation' as const,
  message: '请在页面里登录 GitHub，登录好了点继续。',
  detail: LoginConfirmation,
}
const confirm = {
  id: 'confirm-3',
  runId: 'run-1',
  kind: 'confirmation' as const,
  message: '确认把报告发到群里？',
}
const capability = {
  id: 'capability-1',
  runId: 'run-1',
  kind: 'capability' as const,
  message: '需要读取日历的能力。',
  detail: { module: 'calendar', reason: '排会议' },
}

void test('each request becomes the card of its kind with the message kept verbatim', () => {
  assert.deepEqual(
    [choice, form, plain, dangerous, login, confirm, capability].map(interactionKind),
    ['choice', 'form', 'input', 'danger', 'login', 'confirm', 'capability']
  )
  assert.deepEqual(interactionView('run-1', choice), {
    id: 'ask-1',
    runId: 'run-1',
    kind: 'choice',
    message: '改动先应用到哪个环境？\n预发环境没人在用。',
    status: 'pending',
    options: [
      { id: 'staging', label: '预发环境', recommended: true },
      { id: 'production', label: '生产环境', description: '直接上线' },
    ],
    allowText: true,
  })
  assert.deepEqual(
    interactionView('run-1', form).fields?.map((field) => [field.id, field.kind, !!field.required]),
    [
      ['version', 'text', true],
      ['notify', 'boolean', false],
    ]
  )
  assert.deepEqual(interactionView('run-1', dangerous).operation, {
    label: 'rm -rf build',
    target: '/tmp/project',
  })
  assert.equal(interactionView('run-1', login).operation, undefined)
  // 卡上只写说明，不摊开模型附带的补充
  assert.equal('detail' in interactionView('run-1', capability), false)
})

void test('card answers come back as the value each request expects', () => {
  assert.deepEqual(platformAnswer(choice, { choices: ['staging'], text: '先试一下' }), {
    choices: ['staging'],
    text: '先试一下',
  })
  assert.deepEqual(platformAnswer(form, { values: { version: 'v2', notify: true } }), {
    values: { version: 'v2', notify: true },
  })
  assert.deepEqual(platformAnswer(choice, { declined: true, reason: '稍后再定' }), {
    declined: true,
    reason: '稍后再定',
  })
  assert.deepEqual(platformAnswer(dangerous, { approved: true }), { approved: true })
  assert.deepEqual(platformAnswer(dangerous, { declined: true, reason: '别删' }), {
    approved: false,
    reason: '别删',
  })
  assert.equal(platformAnswer(capability, { text: '给你只读权限' }), '给你只读权限')
})

void test('only a plain question waits on the composer; everything else waits on its card', () => {
  assert.deepEqual(awaitingState('run-1', plain), {
    kind: 'awaiting-input',
    executionId: 'run-1',
    question: '文件在哪？',
  })
  assert.deepEqual(awaitingState('run-1', choice), {
    kind: 'awaiting-confirmation',
    executionId: 'run-1',
    confirmationId: 'ask-1',
    confirmationMessage: choice.message,
  })
  assert.deepEqual(pendingSnapshot(plain), {
    kind: 'input',
    executionId: 'run-1',
    requestId: 'ask-3',
    question: '文件在哪？',
  })
  const snapshot = pendingSnapshot(form)
  assert.equal(snapshot.kind, 'confirmation')
  if (snapshot.kind === 'confirmation') {
    assert.equal(snapshot.confirmationId, 'ask-2')
    assert.equal(snapshot.cardKind, 'form')
    assert.equal(snapshot.fields?.length, 2)
  }
})

void test('the board records answers in place and expires what the run left unanswered', () => {
  const emitted: ConversationInteractionProjection[] = []
  const board = new ConversationInteractionBoard((card) => emitted.push(card))
  board.open('run-1', choice)
  board.open('run-1', dangerous)
  board.answer('ask-1', { choices: ['staging'] })
  board.answer('missing', { approved: true })
  board.settle()
  assert.deepEqual(
    emitted.map((card) => [card.id, card.status]),
    [
      ['ask-1', 'pending'],
      ['confirm-1', 'pending'],
      ['ask-1', 'answered'],
      ['confirm-1', 'expired'],
    ]
  )
  assert.deepEqual(emitted[2]?.answer, { choices: ['staging'] })
  board.answer('confirm-1', { declined: true })
  assert.equal(emitted.length, 4)
})

void test('a rejected confirmation or a skipped question reads as declined', () => {
  const emitted: ConversationInteractionProjection[] = []
  const board = new ConversationInteractionBoard((card) => emitted.push(card))
  board.open('run-1', dangerous)
  board.open('run-1', form)
  board.answer('confirm-1', { declined: true, reason: '别删' })
  board.answer('ask-2', { declined: true })
  assert.deepEqual(
    emitted.slice(2).map((card) => [card.id, card.status]),
    [
      ['confirm-1', 'declined'],
      ['ask-2', 'declined'],
    ]
  )
})
