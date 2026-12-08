import { useState } from 'react';
import { useT } from '@/app/i18n';
import type { MessageKey } from '@/app/i18n';
import { printerColorLut, printerTone, type SavedPrinter } from '@/domain/models/printerState';
import { PAPER_SIZES, PAPER_SIZE_IDS, type PaperSizeOption } from '@/domain/models/projectSettings';
import {
  TONE_STEPS,
  TONE_TEMPERATURES,
  toneChoice,
  toneFor,
  type ToneTemperature,
} from '@/domain/printers/tone';
import { saveFile } from '@/services/print';
import { storage } from '@/services/storage';
import { Button, Card, SegmentedControl, SelectField, useToast } from '@/ui';

const STEPS = TONE_STEPS.map((_, i) => String(i + 1));

/** COLOR (plan §5.11): print the strip, look at the paper, tap the best row and column. */
export function ToneStripForm({ printer }: { printer: SavedPrinter }) {
  const t = useT();
  const toast = useToast();
  const [stored, setStored] = useState(printer.toneByPaper ?? {});
  const [paper, setPaper] = useState<PaperSizeOption>('a4');
  const saved = stored[paper];
  // Nothing picked yet: the strip's middle cell (no change) is shown.
  const shown = (next: PaperSizeOption, map: typeof stored) => {
    const tone = printerTone({ ...printer, toneByPaper: map }, next);
    return (tone && toneChoice(tone)) ?? { step: 3, temperature: 'neutral' as const };
  };
  const lut = printerColorLut(printer);
  const choice = shown(paper, stored);
  const [step, setStep] = useState(String(choice.step));
  const [temperature, setTemperature] = useState<ToneTemperature>(choice.temperature);
  const [busy, setBusy] = useState(false);

  function pickPaper(next: PaperSizeOption): void {
    setPaper(next);
    const c = shown(next, stored);
    setStep(String(c.step));
    setTemperature(c.temperature);
  }

  async function printStrip(): Promise<void> {
    setBusy(true);
    try {
      const { exportToneStripPdf } = await import('@/services/pdf');
      const blob = await exportToneStripPdf(
        paper,
        {
          // Only the strip's own keys (tone.strip.title, tone.temperature.*) reach this.
          translate: (key) => t(key as MessageKey),
        },
        lut,
      );
      await saveFile(blob, `tibaeati-tone-${paper}.pdf`);
    } catch {
      toast.show(t('tone.error'));
    } finally {
      setBusy(false);
    }
  }

  async function save(clear: boolean): Promise<void> {
    setBusy(true);
    try {
      const tone = clear ? undefined : toneFor(Number(step), temperature);
      await storage().printers.setTone(printer.id, paper, tone);
      const { [paper]: _old, ...rest } = stored;
      const next = tone ? { ...rest, [paper]: tone } : rest;
      setStored(next);
      if (clear) {
        const c = shown(paper, next);
        setStep(String(c.step));
        setTemperature(c.temperature);
      }
      toast.show(t(clear ? 'tone.cleared' : 'tone.saved'));
    } catch {
      toast.show(t('tone.error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-3 space-y-3">
      <h2 className="text-base font-bold">{t('tone.title')}</h2>
      <p className="text-sm text-fg-muted">{t('tone.body')}</p>
      {lut ? <p className="text-sm text-fg-muted">{t('tone.profile')}</p> : null}
      <SelectField
        label={t('tone.paper')}
        value={paper}
        onChange={(value) => {
          pickPaper(value as PaperSizeOption);
        }}
        options={PAPER_SIZE_IDS.map((id) => ({ value: id, label: PAPER_SIZES[id].displayName }))}
      />
      <Button variant="secondary" disabled={busy} onClick={() => void printStrip()}>
        {t('tone.print')}
      </Button>
      <SegmentedControl
        label={t('tone.step')}
        options={STEPS.map((value) => ({ value, label: value }))}
        value={step}
        onChange={setStep}
      />
      <SegmentedControl
        label={t('tone.temperature')}
        options={TONE_TEMPERATURES.map((value) => ({
          value,
          label: t(`tone.temperature.${value}`),
        }))}
        value={temperature}
        onChange={setTemperature}
      />
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void save(false)}>
          {t('tone.save')}
        </Button>
        {saved ? (
          <Button variant="secondary" disabled={busy} onClick={() => void save(true)}>
            {t('tone.clear')}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
