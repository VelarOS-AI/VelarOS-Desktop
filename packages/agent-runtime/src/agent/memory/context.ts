import { MemoryMetadata } from './metadata'
import { MemoryText } from './text'
import { CodingMemoryToolFlow } from './tool-flow'
import type {
  BuildCodingRecallContextOptions,
  BuildCodingStrategyContextOptions,
  BuildFailedVerificationRecoveryOptions,
  CodingStrategySnapshot,
} from './types'

class CodingMemoryContext {
  constructor(
    private readonly textHelper = new MemoryText(),
    private readonly metadataHelper = new MemoryMetadata(textHelper),
    private readonly toolFlowHelper = new CodingMemoryToolFlow(),
  ) {}

  private readonly maxSummaryLength = 220

  public buildCodingRecallContext(options: BuildCodingRecallContextOptions): Nullable<string> {
    const sections: string[] = []
    const userTask = this.textHelper.extractLatestUserText(options.initialMessages)
    const projectMemory = (isPresent(options.projectMemory) ? options.projectMemory : null)
    const taskMemory = (isPresent(options.taskMemory) ? options.taskMemory : null)
    const recentSessions = (options.recentSessions ?? []).slice(0, 3)
    const currentPaths = (options.currentPaths ?? []).slice(0, 6)
    const taskPathHints = (options.taskPathHints ?? []).slice(0, 6)
    const structuralPaths = (options.structuralPaths ?? []).slice(0, 6)
    const symbolHints = (options.symbolHints ?? []).slice(0, 6)
    const projectProfile = this.metadataHelper.buildRecallProfile(projectMemory, recentSessions)
    const taskProfile = this.metadataHelper.buildRecallProfile(taskMemory, recentSessions)

    if (!currentPaths.isEmpty || !taskPathHints.isEmpty) {
      sections.push([
        '当前信号',
        !taskPathHints.isEmpty ? `- 任务路径提示：${taskPathHints.join(', ')}` : null,
        !currentPaths.isEmpty ? `- 当前变更路径：${currentPaths.join(', ')}` : null,
      ].filter((line): line is string => !!line).join('\n'))
    }

    if (!structuralPaths.isEmpty || !symbolHints.isEmpty) {
      sections.push([
        '结构信号',
        !symbolHints.isEmpty ? `- 符号提示：${symbolHints.join(', ')}` : null,
        !structuralPaths.isEmpty ? `- 相关结构路径：${structuralPaths.join(', ')}` : null,
      ].filter((line): line is string => !!line).join('\n'))
    }

    if (projectMemory) {
      sections.push([
        '项目记忆',
        `- ${projectMemory.title}: ${projectMemory.summary}`,
        ...this.metadataHelper.buildProfileLines(projectProfile),
      ].join('\n'))
    }

    if (taskMemory) {
      sections.push([
        '任务记忆',
        `- ${taskMemory.title}: ${taskMemory.summary}`,
        ...this.metadataHelper.buildProfileLines(taskProfile),
      ].join('\n'))
    }

    if (!recentSessions.isEmpty) {
      sections.push([
        '相关已验证会话',
        ...recentSessions.map((memory) => `- ${memory.title}: ${memory.summary}`),
      ].join('\n'))
    }

    if (sections.isEmpty) {
      return null
    }

    const header = userTask
      ? `为当前任务召回的编码上下文：${this.textHelper.truncate(userTask, this.maxSummaryLength)}`
      : `为当前工作区召回的编码上下文：${options.workspaceRoot}`

    return [
      header,
      '把召回记忆视作有帮助的先验上下文，在依赖它之前先与当前工作区重新确认。',
      ...sections,
    ].join('\n\n')
  }

  public buildCodingStrategyContext(options: BuildCodingStrategyContextOptions): Nullable<string> {
    const snapshot = this.createCodingStrategySnapshot(options)
    if (!snapshot) {
      return null
    }
    const concreteMoves = this.toolFlowHelper.buildConcreteToolMoves(snapshot)

    const lines = [
      !snapshot.focusPaths.isEmpty
        ? `- 优先检查：${snapshot.focusPaths.join(', ')}`
        : null,
      !snapshot.hintedSymbols.isEmpty
        ? `- 尽早检查相关符号：${snapshot.hintedSymbols.join(', ')}`
        : null,
      !snapshot.structuralPaths.isEmpty
        ? `- 审查相关结构与导入影响：${snapshot.structuralPaths.join(', ')}`
        : null,
      !snapshot.suggestedToolFlow.isEmpty
        ? `- 建议的首轮工具流：${snapshot.suggestedToolFlow.join(' -> ')}`
        : null,
      !snapshot.validationCommands.isEmpty
        ? `- 任务验收标准：完成实现后运行一次以下命令，通过即可收尾——${snapshot.validationCommands.join(' && ')}`
        : null,
      snapshot.verificationNote
        ? `- 验证说明：${snapshot.verificationNote}`
        : null,
      ...concreteMoves.map((move) => `- 具体起手动作：${move}`),
    ].filter((line): line is string => !!line)

    if (lines.isEmpty) {
      return null
    }

    return [
      '建议的初始编码策略',
      ...lines,
    ].join('\n')
  }

  public buildCodingPreflightReminder(options: BuildCodingStrategyContextOptions): Nullable<string> {
    const strategy = this.buildCodingStrategyContext(options)
    if (!strategy) {
      return null
    }

    return [
      '在下结论之前，先检查当前工作区上下文。',
      strategy,
      '在判断无需继续工作之前，先使用相关的读取、搜索、符号或 Git 工具。',
    ].join('\n\n')
  }

