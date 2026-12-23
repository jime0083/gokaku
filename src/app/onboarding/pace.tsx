import {
  calculatePace,
  diffDays,
  formatWithThousandsSeparator,
  splitHoursMinutes,
  toJstDateKey,
  type DateKey,
  type PaceTotal,
  type RestSchedule,
} from '@shared/index';
import { useRouter } from 'expo-router';
import type * as ExpoApple from 'expo-apple-authentication';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { getCurrentUid } from '@/config/firebase';
import { AppleSignInAccountExistsError, AppleSignInCancelledError } from '@/features/account/appleSignIn';
import { GoogleSignInAccountExistsError, GoogleSignInCancelledError } from '@/features/account/googleSignIn';
import { useRegistrationPaywallHold } from '@/features/billing/SubscriptionBoundary';
import { submitGoalReplacement, ReplacementMeasuringError, REPLACEMENT_COMMUNICATION_ERROR } from '@/features/goals/goalReplacementFlow';
import {
  confirmAccountLinkAndRegister,
  keepExistingGoal,
  registerGoal,
  replaceGoalOnConflict,
  REGISTER_COMMUNICATION_ERROR,
  REGISTER_OTHER_ERROR,
  type PendingAccountLink,
  type SignInMethod,
} from '@/features/goals/registerGoalFlow';
import { ActiveGoalAlreadyExistsError } from '@/features/goals/saveGoal';
import type { GoalReplacementDraft } from '@/features/onboarding/replacementStorage';

