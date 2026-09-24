// VelarOS project architecture checks.
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import {
  collectFilesIfExists,
  isInsideDirectory,
  normalizePathSeparators,
  stripCodeComments,
} from './architectureFileUtils.mjs'
import { extractImports } from './architectureImportUtils.mjs'
import {
  IPC_CHANNEL_FILE,
  IPC_CONTRACTS_FILE,
  MAIN_IPC_BASE_FILE,
  MAIN_IPC_DIR,
  MAIN_SERVICES_DIR,
  MAIN_SOURCE_DIR,
  MAIN_TYPED_IPC_FILE,
  PRELOAD_API_FILE,
  PRELOAD_BRIDGE_FILE,
  PRELOAD_TYPES_FILE,
  RENDERER_IPC_CONTRACT_FILE,
  RENDERER_IPC_FILE,
  ROOT_DIR,
  SOURCE_EXTENSIONS,
} from './architecturePaths.mjs'
import { ALLOWED_NON_IPC_HANDLER_FILES } from './architecturePolicies.mjs'
import { collectIpcContractMembers, collectStringEnumMembers } from './architectureTsUtils.mjs'

const MAIN_ONLY_IPC_CHANNELS = new Set([
  'System_CaptureWindow',
  'Development_GetWorkspaceRoot',
  'System_RelaunchApp',
])

const MAIN_IPC_SENDER_POLICY_FILE = resolve(MAIN_IPC_DIR, 'senderPolicy.ts')

/** 主进程一侧已断开、renderer 仍在引用的通道；名单与 IPC 风险门共用一份。 */
const MAIN_DISCONNECTED_IPC_CHANNELS_FILE = resolve(
  ROOT_DIR,
  'scripts/checks/ipcDisconnectedChannels.json'
)

