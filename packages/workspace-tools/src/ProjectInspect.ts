import { z } from 'zod'

import { logRuntime } from '@velaros/core/logger'

import { runWithDirectory } from './Helpers'
import type { VelaTool } from './Types'

const log = logRuntime.tag('ProjectInspectTools')

type JsonObject = Record<string, unknown>

async function readJsonFile(
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1],
  path: string
): Promise<Nullable<JsonObject>> {
  try {
    const kernel = await ctx.workspace.kernel()
    const result = await kernel.read({ path, maxBytes: 300_000 })
    return JSON.parse(result.content ?? '{}') as JsonObject
  } catch (error) {
    log.debug('读取项目 JSON 文件失败，按不存在处理', {
      path,
      error: String(error),
    })
    return null
  }
}

async function fileExists(
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1],
  path: string
): Promise<boolean> {
  try {
    const kernel = await ctx.workspace.kernel()
    const result = await kernel.read({ path, maxBytes: 1 })
    return result.snapshot.exists && !result.snapshot.isDirectory
  } catch (error) {
    log.debug('探测项目文件存在性失败，按不存在处理', {
      path,
      error: String(error),
    })
    return false
  }
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )
}

function detectScriptGroups(scripts: Record<string, string>): Record<string, string[]> {
  const groups = {
    dev: ['dev', 'start', 'serve', 'preview'].filter((name) => scripts[name]),
    build: Object.keys(scripts).filter((name) => /build|compile|bundle/i.test(name)),
    typecheck: Object.keys(scripts).filter(
      (name) => /type-?check|tsc/i.test(name) || /\btsc\b/.test(scripts[name])
    ),
    lint: Object.keys(scripts).filter((name) => /lint/i.test(name)),
    test: Object.keys(scripts).filter(
      (name) =>
        /test|spec|vitest|jest|playwright|e2e/i.test(name) ||
        /vitest|jest|playwright|bun test|node --test/.test(scripts[name])
    ),
    format: Object.keys(scripts).filter((name) => /format|prettier/i.test(name)),
  }
  return groups
}

function packageRunCommand(packageManager: Nullable<string>, scriptName: string): string {
  if (packageManager === 'bun') return `bun run ${scriptName}`
  if (packageManager === 'pnpm') return `pnpm ${scriptName}`
  if (packageManager === 'yarn') return `yarn ${scriptName}`
  return `npm run ${scriptName}`
}

function detectNotablePackages(pkg: JsonObject): string[] {
  const deps = {
    ...asStringRecord(pkg.dependencies),
    ...asStringRecord(pkg.devDependencies),
  }
  return [
    'typescript',
    'react',
    'next',
    'vue',
    'vite',
    'vitest',
    'jest',
    'playwright',
    'electron',
    'eslint',
    'prettier',
    'tailwindcss',
    'tsup',
    'rollup',
    'webpack',
  ].filter((name) => deps[name])
}

async function buildJsTsProjectProfile(
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1],
  packageManager: Nullable<string>
): Promise<Record<string, unknown>> {
  const pkg = await readJsonFile(ctx, 'package.json')
  const tsconfig = await readJsonFile(ctx, 'tsconfig.json')
  const scripts = asStringRecord(pkg?.scripts)
  const configCandidates = [
    'tsconfig.json',
    'tsconfig.node.json',
    'tsconfig.web.json',
    'vite.config.ts',
    'vite.config.js',
    'next.config.js',
    'next.config.mjs',
    'eslint.config.js',
    'eslint.config.mjs',
    'eslint.config.ts',
    '.eslintrc.json',
    'prettier.config.js',
    '.prettierrc',
    'tailwind.config.ts',
    'tailwind.config.js',
  ]
  const configFiles = (
    await Promise.all(
      configCandidates.map(async (path) => ((await fileExists(ctx, path)) ? path : null))
    )
  ).filter((path): path is string => path != null)
  const compilerOptions =
    tsconfig?.compilerOptions && typeof tsconfig.compilerOptions === 'object'
      ? (tsconfig.compilerOptions as JsonObject)
      : {}
  const paths =
    compilerOptions.paths &&
    typeof compilerOptions.paths === 'object' &&
    !Array.isArray(compilerOptions.paths)
      ? Object.keys(compilerOptions.paths)
      : []
  const scriptGroups = detectScriptGroups(scripts)

  return {
    package: pkg
      ? {
          type: typeof pkg.type === 'string' ? pkg.type : null,
          workspaces: Array.isArray(pkg.workspaces) ? pkg.workspaces : null,
          notablePackages: detectNotablePackages(pkg),
          dependencyCount: Object.keys(asStringRecord(pkg.dependencies)).length,
          devDependencyCount: Object.keys(asStringRecord(pkg.devDependencies)).length,
        }
      : null,
    scripts: Object.entries(scripts).map(([name, command]) => ({
      name,
      command,
      run: packageRunCommand(packageManager, name),
    })),
    scriptGroups,
    configFiles,
    tsconfig: tsconfig
      ? {
          strict: (isPresent(compilerOptions.strict) ? compilerOptions.strict : null),
          jsx: (isPresent(compilerOptions.jsx) ? compilerOptions.jsx : null),
          module: (isPresent(compilerOptions.module) ? compilerOptions.module : null),
          moduleResolution: (isPresent(compilerOptions.moduleResolution) ? compilerOptions.moduleResolution : null),
          baseUrl: (isPresent(compilerOptions.baseUrl) ? compilerOptions.baseUrl : null),
          pathAliases: paths,
        }
      : null,
  }
}

/** 获取当前项目类型、脚本和包管理器等基础信息。 */
const getProjectInfo: VelaTool<{ cwd?: string }> = {
  description:
    '检查当前工作区的通用工程信息。' +
    '会返回根目录、检测到的项目类型与标记文件，并在适用时补充包管理器、包名、脚本和 JS/TS 配置画像。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 项目信息按 cwd 视角检测，可用于 monorepo 子项目。
    return runWithDirectory(ctx, cwd, async () => {
      const info = await ctx.workspace.getProjectInfo()
      return {
        ...info,
        rootPath: ctx.workspace.getRootPath(),
        jsTs: await buildJsTsProjectProfile(ctx, info.packageManager),
      }
    })
  },
}

/** 项目检查类工具出口。 */
const codingProjectInspectTools = {
  get_project_info: getProjectInfo,
}

export { codingProjectInspectTools }