import { Card } from '@/components/Card';
import { ErrorText } from '@/components/ErrorText';
import { GoogleSignInButton } from '@/components/GoogleSignInButton';
import { PrimaryButton } from '@/components/PrimaryButton';
import { StepScreen } from '@/components/StepScreen';
import { useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import { resolveOnboardingBackRoute } from '@/features/onboarding/navigation';
import {
  validateDailyMinutes,
  validateExamDate,
  validateGoalNotLessThanMin,
  validateTargetHours,
} from '@/features/onboarding/validation';
import { settingsPopupStyles } from '@/features/settings/SettingsPopup';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

/** requirements 4-5(2026-11-23 決定)の文言そのまま */
const CONFLICT_TITLE = 'この Apple アカウントは登録済みです';
const CONFLICT_MESSAGE =
  '今回入力した目標に入れ替えますか？入れ替えると、今の目標の積み上げ時間は引き継がれません(これまでの記録は履歴に残ります)。';

/** requirements 4-1「ログインの方法」(2026-12-07。problem P-203)の文言そのまま */
const LOGIN_PICKER_TITLE = 'ログインして登録する';

/**
 * requirements 4-1「同じ人が Google と Apple の両方でログインした場合」(2026-12-07。problem P-203。
 * 3-11d)の文言そのまま。Google を試して Apple が登録済みだった場合(通常ケース)
 */
const LINK_CONFIRM_TITLE_APPLE_REGISTERED = 'このメールアドレスは Apple のログインで登録されています';
const LINK_CONFIRM_MESSAGE_APPLE_REGISTERED =
  '本人確認のため Apple でサインインしてください。サインインすると、今後は Google でもログインできるようになります';
/**
 * Apple を試して Google が登録済みだった場合(信頼できる Apple が上書きするため本番ではまず起きない
 * 見込み。念のため。requirements 4-1 の「Google と Apple を入れ替える」をそのまま適用した文言)
 */
const LINK_CONFIRM_TITLE_GOOGLE_REGISTERED = 'このメールアドレスは Google のログインで登録されています';
const LINK_CONFIRM_MESSAGE_GOOGLE_REGISTERED =
  '本人確認のため Google でサインインしてください。サインインすると、今後は Apple でもログインできるようになります';

/** 分 → 「○時間○分」(時間は3桁区切り。requirements 4-4, problem P-017) */
function formatHoursMinutesDisplay(totalMinutes: number): string {
  const { hours, minutes } = splitHoursMinutes(totalMinutes);
  return `${formatWithThousandsSeparator(hours)}時間${minutes}分`;
}

/**
 * 試験日の大きな表示(target.tsx と同じ形式。requirements 4-1)。
 * 「あと○日」は暦の日数(today からの diffDays)であり、休みの曜日を除いたペースの D とは別
 * (9-3f。requirements 629「ホームは今のまま(あと○日は暦の日数)」と同じ考え方をこの画面にも適用する)
 */
function formatExamDateDisplay(examDate: DateKey, calendarDaysUntil: number): string {
  const [year, month, day] = examDate.split('-').map(Number);
  return `試験日: ${year}年${month}月${day}日(あと${calendarDaysUntil}日)`;
}

/**
 * 「勉強する日: ○日(休みの曜日 ○日を除く)」(requirements 4-4, problem P-240)。
 * 前の○日は D(休みを除いた日数)、後の○日は 暦の日数(あと○日) − D。
 * 呼び出し側(休みの曜日を選んでいるときだけ)で表示するかどうかを判断する
 */
function formatStudyDaysDisplay(studyDays: number, restDaysCount: number): string {
  return `勉強する日: ${studyDays}日(休みの曜日 ${restDaysCount}日を除く)`;
}

/** 「1日○時間○分 × ○日 = ○時間○分(目標の○%)」(requirements 4-4, mokuhyo.txt 3) */
function formatPaceLine(dailyMinutes: number, days: number, total: PaceTotal): string {
  return (
    `1日${formatHoursMinutesDisplay(dailyMinutes)} × ${days}日 = ` +
    `${formatHoursMinutesDisplay(total.totalMinutes)}(目標の${total.percent.toFixed(1)}%)`
  );
}

/**
 * オンボーディング 8歩目(受験・資格ルート共通): ペース確認画面(requirements 4-4, mokuhyo.txt 3)。
 * 「OK、登録する」は、ログイン中の目標の入れ替え(replacement がある場合。3-5)と、
 * 新規の登録(requirements 4-1・4-5。3-5c-2)の両方をこの画面が担う。
 * 「修正する」は StepScreen の「戻る」と同じ、1つ前の画面(休みの曜日。9-3f で rest-days を追加)に戻る。
 * 計算は shared/pace.ts の calculatePace を使い、ここでは重複実装しない。9-3f: draft.restWeekdays から
 * 組み立てた restSchedule を渡し、D=0(no_study_days)のときは専用の案内文を出す(登録は今までどおりできる)
 */
export default function PaceScreen() {
  const router = useRouter();
  const { draft, replacement } = useOnboardingDraft();
  const [registering, setRegistering] = useState(false);
  const [registrationError, setRegistrationError] = useState<string | null>(null);
  const registrationLock = useRef(false);
  // 登録済みの目標があったときの確認(requirements 4-5。3-5c-3)。conflict がある間は確認を重ねて表示する
  const [conflict, setConflict] = useState<GoalReplacementDraft | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const conflictLock = useRef(false);
  // 新規の登録(「OK、登録する」)を押してからこの画面を離れるまでは、契約が切れた登録済みの人でも
  // 課金画面へ移さず、失敗の表示・登録済みの確認をこの画面で出す(requirements 4-5・problem P-189)。
  // 印はこの画面が外れたら外す(ペース確認を離れた時点で Boundary 側でも外れる)
  const holdPaywall = useRegistrationPaywallHold();
  const releasePaywallHold = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    releasePaywallHold.current?.();
    releasePaywallHold.current = null;
  }, []);
  // ログインの方法の選択(requirements 4-1「ログインの方法」。2026-12-07。problem P-203)。
  // 未ログインで「OK、登録する」を押すと、同じ画面の上に「ログインして登録する」を重ねて表示する
  // (Modal は使わない)。すでにログイン中(保存の失敗の後のやり直し等)なら表示しない
  const [loginPickerOpen, setLoginPickerOpen] = useState(false);
  // 選んだ方法を覚えておく(保存の失敗の後のやり直しでログインを飛ばすときに使う。
  // 飛ばす場合は値を参照しないため、既定値はどちらでもよい)
  const signInMethodRef = useRef<SignInMethod>('apple');
  // 同じ人が Google と Apple の両方でログインした場合の、つなぐ前の確認待ち
  // (requirements 4-1「同じ人が Google と Apple の両方でログインした場合」。2026-12-07。problem P-203。3-11d)
  const [linkPending, setLinkPending] = useState<PendingAccountLink | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const linkLock = useRef(false);
  const register = async () => {
    if (registrationLock.current) return;
    registrationLock.current = true; setRegistering(true); setRegistrationError(null);
    if (!replacement) {
      releasePaywallHold.current?.();
      releasePaywallHold.current = holdPaywall();
    }
    try {
      if (replacement) {
        await submitGoalReplacement(replacement, Date.now());
        router.replace('/(tabs)/home');
      } else {
        await registerGoal(draft, Date.now(), signInMethodRef.current);
        router.replace('/paywall');
      }
    } catch (error) {
      if (!replacement && error instanceof ActiveGoalAlreadyExistsError) {
        const uid = getCurrentUid();
        if (uid && error.existingGoalId) {
          setConflict({ uid, expectedGoalId: error.existingGoalId, draft });
        } else {
          // activeGoalId が読めなかった(データ不整合。実際には起きない想定)
          setRegistrationError(REGISTER_OTHER_ERROR);
        }
      } else if (replacement) {
        setRegistrationError(error instanceof ReplacementMeasuringError ? error.message : REPLACEMENT_COMMUNICATION_ERROR);
      } else if (!replacement && error instanceof GoogleSignInAccountExistsError) {
        // Google を試して Apple が登録済みだった(requirements 4-1「同じ人が Google と Apple の
        // 両方でログインした場合」。3-11d)。Apple の本人確認を求める案内を重ねて表示する
        setLinkPending({ attemptedMethod: 'google', confirmMethod: 'apple', email: error.email, credential: error.credential });
      } else if (!replacement && error instanceof AppleSignInAccountExistsError) {
        // Apple を試して Google が登録済みだった(念のための逆向き。requirements 4-1 の
        // 「Google と Apple を入れ替える」)。Google の本人確認を求める案内を重ねて表示する
        setLinkPending({ attemptedMethod: 'apple', confirmMethod: 'google', email: error.email, credential: error.credential });
      } else if (!(error instanceof AppleSignInCancelledError) && !(error instanceof GoogleSignInCancelledError)) {
        // AppleSignInFailedError・AppleSignInNetworkError・GoogleSignInFailedError・
        // GoogleSignInNetworkError・RegisterGoalError は message が requirements 4-1・4-5 の
        // 文言そのもの(cause は画面に出さない)
        setRegistrationError(error instanceof Error ? error.message : REGISTER_COMMUNICATION_ERROR);
      }
    } finally { registrationLock.current = false; setRegistering(false); }
  };
  // 本人確認の方法(linkPending.confirmMethod)で選ばせたあとに呼ぶ(requirements 4-1。3-11d)。
  // キャンセル・失敗・通信できないは通常のログインと同じ扱い(無表示・error.message をそのまま表示)
  const confirmLink = async () => {
    if (!linkPending || linkLock.current) return;
    linkLock.current = true; setLinkBusy(true); setLinkError(null);
    try {
      await confirmAccountLinkAndRegister(linkPending, draft, Date.now());
      router.replace('/paywall');
    } catch (error) {
      if (!(error instanceof AppleSignInCancelledError) && !(error instanceof GoogleSignInCancelledError)) {
        setLinkError(error instanceof Error ? error.message : REGISTER_COMMUNICATION_ERROR);
      }
    } finally { linkLock.current = false; setLinkBusy(false); }
  };
  // 「やめる」(requirements 4-1): 何もせず元の画面に戻る
  const cancelLink = () => { setLinkPending(null); setLinkError(null); };
  // 「OK、登録する」を押したとき。目標の入れ替え(ログイン済みが前提)・すでにログイン中
  // (保存の失敗の後のやり直し)はログインの方法を選ばせずそのまま登録に進む。それ以外は
  // 「ログインして登録する」を重ねて表示し、選んだ方法で register() を呼ぶ
  const onPressRegister = () => {
    if (registrationLock.current) return;
    if (replacement || getCurrentUid()) {
      void register();
      return;
    }
    setLoginPickerOpen(true);
  };
  const chooseLoginMethod = (method: SignInMethod) => {
    signInMethodRef.current = method;
    setLoginPickerOpen(false);
    void register();
  };
  const cancelLoginPicker = () => setLoginPickerOpen(false);
  // 「入れ替える」(requirements 4-5)。conflict(record)は replaceGoalOnConflict(submitGoalReplacement)が
  // 書き換える(committedGoalId 等)ため、失敗しても同じ参照を保持して再試行する
  const confirmReplace = async () => {
    if (!conflict || conflictLock.current) return;
    conflictLock.current = true; setConflictBusy(true); setConflictError(null);
    try {
      await replaceGoalOnConflict(conflict, Date.now());
      router.replace('/paywall');
    } catch (error) {
      setConflictError(error instanceof Error ? error.message : REGISTER_COMMUNICATION_ERROR);
    } finally { conflictLock.current = false; setConflictBusy(false); }
  };
  // 「今の目標のまま続ける」(requirements 4-5)
  const keepCurrent = async () => {
    if (!conflict || conflictLock.current) return;
    conflictLock.current = true; setConflictBusy(true); setConflictError(null);
    try {
      await keepExistingGoal();
      router.replace('/paywall');
    } catch (error) {
      setConflictError(error instanceof Error ? error.message : REGISTER_OTHER_ERROR);
    } finally { conflictLock.current = false; setConflictBusy(false); }
  };
  const [now] = useState(() => Date.now());

  const dailyTimeValid =
    validateDailyMinutes(draft.minDailyMinutes, '1日の最低勉強時間') === null &&
    validateDailyMinutes(draft.goalDailyMinutes, '1日の努力目標勉強時間') === null &&
    validateGoalNotLessThanMin(draft.minDailyMinutes, draft.goalDailyMinutes) === null;

  const targetValid =
    validateTargetHours(draft.targetHoursText) === null &&
    validateExamDate(draft.examDate, now) === null;

  // 休みの曜日(draft.restWeekdays)を選んでいる場合、登録する開始日(今日)から効く restSchedule を
  // 組み立てて calculatePace に渡す(9-3f)。buildGoalDocument.ts と同じ「選んでいなければ undefined」
  const restSchedule: RestSchedule | undefined =
    draft.restWeekdays.length > 0 ? [{ from: toJstDateKey(now), weekdays: draft.restWeekdays }] : undefined;

  const pace =
    dailyTimeValid && targetValid
      ? calculatePace(
          {
            targetHours: Number(draft.targetHoursText),
            examDate: draft.examDate as DateKey,
            minDailyMinutes: draft.minDailyMinutes as number,
            goalDailyMinutes: draft.goalDailyMinutes as number,
            restSchedule,
          },
          now,
        )
      : null;

  const goBack = () => { if (!registrationLock.current && !replacement?.committedGoalId) router.replace(resolveOnboardingBackRoute('/onboarding/pace', draft)); };

  // この画面に不完全な入力(前の画面を飛ばした場合)や、画面を開いている間に日付が変わって
  // 試験日が今日以前になった場合(calculatePace の exam_date_not_future)は、入力画面へ戻す
  useEffect(() => {
    if (replacement?.committedGoalId) return;
    if (!dailyTimeValid) {
      router.replace('/onboarding/daily-time');
      return;
    }
    if (!targetValid || pace?.status === 'exam_date_not_future') {
      router.replace('/onboarding/target');
    }
  }, [dailyTimeValid, targetValid, pace, router, replacement]);

  if (replacement?.committedGoalId) {
    return <StepScreen title="目標の変更を反映" onBack={goBack} showNext={false}>
      <ErrorText message={registrationError} testID="pace-replacement-error" />
      <PrimaryButton title={registering ? '反映中...' : '反映を続ける'} onPress={register} disabled={registering} testID="pace-replacement-retry" />
    </StepScreen>;
  }

  // pace.status === 'exam_date_not_future' は上の useEffect で target へ戻すため、ここでは
  // 'ok'・'no_study_days' のどちらかだけを描画する(9-3f: 休みの曜日をすべて選んだ場合は
  // 'no_study_days' になり、ペースの計算は出さずに案内文を出す。登録は今までどおりできる)
  if (pace === null || pace.status === 'exam_date_not_future' || draft.examDate === null) {
    return <View style={styles.root} />;
  }

  // expo-apple-authentication は未搭載ビルドでの起動時クラッシュを避けるため、呼び出す関数・
  // レンダリングの中でだけ require する(appleSignIn.ts と同じ理由)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const AppleAuthentication = require('expo-apple-authentication') as typeof ExpoApple;

  // 「あと○日」(暦の日数)と D(休みを除いた日数)から、休みの曜日で除いた日数を出す
  // (requirements 4-4, problem P-240)。no_study_days のときの D は 0
  const calendarDaysUntil = diffDays(pace.today, draft.examDate);
  const studyDays = pace.status === 'ok' ? pace.days : 0;
  const restDaysCount = calendarDaysUntil - studyDays;

  return (
    <View style={styles.screenWrapper}>
      <StepScreen title="ペース確認" onBack={goBack} showNext={false} backTestID="pace-back-button">
        <Text testID="pace-exam-date-text" style={styles.examDate}>
          {formatExamDateDisplay(draft.examDate, calendarDaysUntil)}
        </Text>

        {draft.restWeekdays.length > 0 ? (
          <Text testID="pace-study-days-text" style={styles.targetHours}>
            {formatStudyDaysDisplay(studyDays, restDaysCount)}
          </Text>
        ) : null}

        <Text testID="pace-target-hours-text" style={styles.targetHours}>
          目標勉強時間: {formatWithThousandsSeparator(Number(draft.targetHoursText))}時間
        </Text>

        {pace.status === 'ok' ? (
          <>
            <Card style={styles.card}>
              <Text style={styles.label}>最低勉強時間ペース</Text>
              <Text testID="pace-min-line-text" style={styles.line}>
                {formatPaceLine(draft.minDailyMinutes as number, pace.days, pace.minPace)}
              </Text>
            </Card>

            <Card style={styles.card}>
              <Text style={styles.label}>努力目標勉強時間ペース</Text>
              <Text testID="pace-goal-line-text" style={styles.line}>
                {formatPaceLine(draft.goalDailyMinutes as number, pace.days, pace.goalPace)}
              </Text>
            </Card>

            {pace.warning ? (
              <ErrorText
                testID="pace-warning-text"
                message={`目標達成には1日${formatHoursMinutesDisplay(pace.requiredDailyMinutes as number)}必要です`}
              />
            ) : null}
          </>
        ) : (
          <ErrorText
            testID="pace-no-study-days-text"
            message="勉強する曜日がありません。判定・X への投稿は行われません。"
          />
        )}

        <Text testID="pace-question-text" style={styles.question}>
          このペースで大丈夫ですか？
        </Text>

        <View style={styles.buttonArea}>
          <PrimaryButton
            title="修正する"
            onPress={goBack}
            variant="secondary"
            disabled={registering}
            testID="pace-fix-button"
          />
          <View style={styles.spacer} />
          <PrimaryButton
            title={registering ? '登録中...' : 'OK、登録する'}
            disabled={registering}
            onPress={onPressRegister}
            testID="pace-register-button"
          />
          <ErrorText message={registrationError} testID="pace-replacement-error" />
          {registrationError ? <PrimaryButton title="再試行" onPress={register} disabled={registering} testID="pace-replacement-retry" /> : null}
        </View>
      </StepScreen>
      {conflict ? (
        <View testID="pace-conflict-dialog" style={settingsPopupStyles.backdrop}>
          <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
            <Text style={settingsPopupStyles.title}>{CONFLICT_TITLE}</Text>
            <View style={settingsPopupStyles.content}>
              <Text testID="pace-conflict-message" style={styles.conflictMessage}>{CONFLICT_MESSAGE}</Text>
              <ErrorText message={conflictError} testID="pace-conflict-error" />
              <PrimaryButton
                title="入れ替える"
                testID="pace-conflict-replace"
                disabled={conflictBusy}
                onPress={confirmReplace}
              />
              <PrimaryButton
                title="今の目標のまま続ける"
                variant="secondary"
                testID="pace-conflict-keep"
                disabled={conflictBusy}
                onPress={keepCurrent}
              />
            </View>
          </View>
        </View>
      ) : null}
      {loginPickerOpen ? (
        <View testID="pace-login-picker" style={settingsPopupStyles.backdrop}>
          <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
            <Text style={settingsPopupStyles.title}>{LOGIN_PICKER_TITLE}</Text>
            <View style={settingsPopupStyles.content}>
              <GoogleSignInButton
                testID="pace-login-google-button"
                style={styles.googleButton}
                onPress={() => chooseLoginMethod('google')}
              />
              <AppleAuthentication.AppleAuthenticationButton
                testID="pace-login-apple-button"
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={radius.sm}
                style={styles.appleButton}
                onPress={() => chooseLoginMethod('apple')}
              />
              <PrimaryButton
                title="やめる"
                variant="secondary"
                testID="pace-login-cancel-button"
                onPress={cancelLoginPicker}
              />
            </View>
          </View>
        </View>
      ) : null}
      {linkPending ? (
        <View testID="pace-link-confirm-dialog" style={settingsPopupStyles.backdrop}>
          <View style={settingsPopupStyles.popup} accessibilityViewIsModal>
            <Text style={settingsPopupStyles.title}>
              {linkPending.confirmMethod === 'apple'
                ? LINK_CONFIRM_TITLE_APPLE_REGISTERED
                : LINK_CONFIRM_TITLE_GOOGLE_REGISTERED}
            </Text>
            <View style={settingsPopupStyles.content}>
              <Text testID="pace-link-confirm-message" style={styles.conflictMessage}>
                {linkPending.confirmMethod === 'apple'
                  ? LINK_CONFIRM_MESSAGE_APPLE_REGISTERED
                  : LINK_CONFIRM_MESSAGE_GOOGLE_REGISTERED}
              </Text>
              <ErrorText message={linkError} testID="pace-link-confirm-error" />
              {linkPending.confirmMethod === 'apple' ? (
                <AppleAuthentication.AppleAuthenticationButton
                  testID="pace-link-confirm-apple-button"
                  buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                  buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                  cornerRadius={radius.sm}
                  style={styles.appleButton}
                  onPress={confirmLink}
                />
              ) : (
                <GoogleSignInButton
                  testID="pace-link-confirm-google-button"
                  style={styles.googleButton}
                  disabled={linkBusy}
                  onPress={confirmLink}
                />
              )}
              <PrimaryButton
                title="やめる"
                variant="secondary"
                testID="pace-link-confirm-cancel"
                disabled={linkBusy}
                onPress={cancelLink}
              />
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
  },
  screenWrapper: {
    flex: 1,
  },
  conflictMessage: {
    fontSize: typography.body.fontSize,
    color: colors.text,
  },
  examDate: {
    marginTop: spacing.lg,
    fontSize: typography.heading.fontSize,
    fontWeight: 'bold',
    color: colors.primary,
  },
  targetHours: {
    marginTop: spacing.sm,
    fontSize: typography.body.fontSize,
    color: colors.text,
  },
  card: {
    marginTop: spacing.md,
  },
  label: {
    fontSize: typography.label.fontSize,
    color: colors.textSecondary,
  },
  line: {
    marginTop: spacing.xs,
    fontSize: typography.body.fontSize,
    fontWeight: 'bold',
    color: colors.text,
  },
  question: {
    marginTop: spacing.lg,
    fontSize: typography.body.fontSize,
    color: colors.text,
  },
  buttonArea: {
    marginTop: spacing.md,
  },
  spacer: {
    height: spacing.sm,
  },
  googleButton: {
    width: '100%',
  },
  // Google・Apple のボタンは幅・高さ・角の丸みをそろえる(2026-12-07 ユーザー指示)。
  // 高さは GoogleSignInButton の既定(48)に合わせる。角の丸みは radius.sm(cornerRadius で指定)
  appleButton: {
    width: '100%',
    height: 48,
  },
});
