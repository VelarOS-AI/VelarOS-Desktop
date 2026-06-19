/**
 * @test-meta
 * title: HTML Artifact 流式协议状态
 * summary: 渲染层 · 协议标签被消费为独立 HTML Artifact block，普通 Markdown 保持原路径。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { HtmlArtifactBlock, TextBlock } from '@velaros/core/types'

import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyHtmlArtifactProtocolDeltaToSession,
  createHtmlArtifactProtocolStreamState,
  finalizeHtmlArtifactProtocolSession,
} from '../../../renderer/src/hooks/chat/state/stream/chatHtmlArtifactProtocolState'

function getLastBlocks(session: ReturnType<typeof createSession>) {
  return session.messages.last?.blocks ?? []
}

function getTextBlocks(session: ReturnType<typeof createSession>): TextBlock[] {
  return getLastBlocks(session).filter((block): block is TextBlock => block.type === 'text')
}

function getHtmlArtifactBlocks(
  session: ReturnType<typeof createSession>
): HtmlArtifactBlock[] {
  return getLastBlocks(session).filter(
    (block): block is HtmlArtifactBlock => block.type === 'html-artifact'
  )
}

test('artifact protocol creates a scoped html block without leaking tags into markdown', () => {
  const stream = createHtmlArtifactProtocolStreamState({ enabled: true })
  const session = createSession('session-html-artifact-protocol', 1)
  const nextSession = applyHtmlArtifactProtocolDeltaToSession(
    session,
    stream,
    '先看这个效果。<artifact id="hero-card" title="Hero Card"><patch type="replace"><section class="hero">Hello</section></patch></artifact>完成。'
  )

  const blocks = getLastBlocks(nextSession)
  const textBlocks = getTextBlocks(nextSession)
  const artifactBlocks = getHtmlArtifactBlocks(nextSession)

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['text', 'html-artifact', 'text']
  )
  assert.deepEqual(
    textBlocks.map((block) => block.text),
    ['先看这个效果。', '完成。']
  )
  assert.equal(artifactBlocks.length, 1)
  assert.equal(artifactBlocks[0]?.artifactId, 'hero-card')
  assert.equal(artifactBlocks[0]?.title, 'Hero Card')
  assert.equal(artifactBlocks[0]?.html, '<section class="hero">Hello</section>')
  assert.equal(artifactBlocks[0]?.isStreaming, false)
})

test('artifact action updates the same block across streaming chunks', () => {
  const stream = createHtmlArtifactProtocolStreamState({ enabled: true })
  const session = createSession('session-html-artifact-streaming', 1)
  const firstSession = applyHtmlArtifactProtocolDeltaToSession(
    session,
    stream,
    '<artifact id="status-panel" title="Status Panel"><patch type="replace"><div>Loading'
  )
  const firstArtifact = getHtmlArtifactBlocks(firstSession)[0]

  assert.equal(firstArtifact?.html, '')
  assert.equal(firstArtifact?.isStreaming, true)

  const secondSession = applyHtmlArtifactProtocolDeltaToSession(
    firstSession,
    stream,
    ' done</div></patch></artifact>'
  )
  const secondArtifact = getHtmlArtifactBlocks(secondSession)[0]

  assert.equal(secondArtifact?.html, '<div>Loading done</div>')
  assert.equal(secondArtifact?.updateCount, 1)
  assert.equal(secondArtifact?.isStreaming, false)
})

test('artifact protocol reuses a stable artifact id for later updates', () => {
  const stream = createHtmlArtifactProtocolStreamState({ enabled: true })
  const session = createSession('session-html-artifact-stable-id', 1)
  const firstSession = applyHtmlArtifactProtocolDeltaToSession(
    session,
    stream,
    '<artifact id="preview" title="Preview"><patch type="replace"><div>One</div></patch></artifact>中间说明。'
  )
  const secondSession = applyHtmlArtifactProtocolDeltaToSession(
    firstSession,
    stream,
    '<artifact id="preview" title="Preview"><patch type="replace"><div>Two</div></patch></artifact>'
  )
  const artifactBlocks = getHtmlArtifactBlocks(secondSession)

  assert.equal(artifactBlocks.length, 1)
  assert.equal(artifactBlocks[0]?.html, '<div>Two</div>')
  assert.deepEqual(
    getLastBlocks(secondSession).map((block) => block.type),
    ['html-artifact', 'text']
  )
})

test('artifact append actions preserve existing html when explicitly requested', () => {
  const stream = createHtmlArtifactProtocolStreamState({ enabled: true })
  const session = createSession('session-html-artifact-append', 1)
  const firstSession = applyHtmlArtifactProtocolDeltaToSession(
    session,
    stream,
    '<artifact id="list" title="List"><patch type="replace"><ul><li>One</li></ul></patch></artifact>'
  )
  const secondSession = applyHtmlArtifactProtocolDeltaToSession(
    firstSession,
    stream,
    '<artifact id="list" title="List"><patch type="append"><li>Two</li></patch></artifact>'
  )
  const artifact = getHtmlArtifactBlocks(secondSession)[0]

  assert.equal(artifact?.html, '<ul><li>One</li></ul><li>Two</li>')
})

test('artifact target and style patches are stored for iframe replay', () => {
  const stream = createHtmlArtifactProtocolStreamState({ enabled: true })
  const session = createSession('session-html-artifact-patches', 1)
  const protocolText =
    '<artifact id="page" title="Page"><patch type="replace"><main id="app"><section id="hero"></section></main></patch><patch type="append" target="#hero"><h1>Hello</h1></patch><patch type="style" id="base">#hero{color:red}</patch></artifact>'
  const nextSession = applyHtmlArtifactProtocolDeltaToSession(
    session,
    stream,
    protocolText
  )
  const artifact = getHtmlArtifactBlocks(nextSession)[0]

  assert.equal(artifact?.html, '<main id="app"><section id="hero"></section></main>')
  assert.equal(artifact?.protocolText, protocolText)
  assert.equal(artifact?.patchRevision, 2)
  assert.deepEqual(artifact?.patches, [
    { type: 'append', target: '#hero', html: '<h1>Hello</h1>' },
    { type: 'style', styleId: 'base', css: '#hero{color:red}' },
  ])
})

test('artifact protocol diagnostics are stored on the block for repair handoff', () => {
  const stream = createHtmlArtifactProtocolStreamState({ enabled: true })
  const session = createSession('session-html-artifact-diagnostic', 1)
  const nextSession = applyHtmlArtifactProtocolDeltaToSession(
    session,
    stream,
    '<artifact id="page" title="Page"><patch type="script" id="boot" encoding="base64">@@@</patch></artifact>'
  )
  const artifact = getHtmlArtifactBlocks(nextSession)[0]
  const diagnostic = artifact?.protocolDiagnostics?.[0]

  assert.ok(diagnostic)
  assert.equal(diagnostic.phase, 'protocol')
  assert.equal(diagnostic.code, 'invalid-base64')
  assert.equal(diagnostic.patchType, 'script')
  assert.equal(diagnostic.patchId, 'boot')
  assert.match(diagnostic.message, /base64/u)
})

test('ordinary markdown with incomplete tag-like text remains visible after finalize', () => {
  const stream = createHtmlArtifactProtocolStreamState({ enabled: true })
  const session = createSession('session-html-artifact-ordinary-markdown', 1)
  const firstSession = applyHtmlArtifactProtocolDeltaToSession(session, stream, '比较 a < b，然后 ')
  const pendingSession = applyHtmlArtifactProtocolDeltaToSession(firstSession, stream, '<arti')
  const secondSession = finalizeHtmlArtifactProtocolSession(pendingSession, stream)
  const textBlocks = getTextBlocks(secondSession)

  assert.equal(textBlocks.length, 1)
  assert.equal(textBlocks[0]?.text, '比较 a < b，然后 <arti')
})

test('artifact protocol remains plain markdown when the stream feature is disabled', () => {
  const stream = createHtmlArtifactProtocolStreamState()
  const session = createSession('session-html-artifact-disabled', 1)
  const nextSession = applyHtmlArtifactProtocolDeltaToSession(
    session,
    stream,
    '<artifact id="card" title="Card"><patch type="replace"><div>Hidden</div></patch></artifact>'
  )
  const blocks = getLastBlocks(finalizeHtmlArtifactProtocolSession(nextSession, stream))

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['text']
  )
  assert.equal(
    (blocks[0] as TextBlock | undefined)?.text,
    '<artifact id="card" title="Card"><patch type="replace"><div>Hidden</div></patch></artifact>'
  )
})
