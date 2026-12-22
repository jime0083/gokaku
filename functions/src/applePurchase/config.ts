import { defineInt, defineSecret, defineString } from 'firebase-functions/params';

/**
 * 4-2a: Apple 購入のサーバー確認に使う設定値(本物の値は W6(App Store Connect の設定)の後、8-2 で入れる)。
 * 鍵・ID はいずれも秘密情報のため Cloud Functions のシークレット(defineSecret)にする(リポジトリに値を置かない)。
 */

/** App Store Connect で発行した .p8 鍵の内容(秘密鍵)。環境変数名: APPLE_IAP_SIGNING_KEY */
export const APPLE_IAP_SIGNING_KEY = defineSecret('APPLE_IAP_SIGNING_KEY');

/** 上の鍵の Key ID。環境変数名: APPLE_IAP_KEY_ID */
export const APPLE_IAP_KEY_ID = defineSecret('APPLE_IAP_KEY_ID');

/** App Store Connect の Issuer ID。環境変数名: APPLE_IAP_ISSUER_ID */
export const APPLE_IAP_ISSUER_ID = defineSecret('APPLE_IAP_ISSUER_ID');

/**
 * App Store Connect のアプリ番号(appAppleId)。Production の SignedDataVerifier にのみ必須。
 * 秘密情報ではないため params(defineInt)にする。環境変数名: APPLE_IAP_APP_APPLE_ID
 * (既定値 0 は未設定を表す。本番運用前に W6 の値へ差し替える)
 */
export const APPLE_IAP_APP_APPLE_ID = defineInt('APPLE_IAP_APP_APPLE_ID', { default: 0 });

/** このアプリの Bundle ID(requirements 3-4) */
export const APPLE_IAP_BUNDLE_ID = 'com.jime0083.gokakuwatch';

/**
 * 9-P1: requirements 11「テスト用アカウントの購入の扱い」。
 * Sandbox(テスト環境)の購入を30日有効とみなす、テスト用アカウントの uid をカンマ区切りで指定する。
 * 秘密情報ではないため params(defineString)にする。環境変数名: SANDBOX_TEST_EXTENSION_UIDS
 * (既定値は空文字列 = 登録なし。本番で使うときは functions/.env.syuchyuchyu に書いてデプロイする)
 */
export const SANDBOX_TEST_EXTENSION_UIDS = defineString('SANDBOX_TEST_EXTENSION_UIDS', { default: '' });

/** SANDBOX_TEST_EXTENSION_UIDS に登録できる uid の件数の上限(誤って大量に書いた場合の安全側の上限) */
export const MAX_SANDBOX_TEST_EXTENSION_UIDS = 20;

/** Firebase Auth の uid として妥当な形か(users/{uid} のドキュメントIDとしても使われるため) */
const MAX_SANDBOX_TEST_EXTENSION_UID_LENGTH = 128;

function isValidSandboxTestExtensionUid(value: string): boolean {
  return value.length > 0
    && value.length <= MAX_SANDBOX_TEST_EXTENSION_UID_LENGTH
    && !value.includes('/')
    && value !== '.'
    && value !== '..'
    && !/^__.*__$/.test(value)
    && !/[\u0000-\u001f\u007f]/.test(value)
    && Buffer.from(value, 'utf8').toString('utf8') === value;
}

/**
 * SANDBOX_TEST_EXTENSION_UIDS(カンマ区切りの文字列)を解析する。
 * - 空文字列・空白だけの要素は捨てる
 * - Firebase の uid として形の悪い値(長さ超過・パス区切りを含む・制御文字を含む 等)は捨てる
 * - 重複は1つにまとめる
 * - 件数は MAX_SANDBOX_TEST_EXTENSION_UIDS 件まで(有効な値のうち先に現れたものを優先し、それ以降は捨てる)
 */
export function parseSandboxTestUids(raw: string): ReadonlySet<string> {
  const result = new Set<string>();
  for (const piece of raw.split(',')) {
    if (result.size >= MAX_SANDBOX_TEST_EXTENSION_UIDS) {
      break;
    }
    const trimmed = piece.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (!isValidSandboxTestExtensionUid(trimmed)) {
      continue;
    }
    result.add(trimmed);
  }
  return result;
}
