import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros/arch-guard/plugin'
import {
  collectFiles,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros/arch-guard/plugin'

import { VelarosPaths } from '../../paths'

const SourceExtensions = new Set(['.ts', '.tsx'])
const DirectDesktopTransportPattern =
  /(?:from\s+|import\s*\()\s*['"](?:@\/ipc|@velaros\/ipc|(?:\.\.\/)+ipc(?:\/index)?)['"]/
const DirectDesktopLocalizationPattern = /(?:from\s+|import\s*\()\s*['"]@\/i18n(?:\/[^'"]*)?['"]/
const DirectDesktopProductRuntimePattern =
  /(?:from\s+|import\s*\()\s*['"](?:@hooks\/chat(?:\/[^'"]*)?|@\/features\/(?:agentSurface|chat)(?:\/[^'"]*)?|@components\/chat\/browser(?:\/[^'"]*)?)['"]/
const DesktopImplementationImportPattern =
  /(?:from\s+|import\s*\()\s*['"](?:@\/|@components\/|@features\/|@hooks\/|@pages\/|@styles\/|@velaros\/ipc|@business(?:\/|['"])|@utils(?:\/|['"]))/

/**
 * 迁移棘轮：Workbench 产品件在迁入 @velaros/workbench 前仍残留的 Desktop 实现耦合类别。
 *
 * IPC / i18n / chat-agent-browser 三类反向依赖已经清零（另有专门 pattern 硬拦）；本表覆盖阻塞物理
 * 迁移的下一梯队——桌面 CSS Module、桌面通用 hooks、桌面 runtime 适配器、桌面组件 / utils / 页面。
 * 每个仍耦合的文件记一条稳定 fingerprint（按文件名，不含行号）违规，存量进 baseline 逐条豁免；
 * 新增耦合文件即红，文件迁出后 baseline 条目自然 stale。基线只减不增 = 残留趋零的机械保证。
 */
const WorkbenchResidualDesktopCouplings: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'CSS Module', pattern: /\.module\.css['"]/ },
  { label: '@hooks', pattern: /(?:from\s+|import\s*\()\s*['"]@hooks\// },
  { label: '@/runtime', pattern: /(?:from\s+|import\s*\()\s*['"]@\/runtime\// },
  { label: '@components', pattern: /(?:from\s+|import\s*\()\s*['"]@components\// },
  { label: '@utils', pattern: /(?:from\s+|import\s*\()\s*['"]@utils(?:\/|['"])/ },
  { label: '@business', pattern: /(?:from\s+|import\s*\()\s*['"]@business(?:\/|['"])/ },
  { label: '@pages', pattern: /(?:from\s+|import\s*\()\s*['"]@pages\// },
]

function collectWorkbenchResidualDesktopCoupling(source: string): string[] {
  return WorkbenchResidualDesktopCouplings.filter(({ pattern }) => pattern.test(source)).map(
    ({ label }) => label
  )
}

const workbenchProductBoundary = defineCheck({
  id: 'velaros/workbench-product-boundary',
  title: 'Workbench Product Boundary',
  description:
    'Workbench 产品代码必须通过可替换 Host/Kernel 端口访问宿主，禁止直接依赖 Desktop renderer IPC。',
  verifies: [
    'Workbench feature 是否直接 import Desktop renderer IPC。',
    'Workbench feature 是否通过产品本地化端口而不是 Desktop i18n。',
    'Desktop 传输是否被收口到 runtime/workbench 适配器。',
    '独立 @velaros/workbench 包所需的 Host/Kernel 端口是否存在。',
    '@velaros/workbench 包是否反向 import Desktop renderer 实现。',
  ],
  tags: ['velaros', 'workbench', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const workbenchDir = resolve(context.rootDir, VelarosPaths.rendererWorkbenchFeatureDir)
    const section = report.section('Workbench product boundary')

    if (!existsSync(workbenchDir)) return

    for (const file of collectFiles(workbenchDir, SourceExtensions)) {
      const source = stripCodeComments(context.cache.readSource(file))
      const lines = source.split('\n')
      const relativeFile = normalizePathSeparators(relative(context.rootDir, file))

      for (const [index, line] of lines.entries()) {
        if (DirectDesktopTransportPattern.test(line)) {
          section.add(
            `${relativeFile}:${index + 1}: Workbench 不得直接依赖 Desktop renderer IPC；请通过 @velaros/workbench/host。`
          )
        }
        if (DirectDesktopLocalizationPattern.test(line)) {
          section.add(
            `${relativeFile}:${index + 1}: Workbench 不得直接依赖 Desktop i18n；请通过 @velaros/workbench/i18n。`
          )
        }
        if (DirectDesktopProductRuntimePattern.test(line)) {
          section.add(
            `${relativeFile}:${index + 1}: Workbench 不得直接依赖 Desktop Chat/Agent/Browser 实现；请通过 composition contract。`
          )
        }
      }

      const residualCoupling = collectWorkbenchResidualDesktopCoupling(source)
      if (residualCoupling.length > 0) {
        section.add({
          ruleId: 'residual-desktop-coupling',
          file: relativeFile,
          fingerprintInput: `workbench-residual-desktop-coupling::${relativeFile}`,
          message: `${relativeFile}: Workbench 产品件仍耦合 Desktop 实现（${residualCoupling.join(
            ' / '
          )}）；迁入 @velaros/workbench 前需改由 Host/Composition 端口注入或产品自持样式。棘轮基线只减不增，新增耦合文件即红。`,
        })
      }
    }

    const packageDir = resolve(context.rootDir, 'packages/workbench')
    const packageSourceDir = resolve(packageDir, 'src')
    const hostFile = resolve(packageSourceDir, 'host/WorkbenchHost.ts')
    if (!existsSync(hostFile)) {
      section.add(
        'packages/workbench/src/host/WorkbenchHost.ts: 缺少可替换的 Workbench Host/Kernel 端口。'
      )
    }

    if (!existsSync(resolve(packageDir, 'package.json'))) {
      section.add('packages/workbench/package.json: Workbench 必须具有独立项目和构建边界。')
    }

    if (existsSync(packageSourceDir)) {
      for (const file of collectFiles(packageSourceDir, SourceExtensions)) {
        const source = stripCodeComments(context.cache.readSource(file))
        const lines = source.split('\n')
        const relativeFile = normalizePathSeparators(relative(context.rootDir, file))

        for (const [index, line] of lines.entries()) {
          if (!DesktopImplementationImportPattern.test(line)) continue
          section.add(
            `${relativeFile}:${index + 1}: @velaros/workbench 不得反向 import Desktop renderer 实现。`
          )
        }
      }
    }

    const desktopAdapterFile = resolve(
      context.rootDir,
      'apps/desktop/src/renderer/src/runtime/workbench/installDesktopWorkbenchHost.ts'
    )
    if (!existsSync(desktopAdapterFile)) {
      section.add(
        'apps/desktop/src/renderer/src/runtime/workbench/installDesktopWorkbenchHost.ts: Desktop 必须在产品边界外提供适配器。'
      )
    }

    const localizationPortFile = resolve(packageSourceDir, 'i18n/WorkbenchLocalizationProvider.tsx')
    if (!existsSync(localizationPortFile)) {
      section.add(
        'packages/workbench/src/i18n/WorkbenchLocalizationProvider.tsx: 缺少 Workbench 产品本地化端口。'
      )
    }

    const desktopLocalizationAdapterFile = resolve(
      context.rootDir,
      'apps/desktop/src/renderer/src/runtime/workbench/createDesktopWorkbenchLocalization.ts'
    )
    if (!existsSync(desktopLocalizationAdapterFile)) {
      section.add(
        'apps/desktop/src/renderer/src/runtime/workbench/createDesktopWorkbenchLocalization.ts: Desktop 必须在产品边界外适配 Workbench 本地化。'
      )
    }

    const desktopChatAdapterFile = resolve(
      context.rootDir,
      'apps/desktop/src/renderer/src/runtime/workbench/chat/desktopWorkbenchChatAdapter.ts'
    )
    if (!existsSync(desktopChatAdapterFile)) {
      section.add(
        'apps/desktop/src/renderer/src/runtime/workbench/chat/desktopWorkbenchChatAdapter.ts: Desktop 必须投影 Workbench Chat Provider。'
      )
    }

    const chatProviderFile = resolve(packageSourceDir, 'composition/WorkbenchChatProvider.tsx')
    if (!existsSync(chatProviderFile)) {
      section.add(
        'packages/workbench/src/composition/WorkbenchChatProvider.tsx: 缺少 Workbench Chat composition contract。'
      )
    }
  },
})

export { workbenchProductBoundary }
