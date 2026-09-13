import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repositoryRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

function readSource(path: string): string {
  return readFileSync(join(repositoryRoot, path), 'utf8')
}

/** 选择器恰好是 `selector` 的每条规则体（含媒体查询里的同名规则）。 */
function ruleBodies(styles: string, selector: string): string[] {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return [...styles.matchAll(new RegExp(`(?:^|\\n)\\s*${escaped} \\{([^}]*)\\}`, 'gu'))].map(
    (match) => match[1] ?? ''
  )
}

const BrowserStageStyles =
  'src/mods/browser/renderer/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'
const SharedConversation = 'node_modules/@velaros-ai/ui/dist/conversation'

void describe('shared stylesheet cascade decisions', () => {
  void test('pins the conversation rhythm Desktop has always shown', () => {
    const index = readSource('src/renderer/src/index.css')
    const pins = readSource('src/renderer/src/styles/entry/conversation-pins.css')
    const bubble = readSource(`${SharedConversation}/blocks/MessageBubble.module.css`)
    const pane = readSource(`${SharedConversation}/shell/ChatConversationPane.module.css`)

    assert.match(index, /\n@import '\.\/styles\/entry\/conversation-pins\.css';/u)
    assert.match(
      pins,
      /\n\.velar-paragraph\[class\*='_textContent'\] \{\n\s*line-height: var\(--ui-line-default\);\n\}/u
    )
    assert.match(
      pins,
      /\n\.velar-stack-gap-lg\[class\*='_messageListInner'\] \{\n\s*gap: var\(--ui-space-4\);\n\}/u
    )
    // 共享包这几条规则还在，Desktop 的钉住才有意义；共享包改了取值就该回来重新定夺。
    assert.match(
      bubble,
      /\n\.textContent \{[^}]*line-height: calc\(var\(--spacing, 0\.25rem\) \* 6\);/u
    )
    assert.match(pane, /\n\.messageListInner \{[^}]*gap: calc\(var\(--spacing, 0\.25rem\) \* 5\);/u)
    assert.match(
      pane,
      /\n\.messageListInnerSide \{[^}]*gap: calc\(var\(--spacing, 0\.25rem\) \* 3\);/u
    )
  })

  void test('drops the specificity hacks that only existed to beat the old order', () => {
    const summary = readSource(
      'src/renderer/src/components/chat/conversation/files/MessageFileChangeSummary.module.css'
    )

    assert.doesNotMatch(summary, /\.([A-Za-z]\w*)\.\1\b/u)
    assert.match(summary, /\n\.toggleAllButton,\n\.reviewButton \{/u)
    assert.match(summary, /\n\.added \{\n\s*color: var\(--status-green\);/u)
    assert.match(summary, /\n\.removed \{\n\s*color: var\(--status-red\);/u)
  })

  void test('leaves the browser chrome button metrics to the button primitives', () => {
    const stage = readSource(BrowserStageStyles)
    const picker = readSource(
      'src/mods/browser/renderer/styles/components/chat/browser/browserComposerButton.module.css'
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
