import { markdownLinkIntegrity } from './markdownLinkIntegrity'
import { markdownPathLowercase } from './markdownPathLowercase'
import { moduleDocsIndex } from './moduleDocsIndex'

const docsChecks = Object.freeze([markdownLinkIntegrity, markdownPathLowercase, moduleDocsIndex])

export { docsChecks, markdownLinkIntegrity, markdownPathLowercase, moduleDocsIndex }
