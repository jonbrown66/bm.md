import { previewHandler as preview } from './render/preview'
import { router } from './router'

export const workerRouter = {
  markdown: {
    ...router.markdown,
    preview,
  },
}
