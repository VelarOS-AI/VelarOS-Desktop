import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui'
import { useI18n } from '@/i18n'

interface MemoryDeleteDialogProps {
  open: boolean
  memoryTitle: string
  submitting: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

export function MemoryDeleteDialog({
  open,
  memoryTitle,
  submitting,
  onOpenChange,
  onConfirm,
}: MemoryDeleteDialogProps): React.ReactElement {
  const { t } = useI18n()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('memory.deleteDialogTitle', {
              title: memoryTitle,
            })}
          </DialogTitle>
          <DialogDescription>{t('memory.deleteDialogDescription')}</DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={submitting}
            onClick={onConfirm}
          >
            {t('memory.deleteConfirmAction')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
