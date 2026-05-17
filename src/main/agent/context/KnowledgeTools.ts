import type { KnowledgeDomain } from '@velaros/memory-knowledge'

import type { ToolContext } from '../../tools/ToolTypes'

/** Adapts the memory/knowledge package domain into the knowledge API exposed to tools. */
class KnowledgeToolContext {
  public buildKnowledge(knowledgeDomainService: KnowledgeDomain): ToolContext['knowledge'] {
    return {
      getDiagnostics: () => knowledgeDomainService.getDiagnostics(),
      reindexKnowledge: (options) => knowledgeDomainService.reindexKnowledge(options),
      ensureWorkspaceSynced: (workspaceRoot, options) =>
        knowledgeDomainService.ensureWorkspaceSynced(workspaceRoot, options),
      searchKnowledge: (query, options) => knowledgeDomainService.searchKnowledge(query, options),
    }
  }
}

export { KnowledgeToolContext }
