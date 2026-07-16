/**
 * 新用户功能引导（v2，桌面全屏舞台版）：
 * 欢迎 → 引导屏内嵌插件推荐（AirJelly + Whisper 语音，不跳页安装；AirJelly 装完
 * 自动配置成 AirJelly Lite）→ 聊天讲解 → 真机演示（预填提示词用户亲手发送）→
 * 三空间 / 侧边栏 → 模型配置详解 → 权限确认模式 → 收尾。
 *
 * 内容改动只动这个文件（步骤/文案 key/条件/事件源）；引擎与 UI 不感知具体步骤。
 * 大改内容时把 version +1，让老完成记录失效重新展示。
 */
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { rendererIpc } from '@/ipc'

import type { TourDefinition, TourEligibilityContext } from '../model/tourTypes'

const AirJellyPluginId = 'airjelly-injector'
const WhisperPluginId = 'whisper'

/** 插件推荐屏资格：目录里有任一推荐插件（AirJelly 只对官方账号下发，Whisper 公开）。 */
function isPluginOfferEligible(context: TourEligibilityContext): boolean {
  return context.plugins.some(
    (plugin) => plugin.id === AirJellyPluginId || plugin.id === WhisperPluginId
  )
}

export const NewUserTour: TourDefinition = {
  id: 'new-user',
  version: 2,
  eventSources: {
    /** 真机演示：用户在聊天页亲手点发送后（hooks 事件流出现执行事件）推进。 */
    'chat-demo-sent': (emit) => {
      const timers = new TimerScope({ name: 'tour.chatDemoSent' })
      let baseline = -1
      const poll = (): void => {
        void rendererIpc.hooks
          .listVelarHookEvents({ afterSequence: Math.max(baseline, 0), limit: 50 })
          .then((result) => {
            if (timers.isDisposed || !result.ok) return
            if (baseline < 0) {
              // 首查只校准基线：只认「本步开始之后」的执行事件。
              baseline = result.data.nextSequence
              return
            }
            baseline = result.data.nextSequence
            if (result.data.events.some((event) => event.kind.startsWith('execution'))) emit()
          })
      }
      poll()
      timers.every(1000, poll, { label: 'tour.demoSentPoll' })
      return () => timers.dispose()
    },
  },
  steps: [
    {
      id: 'welcome',
      titleKey: 'tour.welcomeTitle',
      bodyKey: 'tour.welcomeBody',
      ctaKey: 'tour.welcomeCta',
      advance: { kind: 'next' },
    },
    {
      id: 'plugin-offer',
      titleKey: 'tour.pluginOfferTitle',
      bodyKey: 'tour.pluginOfferBody',
      content: 'plugin-offer',
      ctaKey: 'tour.next',
      advance: { kind: 'next' },
      when: isPluginOfferEligible,
    },
    {
      id: 'chat-home',
      anchorId: 'sidebar-nav-chat',
      titleKey: 'tour.chatHomeTitle',
      bodyKey: 'tour.chatHomeBody',
      placement: 'right',
      advance: { kind: 'next' },
    },
    {
      id: 'chat-demo',
      anchorId: 'chat-composer',
      titleKey: 'tour.demoTitle',
      bodyKey: 'tour.demoBody',
      hintKey: 'tour.demoHint',
      location: { page: 'chat' },
      demoDraftKey: 'tour.demoPrompt',
      placement: 'top',
      advance: { kind: 'event', event: 'chat-demo-sent' },
      allowSkipStep: true,
      missingAnchor: 'center',
    },
    {
      id: 'workspace-spaces',
      anchorId: 'workspace-dock',
      titleKey: 'tour.workspaceSpacesTitle',
      bodyKey: 'tour.workspaceSpacesBody',
      missingAnchor: 'center',
      advance: { kind: 'next' },
    },
    {
      id: 'sidebar-pages',
      anchorId: 'sidebar-nav',
      titleKey: 'tour.sidebarPagesTitle',
      bodyKey: 'tour.sidebarPagesBody',
      placement: 'right',
      advance: { kind: 'next' },
    },
    {
      id: 'model-deep',
      anchorId: 'model-provider-card',
      titleKey: 'tour.modelDeepTitle',
      bodyKey: 'tour.modelDeepBody',
      location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
      placement: 'bottom',
      advance: { kind: 'next' },
    },
    {
      id: 'permission-mode',
      anchorId: 'settings-advanced-runtime',
      titleKey: 'tour.permissionTitle',
      bodyKey: 'tour.permissionBody',
      location: { page: 'settings', settingsTab: 'system' },
      placement: 'top',
      advance: { kind: 'next' },
      missingAnchor: 'center',
    },
    {
      id: 'finish',
      titleKey: 'tour.finishTitle',
      bodyKey: 'tour.finishBody',
      ctaKey: 'tour.finishCta',
      advance: { kind: 'next' },
    },
  ],
}
