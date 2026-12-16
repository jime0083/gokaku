import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { ErrorText } from '@/components/ErrorText';
import { PrimaryButton } from '@/components/PrimaryButton';
import { getCurrentUid } from '@/config/firebase';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';

import { GOOGLE_SANS_LICENSE_TEXT } from './googleSansLicense';
import type { LoadedSettings } from './settings';
import { openSettingsLink, type SettingsLink } from './settingsLinks';
import { loadSettings, updateSettings } from './settingsRepository';

type Action = 'load' | 'save' | SettingsLink;

export function SettingsPopup({ onCancel, onSaved, onRelink }: {
  onCancel: () => void;
  onSaved: () => void;
  onRelink?: () => void;
}) {
  const [draft, setDraft] = useState<LoadedSettings | null>(null);
  const [initialDraft, setInitialDraft] = useState<LoadedSettings | null>(null);
  const [relinkBlocked, setRelinkBlocked] = useState(false);
  const [busy, setBusy] = useState(true);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const [failedAction, setFailedAction] = useState<Action | null>(null);
  const [licenseOpen, setLicenseOpen] = useState(false);

  const run = useCallback(async (action: Action) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailedAction(null);
    try {
      if (action === 'load') {
        const loaded = await loadSettings();
        if (mounted.current) { setInitialDraft(loaded); setDraft(loaded); }
      } else if (action === 'save') {
        if (!draft) return;
        await updateSettings(draft.uid, {
          checkEnabled: draft.checkEnabled,
          xPostEnabled: draft.xPostEnabled,
          achievementNoticeEnabled: draft.achievementNoticeEnabled,
        });
        if (mounted.current) onSaved();
      } else {
        await openSettingsLink(action);
      }
    } catch {
      if (mounted.current) setFailedAction(action);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [draft, onSaved]);

  // Load once per opening. A failed read never creates a default draft.
  useEffect(() => {
    mounted.current = true;
    busyRef.current = true;
    const load = async () => {
      try {
        const loaded = await loadSettings();
        if (mounted.current) { setInitialDraft(loaded); setDraft(loaded); }
      } catch {
        if (mounted.current) setFailedAction('load');
      } finally {
        busyRef.current = false;
        if (mounted.current) setBusy(false);
      }
    };
    void load();
    return () => { mounted.current = false; };
  }, []);

  const dirty = draft !== null && initialDraft !== null &&
    (draft.checkEnabled !== initialDraft.checkEnabled ||
     draft.xPostEnabled !== initialDraft.xPostEnabled ||
     draft.achievementNoticeEnabled !== initialDraft.achievementNoticeEnabled);

  const relink = () => {
    if (!mounted.current || busyRef.current || !draft || !onRelink) return;
    if (getCurrentUid() !== draft.uid) {
      setFailedAction('load');
      return;
    }
    if (dirty) {
      setRelinkBlocked(true);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    onRelink();
  };

  return <>
    <View testID="settings-popup" style={settingsPopupStyles.backdrop}>
      <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
        <Text style={settingsPopupStyles.title}>設定とリンク</Text>
        <ScrollView testID="settings-scroll" contentContainerStyle={settingsPopupStyles.content}>
          {draft ? <>
            <View style={settingsPopupStyles.row}>
              <Text style={settingsPopupStyles.label}>「勉強中？」確認</Text>
              <Switch testID="settings-check-toggle" accessibilityLabel="「勉強中？」確認" value={draft.checkEnabled}
                disabled={busy} onValueChange={(checkEnabled) => setDraft({ ...draft, checkEnabled })} />
            </View>
            <Text style={settingsPopupStyles.note}>変更は次回開始の計測から反映されます</Text>
            <View style={settingsPopupStyles.row}>
              <Text style={settingsPopupStyles.label}>X投稿</Text>
              <Switch testID="settings-x-toggle" accessibilityLabel="X投稿" value={draft.xPostEnabled}
                disabled={busy} onValueChange={(xPostEnabled) => setDraft({ ...draft, xPostEnabled })} />
            </View>
            <View style={settingsPopupStyles.row}>
              <Text style={settingsPopupStyles.label}>達成・未達成のお知らせ</Text>
              <Switch testID="settings-notice-toggle" accessibilityLabel="達成・未達成のお知らせ"
                value={draft.achievementNoticeEnabled} disabled={busy}
                onValueChange={(achievementNoticeEnabled) => setDraft({ ...draft, achievementNoticeEnabled })} />
            </View>
          </> : busy ? <Text style={settingsPopupStyles.label}>読み込み中...</Text> : null}
          <PrimaryButton title="Xアカウントを変更" variant="secondary" testID="settings-x-relink"
            disabled={busy || !draft || !onRelink || failedAction !== null} onPress={relink} />
          {relinkBlocked && dirty ? <ErrorText testID="settings-x-relink-dirty"
            message="未保存の設定があります。先に保存またはキャンセルしてください" /> : null}
          <PrimaryButton title="サブスクリプションの管理" variant="secondary" testID="settings-subscription"
            disabled={busy} onPress={() => void run('subscription')} />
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
          <PrimaryButton title="保存" testID="settings-save" disabled={busy || !draft} onPress={() => void run('save')} />
          <PrimaryButton title="キャンセル" variant="secondary" testID="settings-cancel" disabled={busy}
            onPress={onCancel} />
        </ScrollView>
      </View>
    </View>
    {licenseOpen ? <GoogleSansLicenseOverlay onClose={() => setLicenseOpen(false)} /> : null}
  </>;
}

/**
 * 「ライセンス」を押したときに設定とリンクの上に重ねる、Google Sans の OFL 全文(著作権の表示を含む)。
 * SettingsPopup から切り出したのは、ログイン・目標登録を経ずに表示だけを確かめる
 * dev-license-probe(開発ビルド専用)から直接マウントできるようにするため
 * (3-11h 完了条件(3) の iPhone SE スクショは、設定画面がログイン後の Home タブからしか
 * 開けず、Google/Apple のログインは Maestro は元より自動操作できないため)。
 */
export function GoogleSansLicenseOverlay({ onClose }: { onClose: () => void }) {
  return <View testID="settings-license-popup" style={settingsPopupStyles.backdrop}>
    <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
      <Text style={settingsPopupStyles.title}>ライセンス</Text>
      <ScrollView testID="settings-license-scroll" contentContainerStyle={settingsPopupStyles.content}>
        <Text testID="settings-license-text" style={settingsPopupStyles.licenseText}>
          {GOOGLE_SANS_LICENSE_TEXT}
        </Text>
        <PrimaryButton title="閉じる" variant="secondary" testID="settings-license-close" onPress={onClose} />
      </ScrollView>
    </View>
  </View>;
}

export const settingsPopupStyles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.3)', justifyContent: 'center', padding: spacing.md },
  popup: { maxHeight: '95%', flexShrink: 1, backgroundColor: colors.background, borderRadius: radius.lg, overflow: 'hidden' },
  title: { color: colors.text, fontSize: 18, fontWeight: 'bold', padding: spacing.md, textAlign: 'center' },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.md },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: colors.text, fontSize: 16, flexShrink: 1 },
  note: { color: colors.textSecondary, fontSize: 14 },
  licenseText: { color: colors.text, fontSize: 13 },
});
