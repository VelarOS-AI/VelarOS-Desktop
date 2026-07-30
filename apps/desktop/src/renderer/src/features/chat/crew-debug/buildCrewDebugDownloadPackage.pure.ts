// 域：crew 调试诊断包（用户点「下载」导出的 JSON）。
//
// **刻意复用 `buildCrewDebugPaneState` 而不是另裁一份**：导出内容必须与用户当时看到的面板**逐字段一致**，
// 否则「按截图报的 bug」和「按诊断包分析的结论」会对不上。同时也就自动继承了那边的脱敏门。
// 只有 runs 另做一次瘦身（丢掉 `artifactRefs` 这类只在界面上有用的引用），所以有 `CrewDebugDownloadRunSummary`。
// `schemaVersion` 是给未来解析器的：改字段含义要升它，加字段不用。
import {
  buildCrewDebugPaneState,
  type CrewDebugEnvelopeDetail,
  type CrewDebugEventBuckets,
  type CrewDebugInstanceDetail,
  type CrewDebugRunDetailHandoff,
} from './buildCrewDebugPaneState.pure'
import type { CrewDebugAgentRunRecord, CrewDebugScope, CrewDebugSnapshot } from './crewDebugTypes'

const CrewDebugDownloadSchemaVersion = 1

interface CrewDebugDownloadRunSummary {
  runId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  runKind: CrewDebugAgentRunRecord['runKind']
  spaceKind: CrewDebugAgentRunRecord['spaceKind']
  workspaceRoot: CrewDebugAgentRunRecord['workspaceRoot']
  title: string
  runStatus: CrewDebugAgentRunRecord['runStatus']
  lastEnvelopeStatus: CrewDebugAgentRunRecord['lastEnvelopeStatus']
  createdAt: number
  updatedAt: number
}

interface CrewDebugDownloadPackage {
  schemaVersion: typeof CrewDebugDownloadSchemaVersion
  kind: 'velaros-crew-debug-export'
  parentCrewSessionId: string
  scope: CrewDebugScope
  summary: ReturnType<typeof buildCrewDebugPaneState>['summary']
  instances: ReturnType<typeof buildCrewDebugPaneState>['instances']
  runs: CrewDebugDownloadRunSummary[]
  envelopes: ReturnType<typeof buildCrewDebugPaneState>['envelopes']
  leases: ReturnType<typeof buildCrewDebugPaneState>['leases']
  waitForGraph: ReturnType<typeof buildCrewDebugPaneState>['topologyEdges']
  selectedInstanceDetail: Nullable<CrewDebugInstanceDetail>
  selectedRunDetail: Nullable<CrewDebugRunDetailHandoff>
  selectedEnvelopeDetail: Nullable<CrewDebugEnvelopeDetail>
  events: ReturnType<typeof buildCrewDebugPaneState>['events']
  eventBuckets: CrewDebugEventBuckets
}

function summarizeRunForCrewDownload(run: CrewDebugAgentRunRecord): CrewDebugDownloadRunSummary {
  return {
    runId: run.runId,
    parentCrewSessionId: run.parentCrewSessionId,
    instanceId: run.instanceId,
    laneSourceSessionId: run.laneSourceSessionId,
    runKind: run.runKind,
    spaceKind: run.spaceKind,
    workspaceRoot: run.workspaceRoot,
    title: run.title,
    runStatus: run.runStatus,
    lastEnvelopeStatus: run.lastEnvelopeStatus,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  }
}

function buildCrewDebugDownloadPackage(
  snapshot: CrewDebugSnapshot
): CrewDebugDownloadPackage {
  const state = buildCrewDebugPaneState(snapshot)

  return {
    schemaVersion: CrewDebugDownloadSchemaVersion,
    kind: 'velaros-crew-debug-export',
    parentCrewSessionId: state.parentCrewSessionId,
    scope: state.selectedScope,
    summary: state.summary,
    instances: state.instances,
    runs: state.runs.map(summarizeRunForCrewDownload),
    envelopes: state.envelopes,
    leases: state.leases,
    waitForGraph: state.topologyEdges,
    selectedInstanceDetail: state.selectedInstanceDetail,
    selectedRunDetail: state.selectedRunDetail,
    selectedEnvelopeDetail: state.selectedEnvelopeDetail,
    events: state.events,
    eventBuckets: state.eventBuckets,
  }
}

export { buildCrewDebugDownloadPackage }
export type { CrewDebugDownloadPackage }
