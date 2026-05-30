const MessagePreviewMaxLength = 240

function messagePreview(message: string): string {
  return message.length > MessagePreviewMaxLength
    ? `${message.slice(0, MessagePreviewMaxLength)}...[truncated]`
    : message
}

export { messagePreview }
