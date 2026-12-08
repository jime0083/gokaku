/**
 * requirements 4-1「同じ人が Google と Apple の両方でログインした場合」(problem P-206。3-11d の
 * 差し戻しで追加)。Apple の identityToken(JWT)の email クレームを読み取る。
 *
 * 使う場面: Apple の credential.email(expo-apple-authentication の応答)は、EMAIL スコープを求めても
 * 初回のログインでしか返らない(2回目以降は null。Apple Developer Documentation の仕様)。
 * accountLink.ts の「同じメールの Google・Apple をまとめる案内」で「最初のログインのメールアドレス」が
 * 必要な場面(appleSignIn.ts の AppleSignInAccountExistsError)で、credential.email が null だった
 * ときのフォールバックとして使う。
 *
 * 安全性についての判断(2026-12-08。problem P-206。レビューの指示で検討・報告):
 * - この関数は JWT の署名を確かめず、base64url をデコードして JSON を読むだけ。
 * - それでも安全上の問題にならない理由:
 *   1. ここで得た値は「本人確認の案内をどちらのボタンで出すか」「安全確認(accountLink.ts の
 *      verifyAccountLinkSafety)でメールが一致するか」の判定にしか使わない。アカウントを実際に
 *      つなぐ処理(linkWithCredential)は、この値を一切使わず、Apple からそのまま受け取った
 *      identityToken・nonce を含む本物の credential(signInWithApple が直前に作った firebaseCredential)
 *      を Firebase Auth サーバーに送り、サーバー側で Apple の署名を検証して初めて成立する
 *   2. そのため、この関数の戻り値が(仮に)不正確であっても、起きる最悪のことは「案内を出さない」
 *      「安全確認で止めてつながない」という安全側の結果だけで、不正なつなぎ・乗っ取りには繋がらない
 *   3. identityToken は、この端末が Apple.signInAsync で直前に取得した値であり、ネットワーク越しに
 *      外部から受け取った任意の入力をデコードしているわけではない
 * - 以上から、「つなぐかどうかを尋ねる前の参考値」としての非検証デコードは妥当と判断した
 */
export function extractEmailFromAppleIdentityToken(identityToken: string): string | null {
  const segments = identityToken.split('.');
  if (segments.length < 2) return null;

  try {
    const payloadJson = decodeBase64UrlToAsciiString(segments[1]);
    const payload = JSON.parse(payloadJson) as { email?: unknown };
    return typeof payload.email === 'string' && payload.email.trim().length > 0 ? payload.email : null;
  } catch {
    return null;
  }
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * base64url(JWT の各セグメントの形式。'-'/'_' を使い '=' パディングを省く)を文字列に戻す。
 * atob 等のグローバル関数(Hermes での対応が未確認)や新しい依存(base64-js 等)を使わず、
 * ASCII 前提(JWT のクレーム名・値は ASCII のみ)の最小限のデコードで済ませる
 * (多バイト文字を含む一般の UTF-8 文字列の変換には使えない)
 */
function decodeBase64UrlToAsciiString(base64Url: string): string {
  const base64 = base64Url.replace(/-/gu, '+').replace(/_/gu, '/');
  let buffer = 0;
  let bits = 0;
  let output = '';
  for (const char of base64) {
    const value = BASE64_ALPHABET.indexOf(char);
    if (value === -1) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return output;
}
