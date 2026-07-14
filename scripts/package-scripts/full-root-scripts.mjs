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
  [
    'package:mac',
    'node scripts/build/assertNativePackageHost.mjs darwin && bun run scripts:run release:1.0 && electron-vite build && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && electron-builder --mac --publish never',
  ],
  [
    'package:win',
    'node scripts/build/assertNativePackageHost.mjs win32 && bun run scripts:run release:1.0 && electron-vite build && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && electron-builder --win --publish never',
  ],
  [
    'package:linux',
    'node scripts/build/assertNativePackageHost.mjs linux && bun run scripts:run release:1.0 && electron-vite build && node scripts/build/releaseSecurity.mjs && bun run scripts:run build:icon && electron-builder --linux --publish never',
  ],
  ['package:dir', 'node scripts/build/releaseSecurity.mjs && electron-builder --dir --publish never'],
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
  ['hooks', 'node scripts/tools/velar-hooks.mjs'],
  ['component-library:api', 'node scripts/component-library/generateComponentApi.mjs'],
  ['component-library:docs', 'node scripts/checks/componentLibraryDocsFreshness.mjs'],
  [
    'component-library:verify',
    'node scripts/component-library/generateComponentApi.mjs && node scripts/checks/componentLibraryDocsFreshness.mjs',
  ],
  [
    'component-library:browser',
    'node scripts/package-scripts/run.mjs component-library:verify && bun scripts/dev/devComponentLibraryBrowser.mjs',
  ],
  [
    'check',
    'node scripts/package-scripts/run.mjs check:component-library && node scripts/package-scripts/run.mjs check:architecture && node scripts/package-scripts/run.mjs check:scripts && node scripts/package-scripts/run.mjs check:migrations && node scripts/package-scripts/run.mjs check:schemas && bun run lint && bun run typecheck',
  ],
  [
    'release:1.0',
    'node scripts/package-scripts/run.mjs check:component-library && bun run typecheck && npm --workspace @velaros/workspace run preflight:1.0 && node scripts/package-scripts/run.mjs check:schemas && bun --conditions=source packages/arch-guard/src/bin.ts run --changed --no-baseline && git diff --check',
  ],
  ['check:component-library', 'node scripts/package-scripts/run.mjs component-library:verify'],
  ['arch-guard:velaros-plugin-build', 'bun run --cwd packages/arch-guard-velaros build'],
  ['check:architecture', 'bun --conditions=source packages/arch-guard/src/bin.ts run'],
  [
    'check:architecture:changed',
    'bun --conditions=source packages/arch-guard/src/bin.ts run --changed',
  ],
  ['check:architecture:verify', 'bun --conditions=source packages/arch-guard/src/bin.ts verify'],
  ['check:architecture:list', 'bun --conditions=source packages/arch-guard/src/bin.ts list'],
  ['check:architecture:explain', 'bun --conditions=source packages/arch-guard/src/bin.ts explain'],
  [
    'check:architecture:fix',
    'bun --conditions=source packages/arch-guard/src/bin.ts run --fix --log-level info',
  ],
  [
    'check:architecture:changed:fix',
    'bun --conditions=source packages/arch-guard/src/bin.ts run --changed --fix --log-level info',
  ],
  [
    'check:architecture:baseline',
    'bun --conditions=source packages/arch-guard/src/bin.ts baseline update',
  ],
  ['check:scripts', 'node scripts/checks/scriptPurposeComments.mjs'],
  ['check:migrations', 'node scripts/checks/migrations.mjs'],
  ['check:schemas', 'bun tools/agent-lab/check-schemas.mjs'],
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
