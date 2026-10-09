// 用途：集中登记低频 root package scripts 的完整执行命令。
const FULL_ROOT_SCRIPT_COMMANDS = new Map([
  ['check:main-runtime-boundary', 'node scripts/checks/mainRuntimeBoundary.mjs'],
  ['prepare', 'husky'],
  ['dev', 'node scripts/dev/devFast.mjs'],
  ['dev:auto', 'node scripts/dev/devFast.mjs --auto-restart-main'],
  ['dev:main-build', 'node scripts/dev/devFast.mjs --build-only'],
  ['dev:smoke', 'node scripts/dev/devElectronSmoke.mjs'],
  ['dev:sourcemap', 'node scripts/dev/devFast.mjs --sourcemap'],
  [
    'build',
    'bun run check && electron-vite build && node scripts/build/verifyElectronOutput.mjs && node scripts/build/checkBundleBudgets.mjs',
  ],
  ['build:incremental', 'node scripts/build/buildIncremental.mjs'],
  ['build:computer-use', 'node scripts/build/packageComputerUseResources.mjs'],
  ['build:plugins', 'node scripts/build/packagePluginArtifacts.mjs'],
  ['build:icon', 'node scripts/build/generateAppIcon.mjs'],
  ['check:conversation-runtime', 'node scripts/checks/conversationRuntime.mjs'],
  ['check:bundle-budget', 'node scripts/build/checkBundleBudgets.mjs'],
  [
    'package:mac',
    'node scripts/build/assertNativePackageHost.mjs darwin && bun run scripts:run check:release && electron-vite build && node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && node scripts/build/runElectronBuilder.mjs --mac --publish never && node scripts/build/verifyMacLaunch.mjs && node scripts/build/finalizeMacDmg.mjs',
  ],
  [
    'package:win',
    'node scripts/build/assertNativePackageHost.mjs win32 && bun run scripts:run check:release && electron-vite build && node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && node scripts/build/runElectronBuilder.mjs --win --publish never',
  ],
  [
    'package:linux',
    'node scripts/build/assertNativePackageHost.mjs linux && bun run scripts:run check:release && electron-vite build && node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && node scripts/build/runElectronBuilder.mjs --linux --publish never',
  ],
  [
    'package:dir',
    'node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && node scripts/build/runElectronBuilder.mjs --dir --publish never',
  ],
  ['release', 'node scripts/publishing/releaseLocalMacCandidates.mjs'],
  ['release:candidates', 'node scripts/publishing/publishReleaseCandidates.mjs'],
  ['scripts:help', 'node scripts/package-scripts/help.mjs'],
  ['scripts:run', 'node scripts/package-scripts/run.mjs'],
  ['test', 'bun run --cwd packages/arch-guard-velaros build && node scripts/checks/runTests.mjs'],
  ['hooks', 'node scripts/tools/velar-hooks.mjs'],
  [
    // 平台 schema、协议快照与 UI 契约门由 VelarOS-Platform 各 owner 包自持。
    'check',
    'node scripts/package-scripts/run.mjs check:main-runtime-boundary && node scripts/package-scripts/run.mjs check:architecture && node scripts/package-scripts/run.mjs check:scripts && node scripts/package-scripts/run.mjs check:script-contract && node scripts/package-scripts/run.mjs check:typecheck-partitions && node scripts/package-scripts/run.mjs check:chat-stream-recovery && node scripts/package-scripts/run.mjs check:sibling-sources && node scripts/package-scripts/run.mjs check:renderer-agent && node scripts/package-scripts/run.mjs check:renderer-model && node scripts/package-scripts/run.mjs check:conversation-runtime && node scripts/package-scripts/run.mjs check:dead-exports && node scripts/package-scripts/run.mjs check:unreachable-sources && node scripts/package-scripts/run.mjs check:i18n-unused && node scripts/package-scripts/run.mjs check:css-modules && node scripts/package-scripts/run.mjs check:normalize-keys && node scripts/package-scripts/run.mjs check:ipc-surface && node scripts/package-scripts/run.mjs check:ipc-risk && node scripts/package-scripts/run.mjs check:silent-catch && node scripts/package-scripts/run.mjs check:main-user-copy && node scripts/package-scripts/run.mjs lint && node scripts/package-scripts/run.mjs check:format && node scripts/package-scripts/run.mjs typecheck',
  ],
  [
    'check:release',
    'node scripts/package-scripts/run.mjs check:conversation-runtime && node scripts/package-scripts/run.mjs typecheck && node scripts/package-scripts/run.mjs check:architecture && git diff --check',
  ],
  // arch-guard 不用基线：error 级规则对存量同样生效。
  [
    'check:architecture',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard run',
  ],
  [
    'check:architecture:fix',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard run --fix --log-level info',
  ],
  ['check:scripts', 'node scripts/checks/scriptPurposeComments.mjs'],
  ['check:script-contract', 'node scripts/checks/rootPackageScriptContract.mjs'],
  ['check:typecheck-partitions', 'node scripts/checks/typecheckPartitions.mjs'],
  ['check:chat-stream-recovery', 'bun scripts/checks/chatStreamRecovery.mjs'],
  ['check:sibling-sources', 'node scripts/checks/noSiblingSourceDependencies.mjs'],
  ['check:renderer-agent', 'node scripts/checks/rendererAgentBoundary.mjs'],
  ['check:renderer-model', 'node scripts/checks/rendererModelBoundary.mjs'],
  // 零容忍：只在本文件内用却 export 的名字一律报错；:fix 自动去掉多余的 export。
  ['check:dead-exports', 'bun scripts/checks/deadExports.mjs'],
  ['check:dead-exports:fix', 'bun scripts/checks/deadExports.mjs --fix'],
  // 死导出的文件版：从各进程入口走不到的源文件一律报错。
  ['check:unreachable-sources', 'node scripts/checks/unreachableSources.mjs'],
  // 渲染层文案表里没有静态引用的 key 一律报错；cleanup:i18n:write 删掉它们。
  ['check:i18n-unused', 'node scripts/maintenance/cleanupUnusedI18nKeys.mjs --check'],
  // CSS Module 的名字对得上：样式里的类有组件用，组件引用的类、样式引用的动画有定义。
  ['check:css-modules', 'node scripts/checks/cssModuleClasses.mjs'],
  // 棘轮探针：归一化器返回键集必须穷举其声明返回类型（白名单归一 + 可选字段 = 静默丢数据）。
  ['check:normalize-keys', 'node scripts/checks/normalizeKeyCoverage.mjs'],
  ['check:normalize-keys:update', 'node scripts/checks/normalizeKeyCoverage.mjs --update'],
  // 死接口门：每条 IPC 通道两侧都要有人用，渲染端门面的每个方法都要有调用方。
  ['check:ipc-surface', 'node scripts/checks/ipcSurface.mjs'],
  // 安全边界门：每条 renderer request 通道必须显式分级，高危通道必须有 zod 参数 schema。
  ['check:ipc-risk', 'node scripts/checks/ipcRiskClassification.mjs'],
  ['check:ipc-risk:update', 'node scripts/checks/ipcRiskClassification.mjs --update'],
  // 棘轮探针：静默吞错逃生口逐文件冻结，只准降不准升（arch-guard 那份基线被 .gitignore 掉了，不进 git）。
  ['check:silent-catch', 'node scripts/checks/silentCatchRatchet.mjs'],
  ['check:silent-catch:update', 'node scripts/checks/silentCatchRatchet.mjs --update'],
  ['check:main-user-copy', 'node scripts/checks/mainUserFacingCopyRatchet.mjs'],
  ['check:main-user-copy:update', 'node scripts/checks/mainUserFacingCopyRatchet.mjs --update'],
  // 规则集与 Platform、UI 同一份（eslint/_shared.config.mjs）；--quiet 只收 error。
  ['lint', 'eslint . --quiet'],
  ['lint:fix', 'eslint . --quiet --fix'],
  // 全仓已按 Prettier 排版；排除项见 .prettierignore。
  ['check:format', 'prettier --check .'],
  ['typecheck:node', 'node scripts/typecheck/runTypecheckPartitions.mjs --group node'],
  ['typecheck:web', 'node scripts/typecheck/runTypecheckPartitions.mjs --group web'],
  ['typecheck', 'node scripts/typecheck/runTypecheckPartitions.mjs'],
  ['cleanup:i18n', 'node scripts/maintenance/cleanupUnusedI18nKeys.mjs'],
  ['cleanup:i18n:write', 'node scripts/maintenance/cleanupUnusedI18nKeys.mjs --write'],
  ['format', 'prettier --write .'],
])

// package.json 只暴露日常入口；低频命令统一经 scripts:run 调用。
// 这份集合与上方命令表共同构成根脚本的唯一契约来源。
const ROOT_PACKAGE_DIRECT_SCRIPT_NAMES = new Set([
  'scripts:help',
  'scripts:run',
  'test',
  'prepare',
  'dev',
  'build',
  'build:incremental',
  'release',
  'check',
  'lint',
  'typecheck',
  'format',
])

function getFullRootScriptEntries() {
  return [...FULL_ROOT_SCRIPT_COMMANDS.entries()]
}

function getFullRootScriptCommand(scriptName) {
  return FULL_ROOT_SCRIPT_COMMANDS.get(scriptName) ?? null
}

export { ROOT_PACKAGE_DIRECT_SCRIPT_NAMES, getFullRootScriptCommand, getFullRootScriptEntries }
