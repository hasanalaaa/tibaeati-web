import { useState } from 'react';
import { useT } from '@/app/i18n';
import {
  PRINTABLE_MARGIN_LIMIT_MM,
  type PrintableMargins,
  type SavedPrinter,
} from '@/domain/models/printerState';
import { storage } from '@/services/storage';
import { Button, Card, NumberField, useToast } from '@/ui';

const SIDES = [
  ['topMM', 'printableArea.top'],
  ['rightMM', 'printableArea.right'],
  ['bottomMM', 'printableArea.bottom'],
  ['leftMM', 'printableArea.left'],
] as const;

const NONE: PrintableMargins = { topMM: 0, rightMM: 0, bottomMM: 0, leftMM: 0 };

/** PRN-AREA (plan §5.10): the user reads the sheet's edge rulers; preflight warns on clipping. */
export function PrintableAreaForm({ printer }: { printer: SavedPrinter }) {
  const t = useT();
  const toast = useToast();
  const [margins, setMargins] = useState<PrintableMargins>(printer.printableMarginsMM ?? NONE);
  const [stored, setStored] = useState(printer.printableMarginsMM !== undefined);
  const [busy, setBusy] = useState(false);

  async function save(next: PrintableMargins | undefined): Promise<void> {
    setBusy(true);
    try {
      await storage().printers.setMargins(printer.id, next);
      setStored(next !== undefined);
      if (!next) setMargins(NONE);
      toast.show(t(next ? 'printableArea.saved' : 'printableArea.clear'));
    } catch {
      toast.show(t('printableArea.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-3 space-y-2">
      <h2 className="text-base font-bold">{t('printableArea.title')}</h2>
      <p className="text-sm text-fg-muted">{t('printableArea.body')}</p>
      {SIDES.map(([side, label]) => (
        <NumberField
          key={side}
          label={t(label)}
          value={margins[side]}
          onChange={(value) => {
            const clamped = Math.min(Math.max(value, 0), PRINTABLE_MARGIN_LIMIT_MM);
            setMargins({ ...margins, [side]: clamped });
          }}
          step={0.5}
          min={0}
          max={PRINTABLE_MARGIN_LIMIT_MM}
          unit={t('unit.mm')}
          fractionDigits={1}
        />
      ))}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void save(margins)}>
          {t('printableArea.save')}
        </Button>
        {stored ? (
          <Button variant="secondary" disabled={busy} onClick={() => void save(undefined)}>
            {t('printableArea.clear')}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
