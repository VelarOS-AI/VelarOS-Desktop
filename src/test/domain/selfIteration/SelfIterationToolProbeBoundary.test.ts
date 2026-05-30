import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ToolProbePath = resolve(RootDir, 'src/main/selfIteration/ToolProbe.ts')
const ToolProbeTakeoverProtocolPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbeTakeoverProtocol.ts'
)
const ToolProbeRiskPolicyPath = resolve(RootDir, 'src/main/selfIteration/ToolProbeRiskPolicy.ts')
const ToolProbePresentationPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbePresentation.ts'
)
const ToolProbeRuntimeRequestPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbeRuntimeRequest.ts'
)
const ToolProbeRuntimeCatalogPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbeRuntimeCatalog.ts'
)
const ToolProbeExecutionApiPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbeExecutionApi.ts'
)
const ToolProbeEventRecorderPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbeEventRecorder.ts'
)
const ToolProbePromptFeaturesPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbePromptFeatures.ts'
)
const ToolProbeContextBundlePath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbeContextBundle.ts'
)
const ToolProbeSyntheticTurnContextPath = resolve(
  RootDir,
  'src/main/selfIteration/ToolProbeSyntheticTurnContext.ts'
)

test('SelfIterationToolProbeService delegates takeover protocol helpers to ToolProbeTakeoverProtocol', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(
    existsSync(ToolProbeTakeoverProtocolPath),
    true,
    'ToolProbeTakeoverProtocol.ts should exist'
  )
  const protocolSource = readFileSync(ToolProbeTakeoverProtocolPath, 'utf-8')

  assert.match(protocolSource, /function normalizeTakeoverIntent/)
  assert.match(protocolSource, /function buildTakeoverActionRoutes/)
  assert.match(protocolSource, /function buildTakeoverProtocol/)
  assert.match(protocolSource, /function nextActionsForTakeover/)
  assert.match(protocolSource, /TakeoverActionRouteSpecs/)
  assert.match(source, /from '\.\/ToolProbeTakeoverProtocol'/)
  assert.equal(
    source.includes('function normalizeTakeoverIntent'),
    false,
    'ToolProbe should not inline takeover intent normalization'
  )
  assert.equal(
    source.includes('function buildTakeoverActionRoutes'),
    false,
    'ToolProbe should not inline takeover action route generation'
  )
  assert.equal(
    source.includes('function buildTakeoverProtocol'),
    false,
    'ToolProbe should not inline takeover protocol copy'
  )
})

test('SelfIterationToolProbeService delegates high-risk preflight policy to ToolProbeRiskPolicy', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(existsSync(ToolProbeRiskPolicyPath), true, 'ToolProbeRiskPolicy.ts should exist')
  const policySource = readFileSync(ToolProbeRiskPolicyPath, 'utf-8')

  assert.match(policySource, /interface ToolProbeRiskAssessment/)
  assert.match(policySource, /function shouldAllowHighRiskToolProbe/)
  assert.match(policySource, /function assessToolProbeRisk/)
  assert.match(policySource, /function resolveToolProbePreflightError/)
  assert.match(policySource, /function isBlockedToolProbeError/)
  assert.match(policySource, /DangerousShellPattern/)
  assert.match(source, /from '\.\/ToolProbeRiskPolicy'/)
  assert.equal(
    source.includes('const HighRiskPermissions'),
    false,
    'ToolProbe should not inline high-risk permission policy'
  )
  assert.equal(
    source.includes('function isDangerousShellProbe'),
    false,
    'ToolProbe should not inline dangerous shell detection'
  )
  assert.equal(
    source.includes('private resolvePreflightError'),
    false,
    'ToolProbe should not inline tool probe preflight error policy'
  )
})

test('SelfIterationToolProbeService delegates probe previews and next actions to ToolProbePresentation', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(existsSync(ToolProbePresentationPath), true, 'ToolProbePresentation.ts should exist')
  const presentationSource = readFileSync(ToolProbePresentationPath, 'utf-8')

  assert.match(presentationSource, /function previewOutput/)
  assert.match(presentationSource, /function previewText/)
  assert.match(presentationSource, /function buildToolProbeNextActions/)
  assert.match(presentationSource, /OutputPreviewMaxChars/)
  assert.match(presentationSource, /SystemPromptPreviewMaxChars/)
  assert.match(source, /from '\.\/ToolProbePresentation'/)
  assert.equal(
    source.includes('function previewOutput'),
    false,
    'ToolProbe should not inline probe output preview formatting'
  )
  assert.equal(
    source.includes('function previewText'),
    false,
    'ToolProbe should not inline runtime text preview formatting'
  )
  assert.equal(
    source.includes('function buildToolProbeNextActions'),
    false,
    'ToolProbe should not inline probe next action copy'
  )
})

