import { hasLegacyMemoryTreeData } from '@mods/memory/main'
import { SystemNotificationService } from '@mods/system/main/notifications/SystemNotificationService'
import { ContextGovernanceSessionRegistry } from '@velaros-ai/agent'
import { TurnContextAppendHub } from '@velaros-ai/agent'
import type {
  ModelProviderCollection,
  ProviderScriptRegistryPort,
} from '@velaros-ai/model'
import { BrowserWindow, Notification } from 'electron'

import {
  createContextMigrationSinkFactory,
  createDesktopContextRecordClassifier,
} from '../../agent/context/ContextGovernanceWiring'
import { ConfigService } from '../../config/Service'
import { ConfigStore } from '../../config/Store'
import { appResourceRuntime } from '../../resources/AppResourceRuntime'
import { storagePathService } from '../../storage/core/PathService'
import { migrateLegacyVelarOSResources } from '../../storage/core/VelarOSSharedResourceStore'
import { getVelarHookTargetWindow } from '../WindowIdentity'

function createSystemNotificationService(configService: ConfigService): SystemNotificationService {
  return new SystemNotificationService(configService, {
    isAppFocused: () =>
      BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()),
    isNotificationSupported: () => Notification.isSupported(),
    getPermissionStatus: () =>
      configService.systemConfig.advancedRuntime.systemNotificationsPermissionStatus,
    focusMainWindow: () => {
      const window = getVelarHookTargetWindow()
      if (!window) return
      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()
    },
    createNotification: ({ title, body, onClick }) => {
      const notification = new Notification({
        title,
        body,
      })
      if (onClick) notification.once('click', onClick)
      return {
        show: () => notification.show(),
      }
    },
  })
}

/**
 * Phase 0 基础装配：配置读写与运行时共享的横向单例。
 *
 * 配置和工具注册表是横向依赖，先创建，后面的运行时都会用到；治理会话注册处与系统通知
 * 服务同在此基础阶段构造，供所有下游域共享同一份实例。
 */
export function assembleConfigFoundation(
  providerCollection: ModelProviderCollection,
  providerScriptRegistry: Pick<ProviderScriptRegistryPort, 'supportsProvider'>
) {
  // 配置和工具注册表是横向依赖，先创建，后面的运行时都会用到。
  // 迁移环境事实在此注入：配置层只声明「我需要知道有没有旧记忆数据」，怎么问磁盘是记忆域的事。
  const configStore = new ConfigStore(providerCollection, {
    hasLegacyMemoryTreeData,
  })
  const configService = new ConfigService(configStore, providerCollection, {
    isProviderScriptAvailable: (provider) => providerScriptRegistry.supportsProvider(provider),
  })
  const systemNotificationService = createSystemNotificationService(configService)
  // 上下文治理 v2 的驻留账本之家：账本必须跨回合活着（编译器每轮新编译一次，若每轮重建账本，
  // 驻留态向量 / faultCount / epoch 号全部归零，治理退化成"每轮重新想一遍"）。宿主级单实例，
  // 由 ProviderRequestCompiler、ChatContextRetrievalService（fault 记账）与 hook 手动 epoch 共享。
  //
  // 配置是**薄透传**：钳制、缺省与默认值单源在 agent 包的 `resolveContextGovernanceConfig`，
  // 壳这边不复制一份阈值——两份默认值迟早会漂移，而漂移的那一刻实验臂就失去可比性。
  const contextGovernanceSessions = new ContextGovernanceSessionRegistry({
    config: configService.systemConfig.contextGovernance,
    classifier: createDesktopContextRecordClassifier(),
    sinkFactory: createContextMigrationSinkFactory(),
  })
  // 环境回合上下文可见写入广播总线：各领域账本（workspace/browser/task）经此实例广播 append，
  // 聊天门面订阅后按会话防抖通知 renderer 重新 peek。状态收进实例（替代旧模块级全局 Set），
  // 多宿主同进程装配各持一份、互不串会话/串宿主。
  const turnContextAppendHub = new TurnContextAppendHub()
  // 资源插件运行时状态先于任何 resolver 使用方注册：
  // 用户安装根参与扫描、持久化的停用集立即生效（消费方走各 resolver 的 resolve() 收口）。
  const sharedResourcesRoot = storagePathService.getVelarOSSharedResourcesDir()
  const legacyResourcesRoot = storagePathService.getPluginResourcesDir()
  migrateLegacyVelarOSResources(legacyResourcesRoot, sharedResourcesRoot)
  appResourceRuntime.registerExtraResourceRoots([
    sharedResourcesRoot,
    // 旧版 Desktop 安装只做兼容读取；所有新安装都写入上面的组织级共享根。
    legacyResourcesRoot,
  ])
  appResourceRuntime.setDisabledPlugins(configService.getDisabledAppResourcePlugins())
  return {
    configStore,
    configService,
    contextGovernanceSessions,
    turnContextAppendHub,
    systemNotificationService,
  }
}
