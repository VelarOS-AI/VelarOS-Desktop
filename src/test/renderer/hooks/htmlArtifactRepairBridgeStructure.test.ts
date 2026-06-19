/**
 * @test-meta
 * title: HTML Artifact repair bridge wiring
 * summary: renderer · Chat composer surface installs an idle-only repair bridge for widget runtime errors.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const RepairBridgePath = resolve(
  'src/renderer/src/hooks/chat/bridges/useHtmlArtifactRepairBridge.ts'
)
const ComposerQueueSubmissionPath = resolve(
  'src/renderer/src/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftQueueSubmission.ts'
)

test('composer surface wires the HTML artifact repair bridge as an idle side channel', () => {
  assert.equal(existsSync(RepairBridgePath), true)

  const bridgeSource = readFileSync(RepairBridgePath, 'utf8')
  const composerSource = readFileSync(ComposerQueueSubmissionPath, 'utf8')

  assert.match(composerSource, /useHtmlArtifactRepairBridge/u)
  assert.match(bridgeSource, /velaros:widget-error/u)
  assert.match(bridgeSource, /resolveNextHtmlArtifactRepair/u)
  assert.match(bridgeSource, /inFlightRepairArtifactIdsRef/u)
  assert.match(bridgeSource, /repairDispatchRevision/u)
  assert.match(bridgeSource, /inFlightRepairArtifactIdsRef\.current\.size/u)
  assert.match(bridgeSource, /inFlightArtifactIds:\s*\[\.\.\.inFlightRepairArtifactIdsRef\.current\]/u)
  assert.match(bridgeSource, /setRepairDispatchRevision/u)
  assert.match(
    bridgeSource,
    /inFlightRepairArtifactIdsRef\.current\.add\(artifactId\)[\s\S]*?setSchedulerState\(\(current\)\s*=>\s*commitHtmlArtifactRepairDispatch\(current,\s*resolved\)\)[\s\S]*?void submitRepairRequest/u
  )
  assert.match(bridgeSource, /\.catch\(/u)
  assert.doesNotMatch(bridgeSource, /\.then\(\(sent\)/u)
  assert.match(bridgeSource, /buildComposerMessage/u)
  assert.match(bridgeSource, /promptFeatures:\s*\['html-artifact'\]/u)
  assert.match(bridgeSource, /orchestratorMode:\s*'off'/u)
  assert.match(bridgeSource, /isGuidance:\s*true/u)
})
