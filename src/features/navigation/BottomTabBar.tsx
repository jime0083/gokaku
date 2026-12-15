import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { BottomTabBarProps } from 'expo-router/tabs';

import { colors } from '@/theme/colors';

import {
  CIRCLE_SIZE,
  CIRCLE_TOP,
  INACTIVE_ICON_SIZE,
  SELECTED_ICON_SIZE,
  TAB_BAR_CONTENT_HEIGHT,
  TAB_SWITCH_DURATION_MS,
  TOP_EDGE_STROKE_WIDTH,
  buildTabBarPath,
  buildTabBarTopEdgePath,
  centerXForIndex,
} from './tabBarGeometry';

/**
 * 下部タブの自作のバー(requirements 4-6「下部タブの見た目と動き(2026-12-15 ユーザー決定)」、8-16b)。
 * バーの上端になめらかなへこみ(丸と同心の円弧+両端のフィレット。tabBarGeometry.ts)を描き、
 * 選んだタブはそのへこみに浮かぶブルーの丸(白いアイコン)で表す。選んだタブの文字は隠し、
 * ほかのタブはグレーのアイコン・文字。別のタブを押すと、へこみと丸がそのタブの位置へ滑って移る:
 * - 丸は Animated の translateX(useNativeDriver: true)
 * - へこみの Path の d は同じ Animated.Value の addListener + setNativeProps で毎フレーム書き換え(JS 側)
 * 8-16a の検証どおり、同じ Animated.Value・duration・easing で丸とへこみの動きを揃える。
 *
 * 8-16b 差し戻し(review FAIL 1回目): 塗りつぶし(colors.background=白)だけでは、同じく白基調の
 * 画面の上ではへこみの輪郭が見えなかった(SE・Pro Max のスクショでへこみの中心・外のピクセルが
 * 同じ白色)。そのため、塗りつぶしの Path とは別に「バーの上の縁(へこみを含む)」だけをなぞる線を
 * 重ね、Card の枠線と同じ colors.border で描く。塗りつぶしと全く同じ buildDipSegment を使うため
 * へこみの位置・形はずれない。あわせてバーの上にごく薄い影(shadow*)を付ける。
 *
 * 8-16b 差し戻し(review FAIL 2回目): 三次ベジェ2本で深さを指定する作りは、丸と同心の円弧に
 * ならず、丸の真下にへこみの先が尖って見えた(参考 GIF と違う)。SVG の円弧(A コマンド)で
 * 「丸と同心・半径=丸の半径+すき間」の円弧と、両端の小さなフィレットで作り直した
 * (tabBarGeometry.ts の computeDipGeometry・buildDipSegment)
 *
 * 押したときの行き先・各タブの accessibility は今までと同じ考え方(タブの文字で押す)を保つ。
 * 選んでいないタブは文字をそのまま表示するため、Maestro・既存の画面テストの
 * `tapOn text: "タイマー.*"` / `getByText('ホーム')` は変わらず使える(選んでいる自分自身を
 * 押すことはないため、文字を隠しても壊れない)。計測中のタイマーの印(TimerTabIcon の
 * timer-tab-indicator)は、アイコンが浮かぶ丸・行のどちらに描かれても isRunning だけで出るため、
 * 選んでいても選んでいなくても出る
 */
