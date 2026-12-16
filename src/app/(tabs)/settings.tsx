import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ErrorText } from '@/components/ErrorText';
import { PrimaryButton } from '@/components/PrimaryButton';
import { getCurrentUid } from '@/config/firebase';
import { useAccountActions } from '@/features/account/AccountActionBoundary';
import { fetchActiveGoalForEditing, type ActiveGoalForEditing } from '@/features/goals/activeGoalRepository';
import { GoalEditPopup } from '@/features/goals/GoalEditPopup';
import { assertReplacementStopped, beginGoalReplacement, ReplacementMeasuringError, REPLACEMENT_COMMUNICATION_ERROR } from '@/features/goals/goalReplacementFlow';
import type { GoalDocument } from '@/features/goals/types';
import { resolveOnboardingResumeRoute } from '@/features/onboarding/navigation';
import { SettingsPopup, settingsPopupStyles } from '@/features/settings/SettingsPopup';
import { useTimerSessionContext } from '@/features/timer/TimerSessionContext';
import { colors } from '@/theme/colors';
import { spacing } from '@/theme/spacing';

/**
 * 設定タブ(3-15。requirements 4-6「設定」, 4-7)。
 * 今までホームの右上の編集ポップアップにあった項目(目標の数値・設定とリンク・目標そのものを変更・
 * ログアウト・アカウント削除)を一覧で表示する(「キャンセル」は置かない)。
 * 押した後の重ねる表示(GoalEditPopup・SettingsPopup・目標そのものの変更の確認)は今までと同じものを使う。
 * ログアウト・アカウント削除の確認(AccountActionPopup)は AccountActionBoundary(src/app/_layout.tsx)が
 * どのタブの上にも重ねて表示するため、この画面では requestAccountAction を呼ぶだけでよい。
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
      <ScrollView contentContainerStyle={styles.content}>
        <PrimaryButton
          title="目標の数値"
          testID="settings-edit-numbers"
          disabled={!goal}
          onPress={() => {
            if (goal) {
              setEditing({ goalId: goal.goalId, goal: goal.goal });
            }
          }}
        />
        <PrimaryButton title="設定とリンク" testID="settings-open-settings" onPress={() => setSettingsOpen(true)} />
        <PrimaryButton
          title="目標そのものを変更"
          testID="settings-replace-goal"
          disabled={!goal || replacementBusy}
          onPress={openReplacement}
        />
        <PrimaryButton
          title="ログアウト"
          testID="settings-logout"
          onPress={() => requestAccountAction('logout', getCurrentUid() ?? '')}
        />
        <PrimaryButton
          title="アカウント削除"
          testID="settings-delete-account"
          onPress={() => requestAccountAction('delete', getCurrentUid() ?? '')}
        />
        <ErrorText message={!replacementConfirm ? replacementError : null} testID="settings-replace-start-error" />
      </ScrollView>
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
        }} /> : null}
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
  },
  content: {
    paddingVertical: spacing.lg,
    gap: spacing.md,
  },
});
