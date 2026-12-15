/**
 * 下部タブのバー(requirements 4-6「下部タブの見た目と動き(2026-12-15 ユーザー決定)」)の
 * 見た目に使う寸法と、バーの上端のへこみを描く SVG パスの計算。
 * アプリの見た目専用の幾何計算で、shared/ に置く日割り・判定・ペースなどの共有計算とは
 * 性質が異なるためこのファイルに閉じる。
 *
 * 8-16b 差し戻し(2回目。review FAIL): 三次ベジェ2本で深さを指定する作りでは、丸と同心の円弧に
 * ならず、丸の真下にへこみの先が尖って見えた(参考 GIF と違う)。参考 GIF をコマ送りで見ると、
 * へこみは「丸と同じ中心・丸の半径より少し大きい半径(すき間 5〜8px)の円弧」で、両端は小さな
 * フィレット(丸め)でバーの平らな上端になめらかにつながる形。そのため SVG の円弧(A コマンド)
 * 3つ(左フィレット→本体の円弧→右フィレット)で描き直す
 */

/** タブ1個分の行の高さ(safe area・insets.bottom を除く) */
export const TAB_BAR_CONTENT_HEIGHT = 64;
/** 選んだタブに浮かぶ丸の直径 */
export const CIRCLE_SIZE = 56;
/** 丸の半径 */
export const CIRCLE_RADIUS = CIRCLE_SIZE / 2;
/**
 * 丸の上端(コンテナ上端 = へこみの y=0 を基準にした相対位置)。参考 GIF のとおり、
 * 丸の中心がおおよそバーの上の縁の高さに来るようにする(CIRCLE_CENTER_Y が小さい値になるように)
 */
export const CIRCLE_TOP = -18;
/** 丸の中心のY座標(バーの上の縁 y=0 を基準。へこみの円弧もこの中心を使い、丸と同心にする) */
export const CIRCLE_CENTER_Y = CIRCLE_TOP + CIRCLE_RADIUS;
/**
 * 丸の縁とへこみの円弧の間のすき間の幅(参考 GIF のとおり 5〜8px 程度)。
 * へこみの半径(NOTCH_RADIUS)は、この幅ぶん丸の半径より大きい
 */
export const NOTCH_GAP = 7;
/** へこみの円弧の半径。丸と同心で、丸の半径(CIRCLE_RADIUS)より NOTCH_GAP だけ大きい */
export const NOTCH_RADIUS = CIRCLE_RADIUS + NOTCH_GAP;
/**
 * へこみの両端を平らな上端になめらかに(フィレット)つなぐ、小さい円の半径。
 * 大きいほど「肩」のカーブがなだらかになる
 */
export const NOTCH_FILLET_RADIUS = 16;
/**
 * へこみの一番深い点のY座標(円弧(半径 NOTCH_RADIUS、中心 CIRCLE_CENTER_Y)の底)。
 * TAB_BAR_CONTENT_HEIGHT(バーの高さ)より浅いことを保証する値として算出しておく
 */
export const DIP_DEPTH = CIRCLE_CENTER_Y + NOTCH_RADIUS;
/** 丸に浮かぶアイコンの大きさ */
export const SELECTED_ICON_SIZE = 22;
/** 選んでいないタブのアイコンの大きさ */
export const INACTIVE_ICON_SIZE = 24;
/** へこみ・丸が移る動きの長さ(ミリ秒)。丸(translateX)とへこみ(Path の d)で揃える */
export const TAB_SWITCH_DURATION_MS = 260;
/**
 * バーの上の縁に引く線の太さ(白基調の背景でもへこみの輪郭が見えるように。8-16b 差し戻しで追加)。
 * 色は Card の枠線と同じ colors.border を使う(BottomTabBar.tsx 側で指定)
 */
export const TOP_EDGE_STROKE_WIDTH = 1.5;

/** index 番目のタブの中心X座標(px)。tabWidth はバー幅をタブの数で割った1個分の幅 */
export function centerXForIndex(index: number, tabWidth: number): number {
  return index * tabWidth + tabWidth / 2;
}

/**
 * へこみの形を決める座標群。円弧2つ(フィレット・半径 filletRadius)と、丸と同心の円弧1つ
 * (半径 notchRadius)が互いに接する(外接)ように、中心からの距離(dx・tangentXOffset)と
 * 接点の高さ(tangentY)を計算する。フィレット円は中心の高さが filletRadius なので
 * 平らな上端(y=0)に自動的に接する
 *
 * - leftFlatX / rightFlatX: 平らな上端からへこみが始まる左右の端(フィレット円と直線の接点)
 * - leftTangentX / rightTangentX・tangentY: フィレット円と、丸と同心の円弧が接する点
 */
