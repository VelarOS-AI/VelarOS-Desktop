const FULL_ROOT_SCRIPT_COMMANDS = new Map([
  ['postinstall', 'electron-rebuild -f -w better-sqlite3'],
  ['prepare', 'husky'],
  ['dev', 'node scripts/devFast.mjs'],
  ['dev:auto', 'node scripts/devFast.mjs --auto-restart-main'],
  ['dev:bind-data-component', 'node scripts/devFast.mjs --bind-data-component'],
  ['dev:main-build', 'node scripts/devFast.mjs --build-only'],
  ['dev:smoke', 'node scripts/devElectronSmoke.mjs'],
  ['dev:sourcemap', 'node scripts/devFast.mjs --sourcemap'],
  ['dev:vite-main', 'node scripts/devFast.mjs --vite-main'],
  ['build', 'bun run check && electron-vite build'],
  ['scripts:help', 'node scripts/package-scripts/help.mjs'],
  ['scripts:run', 'node scripts/package-scripts/run.mjs'],
  ['component-library:api', 'node scripts/generateComponentApi.mjs'],
  ['component-library:docs', 'node scripts/checks/componentLibraryDocsFreshness.mjs'],
  [
    'component-library:verify',
    'node scripts/generateComponentApi.mjs && node scripts/checks/componentLibraryDocsFreshness.mjs',
  ],
  [
    'component-library:browser',
    'node scripts/package-scripts/run.mjs component-library:verify && node scripts/devComponentLibraryBrowser.mjs',
  ],
  [
    'check',
    'node scripts/package-scripts/run.mjs check:component-library && node scripts/package-scripts/run.mjs check:architecture && node scripts/package-scripts/run.mjs check:migrations && bun run lint && bun run typecheck && bun run test',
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
  ['test', 'bun test'],
  ['rebuild:native', 'electron-rebuild -f -w better-sqlite3'],
  ['cleanup:tailwind', 'node scripts/tailwindProcessCleanup.mjs'],
  ['cleanup:i18n', 'node scripts/cleanupUnusedI18nKeys.mjs'],
  ['cleanup:i18n:write', 'node scripts/cleanupUnusedI18nKeys.mjs --write'],
  ['watch:tailwind', 'node scripts/tailwindProcessWatch.mjs'],
  ['format', 'prettier --write .'],
  ['quality:select', 'node scripts/quality/select.mjs --changed'],
  ['quality:changed', 'node scripts/quality/run.mjs --changed'],
  ['quality:verify', 'node scripts/quality/run.mjs --changed'],
  ['quality:all', 'node scripts/quality/run.mjs --all'],
  ['quality:report', 'node scripts/quality/report.mjs'],
  ['quality:status', 'node scripts/quality/status.mjs'],
  ['quality:explain', 'node scripts/quality/explain.mjs'],
  ['quality:task-template', 'node scripts/quality/task-template.mjs'],
  ['self-iteration:task-schema', 'node scripts/self-iteration/task-schema.mjs'],
  ['self-iteration:task-plan', 'node scripts/self-iteration/task-gateway.mjs plan'],
  ['self-iteration:task-dispatch', 'node scripts/self-iteration/task-gateway.mjs dispatch'],
  ['self-iteration:task-run', 'node scripts/self-iteration/task-gateway.mjs run'],
  ['self-iteration:task-status', 'node scripts/self-iteration/task-gateway.mjs status'],
  ['self-iteration:task-client', 'node scripts/self-iteration/task-client.mjs'],
  ['self-iteration:task-tools', 'node scripts/self-iteration/task-tools.mjs'],
  ['self-iteration:task-server', 'node scripts/self-iteration/task-server.mjs'],
])

function getFullRootScriptEntries() {
  return [...FULL_ROOT_SCRIPT_COMMANDS.entries()]
}

function getFullRootScriptCommand(scriptName) {
  return FULL_ROOT_SCRIPT_COMMANDS.get(scriptName) ?? null
}

export { FULL_ROOT_SCRIPT_COMMANDS, getFullRootScriptCommand, getFullRootScriptEntries }
