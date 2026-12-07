import type { ComponentType } from 'react'
import { ClientOnly } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { usePreviewStore } from '@/stores/preview'
import { PreviewerFallback } from './fallback'
import MarkdownPreviewerSidebar from './sidebar'

const MarkdownRender = lazy((): Promise<{ default: ComponentType }> =>
  import.meta.env.SSR
    ? Promise.resolve({ default: () => null })
    : import('./render'),
)

const XhsPreview = lazy((): Promise<{ default: ComponentType }> =>
  import.meta.env.SSR
    ? Promise.resolve({ default: () => null })
    : import('./xhs-preview').then(mod => ({ default: mod.XhsPreview })),
)

export default function MarkdownPreviewer() {
  const previewMode = usePreviewStore(state => state.previewMode)

  return (
    <div className="flex h-full w-full overflow-hidden bg-editor">
      <div
        className={previewMode === 'xhs'
          ? 'flex min-w-0 flex-1 overflow-hidden'
          : 'flex flex-1 items-center justify-center p-4'}
      >
        {previewMode === 'xhs'
          ? (
              <ClientOnly fallback={<PreviewerFallback />}>
                <Suspense fallback={<PreviewerFallback />}>
                  <XhsPreview />
                </Suspense>
              </ClientOnly>
            )
          : (
              <ClientOnly fallback={<PreviewerFallback />}>
                <Suspense fallback={<PreviewerFallback />}>
                  <MarkdownRender />
                </Suspense>
              </ClientOnly>
            )}
      </div>
      <MarkdownPreviewerSidebar />
    </div>
  )
}
