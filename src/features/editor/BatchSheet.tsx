import { MAXIMUM_CARDS_PER_PROJECT } from '@/domain/constants';
import { useId, useState } from 'react';
import { useT } from '@/app/i18n';
import type { Translate } from '@/app/i18n';
import {
  BatchCSVError,
  MAXIMUM_INPUT_BYTES,
  parseData,
  parsePasted,
} from '@/domain/batch/csvParser';
import type { Table } from '@/domain/batch/csvParser';
import {
  BatchFieldError,
  blankFields,
  isQRTemplate,
  qrPayload,
  renderText,
} from '@/domain/batch/fields';
import {
  BatchImportError,
  makeBatchProject,
  validateCsvFileName,
  validateRowCapacity,
} from '@/domain/batch/makeProject';
import { randomId } from '@/domain/ids';
import type { CardKind } from '@/domain/templates';
import { Button, NumberField, Sheet, TextField } from '@/ui';
import { FileButton } from './CardViews';
import { errorText } from './useProjectEditor';
import type { ProjectEditor } from './useProjectEditor';
import { useBlobUrl } from './useBlobUrl';

/** BatchImportModel.csvMessage / fieldMessage. */
function batchMessage(t: Translate, error: unknown, short = false): string {
  if (error instanceof BatchCSVError) {
    const f = error.failure;
    switch (f.kind) {
      case 'inputTooLarge':
        return t('batch.err.tooLarge');
      case 'emptyFile':
        return t('batch.err.empty');
      case 'undecodableUTF8':
        return t('batch.err.notUtf8');
      case 'inconsistentColumnCount':
        return t('batch.err.columnCount', { line: f.line });
      case 'malformedCSV':
        return t('batch.err.quotes', { line: f.line });
      case 'duplicateColumnName':
        return t('batch.err.duplicateColumn');
    }
  }
  if (error instanceof BatchImportError) {
    const f = error.failure;
    if (f.kind === 'tooManyRows') {
      return t(short ? 'batch.err.tooManyRowsShort' : 'batch.err.tooManyRows', {
        count: f.count,
        max: f.max,
      });
    }
    if (f.kind === 'notCSV')
      return t(short ? 'batch.err.notCsvShort' : 'batch.err.notCsv', { name: f.name });
    return t('batch.err.empty');
  }
  if (error instanceof BatchFieldError) {
    const f = error.failure;
    if (f.kind === 'unknownColumn') return t('batch.err.unknownColumn', { column: f.name });
    if (f.kind === 'qrTooLong') return t('batch.err.qrTooLong', { row: f.row });
    return t('batch.err.invalidTemplate', { reason: f.reason });
  }
  return errorText(t, error);
}

function ArtPicker({
  label,
  hint,
  fileName,
  onFiles,
}: {
  readonly label: string;
  readonly hint: string;
  readonly fileName: string | undefined;
  readonly onFiles: (files: File[]) => void;
}) {
  const url = useBlobUrl(fileName);
  return (
    <div className="flex flex-1 flex-col items-center gap-2 rounded-2xl border border-border p-3">
      <div className="flex h-21 w-16 items-center justify-center overflow-hidden rounded-lg bg-input">
        {url ? <img src={url} alt="" className="size-full object-cover" /> : null}
      </div>
      <FileButton
        label={label}
        accept="image/*,application/pdf"
        variant="secondary"
        onFiles={onFiles}
      />
      <span className="sr-only">{hint}</span>
    </div>
  );
}

