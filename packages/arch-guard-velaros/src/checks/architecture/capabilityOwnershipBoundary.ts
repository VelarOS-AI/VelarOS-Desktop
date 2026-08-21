import { existsSync, readdirSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import {
  collectFiles,
  extractImports,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])
const LegacyCoreCapabilityImportPattern =
  /(?:from\s+|import\s*\()\s*['"]@velaros-ai\/core\/(?:constants\/(?:toolMetadataCatalog|toolSpacePolicy|turnContextSources|workspaceSpaces|workspaceToolNames|workspaceVisibility)|spaces\/spaceDescriptors|utils\/Browser(?:AddressHelper|LoginDetection|ScreenshotPolicy))['"]/u
const CoreTypesImportBlockPattern =
  /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]@velaros-ai\/core\/types['"]/gu
const ExtractedCapabilityTypePattern =
  /\b(?:BrowserActionPolicyConfig|BrowserAutomationMode|ProjectGitRemoteActionOptions|ProjectRootEntry|ProjectCheckpointDiffFailure|ProjectCheckpointFileDiff|ProjectCheckpointRestoreFailure|ProjectCheckpointSnapshot|SystemCaptureProjectCheckpoint(?:Request|Result)|DesktopProjectCheckpointDeleteRequest|SystemDiffProjectCheckpoint(?:Request|Result)|SystemRestoreProjectCheckpoint(?:Request|Result)|ChatBrowserPreview\w+)\b/u
const AgentRuntimeImportBlockPattern =
  /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]@velaros-ai\/agent(?:\/[^'"]*)?['"]/gu
const ExtractedBrowserRuntimeSemanticPattern =
  /\b(?:BrowserActionPolicyRequest|BrowserActionPolicyDecision(?:Kind)?|checkBrowserActionPolicy|enterBrowserToolMode|leaveBrowserToolMode)\b/u
const KernelWorkspaceCrewImportPattern =
  /(?:from\s+|import\s*\()\s*['"]@velaros-ai\/agent(?:\/[^'"]*)?['"]/u

/** 已迁入官方 Mod 的业务闭包不得在 Host 主进程下重新长出第二份。 */
const RetiredMainBusinessDirectories = [
  'src/main/agent/connectors/cli',
  'src/main/agent/engines',
  'src/main/browser',
  'src/main/codeIntelligence',
  'src/main/external-agent',
  'src/main/memory',
  'src/main/scheduler',
  'src/main/storage/external-agent',
  'src/main/storage/scheduler',
  'src/main/system',
  'src/main/workspace',
] as const

const RetiredRendererBusinessFiles = [
  'src/renderer/src/components/settings/sections/CliConnectorMarketplacePanel.tsx',
  'src/renderer/src/hooks/settings/useCliConnectorSettings.ts',
  'src/renderer/src/styles/components/settings/CliConnectorMarketplacePanel.module.css',
] as const

const CliConnectorsHostImplementationPattern =
  /\b(?:DEFAULT_CLI_CONNECTORS|CliConnectorService|CliConnectorRegistry|registerCliConnectorIpc)\b/u
const CliConnectorsRendererImplementationPattern =
  /\b(?:CliConnectorMarketplacePanel|useCliConnectorSettings)\b/u

/** Renderer 壳只做公共组合；这些旧目录的业务实现已经归各自 Mod renderer。 */
const RetiredRendererBusinessDirectories = [
  'src/renderer/src/components/business/git',
  'src/renderer/src/components/business/system',
  'src/renderer/src/components/chat/browser',
  'src/renderer/src/features/chat/remote-session',
  'src/renderer/src/hooks/chat/browser',
  'src/renderer/src/runtime/browser',
  'src/renderer/src/styles/components/business/git',
  'src/renderer/src/styles/components/business/system',
  'src/renderer/src/styles/components/chat/browser',
  'src/renderer/src/utils/browser',
] as const

const RetiredMainBusinessFiles = [
  'src/main/agent/FlaggedTaskIpc.ts',
  'src/main/agent/FlaggedTaskService.ts',
  'src/main/bootstrap/composition/flaggedTask.ts',
  'src/main/storage/agent/FlaggedTaskRepository.ts',
  'src/main/storage/migrations/Migration002FlaggedTasks.ts',
  'src/main/tools/collections/builtin/FlagTask.tool.ts',
  'src/main/tools/computerUseReadiness.ts',
] as const
const RetiredFlaggedTasksRendererFiles = [
  'src/renderer/src/components/chat/conversation/tools/FlaggedTaskSuggestionCard.module.css',
  'src/renderer/src/components/chat/conversation/tools/FlaggedTaskSuggestionCard.tsx',
  'src/renderer/src/utils/chat/flaggedTaskStore.ts',
] as const
const FlaggedTasksHostImplementationPattern =
  /\bclass\s+FlaggedTask(?:Ipc|Repository|Service)\b|\bname\s*:\s*['"]task:flag['"]/u
const RetiredRichOutputWebFilePattern =
  /^src\/main\/tools\/collections\/richOutput\/Web[^/]*\.(?:ts|tsx)$/u

const OfficeRendererRoot = 'src/mods/office/renderer/'
const OfficePreviewForbiddenRoots = [
  'src/main/',
  'src/renderer/',
  'src/mods/system/',
  'src/mods/project/',
] as const
const OfficePreviewPathPattern = /(?:^|\/)(?:office[^/]*preview|OfficeFileViewer)[^/]*\.(?:ts|tsx)$/iu
const OfficePreviewSemanticPattern =
  /\b(?:officePreview\w*|OfficePreview\w*|OfficeFileViewer|OFFICE_PREVIEW\w*)\b/u
const OfficePreviewDescriptorPattern =
  /\bdefineCodeViewerPreviewRenderer\s*\([\s\S]*?\bid\s*:\s*['"]office['"]/u
const StaticPreviewRegistrationPattern =
  /\bCodeViewerPreviewRendererRegistry\s*\.\s*register\s*\(/u
const StaticPreviewContributionPattern =
  /\bcodeViewerPreviewRenderers\s*:\s*(?:\[\s*[^\]\s]|[A-Za-z_$])/u

function isRendererBuildSource(relativePath: string): boolean {
  return (
    relativePath.startsWith('src/renderer/') ||
    /^src\/mods\/[^/]+\/renderer\//u.test(relativePath)
  )
}

function resolveLocalModImportTarget(
  rootDir: string,
  sourceFile: string,
  specifier: string
): string | null {
  if (specifier === '@mods') return 'src/mods'
  if (specifier.startsWith('@mods/')) return `src/mods/${specifier.slice('@mods/'.length)}`
  if (!specifier.startsWith('.')) return null
  return normalizePathSeparators(relative(rootDir, resolve(dirname(sourceFile), specifier)))
}

function isForbiddenRendererModTarget(target: string): boolean {
  if (target === 'src/mods') return true
  if (/^src\/mods\/(?:identityCatalog|rendererCatalog)(?:\.[^/]*)?$/u.test(target)) return false
  if (/^src\/mods\/(?:catalog|mainCatalog|mainRegistry|index)(?:\.[^/]*)?$/u.test(target))
    return true
  if (/^src\/mods\/[^/]+$/u.test(target)) return true
  return /^src\/mods\/[^/]+\/(?:manifest|main|index)(?:\/|\.|$)/u.test(target)
}

const capabilityOwnershipBoundary = defineCheck({
  id: 'velaros/capability-ownership-boundary',
  title: 'Capability Package Ownership Boundary',
  description:
    'Platform 持有 host 无关能力；Desktop 是多注册点产品壳，官方业务必须归入标准 Mod 骨架，不得回流 Host 或建立特殊旁路。',
  verifies: [
    'Desktop 不再从 Core 导入 Workspace/Browser 具体常量、DTO helper 或产品装配策略。',
    'Desktop 同时安装 Project 与 Browser 的独立 capability packages。',
    '产品 scope、工具空间和展示策略由 Desktop composition 自持。',
    'Workspace Crew 的会话、台账与调试投影属于 Desktop，不回流通用 Agent Runtime。',
    '已迁入官方 Mod 的业务目录不得在 main/renderer Host 中重新出现。',
    'Memory、Computer Use 与旧 Web rich-output 实现不得回流 main Host。',
    'Office 预览只能由 Office Mod renderer 贡献，System、Project 与 renderer Host 不得静态特判注册。',
    'renderer 构建只能从 Mod 读取 identity、contracts、renderer 实现或 rendererCatalog，不得跨入 manifest、main 或 catalog。',
    '每个 Desktop 官方 Mod 都有 manifest、root index、main/renderer contribution 与公开入口。',
  ],
  tags: ['velaros', 'capabilities', 'mods', 'workspace', 'browser', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Capability package ownership boundary')
    const sourceDirs = [
      resolve(context.rootDir, 'src'),
      resolve(context.rootDir, 'packages/ipc/src'),
    ]

    for (const sourceDir of sourceDirs) {
      if (!existsSync(sourceDir)) continue
      for (const file of collectFiles(sourceDir, SourceExtensions)) {
        const source = stripCodeComments(context.cache.readSource(file))
        const relativePath = normalizePathSeparators(relative(context.rootDir, file))
        if (
          relativePath.startsWith('src/main/') &&
          !relativePath.startsWith('src/main/ports/cli/') &&
          CliConnectorsHostImplementationPattern.test(source)
        ) {
          section.add(
            `${relativePath}: CLI connector registry/service/marketplace runtime 已归 velaros.cli-connectors Mod；Host 只能保留 src/main/ports/cli 公共进程端口。`
          )
        }
        if (
          relativePath.startsWith('src/renderer/') &&
          CliConnectorsRendererImplementationPattern.test(source)
        ) {
          section.add(
            `${relativePath}: CLI Connectors 设置实现只能位于 src/mods/cli-connectors/renderer，由 rendererCatalog 注册。`
          )
        }
        if (
          relativePath.startsWith('src/main/') &&
          FlaggedTasksHostImplementationPattern.test(source)
        ) {
          section.add(
            `${relativePath}: 建议任务工具、账本服务与 IPC 已归 velaros.flagged-tasks Mod；Host 只保留组合端口。`
          )
        }
        if (RetiredRichOutputWebFilePattern.test(relativePath)) {
          section.add(
            `${relativePath}: 旧 Web rich-output 实现已迁入 Mod，不得回流 main tools。`
          )
        }
        if (
          !relativePath.startsWith(OfficeRendererRoot) &&
          OfficePreviewForbiddenRoots.some((root) => relativePath.startsWith(root)) &&
          (OfficePreviewPathPattern.test(relativePath) ||
            OfficePreviewSemanticPattern.test(source) ||
            OfficePreviewDescriptorPattern.test(source))
        ) {
          section.add(
            `${relativePath}: Office 预览实现与声明只能位于 src/mods/office/renderer，由 rendererCatalog 聚合贡献。`
          )
        }
        if (
          OfficePreviewForbiddenRoots.some((root) => relativePath.startsWith(root)) &&
          StaticPreviewRegistrationPattern.test(source)
        ) {
          section.add(
            `${relativePath}: System、Project 与 renderer Host 不得直接注册预览 renderer；请由所属 Mod contribution 声明并交给 rendererCatalog 聚合。`
          )
        }
        if (
          (relativePath.startsWith('src/mods/system/') ||
            relativePath.startsWith('src/mods/project/')) &&
          StaticPreviewContributionPattern.test(source)
        ) {
          section.add(
            `${relativePath}: System 与 Project 的 renderer contribution 不得静态携带预览 renderer；Office 预览只由 Office Mod 贡献。`
          )
        }
        if (isRendererBuildSource(relativePath)) {
          for (const specifier of extractImports(source)) {
            const target = resolveLocalModImportTarget(context.rootDir, file, specifier)
            if (
              target?.startsWith('src/mods/office/renderer') &&
              !relativePath.startsWith(OfficeRendererRoot)
            ) {
              section.add(
                `${relativePath}: Office renderer 实现只能由 Office contribution 导入；System、Project 与 Host 统一消费 rendererCatalog。`
              )
            }
            if (!target || !isForbiddenRendererModTarget(target)) continue
            section.add(
              `${relativePath}: renderer 构建不得导入 Mod 的 ${specifier}；只能使用 identity、contracts、renderer 实现或 rendererCatalog。`
            )
          }
        }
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
          relativePath.startsWith('src/main/workspace/crew/') &&
          KernelWorkspaceCrewImportPattern.test(source)
        ) {
          section.add(
            `${relativePath}: Workspace Crew 是 Desktop 产品会话语义，不得从 Agent Runtime 导入。`
          )
        }
      }
    }

    for (const retiredDirectory of [
      ...RetiredMainBusinessDirectories,
      ...RetiredRendererBusinessDirectories,
    ]) {
      if (!existsSync(resolve(context.rootDir, retiredDirectory))) continue
      section.add(
        `${retiredDirectory}: 该业务目录已迁入 src/mods/<id>，不得在 Desktop Host 中重建第二份。`
      )
    }

    for (const retiredFile of RetiredMainBusinessFiles) {
      if (!existsSync(resolve(context.rootDir, retiredFile))) continue
      section.add(`${retiredFile}: 该实现已迁入独立 Mod，不得在 Desktop main Host 中重建。`)
    }

    for (const retiredFile of RetiredRendererBusinessFiles) {
      if (!existsSync(resolve(context.rootDir, retiredFile))) continue
      section.add(`${retiredFile}: CLI Connectors renderer 已迁入官方 Mod，不得在 Host 中重建。`)
    }

    for (const retiredFile of RetiredFlaggedTasksRendererFiles) {
      if (!existsSync(resolve(context.rootDir, retiredFile))) continue
      section.add(
        `${retiredFile}: 建议任务对话卡与状态镜像已迁入官方 Mod，不得在 renderer Host 中重建。`
      )
    }

    const modsDirectory = resolve(context.rootDir, 'src/mods')
    if (!existsSync(modsDirectory)) {
      section.add('src/mods: Desktop 缺少官方 Mod 源码根目录。')
    } else {
      const modDirectories = readdirSync(modsDirectory, { withFileTypes: true }).filter((entry) =>
        entry.isDirectory()
      )
      for (const modDirectory of modDirectories) {
        const relativeModDirectory = `src/mods/${modDirectory.name}`
        for (const requiredFile of [
          'manifest.ts',
          'index.ts',
          'main/contribution.ts',
          'main/index.ts',
          'renderer/index.ts',
        ]) {
          if (existsSync(resolve(modsDirectory, modDirectory.name, requiredFile))) continue
          section.add(`${relativeModDirectory}: 缺少必需入口 ${requiredFile}。`)
        }
        const rendererRoot = resolve(modsDirectory, modDirectory.name, 'renderer')
        if (
          !existsSync(resolve(rendererRoot, 'contribution.ts')) &&
          !existsSync(resolve(rendererRoot, 'contribution.tsx'))
        ) {
          section.add(
            `${relativeModDirectory}: 缺少必需入口 renderer/contribution.ts 或 renderer/contribution.tsx。`
          )
        }
      }
    }

    const packageJsonPath = resolve(context.rootDir, 'package.json')
    if (!existsSync(packageJsonPath)) return
    const packageSource = context.cache.readSource(packageJsonPath)
    for (const packageName of ['@velaros-ai/project', '@velaros-ai/browser']) {
      if (packageSource.includes(`"${packageName}"`)) continue
      section.add(`package.json: Desktop 缺少注入能力包 ${packageName}。`)
    }
  },
})

export { capabilityOwnershipBoundary }
