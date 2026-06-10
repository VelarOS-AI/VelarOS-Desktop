import type * as d3 from 'd3'

export type RelType =
  | 'belongs_to'
  | 'collaborates'
  | 'uses_tool'
  | 'communicates'
  | 'creates'
  | 'leads'
  | 'influences'
  | 'associates'

export interface GraphNode extends d3.SimulationNodeDatum {
  id: string
  name: string
  cat: string
  recall: number
  degree: number
  importance: number
  birth: number
  sub: string
  topApp: string
  alive: boolean
  shown: boolean
  labelShown: boolean
  curRecall: number
}

export interface GraphEdge {
  id: string
  sourceId: string
  targetId: string
  relType: RelType
  relationText: string
  weight: number
  source: 'semantic' | 'structural'
  from: number
}

export interface SimLink extends d3.SimulationLinkDatum<GraphNode> {
  edge: GraphEdge
}

export type Level = 'coarse' | 'medium' | 'fine'

export interface MemoryGraphController {
  applyTime: (t: number) => void
  zoomToLevel: (l: Level) => void
  spread: (id: string, options?: { keepCue?: boolean }) => void
  focusNode: (id: string) => void
  cue: (q: string) => void
  refresh: (reheat?: number) => void
  reseed: () => void
  clearFocus: () => void
}
