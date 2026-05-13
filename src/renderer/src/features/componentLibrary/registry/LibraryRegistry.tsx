import { businessComponentCatalog } from '@components/business'
import {
  businessComponentExamples,
} from '@/features/componentLibrary/examples/BusinessExamples'
import { chatConversationEntries } from '@/features/componentLibrary/examples/ChatExamples'
import { debugComponentEntries } from '@/features/componentLibrary/examples/DebugExamples'
import { foundationComponentEntries } from '@/features/componentLibrary/examples/FoundationExamples'
import { overlayComponentEntries } from '@/features/componentLibrary/examples/OverlayExamples'
import { shellComponentEntries } from '@/features/componentLibrary/examples/ShellExamples'
import { tokenComponentEntries } from '@/features/componentLibrary/examples/TokenExamples'
import type { ComponentLibrarySection } from '@/features/componentLibrary/models/componentLibraryTypes'
import { visualDomainEntries } from '@/features/componentLibrary/examples/VisualExamples'
import { workbenchComponentEntries } from '@/features/componentLibrary/examples/WorkbenchExamples'

export const componentLibrarySections: ComponentLibrarySection[] = [
  {
    id: 'foundation',
    title: 'Foundation',
    entries: foundationComponentEntries,
  },
  {
    id: 'overlays',
    title: 'Overlays',
    entries: overlayComponentEntries,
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
    id: 'shell',
    title: 'Shell',
    entries: shellComponentEntries,
  },
  {
    id: 'chat-conversation',
    title: 'Chat Conversation',
    entries: chatConversationEntries,
  },
  {
    id: 'debug-tools',
    title: 'Debug & Tools',
    entries: debugComponentEntries,
  },
  {
    id: 'workbench',
    title: 'Workbench',
    entries: workbenchComponentEntries,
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
