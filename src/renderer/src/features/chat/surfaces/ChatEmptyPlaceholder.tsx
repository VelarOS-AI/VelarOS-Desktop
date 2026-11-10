import { type ReactElement, useState } from 'react'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'

import { Log } from '@velaros-ai/velaros/core'

import { type WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceDescriptor } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@/components/business/workspace/WorkspaceSpaceIcon'
import { ChatLaunchUsageSummary } from '@/features/chat/components/ChatLaunchUsageSummary'
import { useWorkspaceSpaces } from '@/hooks/workspace/useWorkspaceSpaces'
import { useI18n } from '@/i18n/core/I18nContext'
import { dispatchOnboardingWorkspaceDemoSelected } from '@/utils/onboardingInteractionEvents'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

const log = Log.tag('chat-empty-placeholder')

interface ChatEmptyPlaceholderProps {
  onLaunchWorkspace: (space: WorkspaceSpaceKindValue) => Promise<void>
}

/**
 * 无任何会话时的启动页：把三种工作区的能力边界直接摆在首屏，选择后复用既有的
 * system/project/browser 创建链路进入真实会话。
 */
export function ChatEmptyPlaceholder({
  onLaunchWorkspace,
}: ChatEmptyPlaceholderProps): ReactElement {
  const { t } = useI18n()
  const spaces = useWorkspaceSpaces()
  const [launchingSpace, setLaunchingSpace] = useState<Nullable<WorkspaceSpaceKindValue>>(null)
  const [launchFailed, setLaunchFailed] = useState(false)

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
            {spaces.map(({ id: space }) => {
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
