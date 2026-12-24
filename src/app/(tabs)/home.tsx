import { calculateHomeSummary, formatWithThousandsSeparator, splitHoursMinutes, toJstDateKey, type HomeSummary, type WeeklySummaryOk } from '@shared/index';
import { useFocusEffect, useRouter } from 'expo-router';
import * as StoreReview from 'expo-store-review';
import { useCallback, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getCurrentUid } from '@/config/firebase';
import { useAccountActions } from '@/features/account/AccountActionBoundary';
import type { GoalDisplayName } from '@/features/goals/goalDisplayName';
import { assertReplacementStopped, beginGoalReplacement, ReplacementMeasuringError, REPLACEMENT_COMMUNICATION_ERROR } from '@/features/goals/goalReplacementFlow';
import { resolveOnboardingResumeRoute } from '@/features/onboarding/navigation';

import { Card } from '@/components/Card';
import { ErrorText } from '@/components/ErrorText';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ProgressBar } from '@/components/ProgressBar';
import { fetchHomeData, type HomeData, type HomeNotice } from '@/features/home/homeDataRepository';
import { resolveWeeklySummaryToShow } from '@/features/home/weeklySummaryGate';
import { markWeeklySummaryShown } from '@/features/home/weeklySummaryNoticeStorage';
import { WeeklySummaryPopup } from '@/features/home/WeeklySummaryPopup';
import { xNoticeApi } from '@/features/home/xNoticeApi';
import { settingsPopupStyles } from '@/features/settings/SettingsPopup';
import {
  adoptNativeStartTooOldNotice,
  clearStartTooOldNotice,
  loadStartTooOldNotice,
  type StartTooOldNotice,
} from '@/features/timer/startTooOldNotice';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

/** 分 → 「○時間○分」(時間は3桁区切り。requirements 4-6, mokuhyo.txt「5」, problem P-017) */
function formatHoursMinutesDisplay(totalMinutes: number): string {
  const { hours, minutes } = splitHoursMinutes(totalMinutes);
  return `${formatWithThousandsSeparator(hours)}時間${minutes}分`;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'no_goal' }
  | { status: 'error' }
  | { status: 'ok'; data: HomeData; summary: HomeSummary };

/** 9-2b「先週のまとめ」ポップアップの表示状態(requirements 11「9-2 の詳しい仕様」) */
type WeeklySummaryPopupState =
  | { status: 'hidden' }
  | { status: 'show'; uid: string; summary: WeeklySummaryOk };

/**
 * 9-2c: 初めて「先週のまとめ」を閉じたあとにレビューのお願いを出すまで待つ時間(ms)。
 * Apple はボタンを押したことへの応答として requestReview を呼ばないよう求めているため、
 * 閉じた直後ではなく少し間を置いてから呼ぶ(requirements 11「9-2 の詳しい仕様」)。
 */
const REVIEW_REQUEST_DELAY_MS = 1_000;

function summarizeHomeData(data: HomeData, now: number): LoadState {
  try {
    return { status: 'ok', data, summary: calculateHomeSummary({ ...data, now }) };
  } catch {
    // 不正なデータは通信失敗と同じ再試行表示(requirements 4-8)にする。
    return { status: 'error' };
  }
}

/**
 * ホーム画面(6-1。requirements 4-6、2026-12-15 決定の画面構成。2026-12-09 に編集ボタンを
 * 下部タブの「設定」(src/app/(tabs)/settings.tsx)へ移した。3-15。配置は 8-14 で変更)。
 * 上から: 「○○まであと○日」(○○は資格名または「受験」) → お知らせ(あるときだけ) →
 * 大きな達成率とグリーンの進捗スライダー・積み上げ時間・残り必要時間 →
 * 最低/努力目標の達成日数カード(横長を上下に重ねる)。
 * 通知の操作やエラーで高さが増える場合は、iPhone SEでもスクロールで操作できるようにする。
 *
 * データの読み込みは画面から切り離した層(homeDataRepository)が行い、計算は
 * shared/homeSummary.ts の calculateHomeSummary を使う(重複実装しない)。
 * 資格名(「その他」の自由入力を含む)・受験ルートかどうかは goalDisplayName.ts が
 * goals ドキュメントの生データ(type・certId・certOtherName)から求める。
 *
 * 試験日当日以降は「○○まであと○日」を「お疲れさまでした」に切り替え、既存の目標変更確認への
 * ボタンを表示する(6-3b。他の数値は通常どおり表示する)。
 * 「○○まであと○日」は「○○」と「まであと○日」を別の Text(横並びで折り返す View の
 * flex item)にし、1行に収まるときは今どおり1行、収まらないときだけ「まであと○日」を
 * まとめて2行目に送る(requirements 11, 9-0g。名前自体が1行に収まらないほど長いときは
 * 名前の中で折り返す)。
 * X通知は最新未読1件を表示し、閉じる操作は既読API成功後にだけ反映する。
 * 再連携の既読化はサーバーの確定transactionに任せ、ホーム復帰時に再取得する。
 * X投稿に画像を付けるための再連携の案内(10-3g)は、上の notice(relink_required)のすぐ下に出す。
 * 出す条件・出し分けは homeDataRepository.showMediaRelinkNotice(未読の relink_required がある間は
 * notice のほうだけを出す)。閉じるボタンはなく、押すと設定の X 再連携と同じ流れ(x-link/mode=relink)に進む
 */
