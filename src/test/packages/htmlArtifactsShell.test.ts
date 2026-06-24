/**
 * @test-meta
 * title: 网页产物外壳
 * summary: 包 · 网页产物：验证共享内嵌文档构建器支持实时渲染消息和组件桥接选项。
 * area: packages
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildHtmlArtifactDocument,
  buildHtmlArtifactShellDocument,
  inferHtmlArtifactContentKind,
} from '@velaros/html-artifacts'

test('document builder injects content, css, bridge, and resize reporting', () => {
  const html = buildHtmlArtifactDocument('<main>hello</main>', {
    designCss: '.x{color:red}',
    bridgeMessages: {
      resize: 'resize:test',
      sendPrompt: 'prompt:test',
      openLink: 'link:test',
    },
  })

  assert.match(html, /^<!doctype html>/u)
  assert.match(html, /<main>hello<\/main>/u)
  assert.match(html, /\.x\{color:red\}/u)
  assert.match(html, /prompt:test/u)
  assert.match(html, /link:test/u)
  assert.match(html, /resize:test/u)
  assert.match(html, /measureContentSize/u)
  assert.match(html, /naturalWidth/u)
  assert.match(html, /naturalHeight/u)
  assert.match(html, /rendered:true/u)
  assert.match(html, /__htmlArtifactReportRuntimeError/u)
  assert.match(html, /unhandledrejection/u)
})

test('shell builder exposes a stable root and live DOM patch renderer', () => {
  const shell = buildHtmlArtifactShellDocument({
    rootId: 'artifact-root',
    contentKind: 'svg',
    bridgeMessages: {
      render: 'render:test',
      patch: 'patch:test',
      resize: 'resize:test',
    },
  })

  assert.match(shell, /id="artifact-root"/u)
  assert.match(shell, /render:test/u)
  assert.match(shell, /resize:test/u)
  assert.match(shell, /measureContentSize/u)
  assert.match(shell, /hasRendered/u)
  assert.match(shell, /naturalWidth/u)
  assert.match(shell, /naturalHeight/u)
  assert.match(shell, /rendered:true/u)
  assert.match(shell, /patch:test/u)
  assert.match(shell, /patchChildren/u)
  assert.match(shell, /applyPatch/u)
  assert.match(shell, /data-artifact-style/u)
  assert.match(shell, /applyScriptPatch/u)
  assert.match(shell, /data-artifact-script/u)
  assert.match(shell, /patchType/u)
  assert.match(shell, /patchId/u)
  assert.match(shell, /onerror/u)
  assert.match(shell, /unhandledrejection/u)
  assert.match(shell, /__htmlArtifactReportRuntimeError/u)
  assert.match(shell, /installLateDomReadyShim/u)
  assert.match(shell, /DOMContentLoaded/u)
  assert.match(shell, /velaros:artifact-ready/u)
  assert.match(shell, /event\.source!==window\.parent/u)
  assert.doesNotMatch(shell, /\[object Object\]/u)
})

test('shell runtime does not activate external script src attributes from html snippets', () => {
  const shell = buildHtmlArtifactShellDocument()

  assert.match(shell, /activateScripts/u)
  assert.match(shell, /data-blocked-src/u)
  assert.match(shell, /attrName==='src'/u)
  assert.match(shell, /next\.text=script\.text\|\|script\.textContent\|\|''/u)
})

test('resize measurement excludes viewport-coupled document heights', () => {
  const shell = buildHtmlArtifactShellDocument()
  const document = buildHtmlArtifactDocument('<main style="height:100vh">hello</main>')

  for (const html of [shell, document]) {
    assert.match(html, /measureContentSize/u)
    assert.doesNotMatch(html, /body\.scrollHeight/u)
    assert.doesNotMatch(html, /doc\.scrollHeight/u)
    assert.doesNotMatch(html, /body\.offsetHeight/u)
    assert.doesNotMatch(html, /doc\.offsetHeight/u)
  }
})

test('document builder can replay initial patches for downloaded artifacts', () => {
  const html = buildHtmlArtifactDocument('<main id="app"><section id="hero"></section></main>', {
    initialPatches: [
      { type: 'append', target: '#hero', html: '<h1>Hello</h1>' },
      { type: 'style', styleId: 'base', css: '#hero{color:red}' },
      { type: 'script', scriptId: 'boot', code: "window.artifactReady='<ok>'" },
    ],
  })

  assert.match(html, /initialPatches/u)
  assert.match(html, /\\u003ch1\\u003eHello\\u003c\/h1\\u003e/u)
  assert.match(html, /#hero\{color:red\}/u)
  assert.match(html, /data-artifact-script/u)
  assert.match(html, /artifactReady='\\u003cok\\u003e'/u)
})

test('content kind inference detects svg roots', () => {
  assert.equal(inferHtmlArtifactContentKind('  <svg viewBox="0 0 10 10"></svg>'), 'svg')
  assert.equal(inferHtmlArtifactContentKind('<div></div>'), 'html')
})
