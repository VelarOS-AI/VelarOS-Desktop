/**
 * 日常（system）工作区舞台：单文件轻量查看 + 附加选项卡。
 *
 * 文件内容走 chat.readLocalAttachmentFile（会话安全域校验）,渲染复用 codeViewer 只读组件;
 * office 等二进制内嵌预览由查看器预览渲染器拓展面承载（注册表命中→内嵌渲染,
 * 失败/超大降级 System_OpenPath 系统默认应用打开）。零 @velaros-ai/workbench 依赖。
 */
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { FileIcon } from '@phosphor-icons/react'
import { isEmpty, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros-ai/ui/primitives/display/Text'

import type { SystemLocalAttachmentFileResult } from '@velaros/ipc'

import { useMemoizedFn } from '@hooks/generic'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EmptyChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { CodeViewerCodePane } from '@/features/codeViewer/CodeViewerCodePane'
import { fileNameOfPath } from '@/features/codeViewer/codeViewerPaths'
import { CodeViewerPreviewPane } from '@/features/codeViewer/CodeViewerPreviewPane'
import { CodeViewerPreviewRendererRegistry } from '@/features/codeViewer/codeViewerPreviewRegistry'
import { CodeViewerTabBar } from '@/features/codeViewer/CodeViewerTabBar'
import type {
  CodeViewerAuxiliaryTab,
  CodeViewerContentTab,
  CodeViewerPreviewFile,
} from '@/features/codeViewer/codeViewerTypes'
import { registerDesktopCodeViewerPreviewRenderers } from '@/features/codeViewer/renderers'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import chatStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'
import styles from '@/styles/features/codeViewer/CodeViewer.module.css'

const FileDecodeMaxChars = 1_500_000

// 预览渲染器拓展面装配（office 等;注册表按 id 幂等,模块重复装载无副作用）。
registerDesktopCodeViewerPreviewRenderers()

interface ChatSystemWorkspaceStageProps {
  auxiliaryTabs?: CodeViewerAuxiliaryTab[]
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  onRequestedWorkspacePathConsumed?: () => void
  onStageHasEditorTabsChange?: (hasTabs: boolean) => void
  onStageAuxiliaryTabsInactive?: () => void
  requestedWorkspacePath?: LooseOptional<string>
  sessionId: string
}

interface SystemWorkspaceFileError {
  path: string
  message: string
}

interface SystemWorkspaceOpenFile {
  path: string
  label: string
  content: string
  truncated: boolean
  binary: boolean
  /** 预览渲染器拓展面命中时的二进制负载（office 等,内嵌渲染走 CodeViewerPreviewPane）。 */
  preview?: { rendererId: string; file: CodeViewerPreviewFile }
}

const BinaryLikeMediaTypePattern = /^(?:image|video|audio|font)\//
const TextLikeMediaTypePattern =
  /^text\/|(?:json|xml|yaml|toml|javascript|typescript|x-sh|x-python|svg)/

function decodeLocalAttachmentFile(file: SystemLocalAttachmentFileResult): SystemWorkspaceOpenFile {
  const label = file.name || fileNameOfPath(file.path)

  const previewRenderer = CodeViewerPreviewRendererRegistry.resolve(file.path, file.mediaType)
  if (previewRenderer)
    return {
      path: file.path,
      label,
      content: '',
      truncated: false,
      binary: false,
      preview: {
        rendererId: previewRenderer.id,
        file: {
          path: file.path,
          label,
          size: file.size,
          mediaType: file.mediaType,
          data: file.data,
        },
      },
    }

  if (BinaryLikeMediaTypePattern.test(file.mediaType))
    return { path: file.path, label, content: '', truncated: false, binary: true }

  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(file.data)
  const truncated = decoded.length > FileDecodeMaxChars
  const content = truncated ? decoded.slice(0, FileDecodeMaxChars) : decoded
  const looksBinary =
    content.includes('\u0000') ||
    (!TextLikeMediaTypePattern.test(file.mediaType) && /\uFFFD{4,}/u.test(content.slice(0, 4_000)))

  return { path: file.path, label, content, truncated, binary: looksBinary }
}

export function ChatSystemWorkspaceStage({
  auxiliaryTabs = [],
  onFileActionsChange,
  onRequestedWorkspacePathConsumed,
  onStageHasEditorTabsChange,
  onStageAuxiliaryTabsInactive,
  requestedWorkspacePath = null,
  sessionId,
}: ChatSystemWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const [openFile, setOpenFile] = useState<Nullable<SystemWorkspaceOpenFile>>(null)
  const [fileError, setFileError] = useState<Nullable<SystemWorkspaceFileError>>(null)
  const latestOpenPathRef = useRef<Nullable<string>>(null)
  const hasEditorTabs = !!openFile || !isEmpty(auxiliaryTabs)
  const activeAuxiliaryTab = toNullable(auxiliaryTabs.find((tab) => tab.active))

  const handleOpenFile = useMemoizedFn(async (path: string): Promise<void> => {
    const normalizedPath = path.trim()
    if (!normalizedPath) return

    latestOpenPathRef.current = normalizedPath
    setFileError(null)

    try {
      const file = Result.unwrap(
        await rendererIpc.chat.readLocalAttachmentFile({
          sessionId,
          path: normalizedPath,
        })
      )

      if (latestOpenPathRef.current === normalizedPath) {
        onStageAuxiliaryTabsInactive?.()
        setOpenFile(decodeLocalAttachmentFile(file))
      }
    } catch (error) {
      if (latestOpenPathRef.current !== normalizedPath) return

      const appError = AppError.from(error)
      setFileError({
        path: normalizedPath,
        message: appError.message,
      })
    }
  })

  useEffect(() => {
    onFileActionsChange({
      ...EmptyChatWorkspaceStageFileActions,
      onOpenProjectPath: handleOpenFile,
    })

    return () => {
      onFileActionsChange(EmptyChatWorkspaceStageFileActions)
    }
  }, [handleOpenFile, onFileActionsChange])

  useEffect(() => {
    const path = requestedWorkspacePath?.trim()
    if (!path) return

    void handleOpenFile(path).finally(() => onRequestedWorkspacePathConsumed?.())
  }, [handleOpenFile, onRequestedWorkspacePathConsumed, requestedWorkspacePath])

  useEffect(() => {
    onStageHasEditorTabsChange?.(hasEditorTabs)
  }, [hasEditorTabs, onStageHasEditorTabsChange])

  const fileContentTab: Nullable<CodeViewerContentTab> = openFile
    ? openFile.preview
      ? {
          kind: 'preview',
          id: `system-file:${openFile.path}`,
          path: openFile.path,
          label: openFile.label,
          rendererId: openFile.preview.rendererId,
          file: openFile.preview.file,
          absolutePath: openFile.path,
        }
      : {
          kind: 'file',
          id: `system-file:${openFile.path}`,
          path: openFile.path,
          label: openFile.label,
          content: openFile.content,
          truncated: openFile.truncated,
        }
    : null

  return (
    <div
      className={`${chatStyles.systemFileStage} ${styles.viewerShell}`}
      data-file-panel-open={false}
    >
      <section className={styles.viewerMainPane}>
        <CodeViewerTabBar
          contentTabs={fileContentTab ? [fileContentTab] : []}
          activeContentTabId={activeAuxiliaryTab ? null : (fileContentTab?.id ?? null)}
          auxiliaryTabs={auxiliaryTabs}
          onSelectContentTab={() => onStageAuxiliaryTabsInactive?.()}
          onCloseContentTab={() => setOpenFile(null)}
        />
        <div className={styles.viewerContent}>
          {activeAuxiliaryTab ? (
            activeAuxiliaryTab.content
          ) : openFile ? (
            fileContentTab?.kind === 'preview' ? (
              <CodeViewerPreviewPane
                tab={fileContentTab}
                onOpenExternally={() => {
                  void rendererIpc.system.openPath(sessionId, fileContentTab.absolutePath)
                }}
              />
            ) : openFile.binary ? (
              <div className={styles.viewerEmpty}>
                <FileTypeIcon fileName={openFile.label} size={24} />
                <Text>{openFile.label}</Text>
                <Text tone="secondary">{t('codeViewer.binaryPreviewUnsupported')}</Text>
              </div>
            ) : (
              <div className={styles.codePaneHost}>
                {openFile.truncated && (
                  <div className={styles.truncatedNotice}>{t('codeViewer.truncatedNotice')}</div>
                )}
                <CodeViewerCodePane content={openFile.content} path={openFile.path} />
              </div>
            )
          ) : fileError ? (
            <div className={styles.viewerEmpty}>
              <FileTypeIcon fileName={fileError.path} size={24} />
              <Text>{t('codeViewer.openFailedTitle')}</Text>
              <Text tone="secondary">{fileError.message}</Text>
            </div>
          ) : (
            <div className={styles.viewerEmpty}>
              <FileIcon size={28} />
              <Text>{t('codeViewer.emptyTitle')}</Text>
              <Text tone="secondary">{t('codeViewer.emptyDescription')}</Text>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
