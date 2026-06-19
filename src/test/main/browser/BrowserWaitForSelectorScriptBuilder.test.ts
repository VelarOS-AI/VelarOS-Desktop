/**
 * @test-meta
 * title: 浏览器 selector 等待脚本
 * summary: browser-runtime 等待元素状态脚本构造。
 * area: browser
 */
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

import { test } from 'bun:test'

import { BrowserWaitForSelectorScriptBuilder } from '@velaros/browser-runtime'

const builder = new BrowserWaitForSelectorScriptBuilder()

class FakeElement {
  public parentElement: FakeElement | null = null
  public children: FakeElement[] = []

  constructor(
    public readonly tagName: string,
    private readonly attrs: Record<string, string> = {},
    public textContent = '',
    public contentDocument: FakeDocument | null = null
  ) {}

  public getAttribute(name: string): string | null {
    return this.attrs[name] ?? null
  }

  public getBoundingClientRect(): { width: number; height: number } {
    return { width: 100, height: 20 }
  }
}

class FakeDocument {
  public readonly readyState = 'complete'
  public readonly documentElement = new FakeElement('HTML')

  constructor(private readonly matches: Record<string, FakeElement[]>) {}

  public querySelectorAll(selector: string): FakeElement[] {
    return this.matches[selector] ?? []
  }

  public addEventListener(): void {}

  public removeEventListener(): void {}
}

class FakeMutationObserver {
  constructor(private readonly callback: () => void) {}

  public observe(): void {
    this.callback()
  }

  public disconnect(): void {}
}

async function runWaitForSelectorScript(
  script: string,
  document: FakeDocument
): Promise<Record<string, unknown>> {
  const pageWindow = {
    CSS: {},
    getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
    }),
  }
  return (await runInNewContext(script, {
    document,
    window: pageWindow,
    location: { href: 'https://example.com/checkout' },
    Element: FakeElement,
    MutationObserver: FakeMutationObserver,
    setTimeout,
    clearTimeout,
  })) as Record<string, unknown>
}

test('wait selector script supports Stagehand-style hidden and detached states', () => {
  const hiddenScript = builder.buildWaitForSelectorScript({
    selector: '#spinner',
    state: 'hidden',
    timeoutMs: 1000,
  })
  const detachedScript = builder.buildWaitForSelectorScript({
    selector: '#toast',
    state: 'detached',
    timeoutMs: 1000,
  })

  for (const script of [hiddenScript, detachedScript]) {
    assert.match(script, /payload\.state/)
    assert.match(script, /checkState/)
    assert.match(script, /hidden/)
    assert.match(script, /detached/)
    assert.doesNotMatch(script, /payload\.visible/)
  }
})

test('wait selector script resolves same-origin iframe selector hops', async () => {
  const ready = new FakeElement('BUTTON', { id: 'ready' }, 'Ready')
  const frameDocument = new FakeDocument({
    '.ready': [ready],
  })
  const iframe = new FakeElement(
    'IFRAME',
    { name: 'checkout' },
    '',
    frameDocument
  )
  const topDocument = new FakeDocument({
    'iframe[name="checkout"]': [iframe],
  })

  const result = await runWaitForSelectorScript(
    builder.buildWaitForSelectorScript({
      selector: 'iframe[name="checkout"] >> .ready',
      state: 'visible',
      timeoutMs: 1,
    }),
    topDocument
  )

  assert.equal(result.matched, true)
  assert.equal(result.count, 1)
  const target = result.target as {
    css?: string
    frame?: { css?: string; name?: string | null }
  } | null
  assert.equal(target?.css, '#ready')
  assert.equal(target?.frame?.css, 'iframe[name="checkout"]')
  assert.equal(target?.frame?.name, 'checkout')
})
