import { FileDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { editorCommandConfig } from '@/config'
import { exportMarkdown } from '@/lib/actions/export-markdown'
import { trackEvent } from '@/lib/analytics'
import { useFilesStore } from '@/stores/files'

export function ExportButton() {
  const content = useFilesStore(state => state.currentContent)

  const onExportClick = () => {
    trackEvent('export', 'markdown', 'button')
    exportMarkdown(content)
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={(
          <Button
            variant="ghost"
            size="icon"
            aria-label={editorCommandConfig.export.label}
            onClick={onExportClick}
          >
            <FileDown className="size-4" />
          </Button>
        )}
      />
      <TooltipContent>{editorCommandConfig.export.label}</TooltipContent>
    </Tooltip>
  )
}
