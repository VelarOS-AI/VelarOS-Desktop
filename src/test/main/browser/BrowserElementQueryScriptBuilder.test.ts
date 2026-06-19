/**
 * @test-meta
 * title: 浏览器元素查询脚本
 * summary: browser-runtime 元素查询脚本构造。
 * area: browser
 */
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

import { test } from 'bun:test'

import { BrowserElementQueryScriptBuilder } from '@velaros/browser-runtime'

const builder = new BrowserElementQueryScriptBuilder()

class FakeElement {
  public parentElement: FakeElement | null = null
  public children: FakeElement[] = []
  public outerHTML = ''
  public value = ''
  public checked = false
  public type = ''
  public href = ''
  public src = ''
  public contentWindow: { location?: { href?: string } } | null = null

  constructor(
    public readonly tagName: string,
    private readonly attrs: Record<string, string> = {},
    public textContent = '',
    public contentDocument: FakeDocument | null = null
  ) {
    this.outerHTML = `<${tagName.toLowerCase()}></${tagName.toLowerCase()}>`
    this.type = attrs.type ?? ''
    this.href = attrs.href ?? ''
    this.src = attrs.src ?? ''
    if (contentDocument) {
      this.contentWindow = { location: { href: attrs.src ?? 'https://example.com/frame' } }
    }
  }

  public getAttribute(name: string): string | null {
    return this.attrs[name] ?? null
  }

  public getBoundingClientRect(): { width: number; height: number } {
    return { width: 100, height: 20 }
  }
}

class FakeDocument {
  public readonly documentElement = new FakeElement('HTML')

  constructor(private readonly matches: Record<string, FakeElement[]>) {}

  public querySelectorAll(selector: string): FakeElement[] {
    return this.matches[selector] ?? []
  }
}

async function runElementQueryScript(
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
    HTMLAnchorElement: class FakeAnchorElement extends FakeElement {},
    HTMLAreaElement: class FakeAreaElement extends FakeElement {},
    HTMLInputElement: class FakeInputElement extends FakeElement {},
    HTMLTextAreaElement: class FakeTextAreaElement extends FakeElement {},
    HTMLSelectElement: class FakeSelectElement extends FakeElement {},
  })) as Record<string, unknown>
}

test('element query script resolves same-origin iframe selector hops', async () => {
  const total = new FakeElement('SPAN', { class: 'total', 'data-testid': 'total' }, '$42')
  const frameDocument = new FakeDocument({
    '.total': [total],
  })
  const iframe = new FakeElement(
    'IFRAME',
    { name: 'checkout', src: 'https://example.com/frame' },
    '',
    frameDocument
  )
  const topDocument = new FakeDocument({
    'iframe[name="checkout"]': [iframe],
  })

  const result = await runElementQueryScript(
    builder.buildElementQueryScript({
      selector: 'iframe[name="checkout"] >> .total',
      attributes: ['data-testid'],
      limit: 10,
    }),
    topDocument
  )

  assert.equal(result.selector, 'iframe[name="checkout"] >> .total')
  assert.equal(result.selectorError, null)
  assert.equal(result.count, 1)
  const element = (result.elements as Array<{
    tagName: string
    text: string
    attributes: Record<string, string>
    target: { css?: string; frame?: { css?: string; name?: string | null } }
  }>)[0]
  assert.equal(element?.tagName, 'span')
  assert.equal(element?.text, '$42')
  assert.deepEqual(element?.attributes, { 'data-testid': 'total' })
  assert.equal(element?.target.css, 'span[data-testid="total"]')
  assert.equal(element?.target.frame?.css, 'iframe[name="checkout"]')
  assert.equal(element?.target.frame?.name, 'checkout')
})

test('element query script rejects nested iframe selector hops', async () => {
  const total = new FakeElement('SPAN', { class: 'total' }, '$42')
  const nestedFrameDocument = new FakeDocument({
    '.total': [total],
  })
  const nestedIframe = new FakeElement(
    'IFRAME',
    { name: 'payment', src: 'https://example.com/payment' },
    '',
    nestedFrameDocument
  )
  const checkoutFrameDocument = new FakeDocument({
    'iframe[name="payment"]': [nestedIframe],
  })
  const checkoutIframe = new FakeElement(
    'IFRAME',
    { name: 'checkout', src: 'https://example.com/checkout-frame' },
    '',
    checkoutFrameDocument
  )
  const topDocument = new FakeDocument({
    'iframe[name="checkout"]': [checkoutIframe],
  })

  const result = await runElementQueryScript(
    builder.buildElementQueryScript({
      selector: 'iframe[name="checkout"] >> iframe[name="payment"] >> .total',
      limit: 10,
    }),
    topDocument
  )

  assert.equal(result.count, 0)
  assert.equal(result.selectorError, 'Only one iframe selector hop is supported')
  assert.deepEqual(result.elements, [])
})
