/**
 * @test-meta
 * title: HTML Artifact package protocol
 * summary: packages · Pure stream parser emits markdown and artifact events without renderer state.
 * area: packages
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyHtmlArtifactProtocolChunk,
  createHtmlArtifactProtocolStreamState,
  finalizeHtmlArtifactProtocol,
  HTML_ARTIFACT_PROTOCOL_VERSION,
  type HtmlArtifactProtocolEvent,
} from '@velaros/html-artifacts'

function requireEventType<T extends HtmlArtifactProtocolEvent['type']>(
  event: HtmlArtifactProtocolEvent | undefined,
  type: T
): Extract<HtmlArtifactProtocolEvent, { type: T }> {
  assert.equal(event?.type, type)
  return event as Extract<HtmlArtifactProtocolEvent, { type: T }>
}

test('pure protocol emits markdown, artifact updates, and close events', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(
    state,
    'intro <artifact id="card" title="Card" height="220"><patch type="replace"><section>Hi</section></patch></artifact> done'
  )

  assert.deepEqual(
    events.map((event) => event.type),
    ['markdown', 'artifact-open', 'artifact-update', 'artifact-close', 'markdown']
  )
  assert.deepEqual(events[0], { type: 'markdown', text: 'intro ' })
  const openEvent = requireEventType(events[1], 'artifact-open')
  const updateEvent = requireEventType(events[2], 'artifact-update')

  assert.equal(openEvent.artifact.id, 'card')
  assert.equal(openEvent.artifact.title, 'Card')
  assert.equal(openEvent.artifact.initialHeight, 220)
  assert.equal(updateEvent.html, '<section>Hi</section>')
  assert.equal(updateEvent.isStreaming, true)
  assert.deepEqual(events.at(-1), { type: 'markdown', text: ' done' })
})

test('pure protocol carries raw protocol text for artifact repair requests', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const protocolText =
    '<artifact id="repair" title="Repair"><patch type="replace"><main><button>Run</button></main></patch><patch type="script" id="boot">throw new Error("boom")</patch></artifact>'
  const events = applyHtmlArtifactProtocolChunk(state, protocolText)
  const openEvent = requireEventType(events[0], 'artifact-open')
  const updateEvent = requireEventType(
    events.find((event) => event.type === 'artifact-update'),
    'artifact-update'
  )
  const scriptPatchEvent = requireEventType(
    events.find((event) => event.type === 'artifact-patch'),
    'artifact-patch'
  )
  const closeEvent = requireEventType(events.at(-1), 'artifact-close')

  assert.equal(openEvent.protocolText, '<artifact id="repair" title="Repair">')
  assert.match(updateEvent.protocolText, /<patch type="replace">/u)
  assert.match(scriptPatchEvent.protocolText, /throw new Error\("boom"\)/u)
  assert.equal(closeEvent.protocolText, protocolText)
  assert.equal(state.artifactsById.repair?.protocolText, protocolText)
})

test('pure protocol accepts explicit v1 artifact version and preserves it on events', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact version="1" id="versioned" title="Versioned"><patch type="replace"><section>v1</section></patch></artifact>'
  )
  const openEvent = requireEventType(events[0], 'artifact-open')
  const updateEvent = requireEventType(
    events.find((event) => event.type === 'artifact-update'),
    'artifact-update'
  )

  assert.equal(HTML_ARTIFACT_PROTOCOL_VERSION, '1')
  assert.equal(openEvent.artifact.protocolVersion, HTML_ARTIFACT_PROTOCOL_VERSION)
  assert.equal(updateEvent.artifact.protocolVersion, HTML_ARTIFACT_PROTOCOL_VERSION)
  assert.equal(state.artifactsById.versioned?.protocolVersion, HTML_ARTIFACT_PROTOCOL_VERSION)
})

test('pure protocol keeps unsupported artifact versions on the markdown path', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const protocolText =
    '<artifact version="2" id="future" title="Future"><patch type="replace"><section>v2</section></patch></artifact>'
  const events = applyHtmlArtifactProtocolChunk(state, protocolText)

  assert.ok(events.every((event) => event.type === 'markdown'))
  assert.equal(events.map((event) => (event.type === 'markdown' ? event.text : '')).join(''), protocolText)
  assert.equal(state.artifactsById.future, undefined)
})

test('pure protocol parses protocol tag attributes that contain greater-than characters', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(
    state,
    `<artifact id="compare" title="A > B"><patch type="append" target='[data-label="A > B"]'><span>Hi</span></patch></artifact>`
  )
  const openEvent = requireEventType(events[0], 'artifact-open')
  const patchEvent = requireEventType(events[1], 'artifact-patch')

  assert.equal(openEvent.artifact.title, 'A > B')
  assert.deepEqual(patchEvent.patch, {
    type: 'append',
    target: '[data-label="A > B"]',
    html: '<span>Hi</span>',
  })
})

test('pure protocol updates root html only at closed tag boundaries', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })

  const firstEvents = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="preview" title="Preview"><patch type="replace"><div>One'
  )
  const secondEvents = applyHtmlArtifactProtocolChunk(
    state,
    '</div></patch></artifact><artifact id="preview" title="Preview"><patch type="append"><span>Two</span></patch></artifact>'
  )

  assert.deepEqual(
    firstEvents.map((event) => event.type),
    ['artifact-open']
  )

  const secondReplaceUpdate = requireEventType(secondEvents[0], 'artifact-update')
  const secondAppendUpdate = requireEventType(secondEvents.at(-2), 'artifact-update')

  assert.equal(secondReplaceUpdate.html, '<div>One</div>')
  assert.equal(secondAppendUpdate.html, '<div>One</div><span>Two</span>')
  assert.equal(state.artifactsById.preview?.html, '<div>One</div><span>Two</span>')
})

test('pure protocol falls back to markdown when disabled or finalized with partial tags', () => {
  const disabled = createHtmlArtifactProtocolStreamState()
  assert.deepEqual(applyHtmlArtifactProtocolChunk(disabled, '<artifact id="x">'), [
    { type: 'markdown', text: '<artifact id="x">' },
  ])

  const enabled = createHtmlArtifactProtocolStreamState({ enabled: true })
  const pending = applyHtmlArtifactProtocolChunk(enabled, 'a < b <arti')
  assert.deepEqual(pending, [{ type: 'markdown', text: 'a < b ' }])
  assert.deepEqual(finalizeHtmlArtifactProtocol(enabled), [{ type: 'markdown', text: '<arti' }])
})

test('pure protocol does not treat patch tags as protocol while in markdown mode', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(state, '普通说明 <patch type="replace"> 不是协议')

  assert.deepEqual(events, [
    { type: 'markdown', text: '普通说明 <patch type="replace"> 不是协议' },
  ])
  assert.equal(state.buffer, '')
})

test('pure protocol streams markdown patch-looking prefixes without waiting for finalize', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(state, '普通说明 <patch')

  assert.deepEqual(events, [{ type: 'markdown', text: '普通说明 <patch' }])
  assert.equal(state.buffer, '')
})

test('pure protocol requires a stable artifact id before consuming markdown', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const streamed = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact title="Untitled"><patch type="replace"><div>Hidden</div></patch></artifact>'
  )
  const finalized = finalizeHtmlArtifactProtocol(state)
  const events = [...streamed, ...finalized]

  assert.ok(events.every((event) => event.type === 'markdown'))
  assert.equal(
    events.map((event) => (event.type === 'markdown' ? event.text : '')).join(''),
    '<artifact title="Untitled"><patch type="replace"><div>Hidden</div></patch></artifact>'
  )
})

test('pure protocol emits target and style patches only when each patch closes', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const openEvents = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="page" title="Page"><patch type="replace"><main id="app"><section id="hero"></section></main></patch><patch type="append" target="#hero"><h1>Hel'
  )

  assert.deepEqual(
    openEvents.map((event) => event.type),
    ['artifact-open', 'artifact-update', 'artifact-update']
  )

  const patchEvents = applyHtmlArtifactProtocolChunk(
    state,
    'lo</h1></patch><patch type="style" id="base">#hero{color:red}</patch></artifact>'
  )
  const appendPatch = requireEventType(patchEvents[0], 'artifact-patch')
  const stylePatch = requireEventType(patchEvents[1], 'artifact-patch')

  assert.deepEqual(appendPatch.patch, {
    type: 'append',
    target: '#hero',
    html: '<h1>Hello</h1>',
  })
  assert.deepEqual(stylePatch.patch, {
    type: 'style',
    styleId: 'base',
    css: '#hero{color:red}',
  })
  assert.equal(patchEvents.at(-1)?.type, 'artifact-close')
})

test('pure protocol waits for complete css rules when braces appear inside strings', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const openEvents = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="page" title="Page"><patch type="style" id="base">.hero::after{content:"}";color:red'
  )

  assert.deepEqual(openEvents.map((event) => event.type), ['artifact-open'])

  const closeEvents = applyHtmlArtifactProtocolChunk(state, '}</patch></artifact>')
  const stylePatch = requireEventType(closeEvents[0], 'artifact-patch')

  assert.deepEqual(stylePatch.patch, {
    type: 'style',
    styleId: 'base',
    css: '.hero::after{content:"}";color:red}',
  })
  assert.equal(closeEvents.at(-1)?.type, 'artifact-close')
})

test('pure protocol emits target append patches every time an html element closes', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const openEvents = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="page" title="Page"><patch type="replace"><main id="app"><section id="hero"></section></main></patch><patch type="append" target="#hero"><h1>Hello</h1><p>Load'
  )
  const firstPatch = requireEventType(openEvents.at(-1), 'artifact-patch')

  assert.deepEqual(firstPatch.patch, {
    type: 'append',
    target: '#hero',
    html: '<h1>Hello</h1>',
  })

  const closeEvents = applyHtmlArtifactProtocolChunk(state, 'ing</p></patch></artifact>')
  const secondPatch = requireEventType(closeEvents[0], 'artifact-patch')

  assert.deepEqual(secondPatch.patch, {
    type: 'append',
    target: '#hero',
    html: '<p>Loading</p>',
  })
  assert.equal(closeEvents.at(-1)?.type, 'artifact-close')
})

test('pure protocol treats html void tags as safe streaming boundaries', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="page" title="Page"><patch type="replace"><main id="app"><section id="gallery"></section></main></patch><patch type="append" target="#gallery"><img src="hero.png" alt="1 > 0"><input type="text" value="Ready">'
  )

  const imagePatch = requireEventType(events.at(-2), 'artifact-patch')
  const inputPatch = requireEventType(events.at(-1), 'artifact-patch')

  assert.deepEqual(imagePatch.patch, {
    type: 'append',
    target: '#gallery',
    html: '<img src="hero.png" alt="1 > 0">',
  })
  assert.deepEqual(inputPatch.patch, {
    type: 'append',
    target: '#gallery',
    html: '<input type="text" value="Ready">',
  })
})

test('pure protocol emits script patches only when the script patch closes', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const openEvents = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="page" title="Page"><patch type="replace"><main id="app"></main></patch><patch type="script" id="boot">window.'
  )

  assert.deepEqual(
    openEvents.map((event) => event.type),
    ['artifact-open', 'artifact-update']
  )

  const closeEvents = applyHtmlArtifactProtocolChunk(
    state,
    "artifactReady=true;document.getElementById('app').dataset.ready='yes';</patch></artifact>"
  )
  const scriptPatch = requireEventType(closeEvents[0], 'artifact-patch')

  assert.deepEqual(scriptPatch.patch, {
    type: 'script',
    scriptId: 'boot',
    code: "window.artifactReady=true;document.getElementById('app').dataset.ready='yes';",
  })
  assert.equal(closeEvents.at(-1)?.type, 'artifact-close')
})

test('pure protocol decodes base64 script patches so protocol tokens can appear in code', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const encodedScript = btoa("window.token='</patch>';window.ready=true;")
  const events = applyHtmlArtifactProtocolChunk(
    state,
    `<artifact id="page" title="Page"><patch type="script" id="boot" encoding="base64">${encodedScript}</patch></artifact>`
  )
  const scriptPatch = requireEventType(events[1], 'artifact-patch')

  assert.deepEqual(scriptPatch.patch, {
    type: 'script',
    scriptId: 'boot',
    code: "window.token='</patch>';window.ready=true;",
  })
  assert.equal(events.at(-1)?.type, 'artifact-close')
})

test('pure protocol emits a diagnostic when base64 patch payload cannot be decoded', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="page" title="Page"><patch type="script" id="boot" encoding="base64">@@@</patch></artifact>'
  )
  const diagnostic = requireEventType(
    events.find((event) => event.type === 'artifact-diagnostic'),
    'artifact-diagnostic'
  )

  assert.equal(diagnostic.artifact.id, 'page')
  assert.equal(diagnostic.diagnostic.code, 'invalid-base64')
  assert.equal(diagnostic.diagnostic.phase, 'protocol')
  assert.equal(diagnostic.diagnostic.patchType, 'script')
  assert.equal(diagnostic.diagnostic.patchId, 'boot')
  assert.match(diagnostic.diagnostic.message, /base64/u)
  assert.match(diagnostic.protocolText, /encoding="base64"/u)
  assert.equal(events.at(-1)?.type, 'artifact-close')
})

test('pure protocol decodes base64 html and style patches', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const encodedHtml = btoa(unescape(encodeURIComponent('<section data-token="</patch>">你好</section>')))
  const encodedCss = btoa(unescape(encodeURIComponent('.hero::after{content:"</patch> 你好"}')))
  const events = applyHtmlArtifactProtocolChunk(
    state,
    `<artifact id="page" title="Page"><patch type="replace" encoding="base64">${encodedHtml}</patch><patch type="style" id="base" encoding="base64">${encodedCss}</patch></artifact>`
  )
  const htmlUpdate = requireEventType(events[1], 'artifact-update')
  const stylePatch = requireEventType(events[2], 'artifact-patch')

  assert.equal(htmlUpdate.html, '<section data-token="</patch>">你好</section>')
  assert.deepEqual(stylePatch.patch, {
    type: 'style',
    styleId: 'base',
    css: '.hero::after{content:"</patch> 你好"}',
  })
  assert.equal(events.at(-1)?.type, 'artifact-close')
})

test('pure protocol closes the current patch when artifact closes before patch tag', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const events = applyHtmlArtifactProtocolChunk(
    state,
    '<artifact id="recover" title="Recover"><patch type="replace"><section>Recovered</section></artifact> done'
  )

  assert.deepEqual(
    events.map((event) => event.type),
    ['artifact-open', 'artifact-update', 'artifact-close', 'markdown']
  )
  const updateEvent = requireEventType(events[1], 'artifact-update')

  assert.equal(updateEvent.html, '<section>Recovered</section>')
  assert.equal(updateEvent.isStreaming, true)
  assert.deepEqual(events.at(-1), { type: 'markdown', text: ' done' })
})

test('pure protocol bounds retained buffer, protocol text, html, and action payload', () => {
  const pending = createHtmlArtifactProtocolStreamState({
    enabled: true,
    limits: {
      maxActionPayloadLength: 30,
      maxArtifactHtmlLength: 24,
      maxArtifactProtocolTextLength: 48,
      maxBufferLength: 8,
    },
  })

  applyHtmlArtifactProtocolChunk(pending, '<artifact')
  applyHtmlArtifactProtocolChunk(pending, ' id="pending" title="Pending"')
  assert.ok(pending.buffer.length <= 8)

  const bounded = createHtmlArtifactProtocolStreamState({
    enabled: true,
    limits: {
      maxActionPayloadLength: 30,
      maxArtifactHtmlLength: 24,
      maxArtifactProtocolTextLength: 48,
      maxBufferLength: 64,
    },
  })
  const largeHtml = `<main>${'x'.repeat(120)}</main>`
  const events = applyHtmlArtifactProtocolChunk(
    bounded,
    `<artifact id="large" title="Large"><patch type="replace">${largeHtml}</patch></artifact>`
  )
  const updateEvent = requireEventType(
    events.find((event) => event.type === 'artifact-update'),
    'artifact-update'
  )
  const closeEvent = requireEventType(events.at(-1), 'artifact-close')

  assert.ok(updateEvent.html.length <= 24)
  assert.ok(closeEvent.protocolText.length <= 48)
  assert.ok((bounded.artifactsById.large?.html ?? '').length <= 24)
  assert.ok((bounded.artifactsById.large?.protocolText ?? '').length <= 48)
})

test('pure protocol bounds patch metadata before renderer handoff', () => {
  const state = createHtmlArtifactProtocolStreamState({ enabled: true })
  const longTarget = `#${'target'.repeat(120)}`
  const longId = `script-${'id'.repeat(120)}`
  const events = applyHtmlArtifactProtocolChunk(
    state,
    `<artifact id="meta" title="Meta"><patch type="append" target="${longTarget}"><span>Hi</span></patch><patch type="style" id="   ">body{color:red}</patch><patch type="script" id="${longId}">window.ok=true</patch></artifact>`
  )

  const appendPatch = requireEventType(
    events.find(
      (event) =>
        event.type === 'artifact-patch' &&
        event.patch.type === 'append'
    ),
    'artifact-patch'
  )
  const stylePatch = requireEventType(
    events.find(
      (event) =>
        event.type === 'artifact-patch' &&
        event.patch.type === 'style'
    ),
    'artifact-patch'
  )
  const scriptPatch = requireEventType(
    events.find(
      (event) =>
        event.type === 'artifact-patch' &&
        event.patch.type === 'script'
    ),
    'artifact-patch'
  )

  assert.equal(appendPatch.patch.type, 'append')
  if (appendPatch.patch.type === 'append') {
    assert.ok((appendPatch.patch.target ?? '').length <= 160)
  }
  assert.equal(stylePatch.patch.type, 'style')
  if (stylePatch.patch.type === 'style') {
    assert.equal(stylePatch.patch.styleId, 'default')
  }
  assert.equal(scriptPatch.patch.type, 'script')
  if (scriptPatch.patch.type === 'script') {
    assert.ok(scriptPatch.patch.scriptId.length <= 160)
  }
})
