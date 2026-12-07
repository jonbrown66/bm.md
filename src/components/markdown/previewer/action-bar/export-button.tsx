import { ClipboardCopy, Download, FileText, ImageDown, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { editorCommandConfig } from '@/config'
import { trackEvent } from '@/lib/analytics'

export function ExportButton() {
  const onCopyClick = async () => {
    if (import.meta.env.SSR) {
      return
    }
    trackEvent('copy', 'image', 'button')
    const { copyImage } = await import('@/lib/actions/export-image')
    await copyImage()
  }

  const onExportClick = async () => {
    if (import.meta.env.SSR) {
      return
    }
    trackEvent('export', 'image', 'button')
    const { exportImage } = await import('@/lib/actions/export-image')
    await exportImage()
  }

  const onExportPdfClick = async () => {
    if (import.meta.env.SSR) {
      return
    }
    trackEvent('export', 'pdf', 'button')
    const { exportPdf } = await import('@/lib/actions/export-pdf')
    await exportPdf()
  }

  const onPrintClick = async () => {
    if (import.meta.env.SSR) {
      return
    }
    trackEvent('export', 'print', 'button')
    const { printPreview } = await import('@/lib/actions/export-pdf')
    printPreview()
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={(
            <DropdownMenuTrigger
              render={(
                <Button variant="ghost" size="icon" aria-label="导出">
                  <Download className="size-4" />
                </Button>
              )}
            />
          )}
        />
        <TooltipContent>导出</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem className="cursor-pointer" onClick={onCopyClick}>
          <ClipboardCopy className="size-4" />
          {editorCommandConfig.copyImage.label}
        </DropdownMenuItem>
        <DropdownMenuItem className="cursor-pointer" onClick={onExportClick}>
          <ImageDown className="size-4" />
          {editorCommandConfig.exportImage.label}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="cursor-pointer" onClick={onExportPdfClick}>
          <FileText className="size-4" />
          {editorCommandConfig.exportPdf.label}
        </DropdownMenuItem>
        <DropdownMenuItem className="cursor-pointer" onClick={onPrintClick}>
          <Printer className="size-4" />
          {editorCommandConfig.printPreview.label}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
