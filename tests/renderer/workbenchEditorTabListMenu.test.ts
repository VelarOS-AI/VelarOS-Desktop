import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

function cssBlock(css: string, selector: string): string {
  const escapedSelector = selector.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)
  const match = css.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))
  assert.ok(match?.groups?.body, `Expected CSS block for ${selector}`)
  return match.groups.body
}

function pxDeclaration(block: string, property: string): number {
  const match = block.match(new RegExp(`${property}:\\s*(?<value>\\d+)px;`, 'u'))
  assert.ok(match?.groups?.value, `Expected ${property} pixel declaration`)
  return Number(match.groups.value)
}

test('workbench open editor tabs menu stays compact', () => {
  const css = readRepoFile('src/renderer/src/styles/features/workbench/WorkbenchPage.module.css')

  const menu = cssBlock(css, '.editorTabListMenu')
  const item = cssBlock(css, '.editorTabListItem')
  const main = cssBlock(css, '.editorTabListMain')
  const close = cssBlock(css, '.editorTabListClose')
  const name = cssBlock(css, '.editorTabListMain .editorTabName')

  assert.equal(pxDeclaration(menu, 'width'), 240)
  assert.equal(pxDeclaration(item, 'min-height'), 26)
  assert.equal(pxDeclaration(main, 'height'), 26)
  assert.equal(pxDeclaration(main, 'font-size'), 12)
  assert.equal(pxDeclaration(close, 'width'), 20)
  assert.equal(pxDeclaration(close, 'height'), 20)
  assert.match(name, /text-overflow:\s*ellipsis;/u)
})
