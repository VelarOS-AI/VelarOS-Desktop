import type { KnowledgeDomain } from '@velaros/memory-knowledge'

import type { ToolContext } from '../../tools/ToolTypes'

/** 将记忆知识包领域服务适配为暴露给工具的知识接口。 */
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
