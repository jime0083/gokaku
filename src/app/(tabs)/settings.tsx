import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorText } from '@/components/ErrorText';
import { IconTileButton } from '@/components/IconTileButton';
import { PrimaryButton } from '@/components/PrimaryButton';
import { getCurrentUid } from '@/config/firebase';
import { useAccountActions } from '@/features/account/AccountActionBoundary';
import { fetchActiveGoalForEditing, type ActiveGoalForEditing } from '@/features/goals/activeGoalRepository';
import { GoalEditPopup } from '@/features/goals/GoalEditPopup';
import { assertReplacementStopped, beginGoalReplacement, ReplacementMeasuringError, REPLACEMENT_COMMUNICATION_ERROR } from '@/features/goals/goalReplacementFlow';
import type { GoalDocument } from '@/features/goals/types';
import { resolveOnboardingResumeRoute } from '@/features/onboarding/navigation';
import { ContactPopup } from '@/features/settings/ContactPopup';
import { SettingsPopup, settingsPopupStyles } from '@/features/settings/SettingsPopup';
import { ContactIcon, GoalNumbersIcon, GoalReplaceIcon, SettingsIcon } from '@/features/settings/settingsIcons';
import { useTimerSessionContext } from '@/features/timer/TimerSessionContext';
import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';

/**
 * 設定タブ(3-15 で5項目の一覧として作成 → 9-0f で縦2×横2の4つのボタンに変更。
 * requirements 4-6「設定」, 4-7, requirements 11「設定画面の修正(2026-12-16 ユーザー決定。
 * 2026-12-22 に 9-0j でアイコンの大きさ・配置・右下のボタンの文字を修正)」)。
 * 左上「目標数値の変更」・右上「目標そのものの変更」・左下「設定」・右下「お問い合わせ」。
 * 押した後の重ねる表示(GoalEditPopup・SettingsPopup・ContactPopup・目標そのものの変更の確認)は
 * 今までと同じものを使う(ログアウト・アカウント削除は SettingsPopup の中のいちばん下に移した。
 * 利用規約・プライバシーポリシー・お問い合わせ・ライセンスは ContactPopup に移した)。
 * ログアウト・アカウント削除の確認(AccountActionPopup)は AccountActionBoundary(src/app/_layout.tsx)が
 * どのタブの上にも重ねて表示するため、この画面(SettingsPopup の中)では requestAccountAction を
 * 呼ぶだけでよい。
 * 「勉強中？」の確認(StudyCheckOverlay)は _layout.tsx が Tabs と並べて重ねているため、このタブでも出る。
 *
 * データの読み込みは、ホーム(homeDataRepository.fetchHomeData、積み上げ時間用に dailyResults・sessions・
 * お知らせまで読む重い読み込み)を共有せず、タイマー画面(activeGoalRepository.fetchActiveGoalDailyTargets)と
 * 同じく、この画面に必要な分だけを読む軽い専用の読み込み(fetchActiveGoalForEditing)を使う
 * (画面ごとに必要な分だけ読む既存の作りに合わせる)。
 */
