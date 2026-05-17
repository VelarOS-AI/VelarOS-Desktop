type IntentSignalCategory = 'architecture' | 'coding' | 'system'

interface WeightedIntentSignal {
  category: IntentSignalCategory
  pattern: RegExp
  weight: number
}

type IntentScores = Record<IntentSignalCategory, number>

interface IntentEvidence {
  scores: IntentScores
  needsBrowser: boolean
  needsOfficeArtifact: boolean
  browserWorkspaceComparison: boolean
  explicitArchitecture: boolean
  explicitCoding: boolean
  explicitSystem: boolean
  highRisk: boolean
  requiresApproval: boolean
}

const IntentSignals: WeightedIntentSignal[] = [
  { category: 'architecture', pattern: /架构|系统设计|技术方案|设计方案|架构图/i, weight: 2.8 },
  { category: 'architecture', pattern: /workflow|work\s*flow|architecture|roadmap/i, weight: 2.4 },
  { category: 'architecture', pattern: /方案|规划|蓝图|路线图|设计/i, weight: 1.8 },
  { category: 'architecture', pattern: /分析|评估|梳理|审视|review|audit/i, weight: 1.4 },
  { category: 'architecture', pattern: /对比|比较|差异|compare|diff/i, weight: 1.3 },

  { category: 'coding', pattern: /修复|实现|重构|改代码|修改代码|补测试|加测试/i, weight: 2.6 },
  { category: 'coding', pattern: /bug|fix|implement|refactor|typecheck|lint/i, weight: 2.2 },
  { category: 'coding', pattern: /代码|函数|类型|组件|接口|模块|测试|单测/i, weight: 1.6 },
  { category: 'coding', pattern: /\b(?:ts|tsx|js|jsx|py|go|rs|java|css|html)\b/i, weight: 1.4 },
  { category: 'coding', pattern: /(?:^|[\\/\s])[\w.-]+\.(?:ts|tsx|js|jsx|py|go|rs|java|css|html)\b/i, weight: 1.8 },
  { category: 'coding', pattern: /repo|repository|codebase|workspace|项目|工程/i, weight: 1.0 },

  { category: 'system', pattern: /执行(?:一下)?命令|运行(?:一下)?命令|shell|terminal|command/i, weight: 2.7 },
  { category: 'system', pattern: /安装|卸载|启动|停止|重启|服务|后台|守护进程/i, weight: 2.2 },
  { category: 'system', pattern: /brew|npm|pnpm|bun|pip|docker|systemctl|daemon|server/i, weight: 1.8 },
  { category: 'system', pattern: /终端|命令行|脚本/i, weight: 1.5 },
  { category: 'system', pattern: /运行|执行/i, weight: 0.7 },
]

const BrowserNeedPatterns = [
  /https?:\/\//i,
  /localhost:\d+/i,
  /127\.0\.0\.1:\d+/i,
  /网站|网页|页面|浏览器|目标站点|目标网站|官网/i,
  /\b(?:web page|website|browser|page|url|site)\b/i,
]

const OfficeFormatPatterns = [
  /\b(?:ppt|pptx|powerpoint|word|docx|excel|xlsx|pdf|latex|tex)\b/i,
  /幻灯片|演示文稿|工作簿|office/i,
]

const OfficeNounPatterns = [
  /幻灯片|演示文稿|文档|报告|表格|工作簿/i,
  /\b(?:pdf|latex|tex)\b/i,
]

const ArtifactCreationPatterns = [
  /生成|创建|制作|导出|转换|编译|编辑|修改|写一份|做一个/i,
  /\b(?:create|generate|export|convert|compile|edit|modify|make|build)\b/i,
]

const CodingActionPatterns = [
  /修复|实现|重构|改代码|修改代码|补测试|加测试/i,
  /\b(?:fix|implement|refactor|patch|debug)\b/i,
]

const CodingSubjectPatterns = [
  /代码|函数|类型|组件|接口|模块|bug|测试|单测|项目|工程/i,
  /\b(?:repo|repository|codebase|workspace|typecheck|lint)\b/i,
  /\b(?:ts|tsx|js|jsx|py|go|rs|java|css|html)\b/i,
  /(?:^|[\\/\s])[\w.-]+\.(?:ts|tsx|js|jsx|py|go|rs|java|css|html)\b/i,
]