export function computeDipGeometry(
  centerX: number,
  notchRadius: number,
  filletRadius: number,
  circleCenterY: number,
) {
  const sumRadius = notchRadius + filletRadius;
  // フィレット円の中心は (centerX ± dx, filletRadius)。中心同士の距離が sumRadius になる dx を解く
  const dx = Math.sqrt(Math.max(sumRadius * sumRadius - (filletRadius - circleCenterY) ** 2, 0));
  // 外接点 T = フィレット円中心 + filletRadius/sumRadius * (本体円中心 - フィレット円中心)
  const tangentXOffset = dx * (notchRadius / sumRadius);
  const tangentY = (filletRadius * (notchRadius + circleCenterY)) / sumRadius;
  return {
    leftFlatX: centerX - dx,
    rightFlatX: centerX + dx,
    leftTangentX: centerX - tangentXOffset,
    rightTangentX: centerX + tangentXOffset,
    tangentY,
  };
}

/**
 * へこみの部分(左の平らな端 → 左フィレット円弧 → 丸と同心の本体円弧 → 右フィレット円弧 →
 * 右の平らな端)だけの SVG コマンド列。buildTabBarPath(塗りつぶし全体)と
 * buildTabBarTopEdgePath(上の縁の線だけ)の両方で使う、同じ中心・同じ円弧(見た目のずれが
 * 出ないように1か所にまとめる)。
 *
 * 円弧の sweep-flag は次の理由で固定できる(notchRadius・filletRadius・circleCenterY を
 * 変えても形の位相は変わらないため): 左フィレットは平らな上端(真上向き)から本体円弧との
 * 接点(左やや下向き)へ角度が増える向き(sweep=1)、本体円弧は左の接点から底を通って右の接点へ
 * 角度が減る向き(sweep=0)、右フィレットは接点から平らな上端(真上向き)へ角度が増える向き
 * (sweep=1)に進む
 */
function buildDipSegment(
  centerX: number,
  notchRadius: number,
  filletRadius: number,
  circleCenterY: number,
): string {
  const { leftFlatX, rightFlatX, leftTangentX, rightTangentX, tangentY } = computeDipGeometry(
    centerX,
    notchRadius,
    filletRadius,
    circleCenterY,
  );
  return [
    `L ${leftFlatX} 0`,
    `A ${filletRadius} ${filletRadius} 0 0 1 ${leftTangentX} ${tangentY}`,
    `A ${notchRadius} ${notchRadius} 0 0 0 ${rightTangentX} ${tangentY}`,
    `A ${filletRadius} ${filletRadius} 0 0 1 ${rightFlatX} 0`,
  ].join(' ');
}

/**
 * バー全体(幅 width・高さ height)を、中心 centerX にへこみを持つ1つの塗りつぶしパスとして返す。
 * 円弧3つでへこみの形を作り、残りは直線(平らな上端・両端・底)
 */
export function buildTabBarPath(
  width: number,
  height: number,
  centerX: number,
  notchRadius: number = NOTCH_RADIUS,
  filletRadius: number = NOTCH_FILLET_RADIUS,
  circleCenterY: number = CIRCLE_CENTER_Y,
): string {
  return [
    `M 0 0`,
    buildDipSegment(centerX, notchRadius, filletRadius, circleCenterY),
    `L ${width} 0`,
    `L ${width} ${height}`,
    `L 0 ${height}`,
    `Z`,
  ].join(' ');
}

/**
 * バーの上の縁(へこみを含む上辺)だけをなぞる、閉じていない線のパス(problem: 白基調の背景では
 * 塗りつぶしだけだとへこみの輪郭が見えないため、薄いグレーの線をこの上に重ねて描く。8-16b 差し戻し)。
 * buildTabBarPath と同じ buildDipSegment を使うため、へこみの形・位置は完全に一致する
 */
export function buildTabBarTopEdgePath(
  width: number,
  centerX: number,
  notchRadius: number = NOTCH_RADIUS,
  filletRadius: number = NOTCH_FILLET_RADIUS,
  circleCenterY: number = CIRCLE_CENTER_Y,
): string {
  return [
    `M 0 0`,
    buildDipSegment(centerX, notchRadius, filletRadius, circleCenterY),
    `L ${width} 0`,
  ].join(' ');
}
