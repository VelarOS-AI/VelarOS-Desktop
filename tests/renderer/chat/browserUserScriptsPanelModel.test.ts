import { describe, expect, test } from 'bun:test'

import type { BrowserUserScriptSummary } from '../../../src/renderer/src/hooks/chat/browser/browserUserScriptsPanelModel'
import {
  createBrowserUserScriptDraft,
  createImportedBrowserUserScriptDraft,
  filterBrowserUserScripts,
  summarizeBrowserUserScriptRisk,
} from '../../../src/renderer/src/hooks/chat/browser/browserUserScriptsPanelModel'

function script(overrides: Partial<BrowserUserScriptSummary> = {}): BrowserUserScriptSummary {
  return {
    id: 'script-1',
    name: 'Checkout helper',
    enabled: true,
    position: 0,
    matches: ['https://shop.example.com/*'],
    runAt: 'document-idle',
    world: 'isolated',
    origin: 'imported',
    matchesCurrentUrl: true,
    ...overrides,
  }
}

describe('browser user scripts panel model', () => {
  test('imports plain JavaScript into the VelarOS-owned script contract', () => {
    const source = "console.log('ready')"

    expect(
      createImportedBrowserUserScriptDraft(
        'checkout-helper.js',
        source,
        'https://shop.example.com/cart'
      )
    ).toEqual({
      name: 'checkout-helper',
      description: '',
      version: '1.0.0',
      enabled: false,
      origin: 'imported',
      matches: ['https://shop.example.com/*'],
      excludeMatches: [],
      runAt: 'document-idle',
      world: 'isolated',
      source,
    })
  })

  test('uses the backend-provided current-page match truth when filtering', () => {
    const scripts = [
      script(),
      script({ id: 'script-2', matchesCurrentUrl: false }),
      script({ id: 'script-3', matchesCurrentUrl: false, lastError: 'SyntaxError' }),
    ]

    expect(filterBrowserUserScripts(scripts, 'current-site').map((entry) => entry.id)).toEqual([
      'script-1',
    ])
    expect(filterBrowserUserScripts(scripts, 'errors').map((entry) => entry.id)).toEqual([
      'script-3',
    ])
    expect(filterBrowserUserScripts(scripts, 'all')).toHaveLength(3)
  })

  test('flags only intentionally elevated script scopes', () => {
    expect(summarizeBrowserUserScriptRisk({ matches: ['<all_urls>'], world: 'main' })).toEqual({
      broadMatch: true,
      mainWorld: true,
    })
    expect(
      summarizeBrowserUserScriptRisk({
        matches: ['https://shop.example.com/checkout/*'],
        world: 'isolated',
      })
    ).toEqual({ broadMatch: false, mainWorld: false })
  })

  test('new scripts default to the current origin and isolated execution', () => {
    expect(createBrowserUserScriptDraft('https://shop.example.com/checkout')).toMatchObject({
      matches: ['https://shop.example.com/*'],
      world: 'isolated',
      runAt: 'document-idle',
      version: '1.0.0',
      origin: 'user',
    })
  })
})