function checkMainIpcRegistrationShape(context, report) {
  const registrationSection = report.section('Main IPC registration layout')

  for (const file of context.sourceFiles) {
    const source = readFileSync(file, 'utf-8')
    const codeSource = stripCodeComments(source)

    if (isInsideDirectory(file, MAIN_SOURCE_DIR)) {
      const relativeMainSourceFile = normalizePathSeparators(relative(MAIN_SOURCE_DIR, file))
      const mainPathSegments = relativeMainSourceFile.split('/')

      if (
        mainPathSegments.length > 2 &&
        mainPathSegments[1] === 'ipc' &&
        !isInsideDirectory(file, MAIN_IPC_DIR)
      ) {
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
      file !== MAIN_TYPED_IPC_FILE
    ) {
      registrationSection.add(
        `${file}: ipcMain.on must be registered through typed sync helpers in src/main/platform/adapters/ipc/IpcEndpoint.ts.`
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
  const ipcMembers = collectStringEnumMembers(IPC_CHANNEL_FILE, 'IpcChannel')
  const sharedIpcContractsSource = stripCodeComments(readFileSync(IPC_CONTRACTS_FILE, 'utf-8'))
  const sharedIpcContractMembers = collectIpcContractMembers(IPC_CONTRACTS_FILE)

  if (
    !sharedIpcContractsSource.includes('type IpcRequestContracts') ||
    !sharedIpcContractsSource.includes('type IpcEventContracts') ||
    !sharedIpcContractsSource.includes('type IpcRequestChannel') ||
    !sharedIpcContractsSource.includes('type IpcEventChannel') ||
    !sharedIpcContractsSource.includes('type IpcRequest<') ||
    !sharedIpcContractsSource.includes('type IpcResponse<') ||
    !sharedIpcContractsSource.includes('type IpcEventPayload<') ||
    !sharedIpcContractsSource.includes('type IpcRequestArgs<') ||
    !sharedIpcContractsSource.includes('type IpcToolkitMainEvents') ||
    !sharedIpcContractsSource.includes('type IpcToolkitRendererEvents')
  ) {
    contractSection.add(
      'packages/ipc/src/contracts.ts must expose request/event contracts and typed channel helper aliases.'
    )
  }

  for (const name of ipcMembers.keys()) {
    if (!sharedIpcContractMembers.has(name)) {
      contractSection.add(`${name}: missing from packages/ipc/src/contracts.ts.`)
    }
  }

  for (const name of sharedIpcContractMembers) {
    if (!ipcMembers.has(name)) {
      contractSection.add(
        `${name}: declared in packages/ipc/src/contracts.ts but missing from IpcChannel.`
      )
    }
  }

  return ipcMembers
}

function readMainDisconnectedIpcChannels() {
  if (!existsSync(MAIN_DISCONNECTED_IPC_CHANNELS_FILE)) return new Set()
  return new Set(JSON.parse(readFileSync(MAIN_DISCONNECTED_IPC_CHANNELS_FILE, 'utf-8')).channels)
}

function checkIpcChannelCoverage(ipcMembers, report) {
  const coverageSection = report.section('IPC channel wiring coverage')
  const disconnectedChannels = readMainDisconnectedIpcChannels()
  const rendererIpcSource = stripCodeComments(readFileSync(RENDERER_IPC_FILE, 'utf-8'))
  const modsSourceDir = resolve(ROOT_DIR, 'src/mods')
  const pluginsSourceDir = resolve(ROOT_DIR, 'src/plugins')
  const agentEnginesSourceDir = resolve(ROOT_DIR, 'src/agent-engines')
  // 风险分级名单只给通道定级，不注册处理者，不能算作接线。
  const ipcProducerSource = [
    ...collectFilesIfExists(MAIN_SOURCE_DIR, SOURCE_EXTENSIONS),
    ...collectFilesIfExists(modsSourceDir, SOURCE_EXTENSIONS),
    ...collectFilesIfExists(pluginsSourceDir, SOURCE_EXTENSIONS),
    ...collectFilesIfExists(agentEnginesSourceDir, SOURCE_EXTENSIONS),
  ]
    .filter((filePath) => filePath !== MAIN_IPC_SENDER_POLICY_FILE)
    .map((filePath) => stripCodeComments(readFileSync(filePath, 'utf-8')))
    .join('\n')

  for (const name of ipcMembers.keys()) {
    const memberReference = `IpcChannel.${name}`

    if (!MAIN_ONLY_IPC_CHANNELS.has(name) && !rendererIpcSource.includes(memberReference)) {
      coverageSection.add(`${name}: missing from src/renderer/src/ipc/index.ts API wiring.`)
    }

    const wiredInMain = ipcProducerSource.includes(memberReference)
    if (disconnectedChannels.has(name)) {
      if (wiredInMain) {
        coverageSection.add(
          `${name}: main process wiring is back; remove it from scripts/checks/ipcDisconnectedChannels.json.`
        )
      }
      continue
    }
    if (!wiredInMain) {
      coverageSection.add(`${name}: missing from main process handler/producer wiring.`)
    }
  }

  for (const name of disconnectedChannels) {
    if (!ipcMembers.has(name)) {
      coverageSection.add(
        `${name}: no longer an IpcChannel member; remove it from scripts/checks/ipcDisconnectedChannels.json.`
      )
    }
  }
}

function checkMainIpcBaseBindings(report) {
  const bindingSection = report.section('Main IPC contract bindings')
  const mainIpcBaseSource = stripCodeComments(readFileSync(MAIN_IPC_BASE_FILE, 'utf-8'))
  const mainTypedIpcSource = stripCodeComments(readFileSync(MAIN_TYPED_IPC_FILE, 'utf-8'))

  if (
    !mainTypedIpcSource.includes('class IpcTransport implements IpcTransportApi') ||
    !mainTypedIpcSource.includes('ipcMain.handle(') ||
    !mainTypedIpcSource.includes('ipcMain.removeHandler(') ||
    !mainTypedIpcSource.includes('ipcMain.removeListener(')
  ) {
    bindingSection.add(
      'src/main/platform/adapters/ipc/IpcTransport.ts must own typed Electron registrations and their exact cleanup receipts.'
    )
  }

  if (
    !mainIpcBaseSource.includes("from '@velaros/ipc'") ||
    !mainIpcBaseSource.includes("from './IpcTransport'") ||
    !mainIpcBaseSource.includes('typedIpc.main.handle') ||
    !mainIpcBaseSource.includes('typedIpc.main.on') ||
    !mainIpcBaseSource.includes('IpcRequestArgs<C>') ||
    !mainIpcBaseSource.includes('IpcResponse<C>') ||
    !mainIpcBaseSource.includes('IpcResultHandler<C>') ||
    !mainIpcBaseSource.includes('handleSyncResult<C extends IpcRequestChannel>')
  ) {
    bindingSection.add(
      'src/main/platform/adapters/ipc/IpcEndpoint.ts must derive handler args/responses from app-private IPC contracts.'
    )
  }

  if (/(?:\bipcMain|\belectron\.ipcMain)\.(?:handle|on)\s*\(/.test(mainIpcBaseSource)) {
    bindingSection.add(
      'src/main/platform/adapters/ipc/IpcEndpoint.ts must register through typedIpc.main, not raw ipcMain.'
    )
  }

  if (/handle(?:Raw|Result)\s*<\s*Args\s+extends\s+unknown\[\]/.test(mainIpcBaseSource)) {
    bindingSection.add(
      'src/main/platform/adapters/ipc/IpcEndpoint.ts must not use free Args generics for IPC handlers; bind them from channel contracts.'
    )
  }
}

function checkRendererIpcBindings(report) {
  const preloadSection = report.section('Renderer IPC contract bindings')
  const preloadApiSource = stripCodeComments(readFileSync(PRELOAD_API_FILE, 'utf-8'))
  const preloadBridgeSource = stripCodeComments(readFileSync(PRELOAD_BRIDGE_FILE, 'utf-8'))
  const rendererIpcContractSource = stripCodeComments(
    readFileSync(RENDERER_IPC_CONTRACT_FILE, 'utf-8')
  )
  const rendererIpcSource = stripCodeComments(readFileSync(RENDERER_IPC_FILE, 'utf-8'))
  const preloadTypesSource = stripCodeComments(readFileSync(PRELOAD_TYPES_FILE, 'utf-8'))

  if (!rendererIpcContractSource.includes('export interface RendererIpcApi')) {
    preloadSection.add(
      'packages/ipc/src/rendererIpcContract.ts must export the canonical RendererIpcApi interface.'
    )
  }

  if (
    !preloadTypesSource.includes("import type { RendererIpcBridge } from './IpcBridge'") ||
    !preloadTypesSource.includes('ipcRenderer: RendererIpcBridge') ||
    /\bapi\s*:/.test(preloadTypesSource)
  ) {
    preloadSection.add(
      'src/preload/index.d.ts must bind Window.electron.ipcRenderer to the local narrow RendererIpcBridge.'
    )
  }

  if (
    !preloadApiSource.includes("import { contextBridge, ipcRenderer } from 'electron'") ||
    !preloadApiSource.includes("import { createRendererIpcBridge } from './IpcBridge'") ||
    !preloadApiSource.includes("contextBridge.exposeInMainWorld('electron', {") ||
    !preloadApiSource.includes('ipcRenderer: createRendererIpcBridge(ipcRenderer)') ||
    /\bexposeInMainWorld\s*\(\s*['"]api['"]/.test(preloadApiSource) ||
    preloadApiSource.includes("from '@electron-toolkit/preload'")
  ) {
    preloadSection.add(
      'src/preload/index.ts must expose only the local narrow IPC bridge as Window.electron.ipcRenderer.'
    )
  }

  if (
    !preloadBridgeSource.includes("from '@velaros/ipc'") ||
    !preloadBridgeSource.includes('isKnownIpcChannel') ||
    !preloadBridgeSource.includes('export interface RendererIpcBridge') ||
    !preloadBridgeSource.includes('function assertKnownRendererIpcChannel') ||
    !preloadBridgeSource.includes('throw new AppError(') ||
    /\bexposeInMainWorld\s*\(/.test(preloadBridgeSource)
  ) {
    preloadSection.add(
      'src/preload/IpcBridge.ts must own the narrow runtime IpcChannel whitelist and must not expose globals directly.'
    )
  }

  if (
    !rendererIpcSource.includes("from '@electron-toolkit/typed-ipc/renderer'") ||
    !rendererIpcSource.includes('type RendererIpcApi') ||
    !rendererIpcSource.includes('new IpcEmitter<IpcToolkitMainEvents>') ||
    !rendererIpcSource.includes('new IpcListener<IpcToolkitRendererEvents>') ||
    !rendererIpcSource.includes('function invokeIpc') ||
    !rendererIpcSource.includes('function sendSyncIpc') ||
    !rendererIpcSource.includes('function onIpc') ||
    !rendererIpcSource.includes('satisfies RendererIpcApi')
  ) {
    preloadSection.add(
      'src/renderer/src/ipc/index.ts must route IPC calls through @electron-toolkit/typed-ipc renderer helpers and RendererIpcApi.'
    )
  }

  if (/export\s+const\s+rendererIpc\s*=\s*\{[\s\S]*\n\s{2}\.\.\./.test(rendererIpcSource)) {
    preloadSection.add(
      'src/renderer/src/ipc/index.ts must not spread the flat IPC method table into rendererIpc; export grouped business domains only.'
    )
  }

  if (/\bconst\s+ipcMethods\s*=/.test(rendererIpcSource)) {
    preloadSection.add(
      'src/renderer/src/ipc/index.ts must not maintain a separate flat ipcMethods table; bind channels directly inside rendererIpc.<domain>.'
    )
  }

  for (const groupName of [
    'app',
    'browser',
    'chat',
    'desktop',
    'hooks',
    'project',
    'settings',
    'skill',
    'system',
  ]) {
    if (
      !rendererIpcSource.includes(`export const rendererIpc = {`) ||
      !rendererIpcSource.includes(`  ${groupName}: {`)
    ) {
      preloadSection.add(
        `src/renderer/src/ipc/index.ts must expose rendererIpc.${groupName} as a typed business domain.`
      )
    }
  }

  if (/import\s*\{[^}]*\bipcRenderer\b[^}]*\}\s*from\s*['"]electron['"]/.test(rendererIpcSource)) {
    preloadSection.add(
      'renderer IPC must not import raw ipcRenderer from electron; raw ipcRenderer may only be wrapped in preload.'
    )
  }

  for (const filePath of [
    PRELOAD_API_FILE,
    PRELOAD_BRIDGE_FILE,
    RENDERER_IPC_CONTRACT_FILE,
    RENDERER_IPC_FILE,
  ]) {
    const source = stripCodeComments(readFileSync(filePath, 'utf-8'))
    for (const specifier of extractImports(source)) {
      if (specifier.startsWith('@shared/')) {
        preloadSection.add(
          `${normalizePathSeparators(relative(ROOT_DIR, filePath))} -> ${specifier}: preload/renderer IPC must import publishable shared contracts from @velaros-ai/core or app-private IPC from @velaros/ipc.`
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
  checkRendererIpcBindings(report)
}

export { checkIpcStrongBindings }
