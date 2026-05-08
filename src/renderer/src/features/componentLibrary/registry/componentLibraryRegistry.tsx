import { businessComponentCatalog } from '@/components/business'
import { businessComponentExamples } from '@/features/componentLibrary/examples/componentLibraryBusinessExamples'
import { chatConversationEntries } from '@/features/componentLibrary/examples/componentLibraryChatExamples'
import { foundationComponentEntries } from '@/features/componentLibrary/examples/componentLibraryFoundationExamples'
import { tokenComponentEntries } from '@/features/componentLibrary/examples/componentLibraryTokenExamples'
import type { ComponentLibrarySection } from '@/features/componentLibrary/models/componentLibraryTypes'
import { visualDomainEntries } from '@/features/componentLibrary/examples/componentLibraryVisualExamples'

export const componentLibrarySections: ComponentLibrarySection[] = [
  {
    id: 'foundation',
    title: 'Foundation',
    entries: foundationComponentEntries,
  },
  {
    id: 'business-candidates',
    title: 'Business Components',
    entries: businessComponentCatalog.map((entry) => {
      const examples = businessComponentExamples[entry.id] ?? []

      return {
        id: entry.id,
        name: entry.name,
        layer: 'Business',
        status: entry.status === 'active' ? 'ready' : entry.status,
        domain: entry.domain,
        source: entry.publicImport,
        origin: entry.source,
        exampleMode: examples.length ? 'fixture' : undefined,
        usage: entry.usage,
        avoid: entry.avoid,
        examples,
      }
    }),
  },
  {
    id: 'chat-conversation',
    title: 'Chat Conversation',
    entries: chatConversationEntries,
  },
  {
    id: 'tokens',
    title: 'Tokens',
    entries: tokenComponentEntries,
  },
  {
    id: 'visual-domains',
    title: 'Visual Domains',
    entries: visualDomainEntries,
  },
]