export default function HomeScreen() {
  const router = useRouter();
  const { isReady } = useAccountActions();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [reloadToken, setReloadToken] = useState(0);
  const [replacementConfirm, setReplacementConfirm] = useState<{ uid: string; goalId: string } | null>(null);
  const [replacementError, setReplacementError] = useState<string | null>(null);
  const [replacementBusy, setReplacementBusy] = useState(false);
  const replacementLock = useRef(false);
  const homeContext = useRef({ active: false, generation: 0, owner: null as string | null });
  const noticeLock = useRef<number | null>(null);
  const [noticeBusy, setNoticeBusy] = useState(false);
  const [noticeError, setNoticeError] = useState<{ id: string; message: string } | null>(null);
  const [weeklySummary, setWeeklySummary] = useState<WeeklySummaryPopupState>({ status: 'hidden' });
  const weeklySummaryLock = useRef(false);
  const [startTooOldNotice, setStartTooOldNotice] = useState<StartTooOldNotice | null>(null);

  const canOperateHomeAction = () => {
    const context = homeContext.current;
    return context.active && context.owner !== null && context.owner === getCurrentUid() && isReady();
  };

  /**
   * 24時間以上前に始めた計測が記録できなかったお知らせ(10-1e。requirements 3-2, 12)。
   * ロック画面側の印(App Group)を端末の印(AsyncStorage)に取り込んでから読む。
   * ネットワークに触れないため fetchHomeData とは独立に進め、取得した uid が今も現在の uid と
   * 一致するときだけ反映する(アカウント切替の最中の表示を防ぐ)
   */
  const syncStartTooOldNotice = async (uid: string) => {
    await adoptNativeStartTooOldNotice(uid).catch(() => {});
    const stored = await loadStartTooOldNotice().catch(() => null);
    if (getCurrentUid() !== uid || !homeContext.current.active) return;
    setStartTooOldNotice(stored && stored.uid === uid ? stored : null);
  };

  const closeStartTooOldNotice = async () => {
    if (!canOperateHomeAction() || !startTooOldNotice) return;
    const { uid } = startTooOldNotice;
    await clearStartTooOldNotice();
    if (getCurrentUid() === uid) {
      setStartTooOldNotice(null);
    }
  };

  const closeNotice = async () => {
    if (!canOperateHomeAction() || noticeLock.current !== null || state.status !== 'ok' || !state.data.notice) return;
    const noticeId = state.data.notice.id;
    const uid = homeContext.current.owner;
    const generation = homeContext.current.generation;
    const valid = () => homeContext.current.generation === generation
      && homeContext.current.owner === uid && canOperateHomeAction();
    noticeLock.current = generation;
    setNoticeBusy(true);
    setNoticeError(null);
    try {
      await xNoticeApi.ack(noticeId);
      if (!valid()) return;
      setState((current) => valid() && current.status === 'ok' && current.data.notice?.id === noticeId
        ? { ...current, data: { ...current.data, notice: null } }
        : current);
    } catch {
      if (valid()) {
        setNoticeError({ id: noticeId, message: '通信できませんでした。電波の良い場所で再度お試しください' });
      }
    } finally {
      if (noticeLock.current === generation) {
        noticeLock.current = null;
        setNoticeBusy(false);
      }
    }
  };

  const relinkNotice = () => {
    if (!canOperateHomeAction() || noticeLock.current !== null || state.status !== 'ok'
      || state.data.notice?.kind !== 'relink_required') return;
    router.push({ pathname: '/x-link', params: { mode: 'relink' } });
  };

  /**
   * 10-3g: X投稿に画像を付けるための再連携の案内のボタン。設定の X 再連携(settings.tsx)・
   * 上の relinkNotice(連携が切れたときの notice)と同じ流れ(x-link の mode=relink)に進む
   */
  const relinkForMedia = () => {
    if (!canOperateHomeAction() || state.status !== 'ok' || !state.data.showMediaRelinkNotice) return;
    router.push({ pathname: '/x-link', params: { mode: 'relink' } });
  };

  /**
   * 9-2c: 初めて「先週のまとめ」を閉じたアカウントにだけ、少し間を置いてから Apple 標準の
   * レビューのお願い(StoreKit の requestReview。App Store の決まり 5.6.1)を1回出す
   * (requirements 11「9-2 の詳しい仕様」)。実際に表示するかは iOS が決める。
   * 待っている間に画面を離れた(フォーカスを失った・アカウントが変わった)場合は呼ばない。
   * 呼び出しが失敗しても画面には影響させない(握りつぶす)。
   */
  const scheduleReviewRequest = (uid: string) => {
    setTimeout(() => {
      void (async () => {
        if (homeContext.current.owner !== uid || !homeContext.current.active) return;
        try {
          const available = await StoreReview.isAvailableAsync();
          if (!available || homeContext.current.owner !== uid || !homeContext.current.active) return;
          await StoreReview.requestReview();
        } catch {
          // 失敗してもホーム画面の表示・操作には影響させない(記録だけにとどめる)
        }
      })();
    }, REVIEW_REQUEST_DELAY_MS);
  };

  const closeWeeklySummary = async () => {
    if (!canOperateHomeAction() || weeklySummaryLock.current || weeklySummary.status !== 'show') return;
    const { uid, summary } = weeklySummary;
    weeklySummaryLock.current = true;
    let isFirstSummary = false;
    try {
      ({ isFirstSummary } = await markWeeklySummaryShown(uid, summary.weekStart));
    } catch {
      // 端末への記録に失敗しても「閉じる」操作自体は進める(次回開いたときにまた出る可能性がある)
    } finally {
      weeklySummaryLock.current = false;
    }
    if (getCurrentUid() === uid) {
      setWeeklySummary({ status: 'hidden' });
    }
    if (isFirstSummary) {
      scheduleReviewRequest(uid);
    }
  };

  const openReplacement = async () => {
    if (!isReady() || replacementLock.current || state.status !== 'ok') return;
    const uid = getCurrentUid();
    const goalId = state.data.goalId;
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

  useFocusEffect(useCallback(() => {
    let focused = true;
    let foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    let requestId = reloadToken;
    let date = toJstDateKey(Date.now());
    homeContext.current.active = foreground;
    const invalidateNoticeOperation = () => {
      ++homeContext.current.generation;
      homeContext.current.owner = null;
      noticeLock.current = null;
      setNoticeBusy(false);
      setNoticeError(null);
    };
    invalidateNoticeOperation();

    const recalculate = () => {
      const now = Date.now();
      setState((current) => current.status === 'ok' ? summarizeHomeData(current.data, now) : current);
    };
    const refresh = async () => {
      const id = ++requestId;
      const uid = getCurrentUid();
      invalidateNoticeOperation();
      const generation = homeContext.current.generation;
      // 10-1e: 通信に触れないため fetchHomeData を待たずに進める(見つかり次第すぐ反映する)
      if (uid) {
        void syncStartTooOldNotice(uid);
      } else {
        setStartTooOldNotice(null);
      }
      const result = await fetchHomeData();
      // UID・取得世代・表示状態が変わった応答は反映しない。
      if (!focused || !foreground || id !== requestId
        || generation !== homeContext.current.generation || getCurrentUid() !== uid) {
        return;
      }
      homeContext.current.owner = uid;
      setState(result.status === 'ok'
        ? summarizeHomeData(result.data, Date.now())
        : { status: result.status });
      if (result.status !== 'ok' || !uid) {
        setWeeklySummary({ status: 'hidden' });
        return;
      }
      // 9-2b: 先週のまとめポップアップ(登録済み・課金有効でホームが表示される人だけここに来る)。
      // 9-3h: restScheduleInvalid(目標の restSchedule の形が不正)なら先週のまとめだけ出さない。
      const { goalId, goal, dailyResults, sessions, restScheduleInvalid } = result.data;
      const summary = await resolveWeeklySummaryToShow({
        uid, goalId, goal, dailyResults, sessions, restScheduleInvalid, now: Date.now(),
      }).catch(() => null);
      if (!focused || !foreground || id !== requestId
        || generation !== homeContext.current.generation || getCurrentUid() !== uid) {
        return;
      }
      setWeeklySummary(summary ? { status: 'show', uid, summary } : { status: 'hidden' });
    };

    if (foreground) {
      void refresh();
    }
    const subscription = AppState.addEventListener('change', (appState) => {
      foreground = appState === 'active';
      homeContext.current.active = foreground;
      if (foreground) {
        date = toJstDateKey(Date.now());
        recalculate();
        void refresh();
      } else {
        ++requestId;
        invalidateNoticeOperation();
      }
    });
    const interval = setInterval(() => {
      if (!foreground) {
        return;
      }
      recalculate();
      const today = toJstDateKey(Date.now());
      if (date !== today) {
        date = today;
        void refresh();
      }
    }, 1_000); // 通常は取得済みセッションの再計算のみ。通信は日付変更時だけ。

    return () => {
      focused = false;
      homeContext.current.active = false;
      ++homeContext.current.generation;
      homeContext.current.owner = null;
      noticeLock.current = null;
      subscription.remove();
      clearInterval(interval);
    };
  }, [reloadToken]));

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setReloadToken((token) => token + 1);
  }, []);

  return (
    <View testID="home-screen" style={[styles.root, { paddingTop: insets.top }]}>
      {state.status === 'loading' ? (
        <View style={styles.centerArea}>
          <Text testID="home-loading-text" style={styles.statusText}>
            読み込み中...
          </Text>
        </View>
      ) : state.status === 'error' ? (
        <View style={styles.centerArea}>
          <ErrorText
            testID="home-error-text"
            message="通信できませんでした。電波の良い場所で再度お試しください"
          />
          <View style={styles.retryButtonArea}>
            <PrimaryButton title="再試行" onPress={retry} testID="home-retry-button" />
          </View>
        </View>
      ) : state.status === 'no_goal' ? (
        <View style={styles.centerArea}>
          <Text testID="home-goal-not-set-text" style={styles.statusText}>
            目標未設定
          </Text>
        </View>
      ) : (
        <ScrollView style={styles.contentScroll} contentContainerStyle={styles.contentContainer}>
          <HomeContent
            summary={state.summary}
            goalName={state.data.goalName}
            notice={state.data.notice}
            noticeBusy={noticeBusy}
            noticeError={noticeError?.id === state.data.notice?.id ? noticeError?.message ?? null : null}
            onNoticeClose={() => { void closeNotice(); }}
            onNoticeRelink={relinkNotice}
            showMediaRelinkNotice={state.data.showMediaRelinkNotice}
            onMediaRelink={relinkForMedia}
            startTooOldNotice={startTooOldNotice}
            onStartTooOldNoticeClose={() => { void closeStartTooOldNotice(); }}
            onReplacement={openReplacement}
            replacementBusy={replacementBusy}
            replacementError={!replacementConfirm ? replacementError : null}
          />
        </ScrollView>
      )}
      {replacementConfirm ? <View testID="home-replace-dialog" style={settingsPopupStyles.backdrop}>
        <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
          <Text style={settingsPopupStyles.title}>積み上げ時間は0からになります</Text>
          <View style={settingsPopupStyles.content}>
            <ErrorText message={replacementError} testID="home-replace-error" />
            <PrimaryButton title={replacementError ? '再試行' : '変更する'} testID="home-replace-confirm"
              disabled={replacementBusy} onPress={confirmReplacement} />
            <PrimaryButton title="キャンセル" variant="secondary" testID="home-replace-cancel"
              disabled={replacementBusy} onPress={() => { setReplacementConfirm(null); setReplacementError(null); }} />
          </View>
        </View>
      </View> : null}
      {state.status === 'ok' && weeklySummary.status === 'show' ? (
        <WeeklySummaryPopup summary={weeklySummary.summary} onClose={() => { void closeWeeklySummary(); }} />
      ) : null}
    </View>
  );
}