const ArchitectureActionPatterns = [
  /分析|评估|梳理|审视|设计|规划|对比|比较/i,
  /\b(?:review|audit|design|plan|compare)\b/i,
]

const ArchitectureSubjectPatterns = [
  /架构|系统|方案|规划|设计|模块边界|依赖关系|工作流/i,
  /\b(?:workflow|work\s*flow|architecture|roadmap|design)\b/i,
]

const SystemActionPatterns = [
  /执行(?:一下)?命令|运行(?:一下)?命令|启动(?:.+)?服务|停止(?:.+)?服务|重启(?:.+)?服务/i,
  /安装|卸载|后台|守护进程/i,
  /\b(?:brew|npm|pnpm|bun|pip|docker|systemctl|daemon|server)\b/i,
]

const BrowserWorkspaceComparisonPatterns = [
  /对比|比较|差异/i,
  /\b(?:diff|compare)\b/i,
  /项目|工程/i,
  /\b(?:repo|repository|codebase)\b/i,
]

const HighRiskPatterns = [
  /rm\s+-rf|sudo\s+rm|git\s+reset\s+--hard|drop\s+database/i,
  /删除|覆盖|清空|格式化|危险|危险命令/i,
  /\b(?:kill|reset|drop|force)\b/i,
]

const ApprovalSystemPatterns = [
  /启动服务|后台|守护进程|长期运行|开机启动/i,
  /\b(?:background|daemon|watch|server)\b/i,
]

class IntentEvidenceBuilder {
  public build(text: string, hasWorkspaceRoot: boolean): IntentEvidence {
    const scores = this.scoreIntentSignals(text)
    const needsBrowser = this.hasAnyPattern(text, BrowserNeedPatterns)
    const needsOfficeArtifact = this.detectOfficeArtifactNeed(text)
    const browserWorkspaceComparison =
      needsBrowser &&
      hasWorkspaceRoot &&
      this.hasAnyPattern(text, BrowserWorkspaceComparisonPatterns)
    const codingAction = this.hasAnyPattern(text, CodingActionPatterns)
    const codingSubject = this.hasAnyPattern(text, CodingSubjectPatterns)
    const architectureAction = this.hasAnyPattern(text, ArchitectureActionPatterns)
    const architectureSubject = this.hasAnyPattern(text, ArchitectureSubjectPatterns)
    const explicitSystem = needsOfficeArtifact || this.hasAnyPattern(text, SystemActionPatterns)
    const highRisk = this.hasAnyPattern(text, HighRiskPatterns)

    return {
      scores,
      needsBrowser,
      needsOfficeArtifact,
      browserWorkspaceComparison,
      explicitArchitecture: architectureAction && architectureSubject && !codingAction,
      explicitCoding: codingAction && (codingSubject || hasWorkspaceRoot),
      explicitSystem,
      highRisk,
      requiresApproval:
        highRisk ||
        (explicitSystem && this.hasAnyPattern(text, ApprovalSystemPatterns)),
    }
  }

  private scoreIntentSignals(text: string): IntentScores {
    return IntentSignals.reduce<IntentScores>(
      (scores, signal) => {
        if (signal.pattern.test(text)) {
          scores[signal.category] += signal.weight
        }
        return scores
      },
      {
        architecture: 0,
        coding: 0,
        system: 0,
      }
    )
  }

  private detectOfficeArtifactNeed(text: string): boolean {
    const explicitFormatMatch = this.hasAnyPattern(text, OfficeFormatPatterns)
    const officeNounMatch = this.hasAnyPattern(text, OfficeNounPatterns)
    const creationVerbMatch = this.hasAnyPattern(text, ArtifactCreationPatterns)
    return explicitFormatMatch || (officeNounMatch && creationVerbMatch)
  }

  private hasAnyPattern(text: string, patterns: RegExp[]): boolean {
    return patterns.some((pattern) => pattern.test(text))
  }
}

export { IntentEvidenceBuilder }
export type { IntentEvidence, IntentScores, IntentSignalCategory }
export { IntentEvidenceBuilder as TeamIntentEvidenceBuilder }
