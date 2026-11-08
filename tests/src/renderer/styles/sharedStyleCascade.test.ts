import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url))

function readSource(path: string): string {
  return readFileSync(join(repositoryRoot, path), 'utf8').replace(/\r\n/gu, '\n')
}

/** 选择器恰好是 `selector` 的每条规则体（含媒体查询里的同名规则）。 */
function ruleBodies(styles: string, selector: string): string[] {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return [...styles.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{([^}]*)\\}`, 'gu'))].map(
    (match) => match[1] ?? ''
  )
}

const BrowserStageStyles =
  'src/renderer/src/styles/features/browser/BrowserWorkspaceStage.module.css'

void describe('shared stylesheet cascade decisions', () => {
  void test('leaves the browser chrome button metrics to the button primitives', () => {
    const stage = readSource(BrowserStageStyles)
    const picker = readSource(
      'src/renderer/src/styles/features/browser/browserComposerButton.module.css'
    )

    // 这些按钮一直显示的是共享原语的尺寸、圆角、边框、默认配色与过渡；类里不再写一套从未生效的。
    const primitiveOwned =
      /(?<![\w-])(?:width|height|border|border-left|border-radius|background|transition|box-shadow):|(?<![\w-])(?:border-0|bg-transparent|text-muted-foreground|outline-none|transition-colors)(?![\w-])/u
    for (const selector of [
      '.navButton',
      '.chromeActionButton',
      '.zoomButton',
      '.addressSwitchButton',
      '.addressExternalButton',
      '.browserErrorReloadButton',
    ]) {
      const bodies = ruleBodies(stage, selector)
      assert.ok(bodies.length, `${selector} rule exists`)
      for (const body of bodies) assert.doesNotMatch(body, primitiveOwned, selector)
    }
    // 聚焦环与禁用透明度随原语，按钮类不再各写一份。
    assert.doesNotMatch(stage, /:focus-visible \{[^}]*box-shadow/u)
    assert.doesNotMatch(stage, /:disabled \{[^}]*opacity/u)
    assert.deepEqual(ruleBodies(picker, '.browserElementPickerButton'), [])
    assert.doesNotMatch(picker, /:disabled \{/u)
  })
})
