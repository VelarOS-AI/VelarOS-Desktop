const FULL_ROOT_SCRIPT_COMMANDS = new Map([
  ['postinstall', 'electron-rebuild -f -w better-sqlite3'],
  ['prepare', 'husky'],
  ['dev', 'node scripts/devFast.mjs'],
  ['dev:auto', 'node scripts/devFast.mjs --auto-restart-main'],
  ['dev:bind-data-component', 'node scripts/devFast.mjs --bind-data-component'],
  ['dev:main-build', 'node scripts/devFast.mjs --build-only'],
  ['dev:smoke', 'node scripts/devElectronSmoke.mjs'],
  ['dev:startup-profile', 'node scripts/devStartupProfile.mjs'],
  ['dev:sourcemap', 'node scripts/devFast.mjs --sourcemap'],
  ['dev:vite-main', 'node scripts/devFast.mjs --vite-main'],
  [
    'build',
    'bun run check && electron-vite build && node scripts/packageCodeGraphResources.mjs && node scripts/packageMarkItDownResources.mjs && node scripts/packageCloakBrowserResources.mjs && node scripts/packageComputerUseResources.mjs',
  ],
  ['scripts:help', 'node scripts/package-scripts/help.mjs'],
  ['scripts:run', 'node scripts/package-scripts/run.mjs'],
  ['context:replay', 'bun --conditions=source scripts/contextAttentionReplay.ts'],
  ['context:benchmark', 'bun --conditions=source scripts/contextAttentionBenchmark.ts'],
  ['hooks', 'node scripts/velar-hooks.mjs'],
  ['component-library:api', 'node scripts/generateComponentApi.mjs'],
  ['component-library:docs', 'node scripts/checks/componentLibraryDocsFreshness.mjs'],
  [
    'component-library:verify',
    'node scripts/generateComponentApi.mjs && node scripts/checks/componentLibraryDocsFreshness.mjs',
  ],
  [
    'component-library:browser',
    'node scripts/package-scripts/run.mjs component-library:verify && bun scripts/devComponentLibraryBrowser.mjs',
  ],
  [
    'check',
    'node scripts/package-scripts/run.mjs check:component-library && node scripts/package-scripts/run.mjs check:architecture && node scripts/package-scripts/run.mjs check:migrations && bun run lint && bun run typecheck && node scripts/package-scripts/run.mjs test',
  ],
  [
    'release:1.0',
    'bun run typecheck && npm --workspace @velaros/workspace run preflight:1.0 && bun --conditions=source packages/arch-guard/src/bin.ts run --changed --no-baseline && git diff --check',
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
  ['check:migrations', 'node scripts/checks/migrations.mjs'],
  ['lint', 'eslint . --max-warnings=0'],
  ['lint:fix', 'eslint . --fix --max-warnings=0'],
  ['typecheck:node', 'tsc --noEmit -p tsconfig.node.json --composite false'],
  ['typecheck:web', 'tsc --noEmit -p tsconfig.web.json --composite false'],
  [
    'typecheck',
    'node scripts/package-scripts/run.mjs typecheck:node && node scripts/package-scripts/run.mjs typecheck:web',
  ],
  [
    'test',
    'node scripts/package-scripts/run.mjs test:app && node scripts/package-scripts/run.mjs test:packages',
  ],
  ['test:app', 'bun test src/test'],
  [
    'test:tools:matrix',
    'bun --conditions=source scripts/tool-execution-matrix.mjs --fail-on-issues',
  ],
  [
    'test:packages',
    "bun run --cwd packages/core build && bun run --cwd packages/browser-runtime build && bun run --filter './packages/*' test",
  ],
  ['test:eval:mock', 'bun test tests/eval/mock'],
  ['eval:dry-run', 'bun tests/eval/cli.ts --dry-run'],
  ['eval:real', 'bun tests/eval/cli.ts --real'],
  ['quality:console', 'node scripts/quality/console.mjs'],
  ['rebuild:native', 'electron-rebuild -f -w better-sqlite3'],
  ['cleanup:tailwind', 'node scripts/tailwindProcessCleanup.mjs'],
  ['cleanup:i18n', 'node scripts/cleanupUnusedI18nKeys.mjs'],
  ['cleanup:i18n:write', 'node scripts/cleanupUnusedI18nKeys.mjs --write'],
  ['watch:tailwind', 'node scripts/tailwindProcessWatch.mjs'],
  ['format', 'prettier --write .'],
])

function getFullRootScriptEntries() {
  return [...FULL_ROOT_SCRIPT_COMMANDS.entries()]
}

function getFullRootScriptCommand(scriptName) {
  return FULL_ROOT_SCRIPT_COMMANDS.get(scriptName) ?? null
}

export { FULL_ROOT_SCRIPT_COMMANDS, getFullRootScriptCommand, getFullRootScriptEntries }
