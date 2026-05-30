import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const AppTaskServerPath = resolve(RootDir, 'src/main/selfIteration/AppTaskServer.ts')
const AppTaskServerRequestPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerRequest.ts'
)
const AppTaskServerRoutesPath = resolve(RootDir, 'src/main/selfIteration/AppTaskServerRoutes.ts')
const AppTaskServerTaskRequestPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerTaskRequest.ts'
)
const AppTaskServerAiManagerRequestPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerAiManagerRequest.ts'
)
const AppTaskServerRuntimeDeliveryPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerRuntimeDelivery.ts'
)
const AppTaskServerAiManagerControlPlanePath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerAiManagerControlPlane.ts'
)
const AppTaskServerSupervisorControlsPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerSupervisorControls.ts'
)
const AppTaskServerSupervisorControlRequestPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerSupervisorControlRequest.ts'
)
const AppTaskServerSupervisorRuntimeControlPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerSupervisorRuntimeControl.ts'
)
const AppTaskServerSupervisorLedgerControlPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerSupervisorLedgerControl.ts'
)
const AppTaskServerSupervisorRuntimeGatewayPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerSupervisorRuntimeGateway.ts'
)
const AppTaskServerTaskLifecyclePath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerTaskLifecycle.ts'
)
const AppTaskServerHttpRouterPath = resolve(
  RootDir,
  'src/main/selfIteration/AppTaskServerHttpRouter.ts'
)

test('SelfIterationAppTaskServer delegates HTTP and JSON request helpers to AppTaskServerRequest', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerRequestPath),
    true,
    'AppTaskServerRequest.ts should exist'
  )
  const requestSource = readFileSync(AppTaskServerRequestPath, 'utf-8')

  assert.match(requestSource, /function readJsonBody/)
  assert.match(requestSource, /function requireStringValue/)
  assert.match(source, /from '\.\/AppTaskServerRequest'/)
  assert.equal(
    source.includes('function readJsonBody'),
    false,
    'AppTaskServer should not inline JSON body parsing'
  )
  assert.equal(
    source.includes('function requireStringValue'),
    false,
    'AppTaskServer should not inline primitive field validation'
  )
  assert.equal(
    source.includes('function methodNotAllowed'),
    false,
    'AppTaskServer should not inline HTTP helper responses'
  )
})

test('SelfIterationAppTaskServer delegates task route matching to AppTaskServerRoutes', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')
  const routerSource = readFileSync(AppTaskServerHttpRouterPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerRoutesPath),
    true,
    'AppTaskServerRoutes.ts should exist'
  )
  const routesSource = readFileSync(AppTaskServerRoutesPath, 'utf-8')

  assert.match(routesSource, /function matchTaskId/)
  assert.match(routesSource, /SupervisorProfileControlRoutes/)
  assert.match(routerSource, /from '\.\/AppTaskServerRoutes'/)
  assert.equal(
    source.includes("from './AppTaskServerRoutes'"),
    false,
    'AppTaskServer should not own route matching dependencies'
  )
  assert.equal(
    source.includes('function matchTaskId'),
    false,
    'AppTaskServer should not inline task route matching'
  )
  assert.equal(
    source.includes('SupervisorProfileControlRoutes:'),
    false,
    'AppTaskServer should not inline profile control route metadata'
  )
})

test('SelfIterationAppTaskServer delegates task request normalization to AppTaskServerTaskRequest', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerTaskRequestPath),
    true,
    'AppTaskServerTaskRequest.ts should exist'
  )
  const taskRequestSource = readFileSync(AppTaskServerTaskRequestPath, 'utf-8')

  assert.match(taskRequestSource, /function normalizeExecutionRequest/)
  assert.match(taskRequestSource, /function requireSelfIterationTaskRequest/)
  assert.match(source, /from '\.\/AppTaskServerTaskRequest'/)
  assert.equal(
    source.includes('function normalizeExecutionRequest'),
    false,
    'AppTaskServer should not inline task execution request normalization'
  )
  assert.equal(
    source.includes('function requireSelfIterationTaskRequest'),
    false,
    'AppTaskServer should not inline task request field normalization'
  )
  assert.equal(
    source.includes('function buildGatewayDevSessionTitle'),
    false,
    'AppTaskServer should not inline gateway dev-session title formatting'
  )
})

