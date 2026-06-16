import type { ToolCapabilitySchema } from '@velaros/core/types'

/**
 * Read-tier desktop capability: screenshots and screen geometry. No actuation,
 * so it is concurrency-safe and lower risk than the control capability.
 */
export const ComputerObserveCapability = {
  effectKind: 'read',
  readScopes: ['system'],
  canReadArbitrarySource: true,
  concurrency: 'safe',
  phaseHints: ['Discovery'],
  reason: 'desktop screen observation',
} satisfies ToolCapabilitySchema

/**
 * High-risk actuation capability: mouse/keyboard control over arbitrary apps.
 * Every tool using this routes through the confirmation flow.
 */
export const ComputerControlCapability = {
  effectKind: 'execute',
  readScopes: ['system'],
  writeScopes: ['system'],
  process: { execution: 'dangerous' },
  canReadArbitrarySource: true,
  canMutateWorkspace: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'desktop input control (mouse/keyboard)',
} satisfies ToolCapabilitySchema
