import { Link } from 'wouter';
import { useT } from '@/app/i18n';

// TODO: remove once users have moved their projects off the old workers.dev address.
const OLD_HOST = 'tibaeati.steam-game-vault.workers.dev';
const NEW_URL = 'https://tibaeati.pages.dev/';

/**
 * Shown only on the old address. Browser storage is per address, so projects do not follow the
 * user: they save a backup here and restore it at the new address.
 */
export function MovedBanner() {
  const t = useT();
  if (location.hostname !== OLD_HOST) return null;
  return (
    <div role="note" className="bg-accent px-4 py-3 text-sm text-on-accent">
      <p className="font-bold">{t('moved.title')}</p>
      <p className="mt-1">{t('moved.body')}</p>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-semibold">
        <Link href="/settings" className="focus-ring rounded-sm text-on-accent underline">
          {t('moved.backup')}
        </Link>
        <a href={NEW_URL} className="focus-ring rounded-sm text-on-accent underline" dir="ltr">
          tibaeati.pages.dev
        </a>
      </p>
    </div>
  );
}
