import { Link, useLocation } from 'wouter';
import { useI18n } from '@/app/i18n';
import type { Language } from '@/app/i18n';
import { Button, Screen } from '@/ui';
import { BackupSection } from './BackupSection';
import { PrivacySection } from './PrivacySection';
import { Section } from './Section';
import { DiagnosticsSection } from './DiagnosticsSection';
import { StorageSection } from './StorageSection';

type Appearance = 'system' | 'light' | 'dark';

const LANGUAGES: readonly Language[] = ['ar', 'en'];
const APPEARANCES: readonly Appearance[] = ['system', 'light', 'dark'];

export interface SettingsScreenProps {
  appearance: Appearance;
  onAppearanceChange: (appearance: Appearance) => void;
  version: string;
  updateAvailable: boolean;
  /** The last update attempt found a tab with unsaved work or a running export. */
  updateBlocked?: boolean;
  onUpdate: () => void;
}

export function SettingsScreen({
  appearance,
  onAppearanceChange,
  version,
  updateAvailable,
  updateBlocked = false,
  onUpdate,
}: SettingsScreenProps) {
  const { t, language, setLanguage } = useI18n();
  const [, navigate] = useLocation();
  return (
    <Screen title={t('settings.title')} backLabel={t('nav.back')} onBack={() => navigate('/')}>
      <div className="mx-auto max-w-xl">
        <Section title={t('settings.language')}>
          <div role="group" aria-label={t('settings.language')} className="flex flex-wrap gap-2">
            {LANGUAGES.map((code) => (
              <Button
                key={code}
                variant={language === code ? 'primary' : 'secondary'}
                aria-pressed={language === code}
                onClick={() => setLanguage(code)}
              >
                {t(`settings.language.${code}`)}
              </Button>
            ))}
          </div>
        </Section>
        <Section title={t('settings.appearance')}>
          <div role="group" aria-label={t('settings.appearance')} className="flex flex-wrap gap-2">
            {APPEARANCES.map((value) => (
              <Button
                key={value}
                variant={appearance === value ? 'primary' : 'secondary'}
                aria-pressed={appearance === value}
                onClick={() => onAppearanceChange(value)}
              >
                {t(`settings.appearance.${value}`)}
              </Button>
            ))}
          </div>
        </Section>
        <Section title={t('settings.printers')}>
          <p className="mb-3 text-fg-muted">{t('settings.printers.body')}</p>
          <Link
            href="/printers"
            className="focus-ring inline-flex min-h-11 items-center justify-center rounded-md border border-border bg-surface-strong px-4 font-semibold text-fg"
          >
            {t('settings.printers.open')}
          </Link>
        </Section>
        <PrivacySection />
        <StorageSection />
        <BackupSection />
        <Section title={t('settings.update')}>
          <p className="mb-3 text-fg-muted" role="status">
            {updateAvailable ? t('settings.update.available') : t('settings.update.none')}
          </p>
          {updateAvailable ? (
            <Button onClick={onUpdate}>{t('settings.update.apply')}</Button>
          ) : null}
          {updateAvailable && updateBlocked ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              {t('settings.update.blocked')}
            </p>
          ) : null}
        </Section>
        <DiagnosticsSection />
        <Section title={t('settings.version')}>
          <p className="mb-1 font-semibold">{t('app.name')}</p>
          <p className="mb-2 text-sm text-fg-muted">{t('settings.appDescription')}</p>
          <p dir="ltr" className="text-fg-muted">
            {version}
          </p>
        </Section>
        <p className="px-1 text-sm text-fg-subtle">{t('settings.privacy')}</p>
      </div>
    </Screen>
  );
}
