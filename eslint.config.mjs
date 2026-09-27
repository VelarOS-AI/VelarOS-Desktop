// VelarOS-Desktop 根 eslint 配置。
//
// 规则集与 Platform、UI 同一份：eslint/_shared.config.mjs 原样取自 Platform（三仓保持一致，改规则先改那边
// 再同步过来）。本文件只放 Desktop 自己的部分：
//   ① 类型感知解析沿用类型检查的四个分区（scripts/typecheck/partitions.mjs）——主进程、渲染进程各带一份
//      测试，每个文件落到包含它的那一份程序里，别名与 lib 跟 typecheck 一致；
//   ② 渲染进程加 React Hooks 规则；
//   ③ 仓库特有的忽略与豁免。

import reactHooks from 'eslint-plugin-react-hooks'

import { commonRules, createDomainConfig } from './eslint/_shared.config.mjs'
import { TypecheckPartitions } from './scripts/typecheck/partitions.mjs'

const RepoRoot = import.meta.dirname

// import 分组照共享规则，只把「本仓别名」那一组换成 Desktop 自己的三个源码别名（定义在 tsconfig 的 paths）。
const [, sharedImportSort] = commonRules['simple-import-sort/imports']
const ImportSortGroups = sharedImportSort.groups.map((group) =>
  group.includes('^@/') ? ['^@shared/', '^@main/', '^@/'] : group
)

const TypecheckProjects = [
  ...TypecheckPartitions.map((partition) => `./${partition.config}`),
  // arch-guard 插件包自带一份程序，不在类型检查分区里
  './packages/arch-guard-velaros/tsconfig.json',
]

export default createDomainConfig({
  rootDir: RepoRoot,
  ignores: [
    '.github/**',
    '.husky/**',
    '.idea/**',
    // agent-lab 跑分档案（含被测 agent 生成的临时工作区源码）、打包资源与产物
    'artifacts/**',
    'build/**',
    'resources/**',
    'scratchpad/**',
    'docs/**',
    'patches/**',
    'src/renderer/public/**',
    'eslint/**',
    'eslint.config.mjs',
  ],
  extraBlocks: [
    {
      files: ['**/*.{ts,tsx}'],
      ignores: ['**/*.d.ts'],
      languageOptions: {
        parserOptions: {
          project: TypecheckProjects,
          tsconfigRootDir: RepoRoot,
        },
      },
    },
    {
      files: ['src/renderer/**/*.{ts,tsx}', 'tests/src/renderer/**/*.{ts,tsx}'],
      plugins: { 'react-hooks': reactHooks },
      rules: {
        'react-hooks/rules-of-hooks': 'error',
        // 与 UI 仓同一口径：它抓得到真实的陈旧闭包，但对 ref 与稳定函数有假阳性，
        // 直接 error 会逼人往依赖里塞无效项；lint 用 --quiet 只收 error。
        'react-hooks/exhaustive-deps': 'warn',
      },
    },
    {
      rules: { 'simple-import-sort/imports': ['error', { groups: ImportSortGroups }] },
    },
    {
      // 调试面板就是往控制台打东西的
      files: ['src/renderer/src/utils/debug/**/*.{ts,tsx}'],
      rules: { 'no-console': 'off' },
    },
  ],
})
