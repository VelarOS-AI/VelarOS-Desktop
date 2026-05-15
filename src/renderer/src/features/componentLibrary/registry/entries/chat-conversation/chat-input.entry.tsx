import { ChatInputExample } from '@/features/componentLibrary/examples/ChatExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.chatConversation,
  entryOrder: 0,
  entry: {
    id: 'chat-input',
    name: 'Chat Input',
    layer: 'Feature',
    status: 'ready',
    domain: 'Chat Composer',
    source: '@components/chat',
    origin: 'components/chat/composer/ChatInput',
    exampleMode: 'fixture',
    usage: 'Use as the shared composer input surface for chat, dev console and target chat panes.',
    avoid:
      'Do not build feature-local composer controls; pass slots and prompt options into ChatInput.',
    examples: [
      {
        id: 'chat-input-fixture',
        label: 'Fixture: composer input',
        node: <ChatInputExample />,
      },
    ],
  },
})
