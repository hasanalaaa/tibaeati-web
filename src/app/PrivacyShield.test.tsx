import { act, fireEvent, render, screen } from '@testing-library/react';
import { defaultAppSettings } from '@/domain/models/appSettings';
import { I18nProvider } from './i18n';
import { PrivacyShield } from './PrivacyShield';

const lock = vi.hoisted(() => ({ verifyPin: vi.fn(() => Promise.resolve(false)) }));
vi.mock('@/services/lock', () => ({
  verifyPin: lock.verifyPin,
  verifyDeviceCredential: () => Promise.reject(new Error('no device')),
}));

beforeAll(() => {
  // jsdom has no modal dialogs: model `open` and the close event.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

beforeEach(() => {
  lock.verifyPin.mockClear();
});

const locked = {
  ...defaultAppSettings(),
  privacyLockEnabled: true,
  lockPinHash: 'h',
  lockPinSalt: 's',
  onboardingCompleted: true,
};

function shield() {
  render(
    <I18nProvider>
      <PrivacyShield settings={locked}>
        <button type="button">secret</button>
      </PrivacyShield>
    </I18nProvider>,
  );
  const dialog = document.querySelector('dialog');
  if (!dialog) throw new Error('no cover');
  return dialog;
}

describe('QA lock cover', () => {
  it('L1: a browser close request (Esc, Android back) cannot open the app', async () => {
    const dialog = shield();
    expect(dialog.open).toBe(true);
    await act(async () => {
      dialog.close();
      await Promise.resolve();
    });
    expect(dialog.open).toBe(true);
    // Even if it were closed, the app behind it cannot be used.
    expect(screen.getByText('secret', { ignore: 'dialog *' }).closest('[inert]')).not.toBeNull();
  });

  it('L2: shortcuts, paste and drops do not reach the app behind the cover', () => {
    const seen: string[] = [];
    const key = (e: KeyboardEvent) => seen.push(`key:${e.key}`);
    const paste = () => seen.push('paste');
    window.addEventListener('keydown', key);
    window.addEventListener('paste', paste);
    try {
      const dialog = shield();
      const input = dialog.querySelector('input');
      if (!input) throw new Error('no PIN field');
      fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
      fireEvent.paste(input);
      fireEvent.keyDown(document.body, { key: 's', metaKey: true });
      fireEvent.paste(document.body);
      expect(seen).toEqual([]);
      // Typing digits into the PIN field still works.
      fireEvent.change(input, { target: { value: '12a3' } });
      expect(input.value).toBe('123');
    } finally {
      window.removeEventListener('keydown', key);
      window.removeEventListener('paste', paste);
    }
  });

  it('L5: after five wrong PINs the sixth waits instead of being checked', async () => {
    const dialog = shield();
    const input = dialog.querySelector('input');
    const form = dialog.querySelector('form');
    if (!input || !form) throw new Error('no PIN form');
    for (let i = 0; i < 6; i += 1) {
      fireEvent.change(input, { target: { value: '000000' } });
      await act(async () => {
        fireEvent.submit(form);
        await Promise.resolve();
      });
    }
    expect(lock.verifyPin).toHaveBeenCalledTimes(5);
    expect(screen.getByRole('status').textContent).toMatch(/\d+/);
  });
});
