import type { CodingStrategySnapshot } from './AgentMemoryTypes'

class AgentCodingMemoryToolFlowHelper {
  buildSuggestedToolFlow(
    focusPaths: string[],
    symbolHints: string[],
    structuralPaths: string[],
    validationCommands: string[],
  ): string[] {
    const flow: string[] = []

    if (focusPaths.length) {
      flow.push('velaros_workspace_read')
    } else {
      flow.push('velaros_workspace_list_files')
    }

    if (symbolHints.length) {
      flow.push('velaros_workspace_symbols')
    }

    if (structuralPaths.length) {
      flow.push('velaros_workspace_search')
    }

    flow.push('get_project_info')

    return flow.filter((tool, index, tools) => tools.indexOf(tool) === index)
  }

  buildConcreteToolMoves(snapshot: CodingStrategySnapshot): string[] {
    const moves: string[] = []

    if (snapshot.focusPaths.length) {
      moves.push(`使用 velaros_workspace_read（可传 paths 批量）：${snapshot.focusPaths.slice(0, 3).join(', ')}`)
    } else {
      moves.push('先用 velaros_workspace_list_files 缩小目标路径')
    }

    if (snapshot.hintedSymbols.length) {
      moves.push(`用 velaros_workspace_symbols：${snapshot.hintedSymbols.slice(0, 3).join(', ')}`)
    }

    if (snapshot.structuralPaths.length) {
      moves.push(`结合 velaros_workspace_search 理解关联：${snapshot.structuralPaths.slice(0, 3).join(', ')}`)
    }

    if (snapshot.validationCommands.length) {
      moves.push(`收尾时用 run_command 运行验证：${snapshot.validationCommands.slice(0, 2).join(' && ')}`)
    }

    return moves.slice(0, 4)
  }
}

export { AgentCodingMemoryToolFlowHelper }
