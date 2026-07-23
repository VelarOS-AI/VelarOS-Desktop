/**
 * 用途：kernel 簇 import 方向棘轮（并行防踩踏三层机械门之二，见 docs/ecosystem-repo-topology.md §七
 * 铺路四规则 #1）。
 *
 * kernel 簇的包（终局 velaros-kernel 仓）必须 host 无关：禁 import electron / @electron/*，
 * 禁 import Desktop 传输包与 renderer/main 别名路径。基线为零违规（agent-runtime 等今天已零 electron），
 * 锁死现状——违规计数只减不增。仿 workbenchProductBoundary 模板。
 */
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros/arch-guard/plugin'
import { collectFiles, normalizePathSeparators, stripCodeComments } from '@velaros/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])

// kernel 簇包（相对仓根的 package 目录）；均须 host 无关、零 Electron。
// memory 簇单列，其零 import 棘轮由 memory 专属规则维护（topology §六 Step0），不并入本表。
const KernelClusterPackages = [
  'packages/agent-runtime',
  'packages/kernel-protocol',
  'packages/core',
  'packages/model-runtime',
  'packages/workspace',
  'packages/system-tools',
  'packages/office-tools',
  'packages/computer-tools',
  'packages/computer-runtime',
  'packages/cli',
] as const

// 禁止的 host 耦合 import：electron 值/类型导入、Desktop 传输包 @velaros/ipc、Desktop
// renderer/main 别名。每个分支都以闭合引号收尾，避免误伤 `electron-store` 之类前缀同形的包名。
const ForbiddenHostImportPattern =
  /(?:from\s+|import\s*\(|require\()\s*['"](?:electron(?:\/[^'"]*)?|@electron\/[^'"]*|@velaros\/ipc(?:\/[^'"]*)?|@(?:components|features|hooks|pages|styles|shared)\/[^'"]*|@\/[^'"]*|@preload|@main\/[^'"]*)['"]/

const kernelClusterBoundary = defineCheck({
  id: 'velaros/kernel-cluster-boundary',
  title: 'Kernel Cluster Boundary',
  description:
    'kernel 簇的包必须 host 无关，禁止 import electron / @electron/* 或 Desktop 传输与 renderer/main 路径；基线为零违规，锁死现状。',
  verifies: [
    'kernel 簇包是否 import electron 或 @electron/*。',
    'kernel 簇包是否反向依赖 Desktop 传输（@velaros/ipc）或 renderer/main 别名。',
  ],
  tags: ['velaros', 'kernel', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Kernel cluster boundary')

    for (const packageDir of KernelClusterPackages) {
      const sourceDir = resolve(context.rootDir, packageDir, 'src')
      if (!existsSync(sourceDir)) continue

      for (const file of collectFiles(sourceDir, SourceExtensions)) {
        const source = stripCodeComments(context.cache.readSource(file))
        const lines = source.split('\n')
        const relativeFile = normalizePathSeparators(relative(context.rootDir, file))

        for (const [index, line] of lines.entries()) {
          if (!ForbiddenHostImportPattern.test(line)) continue
          section.add(
            `${relativeFile}:${index + 1}: kernel 簇必须 host 无关，禁止 import electron/@electron 或 Desktop 传输与 renderer/main 路径。`
          )
        }
      }
    }
  },
})

export { kernelClusterBoundary }