test('SelfIterationAppTaskServer delegates AI manager compatibility request parsing to AppTaskServerAiManagerRequest', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerAiManagerRequestPath),
    true,
    'AppTaskServerAiManagerRequest.ts should exist'
  )
  const aiManagerRequestSource = readFileSync(AppTaskServerAiManagerRequestPath, 'utf-8')
  const controlPlaneSource = readFileSync(AppTaskServerAiManagerControlPlanePath, 'utf-8')
  const runtimeGatewaySource = existsSync(AppTaskServerSupervisorRuntimeGatewayPath)
    ? readFileSync(AppTaskServerSupervisorRuntimeGatewayPath, 'utf-8')
    : ''

  assert.match(aiManagerRequestSource, /function normalizeAiManagerAction/)
  assert.match(aiManagerRequestSource, /function normalizeAiManagerDirective/)
  assert.match(aiManagerRequestSource, /function resolveAiManagerAction/)
  assert.match(`${controlPlaneSource}\n${runtimeGatewaySource}`, /from '\.\/AppTaskServerAiManagerRequest'/)
  assert.equal(
    source.includes('private normalizeAiManagerAction'),
    false,
    'AppTaskServer should not inline AI manager action normalization'
  )
  assert.equal(
    source.includes('private normalizeAiManagerDirective'),
    false,
    'AppTaskServer should not inline AI manager directive normalization'
  )
  assert.equal(
    source.includes('AiManagerActorKinds'),
    false,
    'AppTaskServer should not own AI manager actor compatibility enums'
  )
})

test('SelfIterationAppTaskServer delegates runtime delivery to AppTaskServerRuntimeDelivery', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerRuntimeDeliveryPath),
    true,
    'AppTaskServerRuntimeDelivery.ts should exist'
  )
  const runtimeDeliverySource = readFileSync(AppTaskServerRuntimeDeliveryPath, 'utf-8')

  assert.match(runtimeDeliverySource, /class AppTaskServerRuntimeDelivery/)
  assert.match(runtimeDeliverySource, /tryProvideRuntimeInput/)
  assert.match(runtimeDeliverySource, /tryResolveRuntimeConfirmation/)
  assert.match(source, /private readonly runtimeDelivery: AppTaskServerRuntimeDelivery/)
  assert.match(source, /runtimeDelivery: this\.runtimeDelivery/)
  assert.equal(
    source.includes('private tryProvideRuntimeInput'),
    false,
    'AppTaskServer should not inline supervisor input runtime delivery'
  )
  assert.equal(
    source.includes('private tryResolveRuntimeConfirmation'),
    false,
    'AppTaskServer should not inline supervisor approval runtime delivery'
  )
  assert.equal(
    source.includes('private readTaskStatusIfAvailable'),
    false,
    'AppTaskServer should not inline optional task status lookup'
  )
})

