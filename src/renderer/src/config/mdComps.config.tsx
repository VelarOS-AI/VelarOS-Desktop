import {
  Children,
  cloneElement,
  type ComponentPropsWithoutRef,
  isValidElement,
  type ReactNode,
} from 'react'

import { Link } from '@velaros/ui-foundation'

import { MarkdownCodeBlock } from '@components/chat/conversation/markdown/MarkdownCodeBlock'

const EXTERNAL_LINK_PATTERN = /^(https?:\/\/|mailto:|tel:)/i

function markCodeBlocks(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement(child)) {
      return child
    }

    return cloneElement(child as React.ReactElement<{ block?: boolean }>, {
      block: true,
    })
  })
}

export const mdComps = {
  pre: ({ children }: ComponentPropsWithoutRef<'pre'>) => <>{markCodeBlocks(children)}</>,
  a: ({ href, rel, target, onClick, ...props }: ComponentPropsWithoutRef<'a'>) => {
    const link = typeof href === 'string' ? href : ''
    const isExternal = EXTERNAL_LINK_PATTERN.test(link)

    return (
      <Link
        href={href}
        external={isExternal}
        onClick={onClick}
        {...props}
        {...(isExternal ? {} : { rel, target })}
      />
    )
  },
  code: MarkdownCodeBlock,
}
