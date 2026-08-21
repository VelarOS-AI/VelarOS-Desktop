import { describe, expect, test } from 'bun:test'

import {
  canonicalizeProviderHistory,
  compileProviderRequest,
  schemaDigest,
} from '../src/providerRequest'

const tools = [
  {
    name: 'context:recall',
    schema: { type: 'object', properties: { handle: { type: 'string' } }, required: ['handle'] },
  },
  {
    name: 'project:read',
    schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
]

describe('provider tool identity boundary', () => {
  test('compiles request-local names and keeps the context invariant fail-closed', () => {
    const request = compileProviderRequest({
      tools,
      toolChoice: 'context:recall',
      hasProviderContextHandles: true,
    })
    expect(request.tools.map((tool) => tool.name)).toEqual(['context__recall', 'project__read'])
    expect(request.toolChoice).toBe('context__recall')
    expect(request.aliases).toEqual({
      'context:recall': 'context__recall',
      'project:read': 'project__read',
    })
  })

  test('keeps schema accounting attached to provider-visible names', () => {
    const request = compileProviderRequest({
      tools,
      toolChoice: null,
      hasProviderContextHandles: false,
    })
    expect(request.schemaHashes).toEqual({
      context__recall: schemaDigest(tools[0]!.schema),
      project__read: schemaDigest(tools[1]!.schema),
    })
  })

  test('restores canonical identity before persistence and permission checks', () => {
    const request = compileProviderRequest({
      tools,
      toolChoice: null,
      hasProviderContextHandles: false,
    })
    expect(
      canonicalizeProviderHistory(['context__recall', 'project__read'], request.aliases)
    ).toEqual(['context:recall', 'project:read'])
  })

  test('still rejects provider context handles when recall is truly absent', () => {
    expect(() =>
      compileProviderRequest({
        tools: tools.slice(1),
        toolChoice: null,
        hasProviderContextHandles: true,
      })
    ).toThrow('require resident context:recall tool')
  })
})
