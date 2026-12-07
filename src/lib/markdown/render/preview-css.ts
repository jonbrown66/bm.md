import { loadCodeThemeCss } from '@/themes/code-theme/loader'
import { loadMarkdownStyleCss } from '@/themes/markdown-style/loader'
import { loadKatexCss } from '../utils'

export interface ComposeCssOptions {
  markdownStyle?: string
  markdownStyleCss?: string
  codeThemeCss?: string
  katexCss?: string
  customCss?: string
}

export interface PreviewCssOptions {
  markdownStyle?: string
  codeTheme?: string
  hasKatex?: boolean
  customCss?: string
}

const darkCodeThemeIds = new Set([
  'catppuccin-frappe',
  'catppuccin-macchiato',
  'catppuccin-mocha',
  'kimbie-dark',
  'panda-syntax-dark',
  'paraiso-dark',
  'rose-pine',
  'tokyo-night-dark',
])

const kikoBasedStyles = new Set(['kiko', 'sana'])

export function isDarkCodeTheme(codeTheme?: string): boolean {
  return Boolean(codeTheme && darkCodeThemeIds.has(codeTheme))
}

export function composeRenderCss({
  markdownStyle,
  markdownStyleCss = '',
  codeThemeCss = '',
  katexCss = '',
  customCss = '',
}: ComposeCssOptions): string {
  const baseCss = markdownStyle && kikoBasedStyles.has(markdownStyle)
    ? [codeThemeCss, markdownStyleCss, katexCss, customCss]
    : [markdownStyleCss, codeThemeCss, katexCss, customCss]

  return baseCss.filter(Boolean).join('\n')
}

export async function loadPreviewCss({
  markdownStyle,
  codeTheme,
  hasKatex = false,
  customCss = '',
}: PreviewCssOptions): Promise<string> {
  if (!markdownStyle && !codeTheme && !hasKatex && !customCss) {
    return ''
  }

  const [markdownStyleCss, codeThemeCss, katexCss] = await Promise.all([
    markdownStyle ? loadMarkdownStyleCss(markdownStyle) : Promise.resolve(''),
    codeTheme ? loadCodeThemeCss(codeTheme) : Promise.resolve(''),
    hasKatex ? loadKatexCss() : Promise.resolve(''),
  ])

  return composeRenderCss({
    markdownStyle,
    markdownStyleCss: markdownStyleCss ?? '',
    codeThemeCss: codeThemeCss ?? '',
    katexCss: katexCss ?? '',
    customCss,
  })
}
