import { useEffect, useState } from 'react';
import { defaultAppSettings } from '@/domain/models/appSettings';
import type { AppSettings } from '@/domain/models/appSettings';
import { liveQuery, storage } from '@/services/storage';

/** Live app settings; undefined until the first read. */
export function useAppSettings(): AppSettings | undefined {
  const [settings, setSettings] = useState<AppSettings | undefined>(undefined);
  useEffect(() => {
    const subscription = liveQuery(() => storage().settings.current()).subscribe({
      next: setSettings,
      // Storage unusable: run with defaults but skip onboarding, which could never be saved.
      error: () => {
        setSettings({ ...defaultAppSettings(), onboardingCompleted: true });
      },
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);
  return settings;
}