export default function SettingsScreen() {
  const router = useRouter();
  const { request: requestAccountAction, isReady } = useAccountActions();
  const { refreshAchievementNotifications } = useTimerSessionContext();
  const insets = useSafeAreaInsets();
  const [goal, setGoal] = useState<ActiveGoalForEditing | null | undefined>(undefined);
  const [editing, setEditing] = useState<{ goalId: string; goal: GoalDocument } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [replacementConfirm, setReplacementConfirm] = useState<{ uid: string; goalId: string } | null>(null);
  const [replacementError, setReplacementError] = useState<string | null>(null);
  const [replacementBusy, setReplacementBusy] = useState(false);
  const replacementLock = useRef(false);

  useFocusEffect(useCallback(() => {
    let mounted = true;
    fetchActiveGoalForEditing().then((result) => {
      if (mounted) {
        setGoal(result);
      }
    });
    return () => {
      mounted = false;
    };
  }, []));

  const openReplacement = async () => {
    if (!isReady() || replacementLock.current || !goal) return;
    const uid = getCurrentUid();
    const goalId = goal.goalId;
    replacementLock.current = true; setReplacementBusy(true);
    try {
      if (!uid) throw new Error();
      await assertReplacementStopped(uid);
      if (!isReady() || getCurrentUid() !== uid) throw new Error();
      setReplacementConfirm({ uid, goalId });
      setReplacementError(null);
    } catch (error) {
      setReplacementError(error instanceof ReplacementMeasuringError ? error.message : REPLACEMENT_COMMUNICATION_ERROR);
    } finally { replacementLock.current = false; setReplacementBusy(false); }
  };
  const confirmReplacement = async () => {
    if (!isReady() || !replacementConfirm || replacementLock.current) return;
    replacementLock.current = true; setReplacementBusy(true);
    try {
      const record = await beginGoalReplacement(replacementConfirm.goalId, replacementConfirm.uid);
      if (!isReady()) return;
      setReplacementConfirm(null); setReplacementError(null);
      router.replace(record.committedGoalId ? '/onboarding/pace' : resolveOnboardingResumeRoute(record.draft, Date.now()));
    } catch (error) {
      setReplacementError(error instanceof ReplacementMeasuringError ? error.message : REPLACEMENT_COMMUNICATION_ERROR);
    } finally { replacementLock.current = false; setReplacementBusy(false); }
  };

  return (
    <View testID="settings-screen" style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.grid}>
        <IconTileButton
          title="目標数値の変更"
          Icon={GoalNumbersIcon}
          testID="settings-edit-numbers"
          disabled={!goal}
          onPress={() => {
            if (goal) {
              setEditing({ goalId: goal.goalId, goal: goal.goal });
            }
          }}
        />
        <IconTileButton
          title="目標そのものの変更"
          Icon={GoalReplaceIcon}
          testID="settings-replace-goal"
          disabled={!goal || replacementBusy}
          onPress={openReplacement}
        />
        <IconTileButton title="設定" Icon={SettingsIcon} testID="settings-open-settings" onPress={() => setSettingsOpen(true)} />
        <IconTileButton title="お問い合わせ" Icon={ContactIcon} testID="settings-open-contact" onPress={() => setContactOpen(true)} />
      </View>
      <ErrorText message={!replacementConfirm ? replacementError : null} testID="settings-replace-start-error" />
      {replacementConfirm ? <View testID="settings-replace-dialog" style={settingsPopupStyles.backdrop}>
        <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
          <Text style={settingsPopupStyles.title}>積み上げ時間は0からになります</Text>
          <View style={settingsPopupStyles.content}>
            <ErrorText message={replacementError} testID="settings-replace-error" />
            <PrimaryButton title={replacementError ? '再試行' : '変更する'} testID="settings-replace-confirm"
              disabled={replacementBusy} onPress={confirmReplacement} />
            <PrimaryButton title="キャンセル" variant="secondary" testID="settings-replace-cancel"
              disabled={replacementBusy} onPress={() => { setReplacementConfirm(null); setReplacementError(null); }} />
          </View>
        </View>
      </View> : null}
      {settingsOpen ? <SettingsPopup onCancel={() => setSettingsOpen(false)} onSaved={() => {
          setSettingsOpen(false);
          // 「達成・未達成のお知らせ」の ON/OFF を変えた場合の予約し直し(9-1c。requirements 11)。
          // OFF→ON・ON→OFF のどちらでも安全(syncAchievementNotifications が都度すべて組み直す)
          void refreshAchievementNotifications();
        }}
        onRelink={() => {
          setSettingsOpen(false);
          router.push({ pathname: '/x-link', params: { mode: 'relink' } });
        }}
        onLogout={() => requestAccountAction('logout', getCurrentUid() ?? '')}
        onDelete={() => requestAccountAction('delete', getCurrentUid() ?? '')}
      /> : null}
      {contactOpen ? <ContactPopup onCancel={() => setContactOpen(false)} /> : null}
      {editing ? <GoalEditPopup goalId={editing.goalId} goal={editing.goal} onCancel={() => setEditing(null)}
        onSaved={(patch) => {
          setGoal((current) => current && current.goalId === editing.goalId
            ? { ...current, goal: { ...editing.goal, ...patch } as GoalDocument }
            : current);
          setEditing(null);
          // 最低勉強時間を変えた場合の予約し直し(9-1c。requirements 11「アプリのタイマーで...
          // 最低勉強時間を変えたとき」)。他の数値だけの変更でも安全(同じ値で組み直すだけ)
          void refreshAchievementNotifications();
        }} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    // 9-0j(requirements 11「設定画面の修正」6): 4つのボタンのまとまりを、タブバー・上の
    // 安全領域を除いた範囲の横・縦とも中央に置く。横方向は grid の左右対称な余白(space-between)
    // で既に中央になっているため、ここでは縦方向を中央にする
    justifyContent: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: spacing.md,
  },
});
