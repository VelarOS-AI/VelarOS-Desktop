/**
 * @test-meta
 * title: 浏览器页面检查脚本
 * summary: 主进程 · 基础设施浏览器基础设施：页面检查脚本收集自定义下拉触发器。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { BrowserInspectionScriptBuilder } from '@velaros/browser-runtime'

test('inspection script includes custom dropdown triggers and options in action candidates', () => {
  const builder = new BrowserInspectionScriptBuilder()
  const script = builder.buildInspectionScript({
    includeHtml: false,
    maxTextChars: 1_000,
    maxHtmlChars: 1_000,
    maxElements: 20,
  })

  assert.equal(script.includes('[role="combobox"]'), true)
  assert.equal(script.includes('[role="option"]'), true)
  assert.equal(script.includes('[role="menuitem"]'), true)
  assert.equal(script.includes('[aria-haspopup="listbox"]'), true)
  assert.equal(script.includes('[aria-haspopup="menu"]'), true)
  assert.equal(script.includes("role = 'combobox'"), true)
  assert.equal(script.includes("role = 'option'"), true)
  assert.equal(script.includes("role = 'menuitem'"), true)
})

test('inspection script promotes labels with hidden checkable controls', () => {
  const builder = new BrowserInspectionScriptBuilder()
  const script = builder.buildInspectionScript({
    includeHtml: false,
    maxTextChars: 1_000,
    maxHtmlChars: 1_000,
    maxElements: 20,
  })

  assert.match(script, /label\.control/)
  assert.match(script, /input\[type="checkbox"\], input\[type="radio"\]/)
  assert.match(script, /buildCheckableLabelField/)
  assert.match(script, /target\.attributes\.checked = String\(control\.checked\)/)
  assert.match(script, /control\.disabled \|\| isVisible\(control\)/)
})

test('inspection script resolves aria-labelledby and wrapping form labels', () => {
  const builder = new BrowserInspectionScriptBuilder()
  const script = builder.buildInspectionScript({
    includeHtml: false,
    maxTextChars: 1_000,
    maxHtmlChars: 1_000,
    maxElements: 20,
  })

  assert.match(script, /readAriaLabelledByText/)
  assert.match(script, /aria-labelledby/)
  assert.match(script, /closest\('label'\)/)
  assert.match(script, /readFieldLabelText\(element\)/)
  assert.match(script, /readFieldLabelText\(control\)/)
})

test('inspection script emits frame hints for same-origin iframe action targets', () => {
  const builder = new BrowserInspectionScriptBuilder()
  const script = builder.buildInspectionScript({
    includeHtml: false,
    maxTextChars: 1_000,
    maxHtmlChars: 1_000,
    maxElements: 20,
  })

  assert.match(script, /collectSameOriginFrameActions/)
  assert.match(script, /iframe\.contentDocument/)
  assert.match(script, /buildFrameTarget\(iframe\)/)
  assert.match(script, /if \(!isVisible\(iframe\)\) continue/)
  assert.match(script, /frame:/)
})

test('inspection script filters ignored selector subtrees from action candidates', () => {
  const builder = new BrowserInspectionScriptBuilder()
  const script = builder.buildInspectionScript({
    includeHtml: false,
    maxTextChars: 1_000,
    maxHtmlChars: 1_000,
    maxElements: 20,
    ignoreSelectors: ['.cookie-banner'],
  })

  assert.match(script, /ignoreSelectors/)
  assert.match(script, /isIgnoredNode/)
  assert.match(script, /\.filter\(\(node\) => !isIgnoredNode\(node\)\)/)
})

test('inspection script preserves file input upload attributes', () => {
  const builder = new BrowserInspectionScriptBuilder()
  const script = builder.buildInspectionScript({
    includeHtml: false,
    maxTextChars: 1_000,
    maxHtmlChars: 1_000,
    maxElements: 20,
  })

  assert.match(script, /'accept'/)
  assert.match(script, /'multiple'/)
  assert.match(script, /state\.accept =/)
  assert.match(script, /state\.multiple = true/)
})

test('inspection script emits AX-like snapshot lines with refs and element state', () => {
  const builder = new BrowserInspectionScriptBuilder()
  const script = builder.buildInspectionScript({
    includeHtml: false,
    maxTextChars: 1_000,
    maxHtmlChars: 1_000,
    maxElements: 20,
  })

  assert.match(script, /source: 'dom-inspection'/)
  assert.match(script, /formatSnapshotAttribute/)
  assert.match(script, /formatSnapshotLine\(ref, node, role, text, attributes, state\)/)
  assert.match(script, /'- ' \+ role/)
  assert.match(script, /'ref=' \+ ref/)
  assert.match(script, /checked/)
  assert.match(script, /required/)
  assert.match(script, /disabled/)
})
