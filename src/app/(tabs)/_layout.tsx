import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { StyleSheet, View, useWindowDimensions, type ColorValue } from 'react-native';

import { BottomTabBar } from '@/features/navigation/BottomTabBar';
import {
  createHorizontalSlideSceneStyleInterpolator,
  horizontalSlideTransitionSpec,
} from '@/features/navigation/tabSceneTransition';
import { StudyCheckOverlay } from '@/features/timer/StudyCheckOverlay';
import { TimerSessionProvider, useTimerSessionContext } from '@/features/timer/TimerSessionContext';
import { colors } from '@/theme/colors';

/** タイマーのタブアイコン。計測中は小さな印を付ける(requirements 4-6) */
function TimerTabIcon({ color, size }: { color: ColorValue; size: number }) {
  const { isRunning } = useTimerSessionContext();
  return (
    <View style={styles.iconWrapper}>
      <Ionicons name="stopwatch-outline" size={size} color={color} />
      {isRunning ? <View testID="timer-tab-indicator" style={styles.indicator} /> : null}
    </View>
  );
}

/**
 * 下部タブ(ホーム / タイマー / 設定。requirements 4-6。2026-12-09 に「設定」を追加。3-15)。
 * 見た目と動き(へこみに浮かぶ丸・滑る動き)は自作の BottomTabBar(8-16b)。
 * ホームは6-1で本実装するまで仮の画面(src/app/(tabs)/home.tsx)。
 * 「勉強中？」のアプリ内確認(5-2b)は、どのタブでも出すため Tabs と並べて重ねて表示する(requirements 3-2)。
 * タブを切り替えたときの画面の横滑り(8-16c)は screenOptions の sceneStyleInterpolator・
 * transitionSpec(src/features/navigation/tabSceneTransition.ts)で設定する。
 * StudyCheckOverlay・下部タブ自体は Tabs の外・別要素のため、この設定の影響を受けない
 */
export default function TabsLayout() {
  const { width } = useWindowDimensions();

  return (
    <TimerSessionProvider>
      <View style={styles.root}>
        <Tabs
          tabBar={(props) => <BottomTabBar {...props} />}
          screenOptions={{
            headerShown: false,
            sceneStyleInterpolator: createHorizontalSlideSceneStyleInterpolator(width),
            transitionSpec: horizontalSlideTransitionSpec,
          }}
        >
          <Tabs.Screen
            name="home"
            options={{
              title: 'ホーム',
              tabBarIcon: ({ color, size }) => <Ionicons name="home-outline" size={size} color={color} />,
            }}
          />
          <Tabs.Screen
            name="timer"
            options={{
              title: 'タイマー',
              tabBarIcon: ({ color, size }) => <TimerTabIcon color={color} size={size} />,
            }}
          />
          <Tabs.Screen
            name="settings"
            options={{
              title: '設定',
              tabBarIcon: ({ color, size }) => <Ionicons name="settings-outline" size={size} color={color} />,
            }}
          />
        </Tabs>
        <StudyCheckOverlay />
      </View>
    </TimerSessionProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  iconWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  indicator: {
    position: 'absolute',
    top: -2,
    right: -6,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.progress,
  },
});
