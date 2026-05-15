import type { ToolCapabilitySchema } from '@velaros/core/types'

const MemoryReadCapability = {
  effectKind: 'memory',
  readScopes: ['memory'],
  memoryAccess: 'read',
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'memory read',
} satisfies ToolCapabilitySchema

const MemoryWriteCapability = {
  effectKind: 'memory',
  readScopes: ['memory'],
  writeScopes: ['memory'],
  memoryAccess: 'write',
  concurrency: 'unsafe',
  phaseHints: ['Synthesis'],
  reason: 'memory write',
} satisfies ToolCapabilitySchema

const KnowledgeReadCapability = {
  effectKind: 'memory',
  readScopes: ['memory', 'workspace'],
  memoryAccess: 'read',
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'knowledge index read',
} satisfies ToolCapabilitySchema

const KnowledgeWriteCapability = {
  effectKind: 'memory',
  readScopes: ['memory', 'workspace'],
  writeScopes: ['memory'],
  memoryAccess: 'write',
  concurrency: 'unsafe',
  phaseHints: ['Synthesis'],
  reason: 'knowledge index write',
} satisfies ToolCapabilitySchema

export {
  KnowledgeReadCapability,
  KnowledgeWriteCapability,
  MemoryReadCapability,
  MemoryWriteCapability,
}
