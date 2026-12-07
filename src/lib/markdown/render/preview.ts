import { ORPCError, os } from '@orpc/server'
import * as z from 'zod'
import { INPUT_SIZE_ERROR, MAX_INPUT_SIZE } from '../constants'
import { platformSchema } from './index'

export const previewHandler = os
  .input(z.object({
    markdown: z.string().max(MAX_INPUT_SIZE, INPUT_SIZE_ERROR),
    enableFootnoteLinks: z.boolean().optional().default(true),
    openLinksInNewWindow: z.boolean().optional().default(true),
    showImageCaption: z.boolean().optional().default(true),
    platform: platformSchema.optional().default('html'),
    footnoteLabel: z.string().max(50).optional().default('Footnotes'),
    referenceTitle: z.string().max(50).optional().default('References'),
  }))
  .output(z.object({
    html: z.string(),
    hasKatex: z.boolean(),
  }))
  .handler(async ({ input }) => {
    try {
      const { renderStructure } = await import('./html')
      return await renderStructure(input)
    }
    catch (error) {
      throw new ORPCError('INTERNAL_SERVER_ERROR', error)
    }
  })
