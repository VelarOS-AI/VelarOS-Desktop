import { useMemo } from 'react'
import { XIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui-foundation/buttons/IconButton'
import { FileTypeIcon } from '@velaros/ui-foundation/display/FileTypeIcon'
import { Inline } from '@velaros/ui-foundation/layout/Inline'
import { Stack } from '@velaros/ui-foundation/layout/Stack'

import { ChatInputImageThumb } from './ChatInputImageThumb'
import { formatChatInputFileSize } from './chatInputUtils'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerFilePreviewProps {
  files: readonly File[]
  disabled: boolean
  imageOpenPreviewLabel: string
  removeFileLabel: string
  /** 图片子集内的索引，与图片来源文件列表平行。 */
  onPreviewImageSubsetIndex: (imageSubsetIndex: number) => void
  /** 完整文件数组内的索引，用于移除文件。 */
  onRemoveFileAtFilesIndex: (filesIndex: number) => void
}

export function ComposerFilePreview({
  files,
  disabled,
  imageOpenPreviewLabel,
  removeFileLabel,
  onPreviewImageSubsetIndex,
  onRemoveFileAtFilesIndex,
}: ComposerFilePreviewProps): Nullable<ReactElement> {
  const indexed = useMemo(
    () => files.map((file, index) => ({ file, index })),
    [files],
  )
  const imageEntries = indexed.filter(({ file }) => file.type.startsWith('image/'))
  const otherEntries = indexed.filter(({ file }) => !file.type.startsWith('image/'))

  if (!files.length) {
    return null
  }

  return (
    <Stack className={styles.filePreview} gap="none">
      <Inline className={styles.fileList} gap="sm" wrap="wrap" align="end">
        {imageEntries.map(({ file, index: filesIndex }, subsetIndex) => (
          <ChatInputImageThumb
            key={`${file.name}-${filesIndex}-${file.size}-${file.lastModified}`}
            file={file}
            previewLabel={imageOpenPreviewLabel}
            onPreview={() => onPreviewImageSubsetIndex(subsetIndex)}
            onRemove={() => onRemoveFileAtFilesIndex(filesIndex)}
            disabled={disabled}
            removeLabel={removeFileLabel}
          />
        ))}
        {otherEntries.map(({ file, index: filesIndex }) => (
          <Inline key={`${file.name}-${filesIndex}-${file.size}`} className={styles.fileChip} gap="sm">
            <FileTypeIcon
              fileName={file.name}
              mediaType={file.type}
              size={14}
              className={styles.fileChipIcon}
            />
            <div className={styles.fileChipMeta}>
              <div className={styles.fileChipName} title={file.name}>
                {file.name}
              </div>
              <div className={styles.fileChipSize}>{formatChatInputFileSize(file.size)}</div>
            </div>
            <IconButton
              label={removeFileLabel}
              size="icon-sm"
              onClick={() => onRemoveFileAtFilesIndex(filesIndex)}
              disabled={disabled}
              className={styles.fileChipRemove}
            >
              <XIcon size={12} />
            </IconButton>
          </Inline>
        ))}
      </Inline>
    </Stack>
  )
}
