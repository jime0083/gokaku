import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ContactPopup } from '../ContactPopup';
import { GOOGLE_SANS_LICENSE_TEXT } from '../googleSansLicense';
import { openSettingsLink } from '../settingsLinks';

jest.mock('../settingsLinks', () => ({ openSettingsLink: jest.fn() }));

/**
 * 設定タブの「お問い合わせ」のポップアップ(9-0f。requirements 11「設定画面の修正」。
 * 9-0j でボタンの文字・見出しを「お問い合わせ・利用規約」から「お問い合わせ」に変更)。
 * 「利用規約」「プライバシーポリシー」「お問い合わせ」「ライセンス」の中身・開く先・ライセンスの表示は
 * 今までの SettingsPopup.test.tsx(3-11h・6-2b)にあったテストをそのまま移した(内容は弱めていない)
 */
const onCancel = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(openSettingsLink).mockResolvedValue(undefined);
});
afterEach(async () => { await cleanup(); });

it.each(['terms', 'privacy', 'contact'] as const)('retries requested %s link only', async (action) => {
  await render(<ContactPopup onCancel={onCancel} />);
  jest.mocked(openSettingsLink).mockRejectedValueOnce(new Error('failed'));
  await fireEvent.press(screen.getByTestId(`settings-${action}`));
  await waitFor(() => expect(screen.getByTestId('settings-error')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('settings-retry'));
  await waitFor(() => expect(screen.queryByTestId('settings-error')).toBeNull());
  expect(jest.mocked(openSettingsLink).mock.calls).toEqual([[action], [action]]);
});

it('enables contact link and closes via 閉じる', async () => {
  await render(<ContactPopup onCancel={onCancel} />);
  // 9-0j: 見出し(Text)もボタン(PrimaryButton)も「お問い合わせ」になる(requirements 11「設定画面の修正」6)
  expect(screen.getAllByText('お問い合わせ')).toHaveLength(2);
  expect(screen.getByTestId('settings-contact')).toBeEnabled();
  await fireEvent.press(screen.getByTestId('settings-contact'));
  expect(openSettingsLink).toHaveBeenCalledWith('contact');
  await fireEvent.press(screen.getByTestId('contact-close'));
  expect(onCancel).toHaveBeenCalledTimes(1);
});

it('shows the full license text over the popup and closes back to it', async () => {
  await render(<ContactPopup onCancel={onCancel} />);
  expect(screen.queryByTestId('settings-license-popup')).toBeNull();
  await fireEvent.press(screen.getByTestId('settings-license'));
  expect(screen.getByTestId('contact-popup')).toBeTruthy();
  expect(screen.getByTestId('settings-license-popup')).toBeTruthy();
  expect(screen.getByTestId('settings-license-text')).toHaveTextContent(GOOGLE_SANS_LICENSE_TEXT.replace(/\n/g, ' '));
  await fireEvent.press(screen.getByTestId('settings-license-close'));
  expect(screen.queryByTestId('settings-license-popup')).toBeNull();
  expect(screen.getByTestId('contact-popup')).toBeTruthy();
});
