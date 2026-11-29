import { useState } from 'react';
import { useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import type { MessageKey } from '@/app/i18n';
import { activePrinter } from '@/domain/models/printerState';
import type { SavedPrinter } from '@/domain/models/printerState';
import { printerTitleKey, isPrinterProfileId } from '@/domain/printers/profiles';
import { storage } from '@/services/storage';
import { Button, ConfirmDialog, Dialog, EmptyState, Screen, TextField, useToast } from '@/ui';
import { AddPrinterDialog, NICKNAME_MAX_LENGTH } from './AddPrinterDialog';
import { PrinterCard } from './PrinterCard';
import { usePrinterState } from './usePrinterState';

type DialogState =
  | { kind: 'add' }
  | { kind: 'rename'; printer: SavedPrinter }
  | { kind: 'delete'; printer: SavedPrinter };

function RenameDialog({
  printer,
  onSave,
  onCancel,
}: {
  printer: SavedPrinter;
  onSave: (nickname: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(printer.nickname);
  return (
    <Dialog
      open
      onClose={onCancel}
      title={t('printers.rename.title')}
      actions={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="rename-printer-form">
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        id="rename-printer-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(value);
        }}
      >
        <TextField
          label={t('printers.rename.field')}
          placeholder={t('printers.add.nicknamePlaceholder')}
          maxLength={NICKNAME_MAX_LENGTH}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}

export function PrintersScreen() {
  const t = useT();
  const toast = useToast();
  const [, navigate] = useLocation();
  const result = usePrinterState();
  const [dialog, setDialog] = useState<DialogState | null>(null);

  async function run(action: () => Promise<unknown>, done: MessageKey): Promise<void> {
    setDialog(null);
    try {
      await action();
      toast.show(t(done));
    } catch {
      toast.show(t('printers.actionError'));
    }
  }

  const state = result.status === 'ready' ? result.state : undefined;
  const active = state ? activePrinter(state) : undefined;
  const others = state ? state.savedPrinters.filter((p) => p.id !== active?.id) : [];
  const store = storage().printers;

  const deleting = dialog?.kind === 'delete' ? dialog.printer : undefined;
  const deletingName = deleting
    ? deleting.nickname === ''
      ? isPrinterProfileId(deleting.profileId)
        ? t(printerTitleKey(deleting.profileId))
        : deleting.profileId
      : deleting.nickname
    : '';

  const cardActions = (printer: SavedPrinter) => ({
    onActivate: () => void run(() => store.activate(printer.id), 'printers.toast.activated'),
    onRename: () => {
      setDialog({ kind: 'rename', printer });
    },
    onDelete: () => {
      setDialog({ kind: 'delete', printer });
    },
    onManualDuplex: (manual: boolean) =>
      void run(() => store.setManualDuplex(printer.id, manual), 'printers.toast.saved'),
  });

  return (
    <Screen
      title={t('printers.title')}
      backLabel={t('nav.back')}
      onBack={() => {
        navigate('/settings');
      }}
      actions={
        state && state.savedPrinters.length > 0 ? (
          <Button
            onClick={() => {
              setDialog({ kind: 'add' });
            }}
          >
            {t('printers.add')}
          </Button>
        ) : null
      }
    >
      <div className="mx-auto max-w-3xl">
        <p className="mb-4 text-fg-muted">{t('printers.intro')}</p>

        {result.status === 'loading' ? <p role="status">…</p> : null}
        {result.status === 'error' ? <p role="alert">{t('printers.loadError')}</p> : null}

        {state?.savedPrinters.length === 0 ? (
          <EmptyState
            title={t('printers.empty.title')}
            body={t('printers.empty.body')}
            action={
              <Button
                onClick={() => {
                  setDialog({ kind: 'add' });
                }}
              >
                {t('printers.add')}
              </Button>
            }
          />
        ) : null}

        {active ? (
          <section aria-labelledby="printers-active" className="mb-6">
            <h2 id="printers-active" className="mb-2 text-base font-bold">
              {t('printers.active.heading')}
            </h2>
            <PrinterCard printer={active} active {...cardActions(active)} />
          </section>
        ) : null}

        {others.length > 0 ? (
          <section aria-labelledby="printers-others">
            <h2 id="printers-others" className="mb-2 text-base font-bold">
              {t('printers.others.heading')}
            </h2>
            <ul className="grid list-none gap-3 p-0 lg:grid-cols-2">
              {others.map((printer) => (
                <li key={printer.id}>
                  <PrinterCard printer={printer} active={false} {...cardActions(printer)} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      {dialog?.kind === 'add' ? (
        <AddPrinterDialog
          onCancel={() => {
            setDialog(null);
          }}
          onAdd={(profileId, nickname) =>
            void run(() => store.add(profileId, nickname), 'printers.toast.added')
          }
        />
      ) : null}
      {dialog?.kind === 'rename' ? (
        <RenameDialog
          printer={dialog.printer}
          onCancel={() => {
            setDialog(null);
          }}
          onSave={(nickname) =>
            void run(() => store.rename(dialog.printer.id, nickname), 'printers.toast.renamed')
          }
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== undefined}
        title={t('printers.delete.title')}
        confirmLabel={t('printers.delete.confirm')}
        cancelLabel={t('common.cancel')}
        onCancel={() => {
          setDialog(null);
        }}
        onConfirm={() => {
          if (deleting) void run(() => store.remove(deleting.id), 'printers.toast.deleted');
        }}
      >
        {t('printers.delete.body', { name: deletingName })}
      </ConfirmDialog>
    </Screen>
  );
}
