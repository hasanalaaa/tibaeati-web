import { useId, useState } from 'react';
import { useI18n } from '@/app/i18n';
import type { PrinterProfileId } from '@/domain/printers/profiles';
import {
  printerBrandTitleKey,
  printerSubtitleKey,
  printerTitleKey,
} from '@/domain/printers/profiles';
import { Button, Dialog, TextField } from '@/ui';
import { brandGroups } from '@/domain/printers/brandGroups';

export const NICKNAME_MAX_LENGTH = 60;

export interface AddPrinterDialogProps {
  onAdd: (profileId: PrinterProfileId, nickname: string) => void;
  onCancel: () => void;
}

/** Mount it to open it: its state (search, nickname, selection) starts fresh each time. */
export function AddPrinterDialog({ onAdd, onCancel }: AddPrinterDialogProps) {
  const { t, language } = useI18n();
  const formId = useId();
  const [query, setQuery] = useState('');
  const [nickname, setNickname] = useState('');
  const [selected, setSelected] = useState<PrinterProfileId | undefined>(undefined);

  const groups = brandGroups(
    query,
    (id, brand) =>
      `${t(printerTitleKey(id))} ${t(printerSubtitleKey(id))} ${t(printerBrandTitleKey(brand))} ${id}`,
    language,
  );

  function submit(): void {
    if (selected) onAdd(selected, nickname);
  }

  return (
    <Dialog
      open
      onClose={onCancel}
      title={t('printers.add.title')}
      actions={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={selected === undefined}>
            {t('printers.add.confirm')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextField
          label={t('printers.add.nickname')}
          placeholder={t('printers.add.nicknamePlaceholder')}
          maxLength={NICKNAME_MAX_LENGTH}
          value={nickname}
          onChange={(e) => {
            setNickname(e.target.value);
          }}
          className="mb-3"
        />
        <TextField
          type="search"
          label={t('printers.add.search')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
          }}
          className="mb-3"
        />
        <div className="max-h-[42vh] space-y-4 overflow-y-auto pe-1">
          {groups.length === 0 ? <p role="status">{t('printers.add.noResults')}</p> : null}
          {groups.map((group) => (
            <fieldset key={group.brand} className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-1 p-0">
                <span className="block font-bold text-fg">
                  {t(printerBrandTitleKey(group.brand))}
                </span>
                <span className="block text-sm text-fg-subtle">
                  {t(`printerNote.${group.brand}`)}
                </span>
              </legend>
              <div className="space-y-2">
                {group.profiles.map((id) => (
                  <label
                    key={id}
                    className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-checked:border-accent has-checked:bg-accent-soft"
                  >
                    <input
                      type="radio"
                      name="profile"
                      value={id}
                      checked={selected === id}
                      onChange={() => {
                        setSelected(id);
                      }}
                      className="focus-ring mt-0.5 size-5 shrink-0 accent-accent"
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold text-fg">{t(printerTitleKey(id))}</span>
                      <span className="block text-sm text-fg-muted">
                        {t(printerSubtitleKey(id))}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <p className="mt-3 text-sm text-fg-subtle">{t('printers.add.disclaimer')}</p>
      </form>
    </Dialog>
  );
}
