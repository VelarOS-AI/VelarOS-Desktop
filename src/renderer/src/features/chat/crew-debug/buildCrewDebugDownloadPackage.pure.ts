import {
  buildCrewDebugPaneState,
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
  waitForGraph: ReturnType<typeof buildCrewDebugPaneState>['topologyEdges']
  selectedRunDetail: Nullable<CrewDebugRunDetailHandoff>
  events: ReturnType<typeof buildCrewDebugPaneState>['events']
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
    waitForGraph: state.topologyEdges,
    selectedRunDetail: state.selectedRunDetail,
    events: state.events,
  }
}

export { buildCrewDebugDownloadPackage, CrewDebugDownloadSchemaVersion }
export type { CrewDebugDownloadPackage, CrewDebugDownloadRunSummary }