test('SelfIterationAppTaskServer delegates legacy AI manager control plane to AppTaskServerAiManagerControlPlane', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')
  const routerSource = readFileSync(AppTaskServerHttpRouterPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerAiManagerControlPlanePath),
    true,
    'AppTaskServerAiManagerControlPlane.ts should exist'
  )
  const controlPlaneSource = readFileSync(AppTaskServerAiManagerControlPlanePath, 'utf-8')

  assert.match(controlPlaneSource, /class AppTaskServerAiManagerControlPlane/)
  assert.match(controlPlaneSource, /executeDirective/)
  assert.match(controlPlaneSource, /executeAction/)
  assert.match(source, /private readonly aiManagerControlPlane: AppTaskServerAiManagerControlPlane/)
  assert.match(source, /aiManagerControlPlane: this\.aiManagerControlPlane/)
  assert.match(routerSource, /this\.options\.aiManagerControlPlane\.getManifest\(/)
  assert.match(routerSource, /this\.options\.aiManagerControlPlane\.executeAction\(/)
  assert.match(routerSource, /this\.options\.aiManagerControlPlane\.executeDirective\(/)
  assert.equal(
    source.includes('private getAiManagerManifest'),
    false,
    'AppTaskServer should not inline AI manager manifest compatibility'
  )
  assert.equal(
    source.includes('private executeAiManagerDirective'),
    false,
    'AppTaskServer should not inline AI manager directive execution'
  )
  assert.equal(
    source.includes('private executeAiManagerAction'),
    false,
    'AppTaskServer should not inline AI manager action execution'
  )
  assert.equal(
    source.includes('private executeSelfIterationAiManagerAction'),
    false,
    'AppTaskServer should not inline legacy action dispatch'
  )
})

test('SelfIterationAppTaskServer delegates supervisor control writes to AppTaskServerSupervisorControls', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerSupervisorControlsPath),
    true,
    'AppTaskServerSupervisorControls.ts should exist'
  )
  const controlsSource = readFileSync(AppTaskServerSupervisorControlsPath, 'utf-8')

  assert.match(controlsSource, /class AppTaskServerSupervisorControls/)
  assert.match(controlsSource, /appendMessage/)
  assert.match(controlsSource, /appendApproval/)
  assert.match(controlsSource, /appendTurn/)
  assert.match(controlsSource, /appendEvaluation/)
  assert.match(controlsSource, /appendProfileControl/)
  assert.match(controlsSource, /appendQualityRun/)
  assert.match(source, /private readonly supervisorControls: AppTaskServerSupervisorControls/)
  assert.match(source, /this\.supervisorControls\.appendMessage\(/)
  assert.match(source, /this\.supervisorControls\.appendApproval\(/)
  assert.equal(
    source.includes('private appendSupervisorMessage'),
    false,
    'AppTaskServer should not inline supervisor message control writes'
  )
  assert.equal(
    source.includes('private appendSupervisorApproval'),
    false,
    'AppTaskServer should not inline supervisor approval control writes'
  )
  assert.equal(
    source.includes('private appendSupervisorTurn'),
    false,
    'AppTaskServer should not inline supervisor turn control writes'
  )
  assert.equal(
    source.includes('private appendSupervisorEvaluation'),
    false,
    'AppTaskServer should not inline supervisor evaluation control writes'
  )
  assert.equal(
    source.includes('private appendSupervisorProfileControl'),
    false,
    'AppTaskServer should not inline supervisor profile control writes'
  )
  assert.equal(
    source.includes('private appendSupervisorQualityRun'),
    false,
    'AppTaskServer should not inline supervisor quality control writes'
  )
})

test('AppTaskServerSupervisorControls delegates common supervisor control request parsing', () => {
  const controlsSource = readFileSync(AppTaskServerSupervisorControlsPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerSupervisorControlRequestPath),
    true,
    'AppTaskServerSupervisorControlRequest.ts should exist'
  )
  const requestSource = readFileSync(AppTaskServerSupervisorControlRequestPath, 'utf-8')

  assert.match(requestSource, /function resolveSupervisorControlWorkspaceRoot/)
  assert.match(requestSource, /function resolveSupervisorControlRequestedBy/)
  assert.match(requestSource, /function resolveSupervisorLedgerRunContext/)
  assert.match(requestSource, /function resolveSupervisorRuntimeControlContext/)
  assert.match(controlsSource, /from '\.\/AppTaskServerSupervisorControlRequest'/)
  assert.equal(
    controlsSource.includes("requireQueryString(url, 'workspaceRoot')"),
    false,
    'AppTaskServerSupervisorControls should not inline workspaceRoot fallback parsing'
  )
  assert.equal(
    controlsSource.includes("?? 'external-ai'"),
    false,
    'AppTaskServerSupervisorControls should not inline requestedBy fallback parsing'
  )
  assert.equal(
    controlsSource.includes('readTaskStatusIfAvailable'),
    false,
    'AppTaskServerSupervisorControls should not inline optional runtime task status lookup'
  )
})

