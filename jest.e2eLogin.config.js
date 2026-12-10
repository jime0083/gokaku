/**
 * 8-6f-1(requirements 9「E2E のログイン」)。開発用の E2E ログイン(Firebase Auth Emulator への
 * 実際のサインイン)のあと、registerGoal がログインを飛ばして登録まで進むことを、実際に動いている
 * Emulator で確かめるテストの Jest 設定。npm test の既定の roots(src・shared・tests/lint)には
 * 含めない(Emulator が起動していない通常の `npm test` を壊さないため)。
 * `npm run test:e2e-login`(firebase emulators:exec --only auth で Auth Emulator を起動してから実行)で使う。
 *
 * npm test(package.json の "jest" 設定)と同じ jest-expo preset を使う。本物の registerGoal・
 * ensureUserDocument 等(@/ の解決・RN/Expo の node_modules の変換が要る)を読み込むため
 */
module.exports = {
  preset: 'jest-expo',
  roots: ['<rootDir>/tests/e2eLogin'],
  setupFiles: ['<rootDir>/jest.setup.ts'],
};
