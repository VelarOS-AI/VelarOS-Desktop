/**
 * @test-meta
 * title: 渲染错误边界降级行为
 * summary: 渲染层 · 组件：RenderErrorBoundary 捕获子树异常降级、重试恢复与 resetKeys 自动重试；消息级降级卡片文案。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { afterEach, test } from 'bun:test'

import {
  ChatMessageRenderFailureAlert,
  RenderErrorBoundary,
} from '@components/shell/RenderErrorBoundary'
import { StaticI18nProvider } from '@/i18n'

import { installDomTestEnvironment } from '../../support/reactDom'


const { cleanup, fireEvent, render } = await installDomTestEnvironment()

afterEach(cleanup)

function Bomb({ shouldThrow }: { shouldThrow: boolean }): React.ReactElement {
  if (shouldThrow) throw new Error('渲染爆炸')

  return <div>正常内容</div>
}

test('子树渲染异常时降级为 fallback，不再向上冒泡', () => {
  const view = render(
    <RenderErrorBoundary
      scope="test"
      fallback={(error) => <div>降级：{error.message}</div>}
    >
      <Bomb shouldThrow />
    </RenderErrorBoundary>
  )

  assert.ok(view.getByText('降级：渲染爆炸'))
})

test('fallback 的 reset 清除错误态并重试渲染子树', () => {
  let shouldThrow = true
  function Flaky(): React.ReactElement {
    return <Bomb shouldThrow={shouldThrow} />
  }

  const view = render(
    <RenderErrorBoundary
      scope="test"
      fallback={(_error, reset) => (
        <button type="button" onClick={reset}>
          重试
        </button>
      )}
    >
      <Flaky />
    </RenderErrorBoundary>
  )

  // 修复根因后点击重试 → 子树恢复正常渲染。
  shouldThrow = false
  fireEvent.click(view.getByText('重试'))
  assert.ok(view.getByText('正常内容'))
})

test('resetKeys 变化时自动清除错误态（如流式更新替换了出错内容）', () => {
  let shouldThrow = true
  function Flaky(): React.ReactElement {
    return <Bomb shouldThrow={shouldThrow} />
  }

  const view = render(
    <RenderErrorBoundary
      scope="test"
      resetKeys={['message-v1']}
      fallback={() => <div>已降级</div>}
    >
      <Flaky />
    </RenderErrorBoundary>
  )
  assert.ok(view.getByText('已降级'))

  shouldThrow = false
  view.rerender(
    <RenderErrorBoundary
      scope="test"
      resetKeys={['message-v2']}
      fallback={() => <div>已降级</div>}
    >
      <Flaky />
    </RenderErrorBoundary>
  )
  assert.ok(view.getByText('正常内容'))
})

test('消息级降级卡片展示失败文案与重试入口', () => {
  let retried = false
  const view = render(
    <StaticI18nProvider>
      <ChatMessageRenderFailureAlert
        error={new Error('bad block')}
        onRetry={() => {
          retried = true
        }}
      />
    </StaticI18nProvider>
  )

  assert.ok(view.getByText('这条消息渲染失败，其余对话不受影响。'))
  fireEvent.click(view.getByText('重试渲染'))
  assert.equal(retried, true)
})
