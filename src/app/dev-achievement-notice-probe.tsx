import {
  addDays,
  buildAchievementStreakNotification,
  buildMissedStudyNotification,
  toJstDateKey,
  toJstHourMinute,
} from '@shared/index';
import * as Notifications from 'expo-notifications';
import { useState } from 'react';
import { Button, ScrollView, StyleSheet, Text, View } from 'react-native';

// 9-1d 確認用: ロック画面コントロールの Start/Stop(StartStudyIntent/StopStudyIntent)は
// システムの操作でしか起動できず自動化できないため、dev-lockscreen-spike.tsx と同じ理由で
// StudySyncModule を直接 import し、Swift 側の処理(StudySyncAchievementNotificationHandler)を
// debugHandleAchievementNotificationStart/Stop で直接試す
import StudySync from '../../modules/study-sync/src/StudySyncModule';

/**
 * 9-1c 技術検証専用の画面。
 * 達成・未達成の通知(requirements 11「9-1 の詳しい仕様」)の文面を、実機で日をまたいで待たずに
 * シミュレータで確かめるための画面(2026-12-16 ユーザー決定)。タブ・ナビゲーションには含めない。
 * 本番ビルドには含まれない(src/app/_layout.tsx の Stack.Protected guard={__DEV__}。
 * src/app/__tests__/release-routes.test.tsx で確認)。
 *
 * 予約・取り消しの本体(achievementNotificationScheduler・achievementNotificationSync)は使わず、
 * ここだけの識別子(DEV_PREVIEW_IDENTIFIER)で、数秒後に届く通知を直接予約する
 * (本番の予約と取り合わない)。文面(buildAchievementStreakNotification・buildMissedStudyNotification)
 * は shared/achievementNotification.ts(9-1a)のものをそのまま使う。
 *
 * 9-1d: ロック画面コントロールで計測を開始・停止したとき、Swift 側(targets/_shared/StudySyncCore.swift
 * の StudySyncAchievementNotificationHandler)が達成・未達成の通知を予約・取り消ししたことを、
 * アプリを開いて確かめるための一覧表示(「予約済み通知の一覧を表示」)も置く
 * (識別子 achievement-streak-notification・missed-study-notification-<日付> が現れるか見る)
 */
const DEV_PREVIEW_IDENTIFIER = 'dev-achievement-notice-preview';
/** 未達成の通知の見本に使う最低勉強時間(分)。2時間0分の例(requirements 11) */
const SAMPLE_MISSED_MIN_DAILY_MINUTES = 120;
/** 9-1d の見本データ・debugHandleAchievementNotificationStop に渡す仮の uid(実在のアカウントは使わない) */
const DEV_UID = 'dev-uid';

