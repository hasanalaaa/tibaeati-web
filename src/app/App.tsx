import { Suspense, lazy } from 'react';
import { Route, Router, Switch } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { HomeScreen } from '@/features/home';
import { NotFoundScreen } from '@/features/mode';
import { isModeId } from '@/domain/modes';
import { OnboardingScreen } from '@/features/onboarding';
import { SettingsScreen } from '@/features/settings';

// Heavier screens load on first use (all files are precached, so this also works offline).
const ProjectScreen = lazy(() =>
  import('@/features/editor').then((m) => ({ default: m.ProjectScreen })),
);
const PreviewScreen = lazy(() =>
  import('@/features/preview').then((m) => ({ default: m.PreviewScreen })),
);
const LibraryScreen = lazy(() =>
  import('@/features/library').then((m) => ({ default: m.LibraryScreen })),
);
const PrintersScreen = lazy(() =>
  import('@/features/printers').then((m) => ({ default: m.PrintersScreen })),
);
const CalibrationScreen = lazy(() =>
  import('@/features/calibration').then((m) => ({ default: m.CalibrationScreen })),
);
const VerifyScreen = lazy(() =>
  import('@/features/scan').then((m) => ({ default: m.VerifyScreen })),
);
const ScannedScreen = lazy(() =>
  import('@/features/scanned').then((m) => ({ default: m.ScannedScreen })),
);
const WizardScreen = lazy(() =>
  import('@/features/scan').then((m) => ({ default: m.WizardScreen })),
);
// F1 labelling tool: dev server only, so production bundles drop it entirely.
const LabelScreen = import.meta.env.DEV
  ? lazy(() => import('@/features/devlabel/LabelScreen').then((m) => ({ default: m.LabelScreen })))
  : undefined;
import { AppNav } from './AppNav';
import { MovedBanner } from './MovedBanner';
import { NewerDataBanner } from './NewerDataBanner';
import { useAppearance } from './appearance';
import { PrivacyShield } from './PrivacyShield';
import { usePwaUpdate } from './pwa';
import { useAppSettings } from './useAppSettings';

function Settings() {
  const { appearance, setAppearance } = useAppearance();
  const { needRefresh, blocked, update } = usePwaUpdate();
  return (
    <SettingsScreen
      appearance={appearance}
      onAppearanceChange={setAppearance}
      version={__APP_VERSION__}
      updateAvailable={needRefresh}
      updateBlocked={blocked}
      onUpdate={update}
    />
  );
}

export function App() {
  const settings = useAppSettings();
  if (!settings) return null;
  return (
    <PrivacyShield settings={settings}>
      {settings.onboardingCompleted ? <Routes /> : <OnboardingScreen />}
    </PrivacyShield>
  );
}

function Routes() {
  return (
    <Router hook={useHashLocation}>
      <div className="pb-[calc(3.5rem+env(safe-area-inset-bottom))]">
        <MovedBanner />
        <NewerDataBanner />
        <Suspense fallback={<div role="status" className="min-h-dvh" aria-busy="true" />}>
          <Switch>
            <Route path="/" component={HomeScreen} />
            <Route path="/mode/:id">
              {(params) =>
                isModeId(params.id) ? (
                  <ProjectScreen key={params.id} source={{ kind: 'draft', mode: params.id }} />
                ) : (
                  <NotFoundScreen />
                )
              }
            </Route>
            <Route path="/library" component={LibraryScreen} />
            <Route path="/scanned" component={ScannedScreen} />
            <Route path="/project/:id/preview">
              {(params) => <PreviewScreen projectId={params.id} />}
            </Route>
            <Route path="/project/:id/verify">
              {(params) => <VerifyScreen projectId={params.id} />}
            </Route>
            <Route path="/project/:id">
              {(params) => (
                <ProjectScreen key={params.id} source={{ kind: 'project', id: params.id }} />
              )}
            </Route>
            <Route path="/printers" component={PrintersScreen} />
            <Route path="/printers/:printerId/calibration">
              {(params) => <CalibrationScreen printerId={params.printerId} />}
            </Route>
            <Route path="/printers/:printerId/wizard">
              {(params) => <WizardScreen printerId={params.printerId} />}
            </Route>
            <Route path="/settings" component={Settings} />
            {LabelScreen ? <Route path="/dev/label" component={LabelScreen} /> : null}
            <Route component={NotFoundScreen} />
          </Switch>
        </Suspense>
      </div>
      <AppNav />
    </Router>
  );
}