export function BottomTabBar({ state, descriptors, navigation, insets }: BottomTabBarProps) {
  const routeCount = state.routes.length;
  const [barWidth, setBarWidth] = useState(0);
  const tabWidth = barWidth > 0 ? barWidth / routeCount : 0;
  const barHeight = TAB_BAR_CONTENT_HEIGHT + insets.bottom;

  const [indexAnim] = useState(() => new Animated.Value(state.index));
  const pathRef = useRef<Path>(null);
  const topEdgePathRef = useRef<Path>(null);
  const geometryRef = useRef({ barWidth, tabWidth, barHeight });

  const [initialPathD] = useState(() =>
    buildTabBarPath(barWidth, barHeight, centerXForIndex(state.index, tabWidth)),
  );
  const [initialTopEdgeD] = useState(() =>
    buildTabBarTopEdgePath(barWidth, centerXForIndex(state.index, tabWidth)),
  );

  // 毎フレームの addListener から読む最新の幾何情報。コミット後(レンダー中ではない)に同期する
  useEffect(() => {
    geometryRef.current = { barWidth, tabWidth, barHeight };
  }, [barWidth, tabWidth, barHeight]);

  // へこみの Path(塗りつぶし・上の縁の線の両方)の d は再描画(setState)に頼らず、Animated.Value の
  // addListener から setNativeProps で毎フレーム直接書き換える(8-16a で確かめた方式)。
  // 同じ centerX から2つの d を作るため、へこみの位置は常に一致する
  useEffect(() => {
    const listenerId = indexAnim.addListener(({ value }) => {
      const current = geometryRef.current;
      const centerX = centerXForIndex(value, current.tabWidth);
      pathRef.current?.setNativeProps({ d: buildTabBarPath(current.barWidth, current.barHeight, centerX) });
      topEdgePathRef.current?.setNativeProps({ d: buildTabBarTopEdgePath(current.barWidth, centerX) });
    });
    return () => {
      indexAnim.removeListener(listenerId);
    };
  }, [indexAnim]);

  useEffect(() => {
    Animated.timing(indexAnim, {
      toValue: state.index,
      duration: TAB_SWITCH_DURATION_MS,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [state.index, indexAnim]);

  // バー幅が初めて測れたとき・回転等で変わったときは、アニメーションを待たずへこみを今の位置に合わせる
  useEffect(() => {
    if (barWidth <= 0) {
      return;
    }
    const centerX = centerXForIndex(state.index, tabWidth);
    pathRef.current?.setNativeProps({ d: buildTabBarPath(barWidth, barHeight, centerX) });
    topEdgePathRef.current?.setNativeProps({ d: buildTabBarTopEdgePath(barWidth, centerX) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barWidth, barHeight, tabWidth]);

  function handleLayout(event: LayoutChangeEvent) {
    const { width } = event.nativeEvent.layout;
    if (width > 0 && width !== barWidth) {
      setBarWidth(width);
    }
  }

  const circleTranslateX = Animated.add(
    Animated.multiply(indexAnim, tabWidth),
    tabWidth / 2 - CIRCLE_SIZE / 2,
  );

  const selectedRoute = state.routes[state.index];
  const selectedIcon = descriptors[selectedRoute.key].options.tabBarIcon;

  return (
    <View style={[styles.container, { paddingBottom: insets.bottom }]} onLayout={handleLayout}>
      <Svg width={barWidth} height={barHeight} style={styles.background} pointerEvents="none">
        <Path ref={pathRef} d={initialPathD} fill={colors.background} />
        <Path
          ref={topEdgePathRef}
          d={initialTopEdgeD}
          fill="none"
          stroke={colors.border}
          strokeWidth={TOP_EDGE_STROKE_WIDTH}
          strokeLinecap="round"
        />
      </Svg>
      <View style={styles.row}>
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const isSelected = index === state.index;
          const label = typeof options.title === 'string' ? options.title : route.name;
          const icon = options.tabBarIcon;

          function onPress() {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!isSelected && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          }

          function onLongPress() {
            navigation.emit({ type: 'tabLongPress', target: route.key });
          }

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              onLongPress={onLongPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={label}
              style={styles.tabItem}
            >
              {!isSelected ? (
                <View style={styles.tabItemContent}>
                  {icon?.({ focused: false, color: colors.textSecondary, size: INACTIVE_ICON_SIZE })}
                  <Text style={styles.tabLabel}>{label}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      <Animated.View
        pointerEvents="none"
        style={[styles.circle, { transform: [{ translateX: circleTranslateX }] }]}
      >
        {selectedIcon?.({ focused: true, color: colors.onPrimary, size: SELECTED_ICON_SIZE })}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    backgroundColor: colors.background,
  },
  background: {
    position: 'absolute',
    top: 0,
    left: 0,
    // バーの上にごく薄い影(白基調の画面でもバーの存在・へこみの輪郭が分かるように。8-16b 差し戻し)
    shadowColor: colors.text,
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  row: {
    flexDirection: 'row',
    height: TAB_BAR_CONTENT_HEIGHT,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabItemContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    marginTop: 2,
    fontSize: 11,
    color: colors.textSecondary,
  },
  circle: {
    position: 'absolute',
    top: CIRCLE_TOP,
    left: 0,
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
    borderRadius: CIRCLE_SIZE / 2,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
