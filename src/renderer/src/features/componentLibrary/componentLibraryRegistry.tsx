import { businessComponentCatalog } from '@/components/business'
import { businessComponentExamples } from './componentLibraryBusinessExamples'
import { chatConversationEntries } from './componentLibraryChatExamples'
import { foundationComponentEntries } from './componentLibraryFoundationExamples'
import { tokenComponentEntries } from './componentLibraryTokenExamples'
import type { ComponentLibrarySection } from './componentLibraryTypes'
import { visualDomainEntries } from './componentLibraryVisualExamples'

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
