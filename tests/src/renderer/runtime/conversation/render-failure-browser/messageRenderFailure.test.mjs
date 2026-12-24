// 用途：真实消息槽降级保留当前纯文本、重试及自愈；自动错误 ZIP 不携带展示正文。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/runtime/conversation/render-failure-browser/index.html'
const boundaryModules = {
  '@/runtime/account/CloudAccountContext': `
    export function useCloudAccount() {
      return { submitFeedback: input => window.messageRenderFailureProof.submitFeedback(input) }
    }
    export function CloudAccountProvider({ children }) { return children }
    export function useCloudFeatureAccess() { return window.messageRenderFailureProof.unexpected('useCloudFeatureAccess') }
    export function useCloudManagedModelConfigs() { return window.messageRenderFailureProof.unexpected('useCloudManagedModelConfigs') }
  `,
  '@/i18n/core/I18nContext': `
    import { createContext } from 'react';
    export const I18nContext = createContext(null);
    export function useI18n() { return { locale: 'en-US', t: key => key } }
  `,
  '@/ipc': `
    import {createFeatureCatalog} from '/tests/src/renderer/fixtures/featureCatalog.js';
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'win32';
    export function resolveDroppedFilePath() { return window.messageRenderFailureProof.unexpected('resolveDroppedFilePath') }
    export const rendererIpc = new Proxy({
      settings: window.feedbackCatalog = createFeatureCatalog(['@velaros-ai/skill-problem-feedback']),
      app: { reloadWindowIgnoringCache: () => window.messageRenderFailureProof.reload() },
    }, {
      get(target, group) {
        return target[group] ?? new Proxy({}, {
          get(_target, method) { return () => window.messageRenderFailureProof.unexpected(String(group) + '.' + String(method)) },
        });
      },
    });
  `,
}

const text = (value) => ({ type: 'text', text: value, tone: 'default' })
const thinking = { type: 'thinking', text: 'D22_PRIVATE_THINKING' }
const tool = {
  type: 'tool-call',
  toolCallId: 'fixture-tool',
  toolName: 'fixture.tool',
  args: { secret: 'D22_PRIVATE_TOOL_ARGUMENT' },
  result: 'D22_PRIVATE_TOOL_RESULT',
}

function assertDiagnosticOnly(submission) {
  assert.equal(submission.name, 'render-error.zip')
  assert.equal(submission.mediaType, 'application/zip')
  assert.deepEqual(submission.signature, [0x50, 0x4b, 0x03, 0x04])
  assert.match(submission.message, /\[VelarOS automatic error report\]/u)
  assert.match(submission.message, /Surface: chat-message/u)
  assert.match(submission.message, /Error message: /u)
  assert.deepEqual(
    submission.files.map((file) => file.name),
    ['render-error.txt']
  )
  assert.equal(submission.files[0].text, submission.message)
  assert.equal(
    JSON.stringify(submission).includes('D22_PRIVATE_'),
    false,
    'current message text must stay in the local fallback'
  )
}

