import { useEffect, useState } from 'react';
import { useT } from '@/app/i18n';
import { storage } from '@/services/storage';
import { Button } from '@/ui';
import { usePwaUpdate } from './pwa';

/** A newer app wrote some settings on this device: they are kept, and this tab must not overwrite them. */
export function NewerDataBanner() {
  const t = useT();
  const { needRefresh, update } = usePwaUpdate();
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    let live = true;
    void storage()
      .newerKv()
      .then((keys) => {
        if (live) setNewer(keys.length > 0);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!newer) return null;
  return (
    <div role="alert" className="bg-warning-soft px-4 py-3 text-sm">
      <p>{t('appError.newerVersion')}</p>
      {needRefresh ? (
        <Button variant="secondary" className="mt-2" onClick={update}>
          {t('settings.update.apply')}
        </Button>
      ) : null}
    </div>
  );
}
