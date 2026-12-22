import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { ErrorText } from '@/components/ErrorText';
import { PrimaryButton } from '@/components/PrimaryButton';

import { GoogleSansLicenseOverlay, settingsPopupStyles } from './SettingsPopup';
import { openSettingsLink, type SettingsLink } from './settingsLinks';

type LinkAction = Exclude<SettingsLink, 'subscription'>;

/**
 * 設定タブの「お問い合わせ」のポップアップ(9-0f。requirements 11「設定画面の修正」。
 * 9-0j でボタンの文字・見出しを「お問い合わせ・利用規約」から「お問い合わせ」に変更)。
 * 「利用規約」「プライバシーポリシー」「お問い合わせ」「ライセンス」の4つ(開く先・ライセンスの表示は
 * 今までの SettingsPopup にあったものと同じ)。トグルや保存を持たないため「保存/キャンセル」ではなく
 * 「閉じる」のみ。同じ画面の上に重ねる(React Native の Modal は使わない)
 */
export function ContactPopup({ onCancel }: { onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const [failedAction, setFailedAction] = useState<LinkAction | null>(null);
  const [licenseOpen, setLicenseOpen] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const run = useCallback(async (action: LinkAction) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailedAction(null);
    try {
      await openSettingsLink(action);
    } catch {
      if (mounted.current) setFailedAction(action);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);

  return (
    <>
      <View testID="contact-popup" style={settingsPopupStyles.backdrop}>
        <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
          <Text style={settingsPopupStyles.title}>お問い合わせ</Text>
          <ScrollView testID="contact-scroll" contentContainerStyle={settingsPopupStyles.content}>
            <PrimaryButton title="利用規約" variant="secondary" testID="settings-terms"
              disabled={busy} onPress={() => void run('terms')} />
            <PrimaryButton title="プライバシーポリシー" variant="secondary" testID="settings-privacy"
              disabled={busy} onPress={() => void run('privacy')} />
            <PrimaryButton title="お問い合わせ" variant="secondary"
              testID="settings-contact" disabled={busy} onPress={() => void run('contact')} />
            <PrimaryButton title="ライセンス" variant="secondary" testID="settings-license"
              disabled={busy} onPress={() => setLicenseOpen(true)} />
            {failedAction ? <>
              <ErrorText testID="settings-error" message="通信できませんでした。電波の良い場所で再度お試しください" />
              <PrimaryButton title="再試行" testID="settings-retry" disabled={busy} onPress={() => void run(failedAction)} />
            </> : null}
            <PrimaryButton title="閉じる" variant="secondary" testID="contact-close" onPress={onCancel} />
          </ScrollView>
        </View>
      </View>
      {licenseOpen ? <GoogleSansLicenseOverlay onClose={() => setLicenseOpen(false)} /> : null}
    </>
  );
}
