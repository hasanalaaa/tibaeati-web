import { Route, Router, Switch } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { CalibrationScreen } from '@/features/calibration';
import { HomeScreen } from '@/features/home';
import { ProjectScreen } from '@/features/editor';
import { LibraryScreen } from '@/features/library';
import { PreviewScreen } from '@/features/preview';
import { NotFoundScreen } from '@/features/mode';
import { isModeId } from '@/domain/modes';
import { OnboardingScreen } from '@/features/onboarding';
import { PrintersScreen } from '@/features/printers';
import { VerifyScreen, WizardScreen } from '@/features/scan';
import { SettingsScreen } from '@/features/settings';
import { AppNav } from './AppNav';
import { useAppearance } from './appearance';
import { PrivacyShield } from './PrivacyShield';
import { usePwaUpdate } from './pwa';
import { useAppSettings } from './useAppSettings';

function Settings() {
  const { appearance, setAppearance } = useAppearance();
  const { needRefresh, update } = usePwaUpdate();
  return (
    <SettingsScreen
      appearance={appearance}
      onAppearanceChange={setAppearance}
      version={__APP_VERSION__}
      updateAvailable={needRefresh}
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
          <Route component={NotFoundScreen} />
        </Switch>
      </div>
      <AppNav />
    </Router>
  );
}
