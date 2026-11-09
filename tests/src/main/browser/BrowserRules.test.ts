import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { BrowserTurnContextSnapshot } from '@velaros-ai/capabilities/browser/contracts'

import {
  browserArtifactKind,
  type BrowserWebAuthnAccountDialogOptions,
  describeBrowserPage,
  isListedBrowserArtifact,
  selectBrowserWebAuthnAccount,
} from '@main/domain/rules/BrowserRules'

void test('artifact kinds follow the artifacts/<category> directory, everything else is a file', () => {
  assert.equal(
    browserArtifactKind('artifacts/screenshots/recovery/target-action.png'),
    'screenshot'
  )
  assert.equal(browserArtifactKind('artifacts/exports/page.pdf'), 'export')
  assert.equal(browserArtifactKind('artifacts/recordings/run.gif'), 'recording')
  assert.equal(browserArtifactKind('artifacts/performance/trace.json.gz'), 'diagnostic')
  assert.equal(browserArtifactKind('artifacts/memory/heap.heapsnapshot'), 'diagnostic')
  assert.equal(browserArtifactKind('artifacts/unknown/thing.txt'), 'file')
  assert.equal(browserArtifactKind('artifacts'), 'file')
  assert.equal(browserArtifactKind('downloads/report.csv'), 'file')
})

void test('the panel skips hidden files and the compressed copies of screenshots made for the model', () => {
  assert.equal(isListedBrowserArtifact('artifacts/screenshots/browser-1.png'), true)
  assert.equal(isListedBrowserArtifact('artifacts/screenshots/model/browser-1-model.webp'), false)
  assert.equal(isListedBrowserArtifact('downloads/.DS_Store'), false)
})

void test('the page line says where the session is and what is waiting on the user', () => {
  const snapshot: BrowserTurnContextSnapshot = {
    url: 'https://example.com/a',
    title: null,
    loadState: 'error',
    lastNavigationError: {
      url: 'https://example.com/a',
      errorCode: -105,
      errorDescription: 'ERR_NAME_NOT_RESOLVED',
    },
    visible: true,
    viewport: null,
    pendingEvents: { dialog: 0, download: 2, permission: 1 },
    recentErrorCount: 0,
    capturedAt: 1,
  }
  assert.equal(describeBrowserPage(null, null), '还没进站点')
  assert.equal(
    describeBrowserPage('https://example.com/', null),
    'https://example.com/（页面还没显示出来）'
  )
  assert.equal(
    describeBrowserPage('https://example.com/', snapshot),
    'https://example.com/a；加载失败：ERR_NAME_NOT_RESOLVED（-105）；待处理：下载 2、权限请求 1'
  )
})

void test('passkey accounts: one is used as is, several are chosen by the user, cancel picks none', async () => {
  const shown: BrowserWebAuthnAccountDialogOptions[] = []
  const present = (response: number) => async (options: BrowserWebAuthnAccountDialogOptions) => {
    shown.push(options)
    return { response }
  }
  const accounts = [
    { credentialId: 'a', displayName: 'Ada', name: 'ada@example.com' },
    { credentialId: 'b', name: 'bob@example.com' },
    { credentialId: '  ' },
  ]

  assert.equal(
    await selectBrowserWebAuthnAccount(
      { relyingPartyId: 'example.com', accounts: [accounts[0]!] },
      present(0)
    ),
    'a'
  )
  assert.equal(shown.length, 0)

  assert.equal(
    await selectBrowserWebAuthnAccount({ relyingPartyId: 'example.com', accounts }, present(1)),
    'b'
  )
  assert.deepEqual(shown[0]?.buttons, ['Ada — ada@example.com', 'bob@example.com', '取消'])
  assert.equal(shown[0]?.cancelId, 2)

  assert.equal(
    await selectBrowserWebAuthnAccount({ relyingPartyId: 'example.com', accounts }, present(2)),
    null
  )
})
