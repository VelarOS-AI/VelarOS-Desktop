import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const messageBubbleStylesPath = resolve(
  import.meta.dir,
  '../../renderer/src/styles/components/chat/conversation/bubbles/MessageBubble.module.css'
)

function readCssRuleBlock(selector: string): string {
  const source = readFileSync(messageBubbleStylesPath, 'utf8')
  const ruleStart = source.indexOf(`${selector} {`)
  expect(ruleStart).toBeGreaterThanOrEqual(0)

  const bodyStart = source.indexOf('{', ruleStart)
  expect(bodyStart).toBeGreaterThanOrEqual(0)

  let depth = 0
  for (let index = bodyStart; index < source.length; index += 1) {
    const char = source[index]
    if (char === '{') depth += 1
    if (char === '}') depth -= 1
    if (depth === 0) return source.slice(bodyStart + 1, index)
  }

  throw new Error(`Unclosed CSS rule for ${selector}`)
}

describe('chat inline running notice style', () => {
  test('keeps running notice text shimmer visible while streaming', () => {
    const rule = readCssRuleBlock('.inlineNoticeRunning .inlineNoticeText')
    const keyframes = readCssRuleBlock('@keyframes inline-running-text-shine')

    expect(rule).toContain('linear-gradient(')
    expect(rule).toContain('background-clip: text')
    expect(rule).toContain('-webkit-text-fill-color: transparent')
    expect(rule).toContain('animation: inline-running-text-shine 4.2s ease-in-out infinite')
    expect(keyframes).toContain('background-position: -120% 0')
  })
})

describe('chat assistant markdown style', () => {
  test('uses a compact assistant reply type scale that fits the workspace chrome', () => {
    const rule = readCssRuleBlock('.markdownContent')

    expect(rule).toContain('text-[14px]')
    expect(rule).toContain('leading-[1.62]')
    expect(rule).not.toContain('line-height: 2rem')
  })
})
