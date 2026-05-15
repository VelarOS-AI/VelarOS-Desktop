import type { ToolCapabilitySchema } from '@velaros/core/types'

const BrowserObserveCapability = {
  effectKind: 'browser',
  readScopes: ['browser'],
  browserAccess: 'observe',
  canReadArbitrarySource: true,
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'browser page observation',
} satisfies ToolCapabilitySchema

const BrowserControlCapability = {
  effectKind: 'browser',
  readScopes: ['browser'],
  writeScopes: ['browser'],
  browserAccess: 'control',
  canReadArbitrarySource: true,
  canMutateWorkspace: false,
  concurrency: 'unsafe',
  phaseHints: ['Discovery'],
  reason: 'browser page control',
} satisfies ToolCapabilitySchema

const BrowserArtifactReadCapability = {
  effectKind: 'browser',
  readScopes: ['browser'],
  filesystem: { read: 'browser', write: 'none' },
  browserAccess: 'artifact',
  canReadArbitrarySource: false,
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'browser workspace artifact read',
} satisfies ToolCapabilitySchema

const BrowserArtifactWriteCapability = {
  effectKind: 'browser',
  readScopes: ['browser'],
  writeScopes: ['browser'],
  filesystem: { read: 'browser', write: 'browser' },
  browserAccess: 'artifact',
  canReadArbitrarySource: true,
  canMutateWorkspace: false,
  concurrency: 'unsafe',
  phaseHints: ['Discovery'],
  reason: 'browser workspace artifact write',
} satisfies ToolCapabilitySchema

const BrowserSessionCapability = {
  effectKind: 'browser',
  readScopes: ['browser', 'system'],
  writeScopes: ['browser'],
  filesystem: { read: 'browser', write: 'browser' },
  browserAccess: 'control',
  canReadArbitrarySource: true,
  canMutateWorkspace: false,
  concurrency: 'unsafe',
  phaseHints: ['Discovery'],
  reason: 'browser session management',
} satisfies ToolCapabilitySchema

export {
  BrowserArtifactReadCapability,
  BrowserArtifactWriteCapability,
  BrowserControlCapability,
  BrowserObserveCapability,
  BrowserSessionCapability,
}
