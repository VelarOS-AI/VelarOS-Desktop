import { type ReactElement, useState } from 'react'
import { AgentEngineBrandIcon } from '@agent-engines/renderer/brand/AgentEngineBrandIcon'
import { useAvailableAgentEnginePluginContributions } from '@agent-engines/renderer/hooks/useAvailableAgentEnginePluginContributions'
import { SpinnerGapIcon } from '@phosphor-icons/react'
import { Log } from '@velaros-ai/core'

import { type WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@shared/capabilities/DesktopCapabilityScopes'
import type { AgentEngineId } from '@velaros/ipc'
import { getWorkspaceSpaceDescriptor, WorkspaceSpaceIcon } from '@components/business/workspace'
import { useEnterableWorkspaceSpaces } from '@hooks/workspace/useSpaceRuntimeGates'
import { dispatchOnboardingWorkspaceDemoSelected } from '@utils/onboarding/onboardingInteractionEvents'
import { ChatLaunchUsageSummary } from '@/features/chat/components/ChatLaunchUsageSummary'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

const log = Log.tag('chat-empty-placeholder')

interface ChatEmptyPlaceholderProps {
  onLaunchWorkspace: (space: WorkspaceSpaceKindValue) => Promise<void>
  onLaunchEngine: (engineId: AgentEngineId) => void
}

/**
 * 无任何会话时的启动页：把三种工作区的能力边界直接摆在首屏，选择后复用既有的
 * system/project/browser 创建链路进入真实会话。
 */
export function ChatEmptyPlaceholder({
  onLaunchWorkspace,
  onLaunchEngine,
}: ChatEmptyPlaceholderProps): ReactElement {
  const { t } = useI18n()
  const [launchingSpace, setLaunchingSpace] = useState<Nullable<WorkspaceSpaceKindValue>>(null)
  const [launchFailed, setLaunchFailed] = useState(false)
  // 启动页列表 = 注册表按「暴露档 + 运行门」筛出来的可新建集合（顺序即注册表顺序）。
  // 这里不再拼「常设三档 + 引擎特判」：那份拼装认不出后来新注册的 gated 空间。
  const visibleSpaces = useEnterableWorkspaceSpaces()
  const engineContributions = useAvailableAgentEnginePluginContributions()

  const launchWorkspace = async (space: WorkspaceSpaceKindValue): Promise<void> => {
    if (launchingSpace) return
    setLaunchingSpace(space)
    setLaunchFailed(false)
    try {
      await onLaunchWorkspace(space)
      dispatchOnboardingWorkspaceDemoSelected(space)
    } catch (error) {
      log.warn('从启动页创建工作区失败', { error, space })
      setLaunchFailed(true)
    } finally {
      setLaunchingSpace(null)
    }
  }

  return (
    <main className={`${styles.root} ${styles.launchRoot}`}>
      <div className={styles.content}>
        <section className={styles.launcher} aria-labelledby="workspace-launcher-title">
          <header className={styles.intro}>
            <span className={styles.eyebrow}>{t('workspace.launchEyebrow')}</span>
            <h1 id="workspace-launcher-title" className={styles.title}>
              {t('workspace.launchTitle')}
            </h1>
            <p className={styles.description}>{t('workspace.launchDescription')}</p>
          </header>

          <div
            className={styles.workspaceList}
            aria-label={t('workspace.launchAriaLabel')}
            data-tour-id="workspace-launcher-options"
          >
            {visibleSpaces.map((space) => {
              const descriptor = getWorkspaceSpaceDescriptor(space)
              const isLaunching = launchingSpace === space
              return (
                <button
                  key={space}
                  type="button"
                  className={styles.workspaceButton}
                  data-space={space}
                  data-tour-voice-option={t(descriptor.labelKey)}
                  data-launching={isLaunching}
                  aria-busy={isLaunching}
                  disabled={!!launchingSpace}
                  onClick={() => {
                    void launchWorkspace(space)
                  }}
                >
                  <span className={styles.workspaceIcon} aria-hidden="true">
                    <WorkspaceSpaceIcon space={space} size={17} />
                  </span>
                  <span className={styles.workspaceCopy}>
                    <span className={styles.workspaceTitle}>{t(descriptor.labelKey)}</span>
                    <span className={styles.workspaceHint}>{t(descriptor.hintKey)}</span>
                  </span>
                  <span className={styles.workspaceArrow} aria-hidden="true">
                    {isLaunching && <SpinnerGapIcon size={15} className={styles.spinner} />}
                  </span>
                </button>
              )
            })}
            {engineContributions.map((engine) => (
              <button
                key={engine.pluginId}
                type="button"
                className={styles.workspaceButton}
                data-space="engine"
                disabled={!!launchingSpace}
                onClick={() => onLaunchEngine(engine.engineId)}
              >
                <span className={styles.workspaceIcon} aria-hidden="true">
                  <AgentEngineBrandIcon engineId={engine.engineId} size={17} />
                </span>
                <span className={styles.workspaceCopy}>
                  <span className={styles.workspaceTitle}>{engine.displayName}</span>
                  <span className={styles.workspaceHint}>
                    {t('workspace.enginePluginStartHint', { engine: engine.displayName })}
                  </span>
                </span>
                <span className={styles.workspaceArrow} aria-hidden="true" />
              </button>
            ))}
          </div>

          {launchFailed && (
            <p className={styles.error} role="status">
              {t('workspace.operationFailed')}
            </p>
          )}
        </section>

        <ChatLaunchUsageSummary />
      </div>
    </main>
  )
}
