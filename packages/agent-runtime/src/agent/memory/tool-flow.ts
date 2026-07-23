import { isEmpty } from '@velaros/core'

import type { CodingStrategySnapshot } from './types'

class CodingMemoryToolFlow {
  public buildSuggestedToolFlow(
    focusPaths: string[],
    symbolHints: string[],
    structuralPaths: string[],
    validationCommands: string[],
  ): string[] {
    const flow: string[] = []

    if (!isEmpty(focusPaths)) {
      flow.push('读文件（可批量 paths）')
    } else {
      flow.push('路径列出与发现')
    }

    if (!isEmpty(symbolHints)) {
      flow.push('符号列表')
    }

    if (!isEmpty(structuralPaths)) {
      flow.push('正文搜索')
    }

    if (!isEmpty(validationCommands)) {
      flow.push('验证命令')
    }

    flow.push('项目概况')

    return flow.filter((tool, index, tools) => tools.indexOf(tool) === index)
  }

  public buildConcreteToolMoves(snapshot: CodingStrategySnapshot): string[] {
    const moves: string[] = []

    if (!isEmpty(snapshot.focusPaths)) {
      moves.push(`读文件（可传 paths 批量）：${snapshot.focusPaths.slice(0, 3).join(', ')}`)
    } else {
      moves.push('先用路径列出与过滤缩小目标路径')
    }

    if (!isEmpty(snapshot.hintedSymbols)) {
      moves.push(`列出符号：${snapshot.hintedSymbols.slice(0, 3).join(', ')}`)
    }

    if (!isEmpty(snapshot.structuralPaths)) {
      moves.push(`结合正文搜索理解关联：${snapshot.structuralPaths.slice(0, 3).join(', ')}`)
    }

    if (!isEmpty(snapshot.validationCommands)) {
      moves.push(`收尾时用 Shell 运行验证：${snapshot.validationCommands.slice(0, 2).join(' && ')}`)
    }

    return moves.slice(0, 4)
  }
}

export { CodingMemoryToolFlow }
export { CodingMemoryToolFlow as AgentCodingMemoryToolFlowHelper }
