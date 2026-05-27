import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'

export const MESSAGE_REMARK_PLUGINS = [remarkGfm, remarkMath]
export const MESSAGE_REHYPE_PLUGINS = [rehypeKatex]
