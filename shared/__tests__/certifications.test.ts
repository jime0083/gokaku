import { CERTIFICATIONS, CERTIFICATION_SOURCES, getCertificationEstimate } from '../certifications';

/** gaisan-an.txt A の「出典の目安」列どおりの期待値(id, lower, upper) */
const EXPECTED: readonly [string, number | null, number][] = [
  ['it-passport', null, 100],
  ['bookkeeping-3', 50, 100],
  ['bookkeeping-2', 350, 500],
  ['fp-3', 80, 150],
  ['fp-2', 150, 300],
  ['hazardous-materials-handler-class4', 50, 100],
  ['secretary-skill-2', 30, 70],
  ['mos', 40, 80],
  ['registered-seller', 200, 300],
  ['medical-clerk', 150, 200],
  ['real-estate-transaction-specialist', 300, 400],
  ['condominium-management-business-manager', null, 300],
  ['domestic-travel-services-manager', null, 300],
  ['fundamental-information-technology-engineer', null, 200],
  ['interior-coordinator', null, 300],
  ['customs-specialist', 400, 500],
  ['condominium-manager', null, 500],
  ['administrative-scrivener', 500, 1000],
  ['labor-social-security-attorney', 800, 1000],
  ['smes-management-consultant', null, 1000],
  ['land-house-surveyor', 1000, 1500],
  ['judicial-scrivener', null, 3000],
  ['tax-accountant', null, 3000],
  ['patent-attorney', null, 3000],
  ['certified-public-accountant', null, 4000],
  ['bar-exam', 3000, 8000],
];

/** 2026-12-17(9-0d)追加の2件(mokuhyo.txt 2「追加(2026-12-16 ユーザー決定)」) */
const EXPECTED_ADDED: readonly [string, number | null, number][] = [
  ['generative-ai-passport', null, 30],
  ['information-security-management', null, 150],
];

describe('CERTIFICATIONS', () => {
  it('28件である(gaisan-an.txt の26件 + 2026-12-17 追加の2件)', () => {
    expect(CERTIFICATIONS).toHaveLength(28);
  });

  it('全26資格の lowerHours・upperHours が gaisan-an.txt の出典の目安と一致する', () => {
    const actual = CERTIFICATIONS.slice(0, 26).map(
      (c) => [c.id, c.lowerHours, c.upperHours] as [string, number | null, number],
    );
    expect(actual).toEqual(EXPECTED);
  });

  it('追加の2資格(生成AIパスポート・情報セキュリティマネジメント)の lowerHours・upperHours が mokuhyo.txt 2 と一致する', () => {
    const actual = CERTIFICATIONS.slice(26).map(
      (c) => [c.id, c.lowerHours, c.upperHours] as [string, number | null, number],
    );
    expect(actual).toEqual(EXPECTED_ADDED);
  });

  it('範囲ありの資格は lowerHours が設定されている(例: 日商簿記3級)', () => {
    const cert = getCertificationEstimate('bookkeeping-3');
    expect(cert).toMatchObject({ name: '日商簿記3級', lowerHours: 50, upperHours: 100 });
  });

  it('1つの値のみの資格は lowerHours が null(例: ITパスポート)', () => {
    const cert = getCertificationEstimate('it-passport');
    expect(cert).toMatchObject({ name: 'ITパスポート', lowerHours: null, upperHours: 100 });
  });

  it('gaisan-an.txt の26資格は sourceIds が CERTIFICATION_SOURCES に存在する', () => {
    for (const cert of CERTIFICATIONS.slice(0, 26)) {
      expect(cert.sourceIds.length).toBeGreaterThan(0);
      for (const sourceId of cert.sourceIds) {
        expect(CERTIFICATION_SOURCES[sourceId]).toBeDefined();
        expect(CERTIFICATION_SOURCES[sourceId].url).toMatch(/^https:\/\//);
      }
    }
  });

  it('追加の2資格は sourceIds が空配列(URL を確認できる出典が登録されていないため。根拠は mokuhyo.txt 2 に記録)', () => {
    for (const cert of CERTIFICATIONS.slice(26)) {
      expect(cert.sourceIds).toEqual([]);
    }
  });

  it('一覧にない id は RangeError(「その他」はここに含まれない)', () => {
    expect(() => getCertificationEstimate('other')).toThrow(RangeError);
    expect(() => getCertificationEstimate('')).toThrow(RangeError);
  });
});
