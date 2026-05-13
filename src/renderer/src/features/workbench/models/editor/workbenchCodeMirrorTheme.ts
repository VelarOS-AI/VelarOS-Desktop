import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags } from '@lezer/highlight'

const riderLightHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword],
    color: '#000080',
  },
  {
    tag: [tags.operatorKeyword, tags.operator, tags.derefOperator, tags.arithmeticOperator],
    color: '#000000',
  },
  {
    tag: [tags.string, tags.docString, tags.character, tags.attributeValue],
    color: '#008000',
  },
  {
    tag: [tags.escape, tags.regexp],
    color: '#067d17',
  },
  {
    tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
    color: '#0000ff',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: '#808080',
    fontStyle: 'italic',
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: '#7a7a43',
  },
  {
    tag: [
      tags.className,
      tags.typeName,
      tags.tagName,
      tags.namespace,
      tags.definition(tags.typeName),
    ],
    color: '#20999d',
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: '#660e7a',
  },
  {
    tag: [tags.variableName, tags.name, tags.self],
    color: '#000000',
  },
  {
    tag: [tags.meta, tags.annotation, tags.processingInstruction, tags.macroName],
    color: '#808000',
  },
  {
    tag: [tags.heading, tags.strong],
    color: '#000080',
    fontWeight: '600',
  },
  {
    tag: [tags.link, tags.url],
    color: '#287bde',
    textDecoration: 'underline',
  },
  {
    tag: tags.invalid,
    color: '#bc3f3c',
    textDecoration: 'underline wavy #bc3f3c',
  },
])

export const workbenchCodeMirrorRiderTheme: Extension = syntaxHighlighting(
  riderLightHighlightStyle
)
