import { type MutableRefObject, type RefObject, useEffect, useRef } from 'react'

import {
  type ChatComposerLimitViolation,
  getChatComposerAttachmentLimitViolation,
} from '@utils/chat/chatComposerLimits'

import { mergeChatInputFiles, normalizeIncomingFile } from './chatInputUtils'

export interface UseChatInputFileAttachmentsParams {
  files: File[]
  onFilesChange?: (files: File[]) => void
  filesRef: MutableRefObject<File[]>
  disabled: boolean
  closeComposerMenu: () => void
  onAttachmentLimitViolation?: (violation: ChatComposerLimitViolation) => void
}

export interface UseChatInputFileAttachmentsResult {
  fileInputRef: RefObject<Nullable<HTMLInputElement>>
  canAcceptFiles: boolean
  appendFiles: (nextFiles: Iterable<File>) => void
  handleFileSelect: (fileList: Nullable<FileList>) => void
  handleRemoveFile: (index: number) => void
  handleSelectFiles: () => void
}

export function useChatInputFileAttachments({
  files,
  onFilesChange,
  filesRef,
  disabled,
  closeComposerMenu,
  onAttachmentLimitViolation,
}: UseChatInputFileAttachmentsParams): UseChatInputFileAttachmentsResult {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const canAcceptFiles = !!onFilesChange && !disabled

  useEffect(() => {
    filesRef.current = files
  }, [files, filesRef])

  function appendFiles(nextFiles: Iterable<File>): void {
    if (!onFilesChange) {
      return
    }

    const normalizedFiles = Array.from(nextFiles).map((file, index) =>
      normalizeIncomingFile(file, index)
    )

    if (normalizedFiles.isEmpty) {
      return
    }

    const mergedFiles = mergeChatInputFiles(files, normalizedFiles)
    const violation = getChatComposerAttachmentLimitViolation(mergedFiles)
    if (violation) {
      onAttachmentLimitViolation?.(violation)
      return
    }

    filesRef.current = mergedFiles
    onFilesChange(mergedFiles)
  }

  function handleFileSelect(fileList: Nullable<FileList>): void {
    if (!fileList || !onFilesChange) return
    appendFiles(Array.from(fileList))
  }

  function handleRemoveFile(index: number): void {
    if (!onFilesChange) return
    const nextFiles = files.filter((_, i) => i !== index)
    filesRef.current = nextFiles
    onFilesChange(nextFiles)
  }

  function handleSelectFiles(): void {
    fileInputRef.current?.click()
    closeComposerMenu()
  }

  return {
    fileInputRef,
    canAcceptFiles,
    appendFiles,
    handleFileSelect,
    handleRemoveFile,
    handleSelectFiles,
  }
}
