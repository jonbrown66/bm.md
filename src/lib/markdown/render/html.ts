import type { Plugin } from 'unified'
import type { Platform } from './adapters'
import type { PreviewCssOptions } from './preview-css'
import rehypeExternalLinks from 'rehype-external-links'
import rehypeGithubAlert from 'rehype-github-alert'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeStringify from 'rehype-stringify'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { getAdapterPlugins } from './adapters'
import {
  rehypeDivToSection,
  rehypeFigureWrapper,
  rehypeFootnoteLinks,
  rehypeHeadingIndex,
  rehypeMarkHighlight,
  rehypeWrapTextNodes,
  remarkFrontmatterTable,
  remarkMermaid,
} from './plugins'
import { composeRenderCss, isDarkCodeTheme, loadPreviewCss } from './preview-css'

export { composeRenderCss, isDarkCodeTheme, loadPreviewCss }
export type { PreviewCssOptions }

export interface RenderOptions {
  markdown: string
  markdownStyle?: string
  codeTheme?: string
  customCss?: string
  enableFootnoteLinks?: boolean
  openLinksInNewWindow?: boolean
  showImageCaption?: boolean
  platform?: Platform
  footnoteLabel?: string
  referenceTitle?: string
}

export interface StructureRenderOptions {
  markdown: string
  enableFootnoteLinks?: boolean
  openLinksInNewWindow?: boolean
  showImageCaption?: boolean
  platform?: Platform
  footnoteLabel?: string
  referenceTitle?: string
}

export interface StructureRenderResult {
  html: string
  hasKatex: boolean
}

interface ProcessorOptions {
  enableFootnoteLinks?: boolean
  openLinksInNewWindow?: boolean
  showImageCaption?: boolean
  platform?: Platform
  footnoteLabel?: string
  referenceTitle?: string
}

const MAX_PROCESSOR_CACHE_SIZE = 32
const NUMBERED_HEADING_STYLES = new Set(['sana'])

function stripHeadingIndexMarkup(html: string): string {
  return html.replace(/<span class="bm-heading-index" aria-hidden="true">[^<]*<\/span>/g, '')
}

const sanitizeSchema = {
  ...defaultSchema,
  protocols: {
    ...(defaultSchema.protocols || {}),
    href: ['http', 'https', 'mailto', 'tel'],
  },
  tagNames: [
    ...(defaultSchema.tagNames || []),
    'svg',
    'path',
    'figcaption',
    'section',
  ],
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a || []), 'target', 'rel'],
    div: [...(defaultSchema.attributes?.div || []), 'className', 'id'],
    section: [...(defaultSchema.attributes?.section || []), 'className'],
    p: [...(defaultSchema.attributes?.p || []), 'className'],
    svg: ['className', 'viewBox', 'version', 'width', 'height', 'ariaHidden'],
    path: ['d'],
  },
}

function createProcessor({
  enableFootnoteLinks = true,
  openLinksInNewWindow = true,
  showImageCaption = true,
  platform = 'html',
  footnoteLabel = 'Footnotes',
  referenceTitle = 'References',
}: ProcessorOptions) {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkMermaid)
    .use(remarkFrontmatter, ['yaml', 'toml'])
    .use(remarkFrontmatterTable)
    .use(remarkRehype, {
      allowDangerousHtml: true,
      footnoteLabel,
      footnoteLabelTagName: 'h4',
    })

  if (openLinksInNewWindow) {
    processor.use(rehypeExternalLinks, {
      target: '_blank',
      rel: ['noreferrer', 'noopener'],
    })
  }

  processor
    .use(rehypeRaw)
    .use(rehypeGithubAlert)
    .use(rehypeSanitize, sanitizeSchema)
    .use(rehypeKatex)
    .use(rehypeHighlight)
    .use(rehypeMarkHighlight)
    .use(rehypeFigureWrapper, { showImageCaption })

  if (enableFootnoteLinks && platform !== 'wechat') {
    processor.use(rehypeFootnoteLinks, { referenceTitle })
  }

  const adapterPlugins = getAdapterPlugins(platform, { enableFootnoteLinks, referenceTitle })
  for (const plugin of adapterPlugins) {
    if (Array.isArray(plugin)) {
      processor.use(plugin[0] as Plugin, plugin[1])
    }
    else {
      processor.use(plugin as Plugin)
    }
  }

  processor.use(rehypeDivToSection)
  processor.use(rehypeWrapTextNodes)
  processor.use(rehypeHeadingIndex)
  processor.use(rehypeStringify, { allowDangerousHtml: true })
  processor.freeze()

  return processor
}