test('SelfIterationToolProbeService delegates runtime request normalization to ToolProbeRuntimeRequest', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(
    existsSync(ToolProbeRuntimeRequestPath),
    true,
    'ToolProbeRuntimeRequest.ts should exist'
  )
  const runtimeRequestSource = readFileSync(ToolProbeRuntimeRequestPath, 'utf-8')

  assert.match(runtimeRequestSource, /function normalizeProbeArgs/)
  assert.match(runtimeRequestSource, /function normalizeOrchestratorPhase/)
  assert.match(runtimeRequestSource, /function shouldUseOrchestrator/)
  assert.match(runtimeRequestSource, /function normalizeRuntimeMessages/)
  assert.match(runtimeRequestSource, /function resolvePermissionApprovalMode/)
  assert.match(source, /from '\.\/ToolProbeRuntimeRequest'/)
  assert.equal(
    source.includes('function normalizeProbeArgs'),
    false,
    'ToolProbe should not inline probe args normalization'
  )
  assert.equal(
    source.includes('function normalizeRuntimeMessages'),
    false,
    'ToolProbe should not inline runtime message normalization'
  )
  assert.equal(
    source.includes('function resolvePermissionApprovalMode'),
    false,
    'ToolProbe should not inline permission approval mode resolution'
  )
})

test('SelfIterationToolProbeService delegates runtime tool catalog building to ToolProbeRuntimeCatalog', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(
    existsSync(ToolProbeRuntimeCatalogPath),
    true,
    'ToolProbeRuntimeCatalog.ts should exist'
  )
  const catalogSource = readFileSync(ToolProbeRuntimeCatalogPath, 'utf-8')

  assert.match(catalogSource, /function buildRuntimeToolCatalog/)
  assert.match(catalogSource, /function toJsonSchema/)
  assert.match(catalogSource, /z\.toJSONSchema/)
  assert.match(source, /from '\.\/ToolProbeRuntimeCatalog'/)
  assert.equal(
    source.includes('private buildRuntimeToolCatalog'),
    false,
    'ToolProbe should not inline runtime tool catalog construction'
  )
  assert.equal(
    source.includes('private toJsonSchema'),
    false,
    'ToolProbe should not inline tool schema serialization'
  )
})

test('SelfIterationToolProbeService delegates probe execution API stubs to ToolProbeExecutionApi', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')
  const contextBundleSource = existsSync(ToolProbeContextBundlePath)
    ? readFileSync(ToolProbeContextBundlePath, 'utf-8')
    : ''
  const integrationSource = `${source}\n${contextBundleSource}`

  assert.equal(existsSync(ToolProbeExecutionApiPath), true, 'ToolProbeExecutionApi.ts should exist')
  const executionApiSource = readFileSync(ToolProbeExecutionApiPath, 'utf-8')

  assert.match(executionApiSource, /function buildProbeExecutionApi/)
  assert.match(executionApiSource, /Tool probe blocked confirmation/)
  assert.match(executionApiSource, /Tool probe 不允许委派子任务/)
  assert.match(integrationSource, /from '\.\/ToolProbeExecutionApi'/)
  assert.equal(
    source.includes('private buildProbeExecutionApi'),
    false,
    'ToolProbe should not inline probe execution API construction'
  )
  assert.equal(
    source.includes('Tool probe blocked confirmation'),
    false,
    'ToolProbe should not inline probe confirmation policy'
  )
})

