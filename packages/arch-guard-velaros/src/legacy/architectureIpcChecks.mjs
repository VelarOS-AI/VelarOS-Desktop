import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

import {
  collectFilesIfExists,
  isInsideDirectory,
  normalizePathSeparators,
  stripCodeComments,
} from './architectureFileUtils.mjs'
import { extractImports } from './architectureImportUtils.mjs'
import {
  MAIN_IPC_BASE_FILE,
  MAIN_IPC_DIR,
  MAIN_IPC_REGISTRAR_FILE,
  MAIN_SERVICES_DIR,
  MAIN_SOURCE_DIR,
  PRELOAD_API_CONTRACT_FILE,
  PRELOAD_API_FILE,
  PRELOAD_TYPES_FILE,
  ROOT_DIR,
  SHARED_IPC_CONTRACTS_FILE,
  SHARED_IPC_FILE,
  SOURCE_EXTENSIONS,
} from './architecturePaths.mjs'
import { ALLOWED_NON_IPC_HANDLER_FILES } from './architecturePolicies.mjs'
import { collectIpcContractMembers, collectStringEnumMembers } from './architectureTsUtils.mjs'

function checkMainIpcRegistrationShape(context, report) {
  const registrationSection = report.section('Main IPC registration layout')

  for (const file of context.sourceFiles) {
    const source = readFileSync(file, 'utf-8')
    const codeSource = stripCodeComments(source)

    if (isInsideDirectory(file, MAIN_SOURCE_DIR)) {
      const relativeMainSourceFile = normalizePathSeparators(relative(MAIN_SOURCE_DIR, file))
      const mainPathSegments = relativeMainSourceFile.split('/')

      if (mainPathSegments.length > 2 && mainPathSegments[1] === 'ipc') {
        registrationSection.add(
          `${file}: module IPC registration must stay in src/main/<module>/Ipc.ts; move helper logic to src/main/<module>/IpcHelpers.ts.`
        )
      }
    }

    if (
      /(?:\bipcMain|\belectron\.ipcMain)\.handle\s*\(/.test(codeSource) &&
      !isInsideDirectory(file, MAIN_IPC_DIR) &&
      !ALLOWED_NON_IPC_HANDLER_FILES.has(file)
    ) {
      registrationSection.add(
        `${file}: ipcMain.handle must live behind typed IPC registration helpers.`
      )
    }

    if (
      /(?:\bipcMain|\belectron\.ipcMain)\.on\s*\(/.test(codeSource) &&
      file !== MAIN_IPC_BASE_FILE
    ) {
      registrationSection.add(
        `${file}: ipcMain.on must be registered through typed sync helpers in src/main/ipc/Base.ts.`
      )
    }

    if (
      isInsideDirectory(file, MAIN_SERVICES_DIR) &&
      /\bregisterHandlers\s*\(\)\s*:\s*void\s*\{/.test(source)
    ) {
      registrationSection.add(
        `${file}: Service.registerHandlers is forbidden; add IPC handlers through module Ipc.ts registration files.`
      )
    }
  }
}

function checkIpcContractCoverage(report) {
  const contractSection = report.section('IPC contract coverage')
  const ipcMembers = collectStringEnumMembers(SHARED_IPC_FILE, 'IpcChannel')
  const sharedIpcContractsSource = stripCodeComments(
    readFileSync(SHARED_IPC_CONTRACTS_FILE, 'utf-8')
  )
  const sharedIpcContractMembers = collectIpcContractMembers(SHARED_IPC_CONTRACTS_FILE)

  if (
    !sharedIpcContractsSource.includes('type IpcRequestContracts') ||
    !sharedIpcContractsSource.includes('type IpcEventContracts') ||
    !sharedIpcContractsSource.includes('type IpcRequestChannel') ||
    !sharedIpcContractsSource.includes('type IpcEventChannel') ||
    !sharedIpcContractsSource.includes('type IpcRequest<') ||
    !sharedIpcContractsSource.includes('type IpcResponse<') ||
    !sharedIpcContractsSource.includes('type IpcEventPayload<') ||
    !sharedIpcContractsSource.includes('type IpcRequestArgs<')
  ) {
    contractSection.add(
      'src/shared/ipc-contracts.ts must expose request/event contracts and typed channel helper aliases.'
    )
  }

  for (const name of ipcMembers.keys()) {
    if (!sharedIpcContractMembers.has(name)) {
      contractSection.add(`${name}: missing from src/shared/ipc-contracts.ts.`)
    }
  }

  for (const name of sharedIpcContractMembers) {
    if (!ipcMembers.has(name)) {
      contractSection.add(`${name}: declared in ipc-contracts.ts but missing from IpcChannel.`)
    }
  }

  return ipcMembers
}

function checkIpcChannelCoverage(ipcMembers, report) {
  const coverageSection = report.section('IPC channel wiring coverage')
  const preloadApiSource = stripCodeComments(readFileSync(PRELOAD_API_FILE, 'utf-8'))
  const ipcProducerSource = [...collectFilesIfExists(MAIN_SOURCE_DIR, SOURCE_EXTENSIONS)]
    .map((filePath) => stripCodeComments(readFileSync(filePath, 'utf-8')))
    .join('\n')

  for (const name of ipcMembers.keys()) {
    const memberReference = `IpcChannel.${name}`

    if (!preloadApiSource.includes(memberReference)) {
      coverageSection.add(`${name}: missing from src/preload/index.ts API wiring.`)
    }

    if (!ipcProducerSource.includes(memberReference)) {
      coverageSection.add(`${name}: missing from main process handler/producer wiring.`)
    }
  }
}

function checkMainIpcBaseBindings(report) {
  const bindingSection = report.section('Main IPC contract bindings')
  const mainIpcBaseSource = stripCodeComments(readFileSync(MAIN_IPC_BASE_FILE, 'utf-8'))
  const mainIpcRegistrarSource = stripCodeComments(readFileSync(MAIN_IPC_REGISTRAR_FILE, 'utf-8'))

  if (
    !mainIpcBaseSource.includes("from '@shared/ipc-contracts'") ||
    !mainIpcBaseSource.includes('IpcRequestArgs<C>') ||
    !mainIpcBaseSource.includes('IpcResponse<C>') ||
    !mainIpcBaseSource.includes('IpcResultHandler<C>') ||
    !mainIpcBaseSource.includes('handleSyncResult<C extends IpcRequestChannel>')
  ) {
    bindingSection.add(
      'src/main/ipc/Base.ts must derive handler args/responses from app-private IPC contracts.'
    )
  }

  if (/handle(?:Raw|Result)\s*<\s*Args\s+extends\s+unknown\[\]/.test(mainIpcBaseSource)) {
    bindingSection.add(
      'src/main/ipc/Base.ts must not use free Args generics for IPC handlers; bind them from channel contracts.'
    )
  }

  if (
    !mainIpcRegistrarSource.includes("from '@shared/ipc-contracts'") ||
    !mainIpcRegistrarSource.includes('IpcRequestArgs<C>') ||
    !mainIpcRegistrarSource.includes('IpcResponse<C>')
  ) {
    bindingSection.add(
      'src/main/ipc/Registrar.ts must expose typed route registration from app-private IPC contracts.'
    )
  }
}

function checkPreloadApiBindings(report) {
  const preloadSection = report.section('Preload IPC contract bindings')
  const preloadApiSource = stripCodeComments(readFileSync(PRELOAD_API_FILE, 'utf-8'))
  const preloadApiContractSource = stripCodeComments(
    readFileSync(PRELOAD_API_CONTRACT_FILE, 'utf-8')
  )
  const preloadTypesSource = stripCodeComments(readFileSync(PRELOAD_TYPES_FILE, 'utf-8'))
  const rawPreloadIpcCounts = new Map([
    ['ipcRenderer.invoke', [...preloadApiSource.matchAll(/\bipcRenderer\.invoke\s*\(/g)].length],
    [
      'ipcRenderer.sendSync',
      [...preloadApiSource.matchAll(/\bipcRenderer\.sendSync\s*\(/g)].length,
    ],
    ['ipcRenderer.on', [...preloadApiSource.matchAll(/\bipcRenderer\.on\s*\(/g)].length],
    [
      'ipcRenderer.removeListener',
      [...preloadApiSource.matchAll(/\bipcRenderer\.removeListener\s*\(/g)].length,
    ],
  ])

  if (!preloadApiContractSource.includes('export interface PreloadApi')) {
    preloadSection.add('src/preload/apiContract.ts must export the canonical PreloadApi interface.')
  }

  if (
    !preloadTypesSource.includes("import type { PreloadApi } from './apiContract'") ||
    !preloadTypesSource.includes('api: PreloadApi') ||
    /api\s*:\s*{/.test(preloadTypesSource)
  ) {
    preloadSection.add(
      'src/preload/index.d.ts must only bind Window.api to PreloadApi from apiContract.ts.'
    )
  }

  if (
    !preloadApiSource.includes("import type { PreloadApi } from './apiContract'") ||
    !preloadApiSource.includes('satisfies PreloadApi')
  ) {
    preloadSection.add(
      'src/preload/index.ts must type its exposed API implementation with `satisfies PreloadApi`.'
    )
  }

  if (
    !preloadApiSource.includes('IpcRequestArgs') ||
    !preloadApiSource.includes('function invokeIpc') ||
    !preloadApiSource.includes('function sendSyncIpc') ||
    !preloadApiSource.includes('function onIpc')
  ) {
    preloadSection.add(
      'src/preload/index.ts must route IPC calls through typed preload IPC helper functions.'
    )
  }

  for (const [apiName, count] of rawPreloadIpcCounts) {
    if (count !== 1) {
      preloadSection.add(
        `src/preload/index.ts must use ${apiName} exactly once inside its typed helper, found ${count}.`
      )
    }
  }

  for (const filePath of [PRELOAD_API_FILE, PRELOAD_API_CONTRACT_FILE]) {
    const source = stripCodeComments(readFileSync(filePath, 'utf-8'))
    for (const specifier of extractImports(source)) {
      if (
        specifier.startsWith('@shared/') &&
        specifier !== '@shared/constants/ipc' &&
        specifier !== '@shared/ipc-contracts'
      ) {
        preloadSection.add(
          `${normalizePathSeparators(relative(ROOT_DIR, filePath))} -> ${specifier}: preload must import publishable shared contracts from @velaros/core; only app-private IPC may use @shared.`
        )
      }
    }
  }
}

function checkIpcStrongBindings(context, report) {
  checkMainIpcRegistrationShape(context, report)
  const ipcMembers = checkIpcContractCoverage(report)
  checkIpcChannelCoverage(ipcMembers, report)
  checkMainIpcBaseBindings(report)
  checkPreloadApiBindings(report)
}

export { checkIpcStrongBindings }
