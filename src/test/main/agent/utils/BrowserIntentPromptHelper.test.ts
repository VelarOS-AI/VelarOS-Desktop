import assert from 'node:assert/strict'
import { test } from 'bun:test'
import type { ModelMessage } from 'ai'
import {
  detectBrowserIntentHint,
  extractLatestUserText,
  extractTargetUrl,
} from '../../../../main/agent/utils/BrowserIntentPromptHelper'

test('BrowserIntentPromptHelper normalizes URL and domain targets', () => {
  assert.equal(extractTargetUrl('打开 example.com 看一下'), 'https://example.com/')
  assert.equal(extractTargetUrl('访问 http://localhost:5173/app'), 'http://localhost:5173/app')
})

test('BrowserIntentPromptHelper detects explicit browser site entry intent', () => {
  const hint = detectBrowserIntentHint(
    [{ role: 'user', content: '帮我打开 https://example.com 并分析页面结构' }],
    {
      browserModeActive: false,
      browserToolsAvailable: true,
    }
  )

  assert.equal(hint?.action, 'enter-site')
  assert.equal(hint?.targetUrl, 'https://example.com/')
})

test('BrowserIntentPromptHelper keeps ordinary site opens inside the controlled browser', () => {
  const hint = detectBrowserIntentHint(
    [{ role: 'user', content: '打开 example.com 看一下' }],
    {
      browserModeActive: false,
      browserToolsAvailable: true,
      externalUrlToolAvailable: true,
    }
  )

  assert.equal(hint?.action, 'enter-site')
  assert.equal(hint?.targetUrl, 'https://example.com/')
})

test('BrowserIntentPromptHelper routes explicit external opens to open_url guidance', () => {
  const hint = detectBrowserIntentHint(
    [{ role: 'user', content: '在外部浏览器打开 https://example.com' }],
    {
      browserModeActive: false,
      browserToolsAvailable: true,
      externalUrlToolAvailable: true,
    }
  )

  assert.equal(hint?.action, 'open-external')
  assert.equal(hint?.targetUrl, 'https://example.com/')
})

test('BrowserIntentPromptHelper requests Browser Use when URL intent appears before plugin load', () => {
  const hint = detectBrowserIntentHint([{ role: 'user', content: '打开 example.com 看一下' }], {
    browserModeActive: false,
    browserToolsAvailable: false,
    browserToolsRequestable: true,
    externalUrlToolAvailable: true,
  })

  assert.equal(hint?.action, 'request-browser-plugin')
  assert.equal(hint?.targetUrl, 'https://example.com/')
})

test('BrowserIntentPromptHelper routes current-page actions to active browser context', () => {
  const hint = detectBrowserIntentHint([{ role: 'user', content: '点击登录按钮' }], {
    browserModeActive: true,
    browserToolsAvailable: true,
  })

  assert.equal(hint?.action, 'use-current-site')
  assert.equal(hint?.targetUrl, null)
})

test('BrowserIntentPromptHelper avoids repeated site entry when already on the same origin', () => {
  const hint = detectBrowserIntentHint([{ role: 'user', content: '打开 https://example.com' }], {
    browserModeActive: true,
    browserToolsAvailable: true,
    currentBrowserUrl: 'https://example.com/products',
  })

  assert.equal(hint?.action, 'use-current-site')
  assert.equal(hint?.targetUrl, 'https://example.com/')
})

test('BrowserIntentPromptHelper asks for a target only for explicit website tasks', () => {
  const websiteHint = detectBrowserIntentHint([{ role: 'user', content: '帮我分析这个网站' }], {
    browserModeActive: false,
    browserToolsAvailable: true,
  })
  const frontendHint = detectBrowserIntentHint([{ role: 'user', content: '这个页面怎么优化' }], {
    browserModeActive: false,
    browserToolsAvailable: true,
  })

  assert.equal(websiteHint?.action, 'ask-for-target')
  assert.equal(frontendHint, null)
})

test('BrowserIntentPromptHelper ignores browser hints when browser tools are unavailable', () => {
  const hint = detectBrowserIntentHint([{ role: 'user', content: '打开 example.com' }], {
    browserModeActive: false,
    browserToolsAvailable: false,
    externalUrlToolAvailable: false,
  })

  assert.equal(hint, null)
})

test('BrowserIntentPromptHelper extracts text from multi-part user messages', () => {
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: '打开 example.com',
        },
      ],
    } as ModelMessage,
  ]

  assert.equal(extractLatestUserText(messages), '打开 example.com')
})
