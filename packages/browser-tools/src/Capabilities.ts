import type { ToolCapabilitySchema } from '@velaros/core/types'

export const BrowserObserveCapability = {
  effectKind: 'browser',
  readScopes: ['browser'],
  browserAccess: 'observe',
  canReadArbitrarySource: true,
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'browser page observation',
} satisfies ToolCapabilitySchema

export const BrowserControlCapability = {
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

export const BrowserArtifactReadCapability = {
  effectKind: 'browser',
  readScopes: ['browser'],
  filesystem: { read: 'browser', write: 'none' },
  browserAccess: 'artifact',
  canReadArbitrarySource: false,
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'browser workspace artifact read',
} satisfies ToolCapabilitySchema

export const BrowserArtifactWriteCapability = {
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

export const BrowserSessionCapability = {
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

