import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { composeRenderCss, loadPreviewCss, render, renderStructure } from './html'

describe('markdown -> html render (general)', () => {
  it('renders default and named markdown highlights', async () => {
    const html = await render({ markdown: '==默认== =={red}红色== =={blue}蓝色==' })

    expect(html).toContain('data-highlight="yellow"')
    expect(html).toContain('markdown-highlight-red')
    expect(html).toContain('data-highlight="blue"')
    expect(html).toContain('>红色</mark>')
  })

  it('renders big highlights as a dedicated variant', async () => {
    const html = await render({ markdown: '=={big}重点内容==' })

    expect(html).toContain('data-highlight="big"')
    expect(html).toContain('markdown-highlight-big')
    expect(html).toContain('>重点内容</mark>')
  })

  it('falls back to yellow for unknown highlight colors', async () => {
    const html = await render({ markdown: '=={pink}未知颜色==' })

    expect(html).toContain('data-highlight="yellow"')
    expect(html).toContain('>未知颜色</mark>')
  })

  it('renders paragraphs as p elements', async () => {
    const html = await render({ markdown: '这是一个段落' })

    expect(html).toContain('<p')
    expect(html).toContain('这是一个段落')
  })

  it('preserves image alt text as a figure caption in rendered output', async () => {
    const html = await render({ markdown: '![示例图片](https://example.com/image.png)' })

    expect(html).toContain('alt="示例图片"')
    expect(html).toMatch(/<figcaption[^>]*>.*示例图片.*<\/figcaption>/)
  })

  it('omits image captions when disabled', async () => {
    const html = await render({
      markdown: '![示例图片](https://example.com/image.png)',
      showImageCaption: false,
    })

    expect(html).toContain('alt="示例图片"')
    expect(html).not.toContain('<figcaption')
  })

  it('omits captions for linked images when disabled', async () => {
    const html = await render({
      markdown: '[![示例图片](https://example.com/image.png)](https://example.com)',
      showImageCaption: false,
    })

    expect(html).toContain('alt="示例图片"')
    expect(html).not.toContain('<figcaption')
  })

  it('renders headings with correct tags', async () => {
    const html = await render({ markdown: '# 一级标题\n\n## 二级标题' })

    expect(html).toMatch(/<h1[^>]*>.*一级标题.*<\/h1>/)
    expect(html).toMatch(/<h2[^>]*>.*二级标题.*<\/h2>/)
  })

  it('renders GFM tables correctly', async () => {
    const markdown = '| 列A | 列B |\n|-----|-----|\n| 1 | 2 |'
    const html = await render({ markdown })

    expect(html).toContain('<table')
    expect(html).toContain('<th')
    expect(html).toContain('列A')
    expect(html).toContain('列B')
  })

  it('applies code highlighting classes', async () => {
    const markdown = '```javascript\nconst x = 1\n```'
    const html = await render({ markdown })

    expect(html).toContain('<pre')
    expect(html).toContain('<code')
    expect(html).toContain('hljs')
  })

  it('keeps kiko code blocks presentational without copy buttons', async () => {
    const html = await render({
      markdown: '```javascript\nconst x = 1\n```',
      markdownStyle: 'kiko',
    })

    expect(html).toContain('<pre')
    expect(html).toContain('<code')
    expect(html).not.toContain('class="code-block"')
    expect(html).not.toContain('data-code-copy-button')
    expect(html).not.toContain('复制代码')
  })

  it('keeps kiko code block chrome after dark code theme css', () => {
    const css = composeRenderCss({
      markdownStyle: 'kiko',
      markdownStyleCss: '#bm-md pre { background-color: #f4f4f3; background-image: radial-gradient(circle, #5ac85a 0 0.42em, transparent 0.43em); }',
      codeThemeCss: '.hljs { background: #111827; }',
    })

    expect(css.indexOf('.hljs { background: #111827; }')).toBeLessThan(css.indexOf('#bm-md pre'))
  })

  it('wraps tables in a figure container for horizontal scrolling', async () => {
    const markdown = '| 很长的列A | 很长的列B |\n|-----|-----|\n| 1 | 2 |'
    const html = await render({
      markdown,
      markdownStyle: 'kiko',
    })

    expect(html).toContain('class="figure-table"')
    expect(html).toContain('<table')
  })

  it('renders inline math with KaTeX', async () => {
    const html = await render({ markdown: '公式 $E=mc^2$ 很有名' })

    expect(html).toContain('class="katex"')
    expect(html).toContain('katex-mathml')
  })

  it('renders block math with KaTeX', async () => {
    const html = await render({ markdown: '$$\n\\sum_{i=1}^n i\n$$' })

    expect(html).toContain('katex-display')
  })

  it('generates footnote references when enabled', async () => {
    const html = await render({
      markdown: '[示例](https://example.com)',
      enableFootnoteLinks: true,
      platform: 'html',
    })

    expect(html).toContain('footnote-ref')
    expect(html).toContain('[1]')
    expect(html).toContain('References')
  })

  it('preserves links without footnotes when disabled', async () => {
    const html = await render({
      markdown: '[示例](https://example.com)',
      enableFootnoteLinks: false,
    })

    expect(html).toContain('href="https://example.com"')
    expect(html).not.toContain('footnote-ref')
  })

  it('reuses footnote id for duplicate links', async () => {
    const html = await render({
      markdown: '[链接1](https://example.com) 和 [链接2](https://example.com)',
      enableFootnoteLinks: true,
      platform: 'html',
    })

    const matches = html.match(/\[1\]/g)
    expect(matches?.length).toBe(2)
    expect(html).not.toContain('[2]')
  })

  it('adds target blank when openLinksInNewWindow is true', async () => {
    const html = await render({
      markdown: '[外链](https://example.com)',
      openLinksInNewWindow: true,
      enableFootnoteLinks: false,
    })

    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noreferrer noopener"')
  })

  it('converts YAML frontmatter to table', async () => {
    const markdown = '---\ntitle: 测试标题\nauthor: 作者\n---\n\n正文内容'
    const html = await render({ markdown })

    expect(html).toContain('<table')
    expect(html).toContain('title')
    expect(html).toContain('测试标题')
    expect(html).toContain('author')
  })

  it('handles empty input', async () => {
    const html = await render({ markdown: '' })

    expect(html).toBeDefined()
  })

  it('renders GitHub alerts', async () => {
    const markdown = '> [!NOTE]\n> 这是一个提示'
    const html = await render({ markdown })

    expect(html).toContain('markdown-alert')
  })

  it('converts div to section for platform compatibility', async () => {
    const markdown = '> [!NOTE]\n> 这是一个提示'
    const html = await render({ markdown })

    expect(html).toContain('<section')
    expect(html).toContain('class="markdown-alert')
    expect(html).not.toMatch(/<div[^>]*class="markdown-alert/)
  })

  it('wraps text nodes with span when mixed with inline elements', async () => {
    const html = await render({ markdown: '**Markdown 渲染**：将 Markdown 转换为 HTML' })

    expect(html).toContain('<strong')
    expect(html).toContain('Markdown 渲染')
    expect(html).toMatch(/<span[^>]*>：将 Markdown 转换为 HTML<\/span>/)
  })

  it('wraps text in pure text paragraph', async () => {
    const html = await render({ markdown: '纯文本段落' })

    expect(html).toContain('<p')
    expect(html).toMatch(/<p[^>]*><span[^>]*>纯文本段落<\/span><\/p>/)
  })

  it('wraps text in pure text list item', async () => {
    const html = await render({ markdown: '- 语法高亮与更好的代码评审体验' })

    expect(html).toContain('<li')
    expect(html).toMatch(/<li[^>]*><span[^>]*>语法高亮与更好的代码评审体验<\/span><\/li>/)
  })

  it('wraps text in list items with mixed content', async () => {
    const html = await render({ markdown: '- **功能**：这是说明文字' })

    expect(html).toContain('<li')
    expect(html).toContain('<strong')
    expect(html).toMatch(/<span[^>]*>：这是说明文字<\/span>/)
  })

  it('does not wrap text inside nested inline elements', async () => {
    const html = await render({ markdown: '*斜体**粗体**后续*' })

    expect(html).toContain('<em')
    expect(html).toContain('<strong')
    expect(html).not.toMatch(/<em[^>]*><span/)
  })

  it('wraps text even when br element is present', async () => {
    const html = await render({ markdown: '第一行  \n第二行' })

    expect(html).toContain('<br')
    expect(html).toMatch(/<span[^>]*>第一行<\/span>/)
    expect(html).toMatch(/<span[^>]*>\s*第二行<\/span>/)
  })
})

describe('platform-specific rendering', () => {
  it('renders for zhihu platform without errors', async () => {
    const html = await render({
      markdown: '# 标题\n\n[链接](https://example.com)',
      platform: 'zhihu',
    })

    expect(html).toContain('标题')
  })

  it('renders for juejin platform without errors', async () => {
    const html = await render({
      markdown: '# 标题\n\n```js\ncode\n```',
      platform: 'juejin',
    })

    expect(html).toContain('标题')
    expect(html).toContain('code')
  })
})

describe('i18n support', () => {
  it('uses custom referenceTitle in footnotes section', async () => {
    const html = await render({
      markdown: '[链接](https://example.com)',
      enableFootnoteLinks: true,
      platform: 'html',
      referenceTitle: '参考链接',
    })

    expect(html).toContain('参考链接')
    expect(html).not.toContain('References')
  })

  it('uses custom referenceTitle for wechat platform', async () => {
    const html = await render({
      markdown: '[链接](https://example.com)',
      platform: 'wechat',
      referenceTitle: '参考链接',
    })

    expect(html).toContain('参考链接')
    expect(html).not.toContain('References')
  })

  it('uses custom footnoteLabel for GFM footnotes', async () => {
    const html = await render({
      markdown: '文本[^1]\n\n[^1]: 脚注内容',
      footnoteLabel: '脚注',
    })

    expect(html).toContain('脚注')
    expect(html).not.toContain('Footnotes')
  })
})

describe('preview structure & css decoupling', () => {
  it('renderStructure returns semantic HTML without inline styles and detects KaTeX', async () => {
    const plain = await renderStructure({ markdown: '# 标题\n\n普通段落 [链接](https://example.com)' })
    expect(plain.hasKatex).toBe(false)
    expect(plain.html).toContain('<h1')
    expect(plain.html).toContain('footnote-ref')
    expect(plain.html).not.toContain('style="')

    const math = await renderStructure({ markdown: '行内公式 $E=mc^2$' })
    expect(math.hasKatex).toBe(true)
    expect(math.html).toContain('class="katex"')
  })

  it('reuses cached frozen processor across consecutive renders without state leakage', async () => {
    const first = await renderStructure({ markdown: '[链接A](https://a.example.com)' })
    const second = await renderStructure({ markdown: '[链接B](https://b.example.com)' })

    expect(first.html).toContain('https://a.example.com')
    expect(first.html).not.toContain('https://b.example.com')
    expect(second.html).toContain('https://b.example.com')
    expect(second.html).not.toContain('https://a.example.com')
    expect(second.html).toContain('[1]')
    expect(second.html).not.toContain('[2]')
  })

  it('loadPreviewCss short-circuits empty options and preserves theme/code order', async () => {
    expect(await loadPreviewCss({})).toBe('')

    const withCustom = await loadPreviewCss({
      markdownStyle: 'professional',
      codeTheme: 'kimbie-light',
      hasKatex: false,
      customCss: '#bm-md h1 { color: red; }',
    })
    expect(withCustom).toContain('#bm-md h1 { color: red; }')

    const kikoCss = composeRenderCss({
      markdownStyle: 'kiko',
      markdownStyleCss: '#bm-md pre { color: #111; }',
      codeThemeCss: '.hljs { color: #fff; }',
      katexCss: '.katex { font-size: 1em; }',
      customCss: '#bm-md h1 { color: blue; }',
    })
    expect(kikoCss.indexOf('.hljs')).toBeLessThan(kikoCss.indexOf('#bm-md pre'))
    expect(kikoCss.indexOf('.katex')).toBeLessThan(kikoCss.indexOf('#bm-md h1'))

    const sanaCss = composeRenderCss({
      markdownStyle: 'sana',
      markdownStyleCss: '#bm-md pre { color: #111; }',
      codeThemeCss: '.hljs { color: #fff; }',
    })
    expect(sanaCss.indexOf('.hljs')).toBeLessThan(sanaCss.indexOf('#bm-md pre'))
  })

  it('inlines numbered section headings only for sana theme across platforms', async () => {
    const markdown = '## 第一节\n\n### 小节标题\n\n## 第二节'
    const sanaCssPath = fileURLToPath(new URL('../../../themes/markdown-style/sana.css', import.meta.url))
    const sanaCss = await readFile(sanaCssPath, 'utf8')

    const sanaHtml = await render({
      markdown,
      markdownStyle: 'sana',
      customCss: sanaCss,
      platform: 'wechat',
    })
    expect(sanaHtml).toContain('bm-heading-index')
    expect(sanaHtml).toContain('>01</span>')
    expect(sanaHtml).toContain('>02</span>')
    expect(sanaHtml).toContain('border-right: 1px solid #cbd5e1')

    const kikoHtml = await render({
      markdown,
      markdownStyle: 'kiko',
      platform: 'wechat',
    })
    expect(kikoHtml).not.toContain('bm-heading-index')
    expect(kikoHtml).not.toContain('>01</span>')
  })

  it('resets h2 heading numbers between consecutive renderStructure calls', async () => {
    const first = await renderStructure({ markdown: '## 甲\n\n## 乙' })
    const second = await renderStructure({ markdown: '## 丙' })

    expect(first.html).toContain('>01</span>')
    expect(first.html).toContain('>02</span>')
    expect(second.html).toContain('>01</span>')
    expect(second.html).not.toContain('>02</span>')
  })
})