type CachedProcessor = ReturnType<typeof createProcessor>
const processorCache = new Map<string, CachedProcessor>()

function getProcessor(options: ProcessorOptions): CachedProcessor {
  const {
    enableFootnoteLinks = true,
    openLinksInNewWindow = true,
    showImageCaption = true,
    platform = 'html',
    footnoteLabel = 'Footnotes',
    referenceTitle = 'References',
  } = options

  const cacheKey = JSON.stringify([
    enableFootnoteLinks,
    openLinksInNewWindow,
    showImageCaption,
    platform,
    footnoteLabel,
    referenceTitle,
  ])

  const cached = processorCache.get(cacheKey)
  if (cached) {
    return cached
  }

  const processor = createProcessor({
    enableFootnoteLinks,
    openLinksInNewWindow,
    showImageCaption,
    platform,
    footnoteLabel,
    referenceTitle,
  })

  if (processorCache.size >= MAX_PROCESSOR_CACHE_SIZE) {
    const oldestKey = processorCache.keys().next().value
    if (oldestKey !== undefined) {
      processorCache.delete(oldestKey)
    }
  }
  processorCache.set(cacheKey, processor)

  return processor
}

export async function renderStructure(options: StructureRenderOptions): Promise<StructureRenderResult> {
  const {
    markdown,
    enableFootnoteLinks = true,
    openLinksInNewWindow = true,
    showImageCaption = true,
    platform = 'html',
    footnoteLabel = 'Footnotes',
    referenceTitle = 'References',
  } = options

  const processor = getProcessor({
    enableFootnoteLinks,
    openLinksInNewWindow,
    showImageCaption,
    platform,
    footnoteLabel,
    referenceTitle,
  })
  const html = (await processor.process(markdown)).toString()

  const hasKatex = html.includes('class="katex"')
    || html.includes('class="katex-display"')
    || html.includes('class="katex-mathml"')

  return { html, hasKatex }
}

export async function render(options: RenderOptions): Promise<string> {
  const {
    markdown,
    markdownStyle,
    codeTheme,
    customCss = '',
    enableFootnoteLinks = true,
    openLinksInNewWindow = true,
    showImageCaption = true,
    platform = 'html',
    footnoteLabel = 'Footnotes',
    referenceTitle = 'References',
  } = options

  const { html, hasKatex } = await renderStructure({
    markdown,
    enableFootnoteLinks,
    openLinksInNewWindow,
    showImageCaption,
    platform,
    footnoteLabel,
    referenceTitle,
  })

  const renderHtml = markdownStyle && NUMBERED_HEADING_STYLES.has(markdownStyle)
    ? html
    : stripHeadingIndexMarkup(html)

  if (!markdownStyle && !codeTheme && !hasKatex && !customCss) {
    return renderHtml
  }

  let css = await loadPreviewCss({
    markdownStyle,
    codeTheme,
    hasKatex,
    customCss,
  })

  if (platform === 'wechat') {
    css += `
      #bm-md {
        padding: 0.8em 0.5em !important;
      }
      #bm-md p {
        font-size: 15px !important;
        line-height: 26px !important;
      }
      #bm-md li {
        font-size: 15px !important;
        line-height: 26px !important;
      }
      #bm-md img, #bm-md picture {
        margin: 0.3em 0 !important;
      }
      #bm-md figure {
        margin: 0.4em 0 !important;
      }
    `
  }

  const codeThemeClass = isDarkCodeTheme(codeTheme) ? ' class="code-theme-dark"' : ''
  const wrapped = `<section id="bm-md"${codeThemeClass}>${renderHtml}</section>`

  try {
    const { default: juice } = await import('juice')
    return juice.inlineContent(wrapped, css, {
      inlinePseudoElements: true,
      preserveImportant: true,
    })
  }
  catch (error) {
    console.error('Juice inline error:', error)
    return wrapped
  }
}
