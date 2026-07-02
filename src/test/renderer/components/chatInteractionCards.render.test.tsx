/**
 * @test-meta
 * title: 聊天交互卡片渲染行为
 * summary: 渲染层 · 组件：确认卡片（批准/拒绝回调）与等待输入卡片（问题展示/提交）的渲染回归。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { afterEach, test } from 'bun:test'

import { ChatAwaitingInputCard } from '@components/chat/conversation/cards/ChatAwaitingInputCard'
import { ChatConfirmationCard } from '@components/chat/conversation/cards/ChatConfirmationCard'
import { StaticI18nProvider } from '@/i18n'

import { installDomTestEnvironment } from '../../support/reactDom'


const { changeTextValue, cleanup, fireEvent, render } = await installDomTestEnvironment()

afterEach(cleanup)

test('确认卡片展示请求消息，批准/拒绝各自触发回调', () => {
  let approved = false
  let rejected = false
  const view = render(
    <StaticI18nProvider>
      <ChatConfirmationCard
        message={'模型请求执行敏感操作'}
        onApprove={() => {
          approved = true
        }}
        onReject={() => {
          rejected = true
        }}
      />
    </StaticI18nProvider>
  )

  assert.ok(view.getByText('模型请求执行敏感操作'))
  fireEvent.click(view.getByText('批准'))
  assert.equal(approved, true)
  assert.equal(rejected, false)

  // 拒绝是两步交互：先进入拒绝面板（可附理由），再确认拒绝才真正回调。
  fireEvent.click(view.getByText('拒绝'))
  assert.equal(rejected, false)
  fireEvent.click(view.getByText('确认拒绝'))
  assert.equal(rejected, true)
})

test('等待输入卡片展示问题并提交答案', () => {
  let submitted: Nullable<string> = null
  const view = render(
    <StaticI18nProvider>
      <ChatAwaitingInputCard
        question={'请补充要处理的目录路径'}
        onSubmit={(answer) => {
          submitted = answer
        }}
      />
    </StaticI18nProvider>
  )

  assert.ok(view.getByText('请补充要处理的目录路径'))
  const textarea = view.container.querySelector('textarea')
  assert.ok(textarea)
  changeTextValue(textarea!, 'src/renderer')
  fireEvent.click(view.getByText('发送'))
  assert.equal(submitted, 'src/renderer')
})

test('等待输入卡片空答案时走「继续」快捷提交', () => {
  let submitted: Nullable<string> = null
  const view = render(
    <StaticI18nProvider>
      <ChatAwaitingInputCard
        question={null}
        onSubmit={(answer) => {
          submitted = answer
        }}
      />
    </StaticI18nProvider>
  )

  fireEvent.click(view.getByText('继续'))
  assert.equal(submitted, '已完成，可以继续。')
})
