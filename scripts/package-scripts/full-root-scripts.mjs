// 用途：集中登记低频 root package scripts 的完整执行命令。
const FULL_ROOT_SCRIPT_COMMANDS = new Map([
  [
    'check:document-renderer',
    'bun run --cwd packages/document-renderer test && node --test scripts/document-renderer/*.test.mjs && bun run scripts:run check:module-ownership',
  ],
  [
    'check:module-ownership',
    'bun scripts/ownership/check-module-ownership.mjs',
  ],
  [
    'build:document-renderer',
    'bun run --cwd packages/document-renderer build',
  ],
  [
    'release:document-renderer',
    'node scripts/document-renderer/release-product.mjs',
  ],
  [
    'release:document-renderer:mac',
    'node scripts/document-renderer/release-product.mjs --local-macos',
  ],
  [
    'release:document-renderer:win',
    'node scripts/document-renderer/release-product.mjs --local-windows',
  ],
  [
    'release:document-renderer:linux',
    'node scripts/document-renderer/release-product.mjs --local-linux',
  ],

  ['postinstall', 'electron-rebuild -f -w better-sqlite3'],
  ['prepare', 'husky'],
  ['dev', 'node scripts/dev/devFast.mjs'],
  ['dev:auto', 'node scripts/dev/devFast.mjs --auto-restart-main'],
  ['dev:bind-data-component', 'node scripts/dev/devFast.mjs --bind-data-component'],
  ['dev:main-build', 'node scripts/dev/devFast.mjs --build-only'],
  ['dev:smoke', 'node scripts/dev/devElectronSmoke.mjs'],
  ['dev:startup-profile', 'node scripts/dev/devStartupProfile.mjs'],
  ['dev:sourcemap', 'node scripts/dev/devFast.mjs --sourcemap'],
  [
    'build',
    'bun run check && electron-vite build && node scripts/build/verifyElectronOutput.mjs && node scripts/build/checkBundleBudgets.mjs',
  ],
  ['build:incremental', 'node scripts/build/buildIncremental.mjs'],
  // headless sidecar-host 的自包含产物（build/sidecar-host/）；跑在裸 Node 上，不进 Electron 打包链。
  ['build:sidecar', 'bun scripts/build/buildSidecarHost.mjs'],
  ['build:icon', 'node scripts/build/generateAppIcon.mjs'],
  ['build:packages', 'node scripts/build/buildPackageTopology.mjs'],
  ['check:project-prompts', 'node scripts/checks/projectPrompts.mjs'],
  ['check:bundle-budget', 'node scripts/build/checkBundleBudgets.mjs'],
  [
    'package:mac',
    'node scripts/build/assertNativePackageHost.mjs darwin && bun run scripts:run release:1.0 && bun scripts/build/packageBundledMods.mjs && electron-vite build && node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && node scripts/build/runElectronBuilder.mjs --mac --publish never && node scripts/build/verifyMacLaunch.mjs && node scripts/build/finalizeMacDmg.mjs',
  ],
  [
    'package:win',
    'node scripts/build/assertNativePackageHost.mjs win32 && bun run scripts:run release:1.0 && bun scripts/build/packageBundledMods.mjs && electron-vite build && node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && node scripts/build/runElectronBuilder.mjs --win --publish never',
  ],
  [
    'package:linux',
    'node scripts/build/assertNativePackageHost.mjs linux && bun run scripts:run release:1.0 && bun scripts/build/packageBundledMods.mjs && electron-vite build && node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && node scripts/build/runElectronBuilder.mjs --linux --publish never',
  ],
  [
    'package:dir',
    'bun scripts/build/packageBundledMods.mjs && node scripts/build/checkBundleBudgets.mjs && node scripts/build/releaseSecurity.mjs && node scripts/build/runElectronBuilder.mjs --dir --publish never',
  ],
  ['package:bundle', 'node scripts/build/packageDistributionBundle.mjs'],
  ['release:mac', 'bun run scripts:run package:mac && bun run scripts:run package:bundle'],
  ['release', 'node scripts/package-scripts/run.mjs release:local-mac'],
  ['release:candidates', 'node scripts/publishing/publishReleaseCandidates.mjs'],
  ['release:local-mac', 'node scripts/publishing/releaseLocalMacCandidates.mjs'],
  ['release:one-click', 'node scripts/publishing/dispatchReleaseCandidates.mjs'],
  ['plugins:build', 'node scripts/build/buildResourcePlugins.mjs'],
  ['plugins:archive', 'node scripts/build/packagePluginArtifacts.mjs'],
  ['plugins:prepare:whisper', 'node scripts/build/packageWhisperResources.mjs'],
  ['skills:archive', 'node scripts/build/packageSkillMarket.mjs'],
  ['mods:archive', 'bun scripts/build/packageOfficialModMarket.mjs'],
  ['scripts:help', 'node scripts/package-scripts/help.mjs'],
  ['scripts:run', 'node scripts/package-scripts/run.mjs'],
  ['agent-lab', 'bun src/devtools/agent-lab/cli.ts'],
  ['test', 'node scripts/checks/runMaintained.mjs'],
  ['analyze:tools', 'bun --conditions=source scripts/tools/analyzeToolUsage.mjs'],
  ['session-ledger-lab', 'bun --conditions=source scripts/harness/session-ledger/run.mjs'],
  ['hooks', 'node scripts/tools/velar-hooks.mjs'],
  [
    // 平台 schema、协议快照与 UI 契约门由 VelarOS-Platform 各 owner 包自持。
    'check',
    'node scripts/package-scripts/run.mjs check:architecture && node scripts/package-scripts/run.mjs check:scripts && node scripts/package-scripts/run.mjs check:script-contract && node scripts/package-scripts/run.mjs check:typecheck-partitions && node scripts/package-scripts/run.mjs check:chat-stream-recovery && node scripts/package-scripts/run.mjs check:task-persistence-receipts && node scripts/package-scripts/run.mjs check:migrations && node scripts/package-scripts/run.mjs check:sibling-sources && node scripts/package-scripts/run.mjs check:agent-lab && node scripts/package-scripts/run.mjs check:renderer-agent && node scripts/package-scripts/run.mjs check:renderer-model && node scripts/package-scripts/run.mjs check:agent-mods && node scripts/package-scripts/run.mjs check:release-mods && node scripts/package-scripts/run.mjs check:project-prompts && node scripts/package-scripts/run.mjs check:kernel-assembly && node scripts/package-scripts/run.mjs check:mod-installer && node scripts/package-scripts/run.mjs check:settings-registry && node scripts/package-scripts/run.mjs check:external-agent && node scripts/package-scripts/run.mjs check:tool-identities && node scripts/package-scripts/run.mjs check:tool-budget && node scripts/package-scripts/run.mjs check:shell-contributions && node scripts/package-scripts/run.mjs check:shell-renderers && node scripts/package-scripts/run.mjs check:shell-slots-broker && node scripts/package-scripts/run.mjs check:dead-exports && node scripts/package-scripts/run.mjs check:normalize-keys && node scripts/package-scripts/run.mjs check:ipc-risk && node scripts/package-scripts/run.mjs check:silent-catch && node scripts/package-scripts/run.mjs check:main-user-copy && node scripts/package-scripts/run.mjs typecheck',
  ],
  [
    // Project preflight 与 UI 组件目录门由 VelarOS-Platform 各 owner 包自持。
    'release:1.0',
    'node scripts/package-scripts/run.mjs check:release-mods && node scripts/package-scripts/run.mjs check:project-prompts && node scripts/package-scripts/run.mjs typecheck:all && node scripts/package-scripts/run.mjs check:architecture:changed --no-baseline && git diff --check',
  ],
  ['arch-guard:velaros-plugin-build', 'bun run --cwd packages/arch-guard-velaros build'],
  // `--no-prune-stale-baseline`：门不许改棘轮。arch-guard `run` 默认 prune —— 它会把指纹失配的
  // 冻结条目从 .arch-guard/baseline.json 里删掉**并回写**（本仓 919KB 的那份）。而基线指纹含行号，
  // 于是「编辑一个含存量违规的文件」就会让门自己把基线改小、当场变绿；重新 checkout 基线又变红。
  // 这正是本月一次「报告 exit 0、实测 exit 1」假绿的机制。要退役已修好的条目走
  // `check:architecture:baseline`（显式、可审）。
  [
    'check:architecture',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard run --no-prune-stale-baseline',
  ],
  [
    'check:architecture:changed',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard run --changed --no-prune-stale-baseline',
  ],
  [
    'check:architecture:verify',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard verify',
  ],
  [
    'check:architecture:list',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard list',
  ],
  [
    'check:architecture:explain',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard explain',
  ],
  [
    'check:architecture:fix',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard run --fix --no-prune-stale-baseline --log-level info',
  ],
  [
    'check:architecture:changed:fix',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard run --changed --fix --no-prune-stale-baseline --log-level info',
  ],
  [
    'check:architecture:baseline',
    'bun run --cwd packages/arch-guard-velaros build && bun run arch-guard baseline update',
  ],
  ['check:scripts', 'node scripts/checks/scriptPurposeComments.mjs'],
  ['check:script-contract', 'node scripts/checks/rootPackageScriptContract.mjs'],
  ['check:typecheck-partitions', 'node scripts/checks/typecheckPartitions.mjs'],
  ['check:chat-stream-recovery', 'bun scripts/checks/chatStreamRecovery.mjs'],
  ['check:task-persistence-receipts', 'bun scripts/checks/taskPersistenceReceipts.mjs'],
  ['check:migrations', 'node scripts/checks/migrations.mjs'],
  ['check:sibling-sources', 'node scripts/checks/noSiblingSourceDependencies.mjs'],
  ['check:agent-lab', 'bun scripts/agent-lab/check.mjs'],
  ['check:renderer-agent', 'node scripts/checks/rendererAgentBoundary.mjs'],
  ['check:renderer-model', 'node scripts/checks/rendererModelBoundary.mjs'],
  // 构造级探针：Desktop AgentModRuntime 两级注册机接线 + mod 门面四态(零 Electron/IO 全注入)，bun 直驱 TS。
  ['check:agent-mods', 'bun scripts/checks/agentModWiring.mjs'],
  ['check:release-mods', 'bun scripts/checks/desktopModReleaseProfile.mjs'],
  // 构造级探针：进程内 Kernel 组装(module host 起→三能力注册→调用→dispose)，零 socket 零子进程。
  ['check:kernel-assembly', 'bun scripts/checks/kernelAssembly.mjs'],
  // 构造级探针：唯一 mod 安装器(签名门/版本化寻址/回滚/两段式卸载/闭集开放化)，零 Electron 全注入。
  ['check:mod-installer', 'bun scripts/checks/modInstaller.mjs'],
  // 构造级探针：设置页 mod 化四契约(注册表收集/声明物化/per-mod 分片存储/宽容解析)，零 Electron。
  ['check:settings-registry', 'bun scripts/checks/settingsRegistryWiring.mjs'],
  // 构造级探针：canonical 工具 identity / 自定义 Agent 配置 / main bundle。
  ['check:external-agent', 'bun scripts/checks/externalAgentWiring.mjs'],
  ['check:tool-identities', 'bun scripts/checks/toolIdentityWiring.mjs'],
  // 构造级探针：模型面工具描述软预算(1800)与 companion skill 指向（design-principles §8）。
  ['check:tool-budget', 'bun --conditions=source scripts/checks/toolDescriptionBudget.mjs'],
  // 构造级探针：壳 UI 三轴贡献(注册表收集/条件求值/意图路由/builtin 狗粮等价/mod 物化)，零 React。
  ['check:shell-contributions', 'bun scripts/checks/shellContributionWiring.mjs'],
  // 构造级探针：壳 UI 渲染档(T1 词表映射/未知子件降级/绑定求值/T2 越界拒载/T3 信任级门与装载/工具卡回落)，零 React。
  ['check:shell-renderers', 'bun scripts/checks/shellRendererWiring.mjs'],
  // 构造级探针：具名可替换槽位(封闭清单/单 owner/崩溃回落官方)+ invoke-capability broker 总线(默认 deny/审计)。
  ['check:shell-slots-broker', 'bun scripts/checks/shellSlotBrokerWiring.mjs'],
  // 棘轮探针：只在本文件内用却 export 的死导出清单只准缩小。
  ['check:dead-exports', 'bun scripts/checks/deadExports.mjs'],
  ['check:dead-exports:update', 'bun scripts/checks/deadExports.mjs --update'],
  // 棘轮探针：归一化器返回键集必须穷举其声明返回类型（白名单归一 + 可选字段 = 静默丢数据）。
  ['check:normalize-keys', 'node scripts/checks/normalizeKeyCoverage.mjs'],
  ['check:normalize-keys:update', 'node scripts/checks/normalizeKeyCoverage.mjs --update'],
  // 安全边界门：每条 renderer request 通道必须显式分级，高危通道必须有 zod 参数 schema。
  ['check:ipc-risk', 'node scripts/checks/ipcRiskClassification.mjs'],
  ['check:ipc-risk:update', 'node scripts/checks/ipcRiskClassification.mjs --update'],
  // 棘轮探针：静默吞错逃生口逐文件冻结，只准降不准升（arch-guard 那份基线被 .gitignore 掉了，不进 git）。
  ['check:silent-catch', 'node scripts/checks/silentCatchRatchet.mjs'],
  ['check:silent-catch:update', 'node scripts/checks/silentCatchRatchet.mjs --update'],
  ['check:main-user-copy', 'node scripts/checks/mainUserFacingCopyRatchet.mjs'],
  ['check:main-user-copy:update', 'node scripts/checks/mainUserFacingCopyRatchet.mjs --update'],
  // Memory 产品探针由其所属仓自持；跨仓验证必须显式提供仓库路径，不进入 Desktop 默认门禁。
  ['check:integration:memory', 'node scripts/integration/runMemoryRepositoryCheck.mjs'],
  ['typecheck:node', 'node scripts/typecheck/runTypecheckPartitions.mjs --group node'],
  ['typecheck:web', 'node scripts/typecheck/runTypecheckPartitions.mjs --group web'],
  ['typecheck:all', 'node scripts/typecheck/runTypecheckPartitions.mjs --group all'],
  ['typecheck', 'node scripts/typecheck/runTypecheckPartitions.mjs --changed'],
  ['rebuild:native', 'electron-rebuild -f -w better-sqlite3'],
  ['cleanup:tailwind', 'node scripts/maintenance/tailwindProcessCleanup.mjs'],
  ['cleanup:i18n', 'node scripts/maintenance/cleanupUnusedI18nKeys.mjs'],
  ['cleanup:i18n:write', 'node scripts/maintenance/cleanupUnusedI18nKeys.mjs --write'],
  ['watch:tailwind', 'node scripts/maintenance/tailwindProcessWatch.mjs'],
  ['format', 'prettier --write .'],
])

// package.json 只暴露日常入口；低频命令统一经 scripts:run 调用。
// 这份集合与上方命令表共同构成根脚本的唯一契约来源。
const ROOT_PACKAGE_DIRECT_SCRIPT_NAMES = new Set([
  'scripts:help',
  'scripts:run',
  'agent-lab',
  'test',
  'postinstall',
  'prepare',
  'dev',
  'build',
  'build:incremental',
  'build:sidecar',
  'release',
  'check',
  'check:agent-lab',
  'typecheck',
  'format',
])

function getFullRootScriptEntries() {
  return [...FULL_ROOT_SCRIPT_COMMANDS.entries()]
}

function getFullRootScriptCommand(scriptName) {
  return FULL_ROOT_SCRIPT_COMMANDS.get(scriptName) ?? null
}

export {
  FULL_ROOT_SCRIPT_COMMANDS,
  ROOT_PACKAGE_DIRECT_SCRIPT_NAMES,
  getFullRootScriptCommand,
  getFullRootScriptEntries,
}
