import { extractEmailFromAppleIdentityToken } from '../appleIdentityTokenEmail';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * utf8 でエンコードしてから base64url にする(appleIdentityTokenEmail.ts の decodeBase64UrlToAsciiString
 * と対になる最小限のエンコード。Buffer(@types/node。アプリの tsconfig には node の型を入れていない)を
 * 使わず、TextEncoder(lib.dom に型があり Jest(Node)環境にも実装がある)だけで組み立てる)
 */
function encodeUtf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let value = 0;
  let bits = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      output += BASE64_ALPHABET[(value >> bits) & 0x3f];
    }
  }
  if (bits > 0) {
    output += BASE64_ALPHABET[(value << (6 - bits)) & 0x3f];
  }
  return output.replace(/\+/gu, '-').replace(/\//gu, '_');
}

/**
 * JWT の形(header.payload.signature)の文字列を作る(署名はダミー。extractEmailFromAppleIdentityToken は
 * 署名を確かめないため、このテストではそれで十分。problem P-206 のコメント参照)。
 */
function fakeIdentityToken(payload: Record<string, unknown>): string {
  return `${encodeUtf8ToBase64Url(JSON.stringify({ alg: 'RS256' }))}.` +
    `${encodeUtf8ToBase64Url(JSON.stringify(payload))}.dummy-signature`;
}

describe('extractEmailFromAppleIdentityToken(problem P-206。3-11d の差し戻し)', () => {
  it('email クレームがあれば返す', () => {
    const token = fakeIdentityToken({ sub: 'apple-sub', email: 'user@example.com' });

    expect(extractEmailFromAppleIdentityToken(token)).toBe('user@example.com');
  });

  it('日本語を含む他のクレームが混ざっても email だけを正しく取り出す(ASCII の email クレーム自体は読める)', () => {
    const token = fakeIdentityToken({ sub: 'apple-sub', email: 'user@example.com', note: '確認済み' });

    expect(extractEmailFromAppleIdentityToken(token)).toBe('user@example.com');
  });

  it('email クレームがなければ null', () => {
    const token = fakeIdentityToken({ sub: 'apple-sub' });

    expect(extractEmailFromAppleIdentityToken(token)).toBeNull();
  });

  it('email クレームが空文字・空白のみなら null', () => {
    expect(extractEmailFromAppleIdentityToken(fakeIdentityToken({ email: '' }))).toBeNull();
    expect(extractEmailFromAppleIdentityToken(fakeIdentityToken({ email: '   ' }))).toBeNull();
  });

  it('email クレームが文字列でなければ null', () => {
    const token = fakeIdentityToken({ email: 12345 });

    expect(extractEmailFromAppleIdentityToken(token)).toBeNull();
  });

  it('セグメントが2つ未満(JWT の形になっていない)なら null', () => {
    expect(extractEmailFromAppleIdentityToken('not-a-jwt')).toBeNull();
    expect(extractEmailFromAppleIdentityToken('')).toBeNull();
  });

  it('payload が base64url として壊れている場合は null(JSON.parse の失敗を握る)', () => {
    expect(extractEmailFromAppleIdentityToken('aGVhZGVy.####.signature')).toBeNull();
  });

  it('長い payload(複数ブロックの base64)でも email を正しく読める', () => {
    const payload = { email: 'user@example.com', other: 'x'.repeat(200) };
    const token = fakeIdentityToken(payload);

    expect(extractEmailFromAppleIdentityToken(token)).toBe('user@example.com');
  });
});
