/* eslint-disable react-dom/no-unsafe-iframe-sandbox -- 预览 iframe 需要同源 DOM 访问和脚本执行来渲染 Mermaid 与同步内容。 */
import { debounce } from 'es-toolkit'
import morphdom from 'morphdom'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { usePreviewScrollSync } from '@/components/markdown/hooks/use-scroll-sync'
import { Phone } from '@/components/mockups/iphone'
import { Safari } from '@/components/mockups/safari'
import { mermaidConfig } from '@/config/mermaid'
import { setPreviewImageCaptionVisibility } from '@/lib/actions/preview'
import { getMarkdownLocaleTexts } from '@/lib/locale'
import { isDarkCodeTheme, loadPreviewCss } from '@/lib/markdown/render/preview-css'
import { useEditorStore } from '@/stores/editor'
import { useFilesStore } from '@/stores/files'
import { PREVIEW_WIDTH_MOBILE, usePreviewStore } from '@/stores/preview'

import iframeShell from './iframe-shell.html?raw'

const RENDER_DEBOUNCE_MS = 500
const PREVIEW_STYLE_ID = 'bm-preview-style'

let mermaidPromise: Promise<typeof import('mermaid').default> | null = null

async function loadMermaid() {
  if (import.meta.env.SSR) {
    return null
  }

  mermaidPromise ??= import('mermaid').then((mod) => {
    mod.default.initialize(mermaidConfig)
    return mod.default
  })

  return mermaidPromise
}

async function renderMermaidNodes(nodes: HTMLElement[], iframeDoc: Document | null | undefined) {
  if (nodes.length === 0) {
    return
  }

  const mermaid = await loadMermaid()
  if (!mermaid) {
    return
  }

  await Promise.all(nodes.map(async (node, index) => {
    try {
      const id = `mermaid-${Date.now()}-${index}`
      const text = node.textContent || ''
      const { svg } = await mermaid.render(id, text)
      node.innerHTML = svg
      node.setAttribute('data-processed', 'true')
    }
    catch (error) {
      console.error('Mermaid render error:', error)
      node.innerHTML = `<p class="text-red-500 font-mono text-sm p-2 bg-red-50 rounded">${error instanceof Error ? error.message : String(error)}</p>`
    }
  }))

  if (!iframeDoc) {
    return
  }

  const parentStyles = document.querySelectorAll('style[id^="mermaid"]')
  parentStyles.forEach((style) => {
    if (!iframeDoc.head.querySelector(`style[id="${style.id}"]`)) {
      iframeDoc.head.appendChild(style.cloneNode(true))
    }
  })
}

