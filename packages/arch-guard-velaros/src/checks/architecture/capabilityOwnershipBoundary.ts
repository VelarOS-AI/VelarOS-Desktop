import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import {
  collectFiles,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])
const LegacyCoreCapabilityImportPattern =
  /(?:from\s+|import\s*\()\s*['"]@velaros-ai\/core\/(?:constants\/(?:toolMetadataCatalog|toolSpacePolicy|turnContextSources|workspaceSpaces|workspaceToolNames|workspaceVisibility)|spaces\/spaceDescriptors|utils\/Browser(?:AddressHelper|LoginDetection|ScreenshotPolicy))['"]/u
const CoreTypesImportBlockPattern =
  /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]@velaros-ai\/core\/types['"]/gu
const ExtractedCapabilityTypePattern =
  /\b(?:BrowserActionPolicyConfig|BrowserAutomationMode|WorkspaceGitRemoteActionOptions|WorkspaceRootEntry|WorkspaceCheckpointDiffFailure|WorkspaceCheckpointFileDiff|WorkspaceCheckpointRestoreFailure|WorkspaceCheckpointSnapshot|SystemCaptureWorkspaceCheckpoint(?:Request|Result)|SystemDeleteWorkspaceCheckpointRequest|SystemDiffWorkspaceCheckpoint(?:Request|Result)|SystemRestoreWorkspaceCheckpoint(?:Request|Result)|ChatBrowserPreview\w+)\b/u
const AgentRuntimeImportBlockPattern =
  /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]@velaros-ai\/agent(?:\/[^'"]*)?['"]/gu
const ExtractedBrowserRuntimeSemanticPattern =
  /\b(?:BrowserActionPolicyRequest|BrowserActionPolicyDecision(?:Kind)?|checkBrowserActionPolicy|enterBrowserToolMode|leaveBrowserToolMode)\b/u
const KernelWorkspaceCrewImportPattern =
  /(?:from\s+|import\s*\()\s*['"]@velaros-ai\/agent(?:\/[^'"]*)?['"]/u
const DesktopGameInternalImportPattern =
  /(?:from\s+|import\s*\()\s*['"]@velaros-ai\/game(?:['"]|\/(?:core|runtime|tools)(?:['"]|\/))/u

const capabilityOwnershipBoundary = defineCheck({
  id: 'velaros/capability-ownership-boundary',
  title: 'Capability Package Ownership Boundary',
  description:
    'Workspace、Browser 与 Game 由 VelarOS-Platform capability 包注入；Desktop 只持有产品 composition 与端口适配，不得内吞能力实现。',
  verifies: [
    'Desktop 不再从 Core 导入 Workspace/Browser 具体常量、DTO helper 或产品装配策略。',
    'Desktop 同时安装 Workspace 与 Browser 的独立 capability packages。',
    '产品 scope、工具空间和展示策略由 Desktop composition 自持。',
    'Workspace Crew 的会话、台账与调试投影属于 Desktop，不回流通用 Agent Runtime。',
    'Desktop 使用 Game capability 时只能从 @velaros-ai/game/composition 进入，不得导入 core/runtime/tools 或包根。',
  ],
  tags: ['velaros', 'capabilities', 'workspace', 'browser', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Capability package ownership boundary')
    const sourceDirs = [
      resolve(context.rootDir, 'apps/desktop/src'),
      resolve(context.rootDir, 'packages/ipc/src'),
    ]

    for (const sourceDir of sourceDirs) {
      if (!existsSync(sourceDir)) continue
      for (const file of collectFiles(sourceDir, SourceExtensions)) {
        const source = stripCodeComments(context.cache.readSource(file))
        const relativePath = normalizePathSeparators(relative(context.rootDir, file))
        if (LegacyCoreCapabilityImportPattern.test(source)) {
          section.add(
            `${relativePath}: Workspace/Browser 具体语义必须来自 capability package 或 Desktop composition，不得来自 Core。`
          )
        }
        for (const match of source.matchAll(CoreTypesImportBlockPattern)) {
          if (!ExtractedCapabilityTypePattern.test(match[1] ?? '')) continue
          section.add(
            `${relativePath}: 已抽离的 Browser/Workspace/检查点契约不得再从 Core types 导入。`
          )
        }
        for (const match of source.matchAll(AgentRuntimeImportBlockPattern)) {
          if (!ExtractedBrowserRuntimeSemanticPattern.test(match[1] ?? '')) continue
          section.add(
            `${relativePath}: Browser 动作策略与模式语义属于 Browser capability 或 Desktop composition，不得从 Agent Runtime 导入。`
          )
        }
        if (
          relativePath.startsWith('apps/desktop/src/main/workspace/crew/') &&
          KernelWorkspaceCrewImportPattern.test(source)
        ) {
          section.add(
            `${relativePath}: Workspace Crew 是 Desktop 产品会话语义，不得从 Agent Runtime 导入。`
          )
        }
        if (DesktopGameInternalImportPattern.test(source)) {
          section.add(
            `${relativePath}: Game 薄壳只能导入 @velaros-ai/game/composition；core/runtime/tools 属 Platform 包内部。`
          )
        }
      }
    }

    const packageJsonPath = resolve(context.rootDir, 'package.json')
    if (!existsSync(packageJsonPath)) return
    const packageSource = context.cache.readSource(packageJsonPath)
    for (const packageName of [
      '@velaros-ai/workspace',
      '@velaros-ai/browser',
      '@velaros-ai/game',
    ]) {
      if (packageSource.includes(`"${packageName}"`)) continue
      section.add(`package.json: Desktop 缺少注入能力包 ${packageName}。`)
    }
  },
})

export { capabilityOwnershipBoundary }
