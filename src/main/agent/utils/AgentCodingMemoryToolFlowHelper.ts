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
      flow.push('analyze_change_impact')
    }

    if (validationCommands.length) {
      flow.push('suggest_verification')
    } else {
      flow.push('get_project_info')
    }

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
      moves.push(`围绕这些路径使用 analyze_change_impact：${snapshot.structuralPaths.slice(0, 3).join(', ')}`)
    }

    if (snapshot.validationCommands.length) {
      moves.push('编辑前先使用 suggest_verification，把验证方案提前考虑进去')
    }

    return moves.slice(0, 4)
  }
}

export { AgentCodingMemoryToolFlowHelper }
