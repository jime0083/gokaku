/**
 * @jest-environment node
 */
/**
 * 8-6f-1(requirements 9「E2E のログイン」)完了条件(3): 開発用の E2E ログイン画面
 * (src/app/dev-e2e-login.tsx)の試験用ユーザーの資格情報(メール・パスワード)が、
 * 本番の設定・バンドル(EXPO_PUBLIC_ 環境変数・app.json)に入らないことを確かめる。
 *
 * 画面自身は固定の値を直接持つ(dev-firebase-probe.tsx・dev-lockscreen-spike.tsx と同じ、
 * Auth Emulator 専用のテストユーザーを画面のソースに書く既存のやり方)。この値が
 * EXPO_PUBLIC_(ビルド設定として全ビルドに配られる環境変数)経由で渡されていないこと、
 * app.json にも書かれていないことをソースを読んで確かめる
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DEV_E2E_LOGIN_SOURCE_PATH = resolve(__dirname, '../../src/app/dev-e2e-login.tsx');
const APP_JSON_PATH = resolve(__dirname, '../../app.json');
const E2E_ENV_SOURCE_PATH = resolve(__dirname, '../../scripts/e2e-env.js');

function extractCredential(source: string, name: 'TEST_EMAIL' | 'TEST_PASSWORD'): string {
  const match = source.match(new RegExp(`const ${name} = '([^']+)';`));
  if (!match) {
    throw new Error(`src/app/dev-e2e-login.tsx に const ${name} = '...'; の形の宣言が見つからない`);
  }
  return match[1];
}

it('dev-e2e-login.tsx の試験用ユーザーの資格情報はソースの固定値で、EXPO_PUBLIC_環境変数を読まない', () => {
  const source = readFileSync(DEV_E2E_LOGIN_SOURCE_PATH, 'utf8');

  // 固定の定数として存在する(EXPO_PUBLIC_・process.env 経由ではない)
  expect(extractCredential(source, 'TEST_EMAIL')).toBe('dev-e2e-login@example.com');
  expect(extractCredential(source, 'TEST_PASSWORD')).toBe('dev-e2e-login-password');

  // process.env をまったく読まない(コメントでの言及は対象外。実際に読むコードがないことを確かめる)
  expect(source).not.toMatch(/process\.env/);
});

it('app.json に試験用ユーザーの資格情報(メール・パスワード)が書かれていない', () => {
  const devE2eLoginSource = readFileSync(DEV_E2E_LOGIN_SOURCE_PATH, 'utf8');
  const testEmail = extractCredential(devE2eLoginSource, 'TEST_EMAIL');
  const testPassword = extractCredential(devE2eLoginSource, 'TEST_PASSWORD');

  const appJsonRaw = readFileSync(APP_JSON_PATH, 'utf8');
  expect(appJsonRaw).not.toContain(testEmail);
  expect(appJsonRaw).not.toContain(testPassword);
  expect(appJsonRaw).not.toMatch(/EXPO_PUBLIC_E2E/);
});

it('scripts/e2e-env.js の試験用ユーザーの値が dev-e2e-login.tsx と一致する(食い違うとサインインが失敗する)', () => {
  const devE2eLoginSource = readFileSync(DEV_E2E_LOGIN_SOURCE_PATH, 'utf8');
  const e2eEnvSource = readFileSync(E2E_ENV_SOURCE_PATH, 'utf8');

  const testEmail = extractCredential(devE2eLoginSource, 'TEST_EMAIL');
  const testPassword = extractCredential(devE2eLoginSource, 'TEST_PASSWORD');

  expect(e2eEnvSource).toContain(`const E2E_TEST_USER_EMAIL = '${testEmail}';`);
  expect(e2eEnvSource).toContain(`const E2E_TEST_USER_PASSWORD = '${testPassword}';`);
});