/** BatchImportView: CSV → one card per row with shared artwork, variable text and a QR. */
export function BatchSheet({
  open,
  kind,
  editor,
  onClose,
}: {
  readonly open: boolean;
  readonly kind: CardKind;
  readonly editor: ProjectEditor;
  readonly onClose: () => void;
}) {
  const t = useT();
  const [file, setFile] = useState<{ name: string; table: Table } | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [validation, setValidation] = useState<string | undefined>(undefined);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [qr, setQr] = useState('');
  const [frontArt, setFrontArt] = useState<string | undefined>(undefined);
  const [backArt, setBackArt] = useState<string | undefined>(undefined);
  const [pasted, setPasted] = useState('');
  const [previewRow, setPreviewRow] = useState(1);
  const pasteId = useId();

  const loadCsv = async (files: File[]) => {
    const picked = files[0];
    if (!picked) return;
    setFile(undefined);
    setFailure(undefined);
    setValidation(undefined);
    try {
      validateCsvFileName(picked.name);
      if (picked.size > MAXIMUM_INPUT_BYTES) throw new BatchCSVError({ kind: 'inputTooLarge' });
      const table = parseData(new Uint8Array(await picked.arrayBuffer()));
      validateRowCapacity(table.rows.length);
      setFile({ name: picked.name, table });
      setPreviewRow(1);
    } catch (error) {
      setFailure(batchMessage(t, error));
    }
  };

  const loadPasted = () => {
    setFile(undefined);
    setFailure(undefined);
    setValidation(undefined);
    try {
      const table = parsePasted(pasted);
      validateRowCapacity(table.rows.length);
      setFile({ name: t('batch.pasted.name'), table });
      setPreviewRow(1);
    } catch (error) {
      setFailure(batchMessage(t, error));
    }
  };

  const loadArt = async (files: File[], set: (name: string) => void) => {
    const result = await editor.importFiles(files.slice(0, 1), 1);
    const image = result.images[0];
    if (image) {
      set(image.fileName);
      setValidation(undefined);
    } else {
      setValidation(t(result.storageFull ? 'appError.storageFull' : 'batch.err.templateImage'));
    }
  };

  const generate = () => {
    const state = editor.editor;
    if (!file || !state) return;
    setValidation(undefined);
    if (frontArt === undefined) {
      setValidation(t('batch.err.needFrontArt'));
      return;
    }
    // QA-E2: in a mixed project the other kind's cards stay, so they count toward the limit.
    const others =
      state.project.mode === 'mixed'
        ? state.project.cards.filter((c) => c.kind !== kind).length
        : 0;
    if (others > 0 && others + file.table.rows.length > MAXIMUM_CARDS_PER_PROJECT) {
      setValidation(
        t('batch.err.tooManyRowsShort', {
          count: file.table.rows.length,
          max: MAXIMUM_CARDS_PER_PROJECT - others,
        }),
      );
      return;
    }
    try {
      const project = makeBatchProject({
        name: file.name.replace(/\.[^.]+$/, '') || t('batch.defaultName'),
        kind,
        frontArt,
        ...(backArt === undefined ? {} : { backArt }),
        table: file.table,
        templates: {
          ...(front === '' ? {} : { front }),
          ...(back === '' ? {} : { back }),
          ...(qr === '' ? {} : { qr }),
        },
        settings: state.project.settings,
        now: new Date(),
        newId: randomId,
      });
      editor.dispatch({ type: 'adoptBatch', project });
      // Safari has no vibration API.
      if ('vibrate' in navigator) navigator.vibrate(15);
      onClose();
    } catch (error) {
      setValidation(batchMessage(t, error, true));
    }
  };

  const field = (value: string, set: (v: string) => void) => (v: string) => {
    set(v);
    if (v !== value) setValidation(undefined);
  };
  const rows = file?.table.rows.length ?? 0;
  const templates = [front, back, qr].filter((raw) => raw !== '');
  // BATCH-2: rows that would print a blank where a column is used, checked before generating.
  const blankRows =
    file?.table.rows.flatMap((row, i) =>
      templates.some((raw) => blankFields(raw, row).length > 0) ? [i + 1] : [],
    ) ?? [];
  const sampleRow = file?.table.rows[Math.min(Math.max(previewRow, 1), rows) - 1];
  const sample = (raw: string): string => {
    if (raw === '' || !file || !sampleRow) return '—';
    try {
      return isQRTemplate(raw)
        ? `QR: ${qrPayload(raw, sampleRow, previewRow) ?? ''}`
        : renderText(raw, sampleRow, previewRow, new Set(file.table.columns));
    } catch {
      return '—';
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('batch.title')}
      closeLabel={t('common.cancel')}
      variant="full"
    >
      <div className="mx-auto max-w-2xl space-y-4 pb-8">
        <p role="note" className="rounded-2xl bg-warning-soft p-3 text-sm">
          {t('batch.ownDesigns')}
        </p>
        <section className="space-y-2 rounded-3xl border border-border bg-surface p-4">
          <h2 className="font-bold">{t('batch.step1')}</h2>
          <p className="text-sm text-fg-muted">{t('batch.step1.body')}</p>
          <div className="flex">
            <FileButton
              label={file?.name ?? t('batch.chooseFile')}
              accept=".csv,.txt,text/csv,text/plain"
              variant="primary"
              onFiles={(f) => void loadCsv(f)}
            />
          </div>
          <label htmlFor={pasteId} className="block text-sm font-semibold">
            {t('batch.paste.label')}
          </label>
          <textarea
            id={pasteId}
            dir="auto"
            rows={4}
            value={pasted}
            onChange={(e) => {
              setPasted(e.currentTarget.value);
            }}
            className="focus-ring w-full rounded-md border border-border bg-input p-3 font-mono text-sm text-fg"
          />
          <Button variant="secondary" disabled={pasted.trim() === ''} onClick={loadPasted}>
            {t('batch.paste.use')}
          </Button>
          {file ? (
            <p role="status" className="text-sm text-success">
              {t('batch.readOk', { rows, columns: file.table.columns.length })}
            </p>
          ) : null}
        </section>

        {failure ? (
          <p role="alert" className="rounded-2xl bg-warning-soft p-3 text-sm">
            {failure}
          </p>
        ) : null}

        {file ? (
          <section className="space-y-3 rounded-3xl border border-border bg-surface p-4">
            <h2 className="font-bold">{t('batch.step2')}</h2>
            <p className="text-sm text-fg-muted">{t('batch.columns')}</p>
            <ul dir="ltr" className="flex flex-wrap gap-2">
              {file.table.columns.map((c) => (
                <li
                  key={c}
                  title={c}
                  className="max-w-40 truncate rounded-full bg-accent-soft px-3 py-1 font-mono text-xs text-accent"
                >
                  {c}
                </li>
              ))}
            </ul>
            <TextField
              label={t('batch.frontText')}
              placeholder={t('batch.frontText.placeholder')}
              value={front}
              onChange={(e) => {
                field(front, setFront)(e.currentTarget.value);
              }}
            />
            <TextField
              label={t('batch.backText')}
              placeholder={t('batch.backText.placeholder')}
              value={back}
              onChange={(e) => {
                field(back, setBack)(e.currentTarget.value);
              }}
            />
            <TextField
              label={t('batch.qr')}
              placeholder={t('batch.qr.placeholder')}
              dir="ltr"
              value={qr}
              onChange={(e) => {
                field(qr, setQr)(e.currentTarget.value);
              }}
            />
            <p className="text-xs text-fg-subtle">{t('batch.syntax')}</p>
            {templates.length > 0 ? (
              <div className="space-y-2 rounded-2xl bg-input p-3">
                <NumberField
                  label={t('batch.preview.row')}
                  value={previewRow}
                  onChange={(v) => {
                    setPreviewRow(Math.min(Math.max(Math.round(v), 1), rows));
                  }}
                  step={1}
                  min={1}
                  max={rows}
                  fractionDigits={0}
                />
                <dl className="space-y-1 text-sm">
                  {(
                    [
                      ['batch.frontText', front],
                      ['batch.backText', back],
                      ['batch.qr', qr],
                    ] as const
                  )
                    .filter(([, raw]) => raw !== '')
                    .map(([key, raw]) => (
                      <div key={key}>
                        <dt className="text-xs text-fg-muted">{t(key)}</dt>
                        <dd dir="auto" className="break-all font-semibold">
                          {sample(raw)}
                        </dd>
                      </div>
                    ))}
                </dl>
              </div>
            ) : null}
            {blankRows.length > 0 ? (
              <p className="text-sm text-warning">
                {t('batch.blankRows', {
                  count: blankRows.length,
                  rows: `${blankRows.slice(0, 8).join('، ')}${blankRows.length > 8 ? '…' : ''}`,
                })}
              </p>
            ) : null}
            <div className="flex gap-3">
              <ArtPicker
                label={t('batch.frontArt')}
                hint={t('batch.frontArt.a11y')}
                fileName={frontArt}
                onFiles={(f) => void loadArt(f, setFrontArt)}
              />
              <ArtPicker
                label={t('batch.backArt')}
                hint={t('batch.backArt.a11y')}
                fileName={backArt}
                onFiles={(f) => void loadArt(f, setBackArt)}
              />
            </div>
            {validation ? (
              <p role="alert" className="text-sm text-warning">
                {validation}
              </p>
            ) : null}
            <Button
              className="w-full"
              disabled={rows === 0 || frontArt === undefined || validation !== undefined}
              onClick={generate}
            >
              {t('batch.generate', { count: rows })}
            </Button>
            <p className="text-xs text-fg-subtle">{t('batch.generate.hint')}</p>
          </section>
        ) : null}
      </div>
    </Sheet>
  );
}