  public buildInitialCodingStrategyReminder(options: BuildCodingStrategyContextOptions): Nullable<string> {
    const strategy = this.buildCodingStrategyContext(options)
    if (!strategy) {
      return null
    }

    return [
      '对于这次编码任务，请先检查工作区，再下结论或开始修改。',
      strategy,
      '除非当前工作区立刻证明没有必要，否则请把建议的工具流作为默认起手动作。',
    ].join('\n\n')
  }

  public buildCodingExecutionGuardrail(options: BuildCodingStrategyContextOptions): Nullable<string> {
    const snapshot = this.createCodingStrategySnapshot(options)
    if (!snapshot) {
      return null
    }

    const concreteMoves = this.toolFlowHelper.buildConcreteToolMoves(snapshot)
    return [
      '编码执行护栏',
      '- 只要这些信号仍然相关，就不要在至少进行一次真实工作区检查之前结束这次编码任务。',
      !snapshot.suggestedToolFlow.isEmpty
        ? `- 默认起手顺序：${snapshot.suggestedToolFlow.join(' -> ')}`
        : null,
      ...concreteMoves.slice(0, 3).map((move) => `- 起手动作：${move}`),
      '- 每轮尽量批量推进：并行只读能力、读文件时传 paths 批量、编辑事务准备时将多个改动合并为一笔提交；用户明确要求并行时，互不依赖的短命令可用 parallel: true。',
      '- 如果你修改了文件，先完成剩余实现并检查 diff；聚焦验证只在准备收尾时集中执行，再宣称成功。',
    ].filter((line): line is string => !!line).join('\n')
  }

  public buildStalledCodingRecoveryReminder(options: BuildCodingStrategyContextOptions): Nullable<string> {
    const snapshot = this.createCodingStrategySnapshot(options)
    if (!snapshot) {
      return null
    }

    const concreteMoves = this.toolFlowHelper.buildConcreteToolMoves(snapshot)
    if (!concreteMoves.length) {
      return null
    }

    return [
      '你仍然没有检查工作区。现在请执行以下任一具体下一步来恢复流程：',
      ...concreteMoves.map((move) => `- ${move}`),
      '完成后继续执行剩余的建议工具流，不要过早结束。',
    ].join('\n')
  }

  public buildFailedVerificationRecoveryReminder(
    options: BuildFailedVerificationRecoveryOptions,
  ): Nullable<string> {
    const snapshot = this.createCodingStrategySnapshot(options)
    const concreteMoves = snapshot
      ? this.toolFlowHelper.buildConcreteToolMoves(snapshot)
      : ['使用 git_diff 或 get_session_edit_log 先检查已改动的代码，再决定是否结束']
    const issuePreview = (options.failureIssues ?? []).slice(0, 3)

    return [
      '你最近一次验证仍然存在未解决的失败。',
      `- 失败命令：\`${options.failedCommand}\``,
      `- 状态：${options.failureStatus}`,
      ...issuePreview.map((issue) => `- 问题：${issue}`),
      ...concreteMoves.slice(0, 3).map((move) => `- 恢复动作：${move}`),
      `- 在结束任务之前，请在检查或修复后重新运行 \`${options.failedCommand}\`，或明确说明当前阻塞点。`,
    ].join('\n')
  }

  private createCodingStrategySnapshot(
    options: BuildCodingStrategyContextOptions,
  ): Nullable<CodingStrategySnapshot> {
    const recentSessions = options.recentSessions ?? []
    const projectProfile = this.metadataHelper.buildRecallProfile((isPresent(options.projectMemory) ? options.projectMemory : null), recentSessions)
    const taskProfile = this.metadataHelper.buildRecallProfile((isPresent(options.taskMemory) ? options.taskMemory : null), recentSessions)
    const pathSignals: string[] = [
      ...(options.currentPaths ?? []),
      ...(options.taskPathHints ?? []),
      ...(options.structuralPaths ?? []),
    ]
    const focusPaths = this.metadataHelper.mergeStringValues(
      pathSignals,
      this.metadataHelper.mergeStringValues(taskProfile.focusPaths, projectProfile.focusPaths, 8),
      8,
    ).slice(0, 6)
    const incomingSymbols = (options.symbolHints ?? []).slice(0, 5)
    const hintedSymbols = this.metadataHelper.mergeStringValues(
      incomingSymbols,
      this.metadataHelper.mergeStringValues(taskProfile.symbolHints, projectProfile.symbolHints, 6),
      6,
    ).slice(0, 5)
    const validationCommands = this.metadataHelper.mergeStringValues(
      options.verificationPlan?.suggestions.map((suggestion) => suggestion.command) ?? [],
      this.metadataHelper.mergeStringValues(taskProfile.verificationCommands, projectProfile.verificationCommands, 6),
      6,
    ).slice(0, 4)
    const structuralPaths = (options.structuralPaths ?? []).slice(0, 5)
    const suggestedToolFlow = this.metadataHelper.mergeStringValues(
      this.toolFlowHelper.buildSuggestedToolFlow(
        focusPaths,
        hintedSymbols,
        structuralPaths,
        validationCommands,
      ),
      this.metadataHelper.mergeStringValues(taskProfile.preferredToolFlow, projectProfile.preferredToolFlow, 6),
      6,
    )
    const verificationNote = (isPresent(options.verificationPlan?.notes?.[0]) ? options.verificationPlan?.notes?.[0] : null)

    if (
      focusPaths.isEmpty
      && hintedSymbols.isEmpty
      && structuralPaths.isEmpty
      && suggestedToolFlow.isEmpty
      && validationCommands.isEmpty
      && !verificationNote
    ) {
      return null
    }

    return {
      focusPaths,
      hintedSymbols,
      structuralPaths,
      validationCommands,
      suggestedToolFlow,
      verificationNote,
    }
  }
}

export { CodingMemoryContext }
export { CodingMemoryContext as AgentCodingMemoryContextHelper }
