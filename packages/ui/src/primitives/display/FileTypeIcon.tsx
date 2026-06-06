import type { IconProps } from '@phosphor-icons/react'
import {
  FileArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileCsvIcon,
  FileDocIcon,
  FileHtmlIcon,
  FileIcon,
  FileImageIcon,
  FileMdIcon,
  FilePdfIcon,
  FilePptIcon,
  FileTextIcon,
  FileVideoIcon,
  FileXlsIcon,
} from '@phosphor-icons/react'
import type { ComponentType, ReactElement } from 'react'

import { getFilePresentationColor, getFilePresentationKind } from '../../utils/filePresentation'

interface FileTypeIconProps extends Omit<IconProps, 'children'> {
  fileName?: LooseOptional<string>
  mediaType?: LooseOptional<string>
}

function getIconComponent(input: {
  fileName?: LooseOptional<string>
  mediaType?: LooseOptional<string>
}): ComponentType<IconProps> {
  switch (getFilePresentationKind(input)) {
    case 'archive':
      return FileArchiveIcon
    case 'audio':
      return FileAudioIcon
    case 'code':
      return FileCodeIcon
    case 'csv':
      return FileCsvIcon
    case 'document':
      return FileDocIcon
    case 'html':
      return FileHtmlIcon
    case 'image':
      return FileImageIcon
    case 'markdown':
      return FileMdIcon
    case 'pdf':
      return FilePdfIcon
    case 'presentation':
      return FilePptIcon
    case 'spreadsheet':
      return FileXlsIcon
    case 'text':
      return FileTextIcon
    case 'video':
      return FileVideoIcon
    case 'generic':
    default:
      return FileIcon
  }
}

export function FileTypeIcon({
  fileName,
  mediaType,
  size = 14,
  weight = 'duotone',
  color,
  ...props
}: FileTypeIconProps): ReactElement {
  const Icon = getIconComponent({ fileName, mediaType })
  return (
    <Icon
      size={size}
      weight={weight}
      color={color ?? getFilePresentationColor({ fileName, mediaType })}
      {...props}
    />
  )
}
