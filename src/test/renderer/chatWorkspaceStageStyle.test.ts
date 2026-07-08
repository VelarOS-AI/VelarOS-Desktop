import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const chatWorkspaceStageStylesPath = resolve(
  import.meta.dir,
  '../../renderer/src/styles/features/chat/ChatWorkspaceStageChrome.module.css'
)
const chatWorkspaceStageSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/chat/surfaces/ChatWorkspaceStageChrome.tsx'
)

function readCssRuleBlock(selector: string): string {
  const source = readFileSync(chatWorkspaceStageStylesPath, 'utf8')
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

describe('chat workspace stage style', () => {
  test('uses a wider default chat rail width with a matching CSS fallback', () => {
    const source = readFileSync(chatWorkspaceStageSourcePath, 'utf8')
    const chatRailRule = readCssRuleBlock('.chatRail')
    const resizeHandleRule = readCssRuleBlock('.workspaceStageResizeHandle')
    const widerFallback = 'clamp(24rem, 40vw, 35rem)'

    expect(source).toContain('const DefaultWorkspaceStageChatRailWidth = 560')
    expect(chatRailRule).toContain(`var(--chat-workspace-rail-width, ${widerFallback})`)
    expect(resizeHandleRule).toContain(`var(--chat-workspace-rail-width, ${widerFallback})`)
  })
})
