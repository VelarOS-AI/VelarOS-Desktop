// 用途：集中登记低频 root package scripts 的完整执行命令。
const FULL_ROOT_SCRIPT_COMMANDS = new Map([
  ['postinstall', 'electron-rebuild -f -w better-sqlite3'],
  ['prepare', 'husky'],
  ['dev', 'node scripts/dev/devFast.mjs'],
  ['dev:auto', 'node scripts/dev/devFast.mjs --auto-restart-main'],
  ['dev:bind-data-component', 'node scripts/dev/devFast.mjs --bind-data-component'],
  ['dev:main-build', 'node scripts/dev/devFast.mjs --build-only'],
  ['dev:smoke', 'node scripts/dev/devElectronSmoke.mjs'],
  ['dev:startup-profile', 'node scripts/dev/devStartupProfile.mjs'],
  ['dev:sourcemap', 'node scripts/dev/devFast.mjs --sourcemap'],
  ['dev:vite-main', 'node scripts/dev/devFast.mjs --vite-main'],
  ['build', 'bun run check && electron-vite build'],
  ['build:icon', 'node scripts/build/generateAppIcon.mjs'],
  ['build:packages', 'node scripts/build/buildPackageTopology.mjs'],
  [
    'package:mac',
    'node scripts/build/assertNativePackageHost.mjs darwin && bun run scripts:run release:1.0 && electron-vite build && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && electron-builder --mac --publish never && node scripts/build/verifyMacLaunch.mjs',
  ],
  [
    'package:win',
    'node scripts/build/assertNativePackageHost.mjs win32 && bun run scripts:run release:1.0 && electron-vite build && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && electron-builder --win --publish never',
  ],
  [
    'package:linux',
    'node scripts/build/assertNativePackageHost.mjs linux && bun run scripts:run release:1.0 && electron-vite build && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && electron-builder --linux --publish never',
  ],
  [
    'package:dir',
    'node scripts/build/releaseSecurity.mjs && electron-builder --dir --publish never',
  ],
  ['package:bundle', 'node scripts/build/packageDistributionBundle.mjs'],
  ['release:mac', 'bun run scripts:run package:mac && bun run scripts:run package:bundle'],
  ['release:candidates', 'node scripts/publishing/publishReleaseCandidates.mjs'],
  ['release:one-click', 'node scripts/publishing/dispatchReleaseCandidates.mjs'],
  ['plugins:build', 'node scripts/build/buildResourcePlugins.mjs'],
  ['plugins:archive', 'node scripts/build/packagePluginArtifacts.mjs'],
  ['plugins:prepare:whisper', 'node scripts/build/packageWhisperResources.mjs'],
  ['skills:archive', 'node scripts/build/packageSkillMarket.mjs'],
  ['scripts:help', 'node scripts/package-scripts/help.mjs'],
  ['scripts:run', 'node scripts/package-scripts/run.mjs'],
  ['context:replay', 'bun --conditions=source scripts/context/contextAttentionReplay.mjs'],
  ['context:benchmark', 'bun --conditions=source scripts/context/contextAttentionBenchmark.mjs'],
  ['analyze:tools', 'bun --conditions=source scripts/tools/analyzeToolUsage.mjs'],
  ['session-ledger-lab', 'bun --conditions=source tools/session-ledger-lab/run.mjs'],
  ['hooks', 'node scripts/tools/velar-hooks.mjs'],
  ['component-library:api', 'node scripts/component-library/generateComponentApi.mjs'],
  ['component-library:docs', 'node scripts/checks/componentLibraryDocsFreshness.mjs'],
  [
    'component-library:verify',
    'node scripts/component-library/generateComponentApi.mjs && node scripts/checks/componentLibraryDocsFreshness.mjs',
  ],
  [
    // check:schemas 已整链退役(2026-07-24 B2):防线①③随 browser 簇归 velaros-browser 仓
    // scripts/check-schemas.mjs,①sys/②IR/④协议快照已随 kernel 簇归 velaros-kernel(K2)。
    'check',
    'node scripts/package-scripts/run.mjs check:component-library && node scripts/package-scripts/run.mjs check:architecture && node scripts/package-scripts/run.mjs check:scripts && node scripts/package-scripts/run.mjs check:migrations && node scripts/package-scripts/run.mjs check:memory-anchors && node scripts/package-scripts/run.mjs check:memory-storage && bun run lint && bun run typecheck',
  ],
  [
    // workspace preflight 已随 kernel 簇拆至 sibling 仓 velaros-kernel(2026-07-24 K2),该仓自持门禁。
    'release:1.0',
    'node scripts/package-scripts/run.mjs check:component-library && bun run typecheck && bun run arch-guard run --changed --no-baseline && git diff --check',
  ],
  ['check:component-library', 'node scripts/package-scripts/run.mjs component-library:verify'],
  ['arch-guard:velaros-plugin-build', 'bun run --cwd packages/arch-guard-velaros build'],
  ['check:architecture', 'bun run arch-guard run'],
  ['check:architecture:changed', 'bun run arch-guard run --changed'],
  ['check:architecture:verify', 'bun run arch-guard verify'],
  ['check:architecture:list', 'bun run arch-guard list'],
  ['check:architecture:explain', 'bun run arch-guard explain'],
  ['check:architecture:fix', 'bun run arch-guard run --fix --log-level info'],
  ['check:architecture:changed:fix', 'bun run arch-guard run --changed --fix --log-level info'],
  ['check:architecture:baseline', 'bun run arch-guard baseline update'],
  ['check:scripts', 'node scripts/checks/scriptPurposeComments.mjs'],
  ['check:migrations', 'node scripts/checks/migrations.mjs'],
  // 记忆树 v2 canonical/双哈希逐字节回归门(替补退役的 check:schemas 对记忆树冻结面的锁):
  // 复跑 treediff-v2-probe.ts 的 46 断言,锚点/canonical 失配即判退。走 bun 吃 TS 源
  // (DiffChain.ts 依赖 @velaros/core 源条件解析)。规范 docs/memory-tree-spec-freeze.md 附录 A。
  ['check:memory-anchors', 'bun --conditions=source scripts/checks/memoryTreeDiffProbe.mjs'],
  // WS3-S1 五物理根、严格 keyring、信封加密与换代崩溃恢复的 136 断言证明门。
  [
    'check:memory-storage',
    'bun run --cwd packages/memory probe:storage-v2 && bun run --cwd packages/memory probe:authority-v2 && bun run --cwd packages/memory probe:tree-store-v2 && bun run --cwd packages/memory probe:ingest-dream-v2 && bun run --cwd packages/memory probe:meaning-curation-v2 && bun run --cwd packages/memory probe:erasure-saga-v2 && bun run --cwd packages/memory probe:evidence-replay-v2 && bun run --cwd packages/memory probe:query-runtime-v2',
  ],
  // WS3-S2 独立 authority schema/open/migrate、明文零落盘与盲索引查询边界证明门。
  ['check:memory-authority', 'bun run --cwd packages/memory probe:authority-v2'],
  ['lint', 'eslint . --max-warnings=0'],
  ['lint:fix', 'eslint . --fix --max-warnings=0'],
  ['typecheck:node', 'tsc --noEmit -p tsconfig.node.json --composite false'],
  ['typecheck:web', 'tsc --noEmit -p tsconfig.web.json --composite false'],
  [
    'typecheck',
    'node scripts/package-scripts/run.mjs typecheck:node && node scripts/package-scripts/run.mjs typecheck:web',
  ],
  ['rebuild:native', 'electron-rebuild -f -w better-sqlite3'],
  ['cleanup:tailwind', 'node scripts/maintenance/tailwindProcessCleanup.mjs'],
  ['cleanup:i18n', 'node scripts/maintenance/cleanupUnusedI18nKeys.mjs'],
  ['cleanup:i18n:write', 'node scripts/maintenance/cleanupUnusedI18nKeys.mjs --write'],
  ['watch:tailwind', 'node scripts/maintenance/tailwindProcessWatch.mjs'],
  ['format', 'prettier --write .'],
])

function getFullRootScriptEntries() {
  return [...FULL_ROOT_SCRIPT_COMMANDS.entries()]
}

function getFullRootScriptCommand(scriptName) {
  return FULL_ROOT_SCRIPT_COMMANDS.get(scriptName) ?? null
}

export { FULL_ROOT_SCRIPT_COMMANDS, getFullRootScriptCommand, getFullRootScriptEntries }
