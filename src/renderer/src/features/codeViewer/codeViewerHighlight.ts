import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'

import styles from '@/styles/features/CodeViewer.module.css'

/** 沿用 Workbench 的语义配色，颜色留在样式层，Markdown 使用同一套标签。 */
export const codeViewerHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier, tags.self], class: styles.syntaxKeyword },
    {
      tag: [tags.string, tags.character, tags.attributeValue, tags.regexp],
      class: styles.syntaxString,
    },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], class: styles.syntaxNumber },
    { tag: [tags.typeName, tags.className, tags.namespace], class: styles.syntaxType },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
      class: styles.syntaxFunction,
    },
    {
      tag: [tags.propertyName, tags.attributeName, tags.special(tags.name)],
      class: styles.syntaxProperty,
    },
    { tag: tags.comment, class: styles.syntaxComment },
    { tag: tags.heading, class: styles.syntaxHeading },
    { tag: [tags.link, tags.url], class: styles.syntaxLink },
    { tag: tags.monospace, class: styles.syntaxCode },
    { tag: tags.emphasis, class: styles.syntaxEmphasis },
    { tag: tags.strong, class: styles.syntaxStrong },
    { tag: tags.strikethrough, class: styles.syntaxStrike },
    { tag: [tags.list, tags.quote, tags.processingInstruction], class: styles.syntaxKeyword },
  ])
)