test('AppTaskServerSupervisorControls delegates runtime delivery control result mapping', () => {
  const controlsSource = readFileSync(AppTaskServerSupervisorControlsPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerSupervisorRuntimeControlPath),
    true,
    'AppTaskServerSupervisorRuntimeControl.ts should exist'
  )
  const runtimeControlSource = readFileSync(AppTaskServerSupervisorRuntimeControlPath, 'utf-8')

  assert.match(runtimeControlSource, /function recordSupervisorMessageControl/)
  assert.match(runtimeControlSource, /function recordSupervisorApprovalControl/)
  assert.match(runtimeControlSource, /function resolveSupervisorRuntimeControlDelivery/)
  assert.match(runtimeControlSource, /function buildSupervisorRuntimeControlPayload/)
  assert.match(runtimeControlSource, /function buildSupervisorMessageControlNextActions/)
  assert.match(runtimeControlSource, /function buildSupervisorApprovalControlTitle/)
  assert.match(runtimeControlSource, /function buildSupervisorApprovalControlNextActions/)
  assert.match(controlsSource, /from '\.\/AppTaskServerSupervisorRuntimeControl'/)
  assert.equal(
    controlsSource.includes("runtimeDelivery.execution\n      ? 'runtime-applied'"),
    false,
    'AppTaskServerSupervisorControls should not inline runtime delivery status mapping'
  )
  assert.equal(
    controlsSource.includes('summarizeRuntimeExecution('),
    false,
    'AppTaskServerSupervisorControls should not inline runtime execution summaries'
  )
  assert.equal(
    controlsSource.includes('Supervisor message delivered to runtime'),
    false,
    'AppTaskServerSupervisorControls should not inline supervisor message runtime event copy'
  )
  assert.equal(
    controlsSource.includes('Supervisor approval applied to runtime'),
    false,
    'AppTaskServerSupervisorControls should not inline supervisor approval runtime event copy'
  )
})

test('AppTaskServerSupervisorControls delegates ledger-only supervisor control recording', () => {
  const controlsSource = readFileSync(AppTaskServerSupervisorControlsPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerSupervisorLedgerControlPath),
    true,
    'AppTaskServerSupervisorLedgerControl.ts should exist'
  )
  const ledgerControlSource = readFileSync(AppTaskServerSupervisorLedgerControlPath, 'utf-8')

  assert.match(ledgerControlSource, /function recordSupervisorTurnControl/)
  assert.match(ledgerControlSource, /function recordSupervisorEvaluationControl/)
  assert.match(ledgerControlSource, /function recordSupervisorProfileControl/)
  assert.match(ledgerControlSource, /function recordSupervisorQualityControl/)
  assert.match(ledgerControlSource, /profileControlRuntimeSkippedReason/)
  assert.match(controlsSource, /from '\.\/AppTaskServerSupervisorLedgerControl'/)
  assert.equal(
    controlsSource.includes('Supervisor turn recorded'),
    false,
    'AppTaskServerSupervisorControls should not inline supervisor turn ledger event copy'
  )
  assert.equal(
    controlsSource.includes('Supervisor evaluation recorded'),
    false,
    'AppTaskServerSupervisorControls should not inline supervisor evaluation ledger event copy'
  )
  assert.equal(
    controlsSource.includes('Supervisor quality run recorded'),
    false,
    'AppTaskServerSupervisorControls should not inline supervisor quality ledger event copy'
  )
  assert.equal(
    controlsSource.includes('Use the Supervisor Lane'),
    false,
    'AppTaskServerSupervisorControls should not inline ledger-only next action copy'
  )
})

