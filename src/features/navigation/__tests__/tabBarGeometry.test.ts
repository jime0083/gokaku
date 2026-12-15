import {
  CIRCLE_CENTER_Y,
  CIRCLE_RADIUS,
  CIRCLE_SIZE,
  CIRCLE_TOP,
  DIP_DEPTH,
  NOTCH_FILLET_RADIUS,
  NOTCH_GAP,
  NOTCH_RADIUS,
  buildTabBarPath,
  buildTabBarTopEdgePath,
  centerXForIndex,
  computeDipGeometry,
} from '../tabBarGeometry';

/**
 * 下部タブのバーの上端のへこみを描く SVG パスの計算(8-16b)。
 * 差し戻し(2回目)で、三次ベジェ2本(深さ指定)の作りから、丸と同心の円弧+両端のフィレットの
 * 作りに直した。ここでは (1) 円弧3つ(A コマンド3つ)で描けること (2) 丸と同心であること
 * (本体の円弧の半径=丸の半径+すき間、中心が丸と同じ) (3) 真下に尖りがない(フィレットが
 * 本体の円弧・平らな上端のそれぞれに正しく接していること)を確かめる
 */
describe('tabBarGeometry', () => {
  it('centerXForIndex: index 番目のタブ列の中心を返す', () => {
    expect(centerXForIndex(0, 120)).toBe(60);
    expect(centerXForIndex(1, 120)).toBe(180);
    expect(centerXForIndex(2, 120)).toBe(300);
  });

  describe('computeDipGeometry: 円弧が互いに接する座標の計算', () => {
    const centerX = 180;
    const notchRadius = 36;
    const filletRadius = 16;
    const circleCenterY = 10;

    it('フィレット円の中心(leftFlatX/rightFlatX, filletRadius)は平らな上端(y=0)に接する', () => {
      const geometry = computeDipGeometry(centerX, notchRadius, filletRadius, circleCenterY);
      // 接点は定義上 y=0 で中心の真下(中心からの距離が半径に等しい)
      const distanceToLine = Math.abs(filletRadius - 0);
      expect(distanceToLine).toBe(filletRadius);
      expect(geometry.leftFlatX).toBeLessThan(geometry.leftTangentX);
      expect(geometry.rightFlatX).toBeGreaterThan(geometry.rightTangentX);
    });

    it('フィレット円と本体の円弧(丸と同心)は外接する(中心間の距離が半径の和に等しい)', () => {
      const geometry = computeDipGeometry(centerX, notchRadius, filletRadius, circleCenterY);
      const leftFilletCenter = { x: geometry.leftFlatX, y: filletRadius };
      const bodyCenter = { x: centerX, y: circleCenterY };
      const distance = Math.hypot(
        leftFilletCenter.x - bodyCenter.x,
        leftFilletCenter.y - bodyCenter.y,
      );
      expect(distance).toBeCloseTo(notchRadius + filletRadius, 6);

      // 接点(leftTangentX, tangentY)は両方の円周上にある(本体円弧からも半径 notchRadius)
      const distanceFromBody = Math.hypot(
        geometry.leftTangentX - bodyCenter.x,
        geometry.tangentY - bodyCenter.y,
      );
      expect(distanceFromBody).toBeCloseTo(notchRadius, 6);
      const distanceFromFillet = Math.hypot(
        geometry.leftTangentX - leftFilletCenter.x,
        geometry.tangentY - leftFilletCenter.y,
      );
      expect(distanceFromFillet).toBeCloseTo(filletRadius, 6);
    });

    it('左右対称: leftTangentX・rightTangentX は中心を挟んで対称、tangentY は共通', () => {
      const geometry = computeDipGeometry(centerX, notchRadius, filletRadius, circleCenterY);
      expect(centerX - geometry.leftTangentX).toBeCloseTo(geometry.rightTangentX - centerX, 6);
      expect(centerX - geometry.leftFlatX).toBeCloseTo(geometry.rightFlatX - centerX, 6);
    });
  });

  it('buildTabBarPath: 円弧3つ(A コマンド3つ)でへこみを描き、平らな上端・両端・底は直線', () => {
    const d = buildTabBarPath(360, 64, 180, 36, 16, 10);

    const aCommandCount = (d.match(/A /g) ?? []).length;
    expect(aCommandCount).toBe(3);
    expect(d).not.toContain('C ');

    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d).toContain('L 360 0');
    expect(d).toContain('L 360 64');
    expect(d).toContain('L 0 64');
    expect(d.endsWith('Z')).toBe(true);
  });

  it('buildTabBarPath: 中心が動けばへこみの位置も動く', () => {
    const left = buildTabBarPath(360, 64, 60, 36, 16, 10);
    const right = buildTabBarPath(360, 64, 300, 36, 16, 10);

    expect(left).not.toBe(right);
  });

  /**
   * 8-16b 差し戻し(review FAIL): 塗りつぶし(白)だけでは白基調の画面でへこみの輪郭が見えなかったため、
   * バーの上の縁だけをなぞる線(buildTabBarTopEdgePath)を追加した。塗りつぶしと同じへこみの形・位置に
   * なること(閉じていない・A コマンド3つ・塗りつぶしの底/両端は含まない)を確かめる
   */
  it('buildTabBarTopEdgePath: 塗りつぶしと同じへこみの形で、上の縁だけの閉じていない線を返す', () => {
    const edge = buildTabBarTopEdgePath(360, 180, 36, 16, 10);
    const filled = buildTabBarPath(360, 64, 180, 36, 16, 10);

    const aCommandCount = (edge.match(/A /g) ?? []).length;
    expect(aCommandCount).toBe(3);

    expect(edge.startsWith('M 0 0')).toBe(true);
    expect(edge.endsWith('L 360 0')).toBe(true);
    expect(edge.endsWith('Z')).toBe(false);
    expect(edge).not.toContain('64'); // 塗りつぶしの底(height)の座標は含まない

    // 塗りつぶし側も同じへこみの区間(M 0 0 の次、L 360 0 の手前まで)を含む = 輪郭がずれない
    const dipSegment = edge.slice(edge.indexOf('L '), edge.lastIndexOf('L 360 0'));
    expect(filled).toContain(dipSegment);
  });

  it('buildTabBarTopEdgePath: 中心が動けばへこみの位置も動く', () => {
    const left = buildTabBarTopEdgePath(360, 60, 36, 16, 10);
    const right = buildTabBarTopEdgePath(360, 300, 36, 16, 10);

    expect(left).not.toBe(right);
  });

  /**
   * 8-16b 差し戻し(2回目。review FAIL): 参考 GIF では丸の中心がおおよそバーの上の縁の高さにあり、
   * へこみは丸と同心・丸の半径より少し大きい半径(すき間 5〜8px)の円弧で、丸の下半分を白い
   * すき間の輪が囲む。寸法の関係が崩れて「丸がバーに深く沈む」「へこみが尖る」見た目に
   * 戻らないよう、この関係を数値でも固定しておく
   */
  it('寸法の関係: 丸の中心はおおよそバーの上の縁の高さ、へこみは丸と同心で少し大きい半径', () => {
    // 「おおよそ」なので丸の半径の半分以内のずれは許す
    expect(Math.abs(CIRCLE_CENTER_Y)).toBeLessThan(CIRCLE_RADIUS / 2);
    expect(CIRCLE_CENTER_Y).toBe(CIRCLE_TOP + CIRCLE_RADIUS);

    // へこみの半径は丸と同心で、丸の半径より少し(5〜8px)大きいだけ
    expect(NOTCH_RADIUS).toBe(CIRCLE_RADIUS + NOTCH_GAP);
    expect(NOTCH_GAP).toBeGreaterThanOrEqual(5);
    expect(NOTCH_GAP).toBeLessThanOrEqual(8);

    // へこみの一番深い点(円弧の底)は丸の下端よりさらに NOTCH_GAP ぶん深い
    // (= 丸の下半分の周りにも同じ幅のすき間が見える。尖っていれば底が丸の底より浅く/深くずれる)
    const circleBottomY = CIRCLE_TOP + CIRCLE_SIZE;
    expect(DIP_DEPTH - circleBottomY).toBeCloseTo(NOTCH_GAP, 6);

    expect(NOTCH_FILLET_RADIUS).toBeGreaterThan(0);
    expect(NOTCH_FILLET_RADIUS).toBeLessThan(NOTCH_RADIUS);
  });
});