export default function DevAchievementNoticeProbeScreen() {
  const [log, setLog] = useState<string[]>([]);
  const [permissionGranted, setPermissionGranted] = useState<boolean | null>(null);

  function appendLog(message: string) {
    setLog((prev) => [`${new Date().toLocaleTimeString()} ${message}`, ...prev].slice(0, 20));
  }

  async function requestPermission() {
    const result = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: true, allowBadge: false },
    });
    setPermissionGranted(result.granted);
    appendLog(`通知の許可: ${result.granted ? '許可' : '未許可'}`);
  }

  async function previewAchievement(streakDays: number) {
    const content = buildAchievementStreakNotification(streakDays);
    await Notifications.scheduleNotificationAsync({
      identifier: DEV_PREVIEW_IDENTIFIER,
      content: { title: content.title, body: content.body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5 },
    });
    appendLog(`達成(${streakDays}日連続)の通知を5秒後に予約しました`);
  }

  async function previewMissed() {
    const content = buildMissedStudyNotification(SAMPLE_MISSED_MIN_DAILY_MINUTES);
    await Notifications.scheduleNotificationAsync({
      identifier: DEV_PREVIEW_IDENTIFIER,
      content: { title: content.title, body: content.body },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5 },
    });
    appendLog('未達成(最低勉強時間 2時間0分の例)の通知を5秒後に予約しました');
  }

  /**
   * 9-1d: App Group に「ロック画面コントロールで計測を開始したとき、連続日数が5の倍数になり
   * 達成の通知を予約する」見本の値を書く(StudySync.setAchievementNotificationState)。
   * 最低勉強時間を1分にして、約1分後に届くようにする
   */
  async function seedAchievementScenario() {
    const today = toJstDateKey(Date.now());
    const ok = StudySync.setAchievementNotificationState(DEV_UID, {
      todaySoFarMinutes: 0,
      minDailyMinutes: 1,
      streakDaysExcludingToday: 4, // +1 = 5(5の倍数)
      noticeEnabled: true,
      notificationPermissionGranted: true,
      startDate: today,
      examDate: addDays(today, 30),
      writtenForDate: today,
      todayIsRestDay: false,
    });
    appendLog(`達成の見本(最低勉強時間1分・連続4日→5日目)を App Group に書きました: ${ok}`);
  }

  /**
   * 9-1d: App Group に「届かない(最低勉強時間に届かない)」見本の値を書く。
   * 「23:00 − 最低勉強時間」の時刻が必ず今から数分後になるよう、最低勉強時間を今の時刻から逆算する
   * (いつ確かめても「時刻をすでに過ぎている」扱いにならないようにする)
   */
  async function seedMissedScenario() {
    const now = Date.now();
    const today = toJstDateKey(now);
    const { hour, minute } = toJstHourMinute(now);
    const minutesSinceMidnight = hour * 60 + minute;
    const minDailyMinutes = Math.max(10, Math.min(960, 23 * 60 - (minutesSinceMidnight + 2)));
    const ok = StudySync.setAchievementNotificationState(DEV_UID, {
      todaySoFarMinutes: 0,
      minDailyMinutes,
      streakDaysExcludingToday: 0,
      noticeEnabled: true,
      notificationPermissionGranted: true,
      startDate: today,
      examDate: addDays(today, 30),
      writtenForDate: today,
      todayIsRestDay: false,
    });
    appendLog(`未達成の見本(最低勉強時間${minDailyMinutes}分・約2分後が締切)を App Group に書きました: ${ok}`);
  }

  /**
   * 9-1d: StartStudyIntent と同じ処理(StudySyncAchievementNotificationHandler.
   * handleMeasurementStart)を直接呼ぶ。先に seedAchievementScenario で App Group に
   * 値を書いてから押すこと
   */
  async function debugStart() {
    await StudySync.debugHandleAchievementNotificationStart(Date.now());
    appendLog('debugHandleAchievementNotificationStart を呼びました');
  }

  /**
   * 9-1d: StopStudyIntent と同じ処理(handleMeasurementStop)を直接呼ぶ。
   * セッション開始を1秒前・停止を今として呼ぶ(経過0分扱い)
   */
  async function debugStop() {
    const now = Date.now();
    await StudySync.debugHandleAchievementNotificationStop(DEV_UID, now - 1000, now);
    appendLog('debugHandleAchievementNotificationStop を呼びました');
  }

  /**
   * 9-1d: 予約済みのローカル通知の一覧(識別子・届く時刻)を表示する。ロック画面コントロールで
   * 計測を開始・停止したとき、Swift 側が achievement-streak-notification・
   * missed-study-notification-<日付> を正しく予約・取り消ししたかを確かめるために使う
   */
  async function listScheduledNotifications() {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    if (scheduled.length === 0) {
      appendLog('予約済みの通知はありません');
      return;
    }
    for (const request of scheduled) {
      const trigger = request.trigger;
      const triggerDescription = trigger && 'date' in trigger
        ? new Date(trigger.date as number).toLocaleString()
        : JSON.stringify(trigger);
      appendLog(`${request.identifier}: ${triggerDescription}`);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>9-1c 達成・未達成の通知の見本</Text>
      <Text>通知の許可: {permissionGranted === null ? '未確認' : permissionGranted ? '許可' : '未許可'}</Text>
      <Button title="通知の許可を求める" onPress={() => void requestPermission()} />
      <View style={styles.spacer} />
      <Button title="5日連続達成の通知(5秒後)" onPress={() => void previewAchievement(5)} />
      <View style={styles.spacer} />
      <Button title="10日連続達成の通知(5秒後)" onPress={() => void previewAchievement(10)} />
      <View style={styles.spacer} />
      <Button title="未達成の通知(例: 2時間0分・5秒後)" onPress={() => void previewMissed()} />
      <View style={styles.spacer} />
      <Button title="予約済み通知の一覧を表示" onPress={() => void listScheduledNotifications()} />
      <View style={styles.spacer} />
      <Text style={styles.title}>9-1d ロック画面の Start/Stop を模擬</Text>
      <Button title="達成の見本をApp Groupに書く(1分後に5日目)" onPress={() => void seedAchievementScenario()} />
      <View style={styles.spacer} />
      <Button title="未達成の見本をApp Groupに書く(締切は約2分後)" onPress={() => void seedMissedScenario()} />
      <View style={styles.spacer} />
      <Button title="StartStudyIntentの処理を直接呼ぶ" onPress={() => void debugStart()} />
      <View style={styles.spacer} />
      <Button title="StopStudyIntentの処理を直接呼ぶ" onPress={() => void debugStop()} />
      <View style={styles.spacer} />
      {log.map((entry, index) => (
        <Text key={index}>{entry}</Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  title: { fontSize: 18, fontWeight: 'bold' },
  spacer: { height: 8 },
});
