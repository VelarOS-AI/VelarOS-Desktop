import type { CrewDebugScope } from './crewDebugTypes'

function crewDebugScopeKey(scope: CrewDebugScope): string {
  switch (scope.kind) {
    case 'crew':
      return 'crew'
    case 'instance':
      return `instance:${encodeURIComponent(scope.instanceId)}`
    case 'run':
      return `run:${encodeURIComponent(scope.runId)}`
    case 'envelope':
      return `envelope:${encodeURIComponent(scope.envelopeId)}`
  }
}

function parseCrewDebugScopeKey(value: string): Nullable<CrewDebugScope> {
  if (value === 'crew') return { kind: 'crew' }
  const separatorIndex = value.indexOf(':')
  if (separatorIndex < 0) return null
  const kind = value.slice(0, separatorIndex)
  const rawId = value.slice(separatorIndex + 1)
  if (!rawId) return null
  const id = decodeURIComponent(rawId)

  switch (kind) {
    case 'instance':
      return { kind: 'instance', instanceId: id }
    case 'run':
      return { kind: 'run', runId: id }
    case 'envelope':
      return { kind: 'envelope', envelopeId: id }
    default:
      return null
  }
}

export { crewDebugScopeKey, parseCrewDebugScopeKey }
