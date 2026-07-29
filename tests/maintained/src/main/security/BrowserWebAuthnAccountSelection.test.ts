import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

// browser 簇独立发布后经 registry 安装的包门面导入，不再走其它仓的 src 深路径。
import type { BrowserWebAuthnAccountSelectionRequest } from '@velaros-ai/browser/runtime'
import {
  type BrowserWebAuthnAccountDialogOptions,
  selectBrowserWebAuthnAccount,
} from '../../../../../apps/desktop/src/main/security/BrowserWebAuthnAccountSelection'

const request: BrowserWebAuthnAccountSelectionRequest = {
  relyingPartyId: 'accounts.example.com',
  accounts: [
    {
      credentialId: 'credential-a',
      displayName: 'Alice',
      name: 'alice@example.com',
    },
    {
      credentialId: 'credential-b',
      displayName: 'Bob',
      name: 'bob@example.com',
    },
  ],
}

void describe('browser WebAuthn account selection', () => {
  void test('selects a sole discoverable credential without opening another dialog', async () => {
    let dialogCount = 0
    const selected = await selectBrowserWebAuthnAccount(
      { ...request, accounts: [request.accounts[0]!] },
      async () => {
        dialogCount += 1
        return { response: 0 }
      }
    )

    assert.equal(selected, 'credential-a')
    assert.equal(dialogCount, 0)
  })

  void test('lets the user choose between multiple discoverable credentials', async () => {
    const received: BrowserWebAuthnAccountDialogOptions[] = []
    const selected = await selectBrowserWebAuthnAccount(request, async (options) => {
      received.push(options)
      return { response: 1 }
    })

    const options = received[0]
    assert.ok(options)
    assert.equal(selected, 'credential-b')
    assert.deepEqual(options.buttons, [
      'Alice — alice@example.com',
      'Bob — bob@example.com',
      '取消',
    ])
    assert.equal(options.cancelId, 2)
  })

  void test('cancels the WebAuthn request when the user cancels the chooser', async () => {
    const selected = await selectBrowserWebAuthnAccount(request, async () => ({ response: 2 }))
    assert.equal(selected, null)
  })
})
