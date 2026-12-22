import { resolveEffectiveExpiry } from '../applePurchase/sandboxTestExtension';

/**
 * 9-P1: requirements 11「テスト用アカウントの購入の扱い」。
 * resolveEffectiveExpiry(課金の有効期限を決める計算)のテスト。
 * Firestore を使わない純粋な関数のため、Firebase Emulator は不要(直接 jest で実行できる)。
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * DAY_MS;

const NOW = 1_700_000_000_000;
const UID = 'test-uid';
const ALLOWED = new Set([UID]);

const baseInput = {
  apiEnvironment: 'SANDBOX' as const,
  signedEnvironment: 'Sandbox',
  uid: UID,
  allowedSandboxTestUids: ALLOWED,
  revocationDate: null,
  purchaseDate: NOW - 1_000,
  now: NOW,
};

describe('resolveEffectiveExpiry', () => {
  it('条件がすべて揃っていて、購入+30日の方が長いときは延長する', () => {
    const appleExpiresAt = NOW + 60 * 60 * 1000; // 1時間後(Sandbox らしい短い期限)
    const result = resolveEffectiveExpiry({ ...baseInput, expiresDate: appleExpiresAt });
    expect(result.expiresAt).toBe(baseInput.purchaseDate + THIRTY_DAYS_MS);
    expect(result.extended).toBe(true);
    expect(result.status).toBe('active');
  });

  it('条件がすべて揃っていても、Apple の期限の方が長いときはその値のまま(延長扱いにしない)', () => {
    const appleExpiresAt = NOW + 40 * DAY_MS; // 購入+30日より長い
    const result = resolveEffectiveExpiry({ ...baseInput, expiresDate: appleExpiresAt });
    expect(result.expiresAt).toBe(appleExpiresAt);
    expect(result.extended).toBe(false);
    expect(result.status).toBe('active');
  });

  it('API の環境が PRODUCTION のときは延長しない(Apple の値のまま)', () => {
    const appleExpiresAt = NOW + 60 * 60 * 1000;
    const result = resolveEffectiveExpiry({
      ...baseInput,
      apiEnvironment: 'PRODUCTION',
      expiresDate: appleExpiresAt,
    });
    expect(result.expiresAt).toBe(appleExpiresAt);
    expect(result.extended).toBe(false);
  });

  it('署名付きの取引の environment が Sandbox でないときは延長しない(Apple の値のまま)', () => {
    const appleExpiresAt = NOW + 60 * 60 * 1000;
    const result = resolveEffectiveExpiry({
      ...baseInput,
      signedEnvironment: 'Production',
      expiresDate: appleExpiresAt,
    });
    expect(result.expiresAt).toBe(appleExpiresAt);
    expect(result.extended).toBe(false);
  });

  it('uid が許可リストにないときは延長しない(Apple の値のまま)', () => {
    const appleExpiresAt = NOW + 60 * 60 * 1000;
    const result = resolveEffectiveExpiry({
      ...baseInput,
      uid: 'other-uid',
      expiresDate: appleExpiresAt,
    });
    expect(result.expiresAt).toBe(appleExpiresAt);
    expect(result.extended).toBe(false);
  });

  it('取り消し(revocationDate)があるときは、条件が揃っていてもその日時で切れる(延長しない)', () => {
    const revocationDate = NOW - 5_000;
    const appleExpiresAt = NOW + 60 * 60 * 1000;
    const result = resolveEffectiveExpiry({
      ...baseInput,
      revocationDate,
      expiresDate: appleExpiresAt,
    });
    expect(result.expiresAt).toBe(revocationDate);
    expect(result.extended).toBe(false);
    expect(result.status).toBe('expired');
  });

  it('status: 今の時刻が期限より前なら active', () => {
    const result = resolveEffectiveExpiry({ ...baseInput, expiresDate: NOW + 1 });
    expect(result.status).toBe('active');
  });

  it('status: 今の時刻が期限以後なら expired', () => {
    const result = resolveEffectiveExpiry({ ...baseInput, expiresDate: NOW - 1, purchaseDate: null });
    expect(result.status).toBe('expired');
  });

  it('延長の条件が揃っていて Apple の期限(expiresDate)がないときは、購入+30日を使う', () => {
    const result = resolveEffectiveExpiry({ ...baseInput, expiresDate: null });
    expect(result.expiresAt).toBe(baseInput.purchaseDate + THIRTY_DAYS_MS);
    expect(result.extended).toBe(true);
  });

  it('境界: Apple の期限がちょうど購入+30日のときは、値は同じで延長扱いにしない', () => {
    const appleExpiresAt = baseInput.purchaseDate + THIRTY_DAYS_MS;
    const result = resolveEffectiveExpiry({ ...baseInput, expiresDate: appleExpiresAt });
    expect(result.expiresAt).toBe(appleExpiresAt);
    expect(result.extended).toBe(false);
  });

  it('境界: now がちょうど期限と同じ時刻なら expired(期限の瞬間は有効に含めない)', () => {
    const result = resolveEffectiveExpiry({ ...baseInput, expiresDate: NOW, purchaseDate: null, now: NOW });
    expect(result.expiresAt).toBe(NOW);
    expect(result.status).toBe('expired');
  });

  it('revocationDate・expiresDate のどちらも指定されず延長もできないときは例外を投げる(fail-closed)', () => {
    expect(() =>
      resolveEffectiveExpiry({
        ...baseInput,
        apiEnvironment: 'PRODUCTION',
        expiresDate: null,
        purchaseDate: null,
      }),
    ).toThrow();
  });
});
