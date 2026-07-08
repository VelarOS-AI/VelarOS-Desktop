/**
 * @test-meta
 * title: Chat space switcher add actions are guarded
 * summary: Guards the workspace switcher add entries from losing their hover affordance or double-click protection.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const switcherSourcePath = resolve(
  repoRoot,
  'src/renderer/src/features/chat/surfaces/ChatSpaceSwitcher.tsx'
)
const switcherStylesPath = resolve(
  repoRoot,
  'src/renderer/src/styles/features/chat/ChatSpaceSwitcher.module.css'
)

test('chat space switcher add actions keep a local pending lock', () => {
  const source = readFileSync(switcherSourcePath, 'utf8')

  assert.match(
    source,
    /pendingAddActionRef\s*=\s*useRef<Nullable<WorkspaceSpaceKind>>\(null\)/u,
    'The add action should use a synchronous ref guard so rapid repeated clicks cannot enter twice.'
  )
  assert.match(
    source,
    /if\s*\(\s*pendingAddActionRef\.current\s*\)\s*return/u,
    'The add action should return early while another add operation is in flight.'
  )
  assert.match(
    source,
    /Promise\.resolve\(addResult\)[\s\S]+finally\(\(\) => clearPendingAddAction\(space\)\)/u,
    'The add action should hold the lock until the async workspace creation flow settles.'
  )
})

test('chat space switcher add glyph shows hover and focus background', () => {
  const styles = readFileSync(switcherStylesPath, 'utf8')

  assert.match(
    styles,
    /\.menuItem\[data-add-action='true'\]:is\(:hover, :focus-visible\) \.menuGlyph/u,
    'The add glyph should gain a visible background on hover and keyboard focus.'
  )
  assert.match(
    styles,
    /background:\s*color-mix\(in srgb, var\(--primary\) 12%, transparent\)/u,
    'The add glyph hover background should be explicitly styled, not inherited accidentally.'
  )
})