export default function MarkdownRender() {
  const content = useFilesStore(state => state.currentContent)
  const deferredContent = useDeferredValue(content)
  const enableScrollSync = useEditorStore(state => state.enableScrollSync)
  const enableFootnoteLinks = useEditorStore(state => state.enableFootnoteLinks)
  const openLinksInNewWindow = useEditorStore(state => state.openLinksInNewWindow)
  const showImageCaption = useEditorStore(state => state.showImageCaption)
  const previewWidth = usePreviewStore(state => state.previewWidth)
  const markdownStyle = usePreviewStore(state => state.markdownStyle)
  const codeTheme = usePreviewStore(state => state.codeTheme)
  const customCss = usePreviewStore(state => state.customCss)
  const previewStructure = usePreviewStore(state => state.previewStructure)
  const setPreviewStructure = usePreviewStore(state => state.setPreviewStructure)

  const { iframeRef, onIframeLoad: onScrollSyncLoad } = usePreviewScrollSync({
    enabled: enableScrollSync,
  })

  const [previewCss, setPreviewCss] = useState('')
  const iframeReadyRef = useRef(false)
  const pendingHtmlRef = useRef<string | null>(null)
  const renderSeqRef = useRef(0)
  const cssSeqRef = useRef(0)
  const previewHtmlRef = useRef(previewStructure.html)
  const previewCssRef = useRef(previewCss)
  const darkCodeTheme = isDarkCodeTheme(codeTheme)
  const darkCodeThemeRef = useRef(darkCodeTheme)

  useEffect(() => {
    previewHtmlRef.current = previewStructure.html
  }, [previewStructure.html])

  useEffect(() => {
    previewCssRef.current = previewCss
  }, [previewCss])

  useEffect(() => {
    darkCodeThemeRef.current = darkCodeTheme
  }, [darkCodeTheme])

  const updateIframeStyle = useCallback((css: string, isDark: boolean) => {
    const iframeDoc = iframeRef.current?.contentDocument
    if (!iframeDoc) {
      return
    }

    let styleEl = iframeDoc.getElementById(PREVIEW_STYLE_ID) as HTMLStyleElement | null
    if (!styleEl) {
      styleEl = iframeDoc.createElement('style')
      styleEl.id = PREVIEW_STYLE_ID
      const shellStyle = iframeDoc.head.querySelector('style')
      if (shellStyle) {
        iframeDoc.head.insertBefore(styleEl, shellStyle)
      }
      else {
        iframeDoc.head.appendChild(styleEl)
      }
    }

    if (styleEl.textContent !== css) {
      styleEl.textContent = css
    }

    const section = iframeDoc.getElementById('bm-md')
    if (section) {
      section.classList.toggle('code-theme-dark', isDark)
    }
  }, [iframeRef])

  const updateIframeContent = useCallback((html: string, isDark: boolean) => {
    const iframe = iframeRef.current
    const body = iframe?.contentDocument?.body

    if (!body) {
      pendingHtmlRef.current = html
      return
    }

    const wrapper = document.createElement('body')
    if (html) {
      const codeThemeClass = isDark ? ' class="code-theme-dark"' : ''
      wrapper.innerHTML = `<section id="bm-md"${codeThemeClass}>${html}</section>`
    }

    morphdom(body, wrapper, {
      childrenOnly: true,
      onBeforeElUpdated(fromEl, toEl) {
        if (fromEl.isEqualNode(toEl)) {
          return false
        }
        return true
      },
      onElUpdated(el) {
        if (el.classList.contains('mermaid')) {
          el.removeAttribute('data-processed')
        }
      },
    })

    const nodes = Array.from(body.querySelectorAll('.mermaid:not([data-processed="true"])')) as HTMLElement[]
    void renderMermaidNodes(nodes, iframe.contentDocument)
  }, [iframeRef])

  const onIframeLoad = useCallback(() => {
    iframeReadyRef.current = true
    setPreviewImageCaptionVisibility(iframeRef.current, showImageCaption)
    onScrollSyncLoad()

    updateIframeStyle(previewCssRef.current, darkCodeThemeRef.current)
    const htmlToRender = pendingHtmlRef.current ?? previewHtmlRef.current
    if (htmlToRender) {
      updateIframeContent(htmlToRender, darkCodeThemeRef.current)
      pendingHtmlRef.current = null
    }

    const iframeDoc = iframeRef.current?.contentDocument
    if (iframeDoc) {
      iframeDoc.addEventListener('click', (e: MouseEvent) => {
        const link = (e.target as HTMLElement).closest('a')
        if (!link)
          return

        const href = link.getAttribute('href')
        if (!href)
          return

        e.preventDefault()

        if (href.startsWith('#')) {
          let targetHref = href
          if (href.includes('-fnref-')) {
            targetHref = href.replace('-fnref-', '-fn-')
          }
          else if (href.includes('-fn-')) {
            targetHref = href.replace('-fn-', '-fnref-')
          }
          const target = iframeDoc.querySelector(`[href="${CSS.escape(targetHref)}"]`)
          if (target) {
            target.scrollIntoView({ behavior: 'auto' })
          }
          return
        }

        window.open(href, '_blank', 'noopener')
      })
    }
  }, [onScrollSyncLoad, showImageCaption, updateIframeContent, updateIframeStyle, iframeRef])

  useEffect(() => {
    if (iframeReadyRef.current) {
      setPreviewImageCaptionVisibility(iframeRef.current, showImageCaption)
    }
  }, [iframeRef, showImageCaption])

  useEffect(() => {
    const seq = cssSeqRef.current + 1
    cssSeqRef.current = seq

    void loadPreviewCss({
      markdownStyle,
      codeTheme,
      hasKatex: previewStructure.hasKatex,
      customCss,
    }).then((css) => {
      if (seq === cssSeqRef.current) {
        setPreviewCss(css)
      }
    })
  }, [markdownStyle, codeTheme, customCss, previewStructure.hasKatex])

  useEffect(() => {
    if (iframeReadyRef.current) {
      updateIframeStyle(previewCss, darkCodeTheme)
    }
  }, [previewCss, darkCodeTheme, updateIframeStyle])

  useEffect(() => {
    if (iframeReadyRef.current) {
      updateIframeContent(previewStructure.html, darkCodeThemeRef.current)
    }
    else if (previewStructure.html) {
      pendingHtmlRef.current = previewStructure.html
    }
  }, [previewStructure.html, updateIframeContent])

  const scheduleRender = useMemo(
    () => debounce(async (
      isCurrent: () => boolean,
      nextContent: string,
      enableRefLinks: boolean,
      openNewWin: boolean,
    ) => {
      try {
        const { markdown } = await import('@/lib/markdown/browser')
        const result = await markdown.preview({
          markdown: nextContent,
          enableFootnoteLinks: enableRefLinks,
          openLinksInNewWindow: openNewWin,
          ...getMarkdownLocaleTexts(),
        })

        if (isCurrent()) {
          setPreviewStructure(result)
        }
      }
      catch (error) {
        if (isCurrent()) {
          const message = error instanceof Error ? error.message : '转换失败'
          setPreviewStructure({ html: message, hasKatex: false })
        }
      }
    }, RENDER_DEBOUNCE_MS),
    [setPreviewStructure],
  )

  useEffect(() => {
    const seq = renderSeqRef.current + 1
    renderSeqRef.current = seq
    scheduleRender(
      () => seq === renderSeqRef.current,
      deferredContent,
      enableFootnoteLinks,
      openLinksInNewWindow,
    )

    return () => {
      scheduleRender.cancel()
    }
  }, [deferredContent, enableFootnoteLinks, openLinksInNewWindow, scheduleRender])

  const isMobile = previewWidth === PREVIEW_WIDTH_MOBILE

  const iframeContent = (
    <iframe
      ref={iframeRef}
      id="bm-preview-iframe"
      title="markdown preview"
      className="h-full w-full border-0"
      sandbox="allow-same-origin allow-modals allow-scripts"
      srcDoc={iframeShell}
      onLoad={onIframeLoad}
    />
  )

  if (isMobile) {
    return (
      <Phone>
        {iframeContent}
      </Phone>
    )
  }

  return (
    <Safari
      className="h-full w-full"
      style={{ maxWidth: previewWidth }}
      url="bm.md"
      mode="simple"
    >
      {iframeContent}
    </Safari>
  )
}
