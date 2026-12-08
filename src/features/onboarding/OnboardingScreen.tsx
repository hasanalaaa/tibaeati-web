import { useEffect, useState } from 'react';
import { useI18n } from '@/app/i18n';
import type { MessageKey } from '@/app/i18n';
import { printerDisplayName } from '@/domain/dashboard';
import { safeFileNameComponent } from '@/domain/fileName';
import { activePrinterSelection } from '@/domain/models/printerState';
import { defaultProjectSettings } from '@/domain/models/projectSettings';
import { ONBOARDING_STEPS, clampNickname, nextStep, previousStep } from '@/domain/onboarding';
import { brandGroups } from '@/domain/printers/brandGroups';
import {
  DEFAULT_PRINTER_PROFILE_ID,
  applyPrinterProfile,
  printerBrandTitleKey,
  printerSubtitleKey,
  printerTitleKey,
} from '@/domain/printers/profiles';
import type { PrinterProfileId } from '@/domain/printers/profiles';
import { saveFile } from '@/services/print';
import { storage } from '@/services/storage';
import { Button, Card, TextField } from '@/ui';

const BENEFITS = ['onb.benefit1', 'onb.benefit2', 'onb.benefit3'] as const;

/** OnboardingFlowView: welcome → printer → test sheet; shown until `onboardingCompleted`. */
export function OnboardingScreen() {
  const { t, language } = useI18n();
  const [index, setIndex] = useState(0);
  const [profileId, setProfileId] = useState<PrinterProfileId>(DEFAULT_PRINTER_PROFILE_ID);
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const step = ONBOARDING_STEPS[index] ?? 'welcome';
  const title = t(printerTitleKey(profileId));
  const displayName = printerDisplayName(nickname, title);

  // Start from the current active printer (a restored backup keeps the user's choice).
  useEffect(() => {
    let live = true;
    void storage()
      .printers.current()
      .then((state) => {
        if (!live) return;
        const selection = activePrinterSelection(state);
        setProfileId(selection.profileId);
        setNickname(selection.nickname ?? '');
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  async function printSheet(): Promise<void> {
    setError(undefined);
    setBusy(true);
    try {
      const trimmed = nickname.trim();
      const settings = applyPrinterProfile(
        defaultProjectSettings(),
        profileId,
        trimmed === '' ? {} : { nickname: trimmed },
      );
      const { exportCalibrationSheetPdf } = await import('@/services/pdf');
      const blob = await exportCalibrationSheetPdf(settings, displayName, {
        translate: (key) => t(key as MessageKey),
      });
      await saveFile(blob, `tibaeati-calibration-${safeFileNameComponent(title, 'Printer')}.pdf`);
    } catch {
      setError(t('onb.err.sheet'));
    } finally {
      setBusy(false);
    }
  }

  async function complete(): Promise<void> {
    setError(undefined);
    setBusy(true);
    try {
      const store = storage();
      const trimmed = nickname.trim();
      const existing = (await store.printers.current()).savedPrinters.find(
        (p) => p.profileId === profileId && p.nickname === trimmed,
      );
      const id = existing?.id ?? (await store.printers.add(profileId, trimmed));
      await store.printers.activate(id);
      // No journal entry: nothing was measured yet (spec §7 Q2), so the dashboard stays honest.
      await store.settings.update((s) => ({ ...s, onboardingCompleted: true }));
    } catch {
      setError(t('onb.err.save'));
      setBusy(false);
    }
  }

  const groups = brandGroups('', () => '', language);

  return (
    <main
      data-onboarding
      className="mx-auto flex min-h-dvh max-w-xl flex-col gap-5 px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
    >
      <header className="space-y-3">
        <div className="flex items-center gap-3">
          <img
            src="icons/icon-192.png"
            alt=""
            width={48}
            height={48}
            className="size-12 rounded-[14px] shadow-md"
          />
          <div className="flex-1 space-y-1.5">
            <p className="text-xs font-semibold text-fg-subtle">
              {t('onb.stepCounter', { n: index + 1, total: ONBOARDING_STEPS.length })}
            </p>
            <div aria-hidden="true" className="flex gap-1.5">
              {ONBOARDING_STEPS.map((s, i) => (
                <span
                  key={s}
                  className={`h-1.5 flex-1 rounded-full transition-colors ${i <= index ? 'bg-accent' : 'bg-input'}`}
                />
              ))}
            </div>
          </div>
        </div>
        <h1 key={step} className="rise pt-2 text-3xl leading-tight font-black">
          {t(`onb.${step}.title`)}
        </h1>
        <p className="text-fg-muted">{t(`onb.${step}.subtitle`)}</p>
      </header>

      {step === 'welcome' ? (
        <ul className="space-y-3">
          {BENEFITS.map((key) => (
            <li key={key}>
              <Card className="flex items-center gap-3">
                <span
                  aria-hidden
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-lg font-bold text-on-accent"
                >
                  ✓
                </span>
                <span>{t(key)}</span>
              </Card>
            </li>
          ))}
        </ul>
      ) : null}

      {step === 'printer' ? (
        <div
          className="max-h-[430px] space-y-4 overflow-y-auto"
          role="radiogroup"
          aria-label={t('onb.printer.title')}
        >
          {groups.map((group) => (
            <section key={group.brand} aria-label={t(printerBrandTitleKey(group.brand))}>
              <h2 className="mb-2 text-sm font-semibold text-fg-muted">
                {t(printerBrandTitleKey(group.brand))}
              </h2>
              <div className="space-y-2">
                {group.profiles.map((id) => (
                  <label
                    key={id}
                    className={`flex cursor-pointer items-center gap-3 rounded-2xl border bg-surface p-3 ${
                      id === profileId ? 'border-accent' : 'border-border'
                    }`}
                  >
                    <input
                      type="radio"
                      name="onb-printer"
                      className="size-5 shrink-0 accent-accent"
                      checked={id === profileId}
                      onChange={() => {
                        setProfileId(id);
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold">{t(printerTitleKey(id))}</span>
                      <span className="line-clamp-2 text-sm text-fg-muted">
                        {t(printerSubtitleKey(id))}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : null}

      {step === 'calibrate' ? (
        <Card className="space-y-3">
          <TextField
            label={t('onb.nickname')}
            value={nickname}
            autoCorrect="off"
            onChange={(e) => {
              setNickname(clampNickname(e.currentTarget.value));
            }}
          />
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-accent-soft px-3 py-1 text-accent">{title}</span>
            <span className="rounded-full bg-input px-3 py-1">{displayName}</span>
          </div>
          <Button
            variant="secondary"
            className="w-full"
            disabled={busy}
            title={t('onb.printSheet.hint')}
            onClick={() => void printSheet()}
          >
            {t('onb.printSheet')}
          </Button>
        </Card>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-2xl bg-warning-soft p-3 text-sm">
          {error}
        </p>
      ) : null}

      <div className="mt-auto flex gap-3">
        {index > 0 ? (
          <Button
            variant="secondary"
            className="max-w-32 flex-1"
            onClick={() => {
              setIndex(previousStep);
            }}
          >
            {t('onb.back')}
          </Button>
        ) : null}
        {step === 'calibrate' ? (
          <Button className="flex-1" disabled={busy} onClick={() => void complete()}>
            {t('onb.done')}
          </Button>
        ) : (
          <Button
            className="flex-1"
            onClick={() => {
              setIndex(nextStep);
            }}
          >
            {t('onb.next')}
          </Button>
        )}
      </div>
    </main>
  );
}
