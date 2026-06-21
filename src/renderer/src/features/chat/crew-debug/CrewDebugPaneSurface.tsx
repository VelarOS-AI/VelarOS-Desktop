import type { ReactElement, ReactNode } from 'react'

import { buildCrewDebugPaneState } from './buildCrewDebugPaneState.pure'
import type { CrewDebugSnapshot } from './crewDebugTypes'

interface CrewDebugPaneSurfaceProps {
  snapshot: CrewDebugSnapshot
  renderRunDetail?: (laneSourceSessionId: string) => ReactNode
}

function CrewDebugPaneSurface({
  snapshot,
  renderRunDetail,
}: CrewDebugPaneSurfaceProps): ReactElement {
  const state = buildCrewDebugPaneState(snapshot)

  if (state.selectedRunDetail && renderRunDetail) return <>{renderRunDetail(state.selectedRunDetail.laneSourceSessionId)}</>

  return (
    <section data-crew-debug-scope={state.selectedScope.kind}>
      <div data-crew-debug-summary>
        <span data-kind="instances">{state.summary.instanceCount}</span>
        <span data-kind="runs">{state.summary.runCount}</span>
        <span data-kind="envelopes">{state.summary.envelopeCount}</span>
        <span data-kind="wait-for">{state.summary.waitForEdgeCount}</span>
      </div>
    </section>
  )
}

export { CrewDebugPaneSurface }
export type { CrewDebugPaneSurfaceProps }
