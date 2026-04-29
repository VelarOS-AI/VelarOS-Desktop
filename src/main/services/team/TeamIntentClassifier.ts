import type { ModelMessage } from 'ai'
import type { IntentEnvelope } from '@shared/types'

interface ClassifyIntentOptions {
  hasWorkspaceRoot: boolean
}

class TeamIntentClassifier {
  classify(messages: ModelMessage[], options: ClassifyIntentOptions): IntentEnvelope {
    const latestUserText = this.extractLatestUserText(messages).toLowerCase()
    const needsBrowser = this.detectBrowserNeed(latestUserText)
    const needsOfficeArtifact = this.detectOfficeArtifactNeed(latestUserText)
    const keywordScores = {
      architecture: this.countMatches(latestUserText, [
        '架构',
        '设计',
        '方案',
        '规划',
        'plan',
        'design',
        'architecture',
        'refactor',
        '对比',
        '比较',
        '差异',
      ]),
      coding: this.countMatches(latestUserText, [
        '修复',
        '实现',
        '重构',
        '代码',
        '函数',
        '类型',
        'ts',
        'tsx',
        'js',
        'bug',
        'fix',
        'implement',
        'code',
        'repo',
        '项目',
        '工程',
      ]),
      system: this.countMatches(latestUserText, [
        '命令',
        '终端',
        'shell',
        '运行',
        '执行',
        'install',
        'server',
        'terminal',
        'command',
        'brew',
        'npm',
        'pnpm',
      ]),
    }

    const browserWorkspaceComparison =
      needsBrowser &&
      options.hasWorkspaceRoot &&
      this.countMatches(latestUserText, [
        '对比',
        '比较',
        '差异',
        'diff',
        'compare',
        '项目',
        '工程',
        'repo',
        'repository',
      ]) > 0

    const workflowType = browserWorkspaceComparison
      ? 'architecture-task'
      : needsOfficeArtifact
        ? 'system-task'
        : keywordScores.architecture > keywordScores.coding
          ? 'architecture-task'
          : keywordScores.coding > 0
            ? 'coding-task'
            : keywordScores.system > 0
              ? 'system-task'
              : 'chat'

    const highRisk =
      this.countMatches(latestUserText, [
        '删除',
        '覆盖',
        '清空',
        'kill',
        'rm ',
        'reset',
        'drop',
        'force',
        '危险',
        '危险命令',
      ]) > 0

    const requiresApproval =
      highRisk ||
      (workflowType === 'system-task' &&
        this.countMatches(latestUserText, ['启动服务', 'background', 'daemon', 'watch']) > 0)

    return {
      workflowType,
      riskLevel: highRisk ? 'high' : workflowType === 'chat' ? 'low' : 'medium',
      needsWorkspace: workflowType !== 'chat' || options.hasWorkspaceRoot,
      needsBrowser,
      expectedArtifact:
        workflowType === 'architecture-task'
          ? 'plan'
          : workflowType === 'coding-task'
            ? 'code-change'
            : workflowType === 'chat'
              ? 'conversation'
              : 'task-result',
      requiresApproval,
      confidence: this.resolveConfidence(workflowType, keywordScores, options.hasWorkspaceRoot),
    }
  }

  extractLatestUserText(messages: ModelMessage[]): string {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'user') {
        continue
      }

      if (typeof message.content === 'string') {
        return message.content.trim()
      }

      if (!Array.isArray(message.content)) {
        continue
      }

      const text = message.content
        .filter(
          (part): part is { type: 'text'; text: string } =>
            typeof part === 'object' &&
            part !== null &&
            'type' in part &&
            part.type === 'text' &&
            'text' in part &&
            typeof part.text === 'string'
        )
        .map((part) => part.text.trim())
        .filter(Boolean)
        .join('\n')
        .trim()

      if (!text.isBlank) {
        return text
      }
    }

    return ''
  }

  private countMatches(text: string, keywords: string[]): number {
    return keywords.reduce(
      (count, keyword) => (text.includes(keyword.toLowerCase()) ? count + 1 : count),
      0
    )
  }

  private detectBrowserNeed(text: string): boolean {
    return (
      /https?:\/\/|localhost:\d+|127\.0\.0\.1:\d+/.test(text) ||
      this.countMatches(text, [
        '网站',
        '网页',
        '页面',
        '浏览器',
        '目标站点',
        '目标网站',
        '官网',
        'web page',
        'website',
        'browser',
        'page',
        'url',
        'site',
      ]) > 0
    )
  }

  private detectOfficeArtifactNeed(text: string): boolean {
    const explicitFormatMatches = this.countMatches(text, [
      'ppt',
      'pptx',
      'powerpoint',
      'word',
      'docx',
      'excel',
      'xlsx',
      'office',
    ])
    const officeNounMatches = this.countMatches(text, [
      '幻灯片',
      '演示文稿',
      '文档',
      '报告',
      '表格',
      '工作簿',
    ])
    const creationVerbMatches = this.countMatches(text, [
      '生成',
      '创建',
      '制作',
      '导出',
      '写一份',
      '做一个',
      'create',
      'generate',
      'export',
      'make',
      'build',
    ])

    return explicitFormatMatches > 0 || (officeNounMatches > 0 && creationVerbMatches > 0)
  }

  private resolveConfidence(
    workflowType: IntentEnvelope['workflowType'],
    keywordScores: Record<'architecture' | 'coding' | 'system', number>,
    hasWorkspaceRoot: boolean
  ): number {
    if (workflowType === 'chat') {
      return hasWorkspaceRoot ? 0.55 : 0.75
    }

    if (workflowType === 'architecture-task') {
      return Math.min(0.95, 0.65 + keywordScores.architecture * 0.08)
    }

    if (workflowType === 'coding-task') {
      return Math.min(0.95, 0.6 + keywordScores.coding * 0.08 + (hasWorkspaceRoot ? 0.07 : 0))
    }

    return Math.min(0.9, 0.58 + keywordScores.system * 0.08)
  }
}

export { TeamIntentClassifier }