test('SelfIterationAppTaskServer delegates supervisor runtime requests to AppTaskServerSupervisorRuntimeGateway', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')
  const routerSource = readFileSync(AppTaskServerHttpRouterPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerSupervisorRuntimeGatewayPath),
    true,
    'AppTaskServerSupervisorRuntimeGateway.ts should exist'
  )
  const runtimeSource = readFileSync(AppTaskServerSupervisorRuntimeGatewayPath, 'utf-8')

  assert.match(runtimeSource, /class AppTaskServerSupervisorRuntimeGateway/)
  assert.match(runtimeSource, /readEventStream/)
  assert.match(runtimeSource, /probeTool/)
  assert.match(runtimeSource, /inspectRuntimeContext/)
  assert.match(runtimeSource, /takeoverTurn/)
  assert.match(
    source,
    /private readonly supervisorRuntime: AppTaskServerSupervisorRuntimeGateway/
  )
  assert.match(source, /supervisorRuntime: this\.supervisorRuntime/)
  assert.match(routerSource, /this\.options\.supervisorRuntime\.readEventStream\(/)
  assert.match(routerSource, /this\.options\.supervisorRuntime\.probeTool\(/)
  assert.match(routerSource, /this\.options\.supervisorRuntime\.inspectRuntimeContext\(/)
  assert.match(routerSource, /this\.options\.supervisorRuntime\.takeoverTurn\(/)
  assert.equal(
    source.includes('private readSupervisorEventStream'),
    false,
    'AppTaskServer should not inline supervisor event-stream request building'
  )
  assert.equal(
    source.includes('private async probeTool'),
    false,
    'AppTaskServer should not inline supervisor tool probe request building'
  )
  assert.equal(
    source.includes('private async inspectRuntimeContext'),
    false,
    'AppTaskServer should not inline runtime context inspection request building'
  )
  assert.equal(
    source.includes('private async takeoverTurn'),
    false,
    'AppTaskServer should not inline takeover-turn request building'
  )
})

test('SelfIterationAppTaskServer delegates task lifecycle endpoints to AppTaskServerTaskLifecycle', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')
  const routerSource = readFileSync(AppTaskServerHttpRouterPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerTaskLifecyclePath),
    true,
    'AppTaskServerTaskLifecycle.ts should exist'
  )
  const lifecycleSource = readFileSync(AppTaskServerTaskLifecyclePath, 'utf-8')

  assert.match(lifecycleSource, /class AppTaskServerTaskLifecycle/)
  assert.match(lifecycleSource, /readLatestStatus/)
  assert.match(lifecycleSource, /planTask/)
  assert.match(lifecycleSource, /prepareTask/)
  assert.match(lifecycleSource, /executeTask/)
  assert.match(lifecycleSource, /readTaskStatus/)
  assert.match(lifecycleSource, /readRunEventTail/)
  assert.match(lifecycleSource, /abortRun/)
  assert.match(source, /private readonly taskLifecycle: AppTaskServerTaskLifecycle/)
  assert.match(source, /taskLifecycle: this\.taskLifecycle/)
  assert.match(routerSource, /this\.options\.taskLifecycle\.planTask\(/)
  assert.match(routerSource, /this\.options\.taskLifecycle\.executeTask\(/)
  assert.match(routerSource, /this\.options\.taskLifecycle\.readRunEventTail\(/)
  assert.equal(
    source.includes('this.service.buildTaskGatewayPlan'),
    false,
    'AppTaskServer should not inline task planning'
  )
  assert.equal(
    source.includes('this.service.prepareTaskRun'),
    false,
    'AppTaskServer should not inline task preparation'
  )
  assert.equal(
    source.includes('this.service.executeTaskRun'),
    false,
    'AppTaskServer should not inline task execution'
  )
  assert.equal(
    source.includes('writeAppExecutionResult'),
    false,
    'AppTaskServer should not inline task execution persistence'
  )
  assert.equal(
    source.includes('normalizeRunEventTailRequest'),
    false,
    'AppTaskServer should not inline run event tail request normalization'
  )
})

test('SelfIterationAppTaskServer delegates HTTP route dispatch to AppTaskServerHttpRouter', () => {
  const source = readFileSync(AppTaskServerPath, 'utf-8')

  assert.equal(
    existsSync(AppTaskServerHttpRouterPath),
    true,
    'AppTaskServerHttpRouter.ts should exist'
  )
  const routerSource = readFileSync(AppTaskServerHttpRouterPath, 'utf-8')

  assert.match(routerSource, /class AppTaskServerHttpRouter/)
  assert.match(routerSource, /handleRequest/)
  assert.match(routerSource, /velaros\.selfIterationAppTaskGateway/)
  assert.match(source, /private readonly router: AppTaskServerHttpRouter/)
  assert.match(source, /this\.router\.handleRequest\(request, response\)/)
  assert.equal(
    source.includes('private async handleRequest'),
    false,
    'AppTaskServer should not inline HTTP route dispatch'
  )
  assert.equal(
    source.includes("url.pathname === '/health'"),
    false,
    'AppTaskServer should not inline health route dispatch'
  )
  assert.equal(
    source.includes('matchTaskAppendMessage'),
    false,
    'AppTaskServer should not own task route dispatch matching'
  )
})