type HomeContentProps = {
  summary: HomeSummary;
  goalName: GoalDisplayName;
  notice: HomeNotice;
  noticeBusy: boolean;
  noticeError: string | null;
  onNoticeClose: () => void;
  onNoticeRelink: () => void;
  showMediaRelinkNotice: boolean;
  onMediaRelink: () => void;
  startTooOldNotice: StartTooOldNotice | null;
  onStartTooOldNoticeClose: () => void;
  onReplacement: () => void;
  replacementBusy: boolean;
  replacementError: string | null;
};

function HomeContent({
  summary,
  goalName,
  notice,
  noticeBusy,
  noticeError,
  onNoticeClose,
  onNoticeRelink,
  showMediaRelinkNotice,
  onMediaRelink,
  startTooOldNotice,
  onStartTooOldNoticeClose,
  onReplacement,
  replacementBusy,
  replacementError,
}: HomeContentProps) {
  const examCountdownLabel = goalName.type === 'exam' ? '受験' : goalName.name;

  return (
    <>
      <View style={styles.countdownArea}>
        {summary.exam.status === 'before_exam'
          ? (
            // 「○○」と「まであと○日」を別の Text(flex item)にし、1行に収まるときは
            // 横並び、収まらないときだけ後者をまとめて2行目へ送る(requirements 11, 9-0g)。
            // 名前側は flexShrink:1 で自身の中で折り返し、「まであと○日」側は
            // flexShrink:0 で縮めず、途中で改行させない(View の flexWrap による
            // ブロック単位の折り返しに任せる)。
            <View testID="home-days-until-exam-text" style={styles.countdownWrap}>
              <Text style={[styles.countdownTextEmphasis, styles.countdownNameText]}>
                {examCountdownLabel}
              </Text>
              <Text style={[styles.countdownText, styles.countdownSuffixText]}>
                まであと
                <Text style={styles.countdownTextEmphasis}>{summary.exam.daysUntilExam}</Text>
                日
              </Text>
            </View>
          )
          : (
            <Text testID="home-days-until-exam-text" style={styles.countdownText}>
              お疲れさまでした
            </Text>
          )}
      </View>

      {notice ? (
        <View testID="home-notice-banner" style={styles.notice}>
          <Text testID="home-notice-date" style={styles.noticeText}>{notice.date}</Text>
          <Text testID="home-notice-text" style={styles.noticeText}>
            {notice.message}
          </Text>
          <View style={styles.noticeActions}>
            <View style={styles.noticeAction}>
              <PrimaryButton title="閉じる" variant="secondary" testID="home-notice-close"
                disabled={noticeBusy} onPress={onNoticeClose} />
            </View>
            {notice.kind === 'relink_required' ? (
              <View style={styles.noticeAction}>
                <PrimaryButton title="Xと再連携" testID="home-notice-relink"
                  disabled={noticeBusy} onPress={onNoticeRelink} />
              </View>
            ) : null}
          </View>
          <ErrorText message={noticeError} testID="home-notice-error" />
          {noticeError ? (
            <View style={styles.retryButtonArea}>
              <PrimaryButton title="再試行" testID="home-notice-retry"
                disabled={noticeBusy} onPress={onNoticeClose} />
            </View>
          ) : null}
        </View>
      ) : null}

      {showMediaRelinkNotice ? (
        <View testID="home-media-relink-notice" style={styles.notice}>
          <Text testID="home-media-relink-notice-text" style={styles.noticeText}>
            Xへの投稿に画像を付けるため、Xの連携をやり直してください
          </Text>
          <View style={styles.noticeActions}>
            <View style={styles.noticeAction}>
              <PrimaryButton title="連携し直す" testID="home-media-relink-button" onPress={onMediaRelink} />
            </View>
          </View>
        </View>
      ) : null}

      {startTooOldNotice ? (
        <View testID="home-start-too-old-notice" style={styles.startTooOldNotice}>
          <Text testID="home-start-too-old-notice-text" style={styles.startTooOldNoticeText}>
            24時間以上前に始めた計測は記録できませんでした
          </Text>
          <Pressable
            accessibilityRole="button"
            testID="home-start-too-old-notice-close-button"
            onPress={onStartTooOldNoticeClose}
          >
            <Text style={styles.startTooOldNoticeCloseText}>閉じる</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.centerArea}>
        <Text testID="home-percent-text" style={styles.percent}>
          {`${summary.achievementPercent.toFixed(1)}%`}
        </Text>
        <View style={styles.progressWrapper}>
          <ProgressBar testID="home-progress-bar" ratio={summary.sliderRatio} />
        </View>
        <Text testID="home-accumulated-text" style={styles.accumulated}>
          {formatHoursMinutesDisplay(summary.accumulatedMinutes)}
        </Text>
        <Text testID="home-remaining-minutes-text" style={styles.remaining}>
          {summary.targetReached
            ? '達成済み'
            : `残り必要時間 ${formatHoursMinutesDisplay(summary.remainingMinutes)}`}
        </Text>
      </View>

      <View style={styles.cardStack}>
        <Card style={styles.cardFull}>
          <Text style={styles.cardLabel}>最低勉強時間の達成日数</Text>
          <Text testID="home-met-min-days-text" style={styles.cardValue}>
            {`${summary.metMinDays}日 / 経過${summary.elapsedDays}日`}
          </Text>
        </Card>
        <Card style={styles.cardFull}>
          <Text style={styles.cardLabel}>努力目標勉強時間の達成日数</Text>
          <Text testID="home-met-goal-days-text" style={styles.cardValue}>
            {`${summary.metGoalDays}日 / 経過${summary.elapsedDays}日`}
          </Text>
        </Card>
      </View>
      {summary.exam.status === 'exam_date_reached' ? (
        <View style={styles.nextGoalArea}>
          <ErrorText message={replacementError} testID="home-next-goal-error" />
          <PrimaryButton
            title="次の目標を設定"
            testID="home-next-goal-button"
            disabled={replacementBusy}
            onPress={onReplacement}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    justifyContent: 'space-between',
  },
  contentScroll: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  noticeActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  noticeAction: {
    flexGrow: 1,
    flexBasis: 120,
  },
  countdownArea: {
    // requirements 4-6「文字の大きさ」(2026-12-15 決定): このまとまりの上に20の空白を足す。
    marginTop: spacing.sm + 20,
  },
  // 「○○」と「まであと○日」を横並びで折り返す(requirements 11, 9-0g)。
  countdownWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
  },
  countdownText: {
    fontSize: typography.heading.fontSize,
    fontWeight: 'bold',
    color: colors.text,
  },
  // 資格名・「受験」と日数の数字だけ今の150%にする(requirements 4-6「文字の大きさ」2026-12-15 決定)。
  // 入れ子の Text に実機で親の countdownText の fontWeight が引き継がれなかった(P-223)ため、
  // fontWeight・color も親と同じ値を直接指定する。
  countdownTextEmphasis: {
    fontSize: typography.heading.fontSize * 1.5,
    fontWeight: 'bold',
    color: colors.text,
  },
  // 名前側は幅が足りないときに自身の中で折り返す(requirements 11, 9-0g)。
  countdownNameText: {
    flexShrink: 1,
  },
  // 「まであと○日」側は縮めず、途中で改行しない。収まらなければ View の flexWrap で
  // ブロックごと2行目へ送る(requirements 11, 9-0g)。
  countdownSuffixText: {
    flexShrink: 0,
  },
  centerArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusText: {
    fontSize: typography.body.fontSize,
    color: colors.textSecondary,
  },
  retryButtonArea: {
    marginTop: spacing.md,
    minWidth: 160,
  },
  notice: {
    marginTop: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  noticeText: {
    fontSize: typography.caption.fontSize,
    color: colors.text,
  },
  // 10-1e: 自動停止のお知らせ(src/app/(tabs)/timer.tsx)と同じ形(行・閉じるリンク)。
  // 上の X 通知のお知らせ(notice・noticeText)とは別のキーにして、見た目を変えずに独立させる
  startTooOldNotice: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  startTooOldNoticeText: {
    flex: 1,
    marginRight: spacing.md,
    fontSize: typography.caption.fontSize,
    color: colors.text,
  },
  startTooOldNoticeCloseText: {
    fontSize: typography.caption.fontSize,
    fontWeight: 'bold',
    color: colors.primary,
  },
  percent: {
    fontSize: 48,
    fontWeight: '700',
    color: colors.text,
  },
  progressWrapper: {
    alignSelf: 'stretch',
    marginTop: spacing.md,
  },
  accumulated: {
    marginTop: spacing.sm,
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
    color: colors.textSecondary,
  },
  remaining: {
    marginTop: spacing.xs,
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
    color: colors.textSecondary,
  },
  cardStack: {
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  nextGoalArea: {
    marginBottom: spacing.lg,
  },
  cardFull: {
    alignSelf: 'stretch',
  },
  cardLabel: {
    fontSize: typography.label.fontSize,
    color: colors.textSecondary,
  },
  cardValue: {
    marginTop: spacing.xs,
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
    color: colors.text,
  },
});