test('the real message fallback preserves current plain text, neighbor isolation, retry and private diagnostics', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    const network = []
    await page.route(/^https?:\/\//u, (route) => {
      if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue()
      network.push(route.request().url())
      return route.abort()
    })
    await page.goto(`${url}#/message-render-proof`)
    await page.waitForFunction(() => !!window.messageRenderFailureProof)
    const proof = (method, value) =>
      page.evaluate(({ method, value }) => window.messageRenderFailureProof[method](value), {
        method,
        value,
      })
    const snapshot = () => proof('snapshot')
    const message = (id) => page.locator(`section[data-message-id="${id}"]`)
    const alert = (id) => message(id).getByRole('alert')
    const body = (id) => alert(id).locator('[class*="chatMessageRenderFailureBody"]')
    const retry = (id) =>
      message(id).getByRole('button', { name: 'chat.messageRenderRetry', exact: true })
    const feedback = (id) =>
      message(id).getByRole('button', { name: 'chat.messageRenderFeedback', exact: true })
    const left = { id: 'left', blocks: [text('Neighbor left remains healthy')] }
    const right = { id: 'right', blocks: [text('Neighbor right remains healthy')] }

    await proof('mount', [
      left,
      {
        id: 'target',
        fault: 'ordinary',
        blocks: [
          text('  D22_PRIVATE_FIRST <b>literal</b>   \n'),
          thinking,
          text(' \t\n '),
          tool,
          text('  D22_PRIVATE_SECOND 😀\n  '),
        ],
      },
      right,
    ])
    await alert('target').waitFor()
    assert.equal(
      await body('target').textContent(),
      'D22_PRIVATE_FIRST <b>literal</b>\n\n  D22_PRIVATE_SECOND 😀'
    )
    assert.equal(
      await body('target').evaluate((element) => getComputedStyle(element).whiteSpace),
      'pre-wrap'
    )
    assert.equal(
      await body('target').locator('b').count(),
      0,
      'degraded content is plain text, not injected HTML'
    )
    assert.equal(
      await message('left').getByText('Neighbor left remains healthy', { exact: true }).isVisible(),
      true
    )
    assert.equal(
      await message('right')
        .getByText('Neighbor right remains healthy', { exact: true })
        .isVisible(),
      true
    )
    assert.equal(await page.getByRole('alert').count(), 1)
    assert.equal((await snapshot()).recoveries.length, 0)

    const toggleFeedback = (enabled) =>
      page.evaluate((enabled) => {
        const id = '@velaros-ai/skill-problem-feedback'
        window.feedbackCatalog.publish([{ id, installed: true, enabled }], {
          kind: 'activation',
          id,
          enabled,
        })
      }, enabled)
    await toggleFeedback(false)
    await feedback('target').waitFor({ state: 'detached' })
    assert.equal((await snapshot()).feedback.length, 0)
    await toggleFeedback(true)
    await feedback('target').click()
    await message('target')
      .getByRole('button', { name: 'chat.messageRenderFeedbackSent', exact: true })
      .waitFor()
    assertDiagnosticOnly((await snapshot()).feedback[0])
    assert.equal(
      await message('target')
        .getByRole('button', { name: 'chat.messageRenderFeedbackSent', exact: true })
        .isDisabled(),
      true
    )

    const beforeUpdate = (await snapshot()).attempts.target
    await proof('updateMessage', {
      id: 'target',
      blocks: [text('  D22_PRIVATE_CURRENT 更新正文  ')],
    })
    await page.waitForFunction(() =>
      document
        .querySelector('section[data-message-id="target"] [role="alert"]')
        ?.textContent.includes('D22_PRIVATE_CURRENT')
    )
    assert.equal(await body('target').textContent(), 'D22_PRIVATE_CURRENT 更新正文')
    assert.equal(
      (await snapshot()).attempts.target > beforeUpdate,
      true,
      'the real message resetKeys still resets ordinary render failures'
    )
    assert.equal((await body('target').textContent()).includes('D22_PRIVATE_FIRST'), false)

    const beforeRetry = (await snapshot()).attempts.target
    await proof('recover', 'target')
    assert.equal(
      await alert('target').count(),
      1,
      'the fixture does not rerender the root to fake a retry'
    )
    assert.equal((await snapshot()).attempts.target, beforeRetry)
    await retry('target').click()
    await message('target').locator('[data-rich-message="target"]').waitFor()
    assert.equal(await alert('target').count(), 0)
    assert.equal((await snapshot()).attempts.target > beforeRetry, true)
    assert.equal(
      await message('target')
        .getByText('D22_PRIVATE_CURRENT 更新正文', { exact: true })
        .isVisible(),
      true
    )
    assert.equal(
      await message('left').getByText('Neighbor left remains healthy', { exact: true }).isVisible(),
      true
    )
    assert.equal(
      await message('right')
        .getByText('Neighbor right remains healthy', { exact: true })
        .isVisible(),
      true
    )
    await proof('unmount')

    await proof('mount', [
      left,
      { id: 'no-text', fault: 'ordinary', blocks: [thinking, tool, text(' \t\n ')] },
      right,
    ])
    await alert('no-text').waitFor()
    assert.equal(await body('no-text').count(), 0)
    assert.equal(
      (await alert('no-text').textContent()).includes('D22_PRIVATE_'),
      false,
      'non-text block payloads are never invented as fallback body'
    )
    assert.equal(await retry('no-text').isVisible(), true)
    assert.equal(
      await message('left').getByText('Neighbor left remains healthy', { exact: true }).isVisible(),
      true
    )
    assert.equal(
      await message('right')
        .getByText('Neighbor right remains healthy', { exact: true })
        .isVisible(),
      true
    )
    await proof('unmount')

    await proof('mount', [
      left,
      { id: 'stale', fault: 'stale', blocks: [text(' D22_PRIVATE_STALE original ')] },
      right,
    ])
    await alert('stale').waitFor()
    await page.waitForFunction(
      () => window.messageRenderFailureProof.snapshot().recoveries.length === 1
    )
    assert.equal(await body('stale').textContent(), 'D22_PRIVATE_STALE original')
    assert.equal(await retry('stale').count(), 0)
    assert.equal(
      await alert('stale')
        .getByText('chat.messageRenderStaleRecovering', { exact: true })
        .isVisible(),
      true
    )
    const beforeStaleUpdate = (await snapshot()).attempts.stale
    await proof('updateMessage', {
      id: 'stale',
      blocks: [text('  D22_PRIVATE_STALE_UPDATED 当前内容 ')],
    })
    assert.equal(await body('stale').textContent(), 'D22_PRIVATE_STALE_UPDATED 当前内容')
    assert.equal(
      (await snapshot()).attempts.stale,
      beforeStaleUpdate,
      'host-owned stale recovery still skips resetKeys retries'
    )
    assert.deepEqual((await snapshot()).recoveries, ['reloadWindowIgnoringCache'])
    await feedback('stale').click()
    await message('stale')
      .getByRole('button', { name: 'chat.messageRenderFeedbackSent', exact: true })
      .waitFor()
    const state = await snapshot()
    assert.equal(state.feedback.length, 2)
    state.feedback.forEach(assertDiagnosticOnly)
    assert.equal(
      state.caught.some((error) => error.message === 'D22 rich renderer fixture failed'),
      true
    )
    assert.equal(
      state.caught.some((error) =>
        error.message.includes('Failed to fetch dynamically imported module')
      ),
      true
    )
    assert.deepEqual(state.unhandled, [])
    assert.deepEqual(state.uncaught, [])
    assert.deepEqual(state.unexpectedCalls, [])
    assert.deepEqual(network, [])
    assert.deepEqual(errors, [])
    await proof('unmount')
  })
})
