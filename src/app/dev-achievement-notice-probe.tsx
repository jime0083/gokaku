import {
  buildAchievementStreakNotification,
  buildMissedStudyNotification,
} from '@shared/index';
import * as Notifications from 'expo-notifications';
import { useState } from 'react';
import { Button, ScrollView, StyleSheet, Text, View } from 'react-native';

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
 * は shared/achievementNotification.ts(9-1a)のものをそのまま使う
 */
const DEV_PREVIEW_IDENTIFIER = 'dev-achievement-notice-preview';
/** 未達成の通知の見本に使う最低勉強時間(分)。2時間0分の例(requirements 11) */
const SAMPLE_MISSED_MIN_DAILY_MINUTES = 120;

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
