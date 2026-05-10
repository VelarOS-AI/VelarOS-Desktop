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
      flow.push('read_files')
    } else {
      flow.push('find_files')
    }

    if (symbolHints.length) {
      flow.push('find_symbols')
    }

    if (structuralPaths.length) {
      flow.push('analyze_symbol_impact')
    }

    flow.push('get_project_info')

    return flow.filter((tool, index, tools) => tools.indexOf(tool) === index)
  }

  buildConcreteToolMoves(snapshot: CodingStrategySnapshot): string[] {
    const moves: string[] = []

    if (snapshot.focusPaths.length) {
      moves.push(`先对这些路径使用 read_files：${snapshot.focusPaths.slice(0, 3).join(', ')}`)
    } else {
      moves.push('先使用 find_files 确认可能的目标文件')
    }

    if (snapshot.hintedSymbols.length) {
      moves.push(`对这些符号使用 find_symbols：${snapshot.hintedSymbols.slice(0, 3).join(', ')}`)
    }

    if (snapshot.structuralPaths.length) {
      moves.push(`对这些路径使用 analyze_symbol_impact：${snapshot.structuralPaths.slice(0, 3).join(', ')}`)
    }

    if (snapshot.validationCommands.length) {
      moves.push(`收尾时用 run_command 运行验证：${snapshot.validationCommands.slice(0, 2).join(' && ')}`)
    }

    return moves.slice(0, 4)
  }
}

export { AgentCodingMemoryToolFlowHelper }