test('SelfIterationToolProbeService delegates ledger event recording to ToolProbeEventRecorder', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(
    existsSync(ToolProbeEventRecorderPath),
    true,
    'ToolProbeEventRecorder.ts should exist'
  )
  const recorderSource = readFileSync(ToolProbeEventRecorderPath, 'utf-8')

  assert.match(recorderSource, /class ToolProbeEventRecorder/)
  assert.match(recorderSource, /recordProbeEvent/)
  assert.match(recorderSource, /recordRuntimeContextEvent/)
  assert.match(recorderSource, /recordTakeoverTurnEvent/)
  assert.match(source, /private readonly eventRecorder: ToolProbeEventRecorder/)
  assert.match(source, /from '\.\/ToolProbeEventRecorder'/)
  assert.equal(
    source.includes('private recordProbeEvent'),
    false,
    'ToolProbe should not inline probe event recording'
  )
  assert.equal(
    source.includes('private recordRuntimeContextEvent'),
    false,
    'ToolProbe should not inline runtime context event recording'
  )
  assert.equal(
    source.includes('private recordTakeoverTurnEvent'),
    false,
    'ToolProbe should not inline takeover event recording'
  )
})

test('SelfIterationToolProbeService delegates prompt feature resolution to ToolProbePromptFeatures', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(
    existsSync(ToolProbePromptFeaturesPath),
    true,
    'ToolProbePromptFeatures.ts should exist'
  )
  const promptFeaturesSource = readFileSync(ToolProbePromptFeaturesPath, 'utf-8')

  assert.match(promptFeaturesSource, /function resolveToolProbePromptFeatures/)
  assert.match(promptFeaturesSource, /resolvePluginPromptFeaturesForProfile/)
  assert.match(promptFeaturesSource, /normalizePromptFeatures/)
  assert.match(source, /from '\.\/ToolProbePromptFeatures'/)
  assert.equal(
    source.includes('private resolvePromptFeatures'),
    false,
    'ToolProbe should not inline prompt feature resolution'
  )
})

test('SelfIterationToolProbeService delegates runtime tool context bundle construction to ToolProbeContextBundle', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(
    existsSync(ToolProbeContextBundlePath),
    true,
    'ToolProbeContextBundle.ts should exist'
  )
  const contextBundleSource = readFileSync(ToolProbeContextBundlePath, 'utf-8')

  assert.match(contextBundleSource, /interface ToolProbeContextBundleDependencies/)
  assert.match(contextBundleSource, /function buildToolProbeContextBundle/)
  assert.match(contextBundleSource, /new CodingSessionTracker/)
  assert.match(contextBundleSource, /createOrchestratorRuntimeState/)
  assert.match(contextBundleSource, /resolveSoloLoopTools/)
  assert.match(source, /from '\.\/ToolProbeContextBundle'/)
  assert.equal(
    source.includes('private buildToolContextBundle'),
    false,
    'ToolProbe should not inline runtime tool context bundle construction'
  )
  assert.equal(
    source.includes('new CodingSessionTracker'),
    false,
    'ToolProbe should not construct coding sessions inline'
  )
  assert.equal(
    source.includes('createOrchestratorRuntimeState'),
    false,
    'ToolProbe should not construct orchestrator probe state inline'
  )
})

test('SelfIterationToolProbeService delegates synthetic turn context construction to ToolProbeSyntheticTurnContext', () => {
  const source = readFileSync(ToolProbePath, 'utf-8')

  assert.equal(
    existsSync(ToolProbeSyntheticTurnContextPath),
    true,
    'ToolProbeSyntheticTurnContext.ts should exist'
  )
  const syntheticSource = readFileSync(ToolProbeSyntheticTurnContextPath, 'utf-8')

  assert.match(syntheticSource, /interface ToolProbeSyntheticTurnContextDependencies/)
  assert.match(syntheticSource, /function buildToolProbeSyntheticTurnContext/)
  assert.match(syntheticSource, /collectSignals/)
  assert.match(syntheticSource, /resolveRoleRuntime/)
  assert.match(syntheticSource, /buildSoloModeSystemPrompt/)
  assert.match(syntheticSource, /buildTurnContextPayload/)
  assert.match(source, /from '\.\/ToolProbeSyntheticTurnContext'/)
  assert.equal(
    source.includes('private async buildSyntheticTurnContext'),
    false,
    'ToolProbe should not inline synthetic turn context construction'
  )
  assert.equal(
    source.includes('buildSoloModeSystemPrompt'),
    false,
    'ToolProbe should not build synthetic system prompts inline'
  )
  assert.equal(
    source.includes('resolveRoleRuntime'),
    false,
    'ToolProbe should not resolve synthetic runtime models inline'
  )
})
