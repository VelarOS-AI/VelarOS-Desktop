/**
 * @test-meta
 * title: HTML Artifact repair contract
 * summary: packages · Repair prompt builder packages protocol text and runtime errors for one-shot artifact cleanup.
 * area: packages
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildHtmlArtifactRepairRequest } from '@velaros/html-artifacts'

test('repair request asks for one corrected artifact without ReAct work', () => {
  const repair = buildHtmlArtifactRepairRequest({
    artifact: { id: 'page', title: 'Page' },
    protocolText:
      '<artifact id="page" title="Page"><patch type="replace"><main><button id="run">Run</button></main></patch><patch type="script" id="boot">document.querySelector("#missing").textContent="x"</patch></artifact>',
    errors: [
      {
        message: "Cannot set properties of null (setting 'textContent')",
        phase: 'script',
        patchType: 'script',
        patchId: 'boot',
      },
    ],
  })

  assert.equal(repair.artifactId, 'page')
  assert.match(repair.prompt, /只输出一个修复后的 <artifact/u)
  assert.match(repair.prompt, /不要调用工具/u)
  assert.match(repair.prompt, /<artifact version="1" id="page"/u)
  assert.match(repair.prompt, /encoding="base64"/u)
  assert.match(repair.prompt, /Cannot set properties of null/u)
  assert.match(repair.prompt, /<patch type="script" id="boot">/u)
  assert.match(repair.prompt, /document\.querySelector\("#missing"\)/u)
  assert.doesNotMatch(repair.prompt, /undefined/u)
})

test('repair request truncates large protocol text and error lists deterministically', () => {
  const repair = buildHtmlArtifactRepairRequest({
    artifact: { id: 'large', title: 'Large' },
    protocolText: `<artifact>${  'x'.repeat(200)}`,
    maxProtocolTextLength: 40,
    maxErrorCount: 1,
    maxErrorMessageLength: 40,
    maxErrorMetadataLength: 12,
    errors: [
      { message: `first failure ${'m'.repeat(120)}`, phase: 'patch', patchId: 'patch-id-that-is-too-long' },
      { message: 'second failure', phase: 'render' },
    ],
  })

  assert.match(repair.prompt, /first failure/u)
  assert.doesNotMatch(repair.prompt, /m{80}/u)
  assert.doesNotMatch(repair.prompt, /patch-id-that-is-too-long/u)
  assert.doesNotMatch(repair.prompt, /second failure/u)
  assert.match(repair.prompt, /已截断/u)
})
