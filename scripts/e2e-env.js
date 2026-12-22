/**
 * `npm run e2e`(scripts/e2e.js)の実行環境を整える部品(problem P-151・タスク 3-E2E-0)。
 *
 * - 始める前に Metro・Firebase Emulator のポートが空いていることを確かめる(別プロジェクトの Metro・Emulator を
 *   自分のものと取り違えないため。使われていれば、使っているプロセスの PID・コマンドを返す)
 * - gokaku の Firebase Emulator(Emulator 専用 projectId。データは読み込まない)と Metro を起動し、
 *   準備ができたことを確かめる
 * - 自分が起動したプロセスだけを PID で止める(pkill・killall など名前での一括終了はしない。problem P-008)
 */

'use strict';

const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const FIREBASE_JSON_PATH = path.join(ROOT_DIR, 'firebase.json');
/** シミュレータに入れる .app の中にある Firebase 設定のファイル名(アプリが実際に使う projectId を持つ) */
const APP_FIREBASE_PLIST_NAME = 'GoogleService-Info.plist';
const FIREBASE_BIN = path.join(ROOT_DIR, 'node_modules', '.bin', 'firebase');
const EXPO_BIN = path.join(ROOT_DIR, 'node_modules', '.bin', 'expo');

/** アプリが使う Emulator(Hosting はアプリから使わないため起動しない) */
const EMULATOR_ONLY = ['auth', 'firestore', 'functions'];
/**
 * firebase.json の emulators から読む Emulator のポート(problem P-190。別プロジェクトの既定ポートと
 * 重ならないよう、Hub・ログ・Firestore の WebSocket も firebase.json に明示している)
 */
const EMULATOR_PORT_KEYS = [
  ...EMULATOR_ONLY.map((name) => ({ label: `Emulator ${name}`, keys: [name, 'port'] })),
  { label: 'Emulator ui', keys: ['ui', 'port'] },
  { label: 'Emulator Hub', keys: ['hub', 'port'] },
  { label: 'Emulator ログ', keys: ['logging', 'port'] },
  { label: 'Firestore WebSocket', keys: ['firestore', 'websocketPort'] },
];
/** Firebase CLI がすべての Emulator の準備ができたときに出す文言 */
const EMULATOR_READY_MESSAGE = 'All emulators ready';
const EMULATOR_READY_TIMEOUT_MS = 180_000;
const READY_POLL_MS = 1_000;
const STOP_TIMEOUT_MS = 30_000;
/** 先頭のプロセスが終わった後、同じプロセスグループに残った子プロセスの終了を待つ時間 */
const GROUP_STOP_TIMEOUT_MS = 10_000;

function readEmulatorsConfig() {
  return JSON.parse(fs.readFileSync(FIREBASE_JSON_PATH, 'utf8')).emulators ?? {};
}

/** firebase.json の emulators の Hub の接続先 */
function readEmulatorHub() {
  const hub = readEmulatorsConfig().hub ?? {};
  if (typeof hub.host !== 'string' || typeof hub.port !== 'number') {
    throw new Error('firebase.json に emulators.hub.host・emulators.hub.port がありません');
  }
  return { host: hub.host, port: hub.port };
}

/**
 * projectId が Emulator 専用(demo- で始まる)でなければ例外を投げる。本番の Firebase に
 * 書き込んでしまう事故を防ぐための最後の守り(タスク 8-6f-1。「書き込み先が Emulator(demo-gokaku)
 * 以外にならない守りを入れる」)。readEmulatorProjectId・writeSubscriptionActive・writeXLinked が使う
 */
function assertEmulatorProjectId(projectId) {
  if (typeof projectId !== 'string' || !projectId.startsWith('demo-')) {
    throw new Error(`Emulator 専用ではない projectId です(${projectId})。E2E では使いません`);
  }
}

/**
 * シミュレータに入れる .app の中の GoogleService-Info.plist から PROJECT_ID を読む。
 * アプリが実際に使う設定で、Emulator 専用(demo- で始まる)であることを確かめる
 */
function readEmulatorProjectId(appPath) {
  const plistPath = path.join(appPath, APP_FIREBASE_PLIST_NAME);
  if (!fs.existsSync(plistPath)) {
    throw new Error(`${plistPath} がありません。.app を作り直してください`);
  }
  const result = spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print :PROJECT_ID', plistPath], {
    encoding: 'utf8',
  });
  const projectId = result.status === 0 ? result.stdout.trim() : '';
  if (!projectId) {
    throw new Error(`${plistPath} から PROJECT_ID を読めませんでした`);
  }
  // Emulator 専用(demo- で始まる)でなければ本番につながるおそれがあるため使わない
  assertEmulatorProjectId(projectId);
  return projectId;
}

/**
 * Firebase Auth Emulator 専用の試験用ユーザー(タスク 8-6f-1。requirements 9「E2E のログイン」)。
 * 本番の Firebase には存在しない・接続しない。src/app/dev-e2e-login.tsx の TEST_EMAIL/TEST_PASSWORD と
 * 同じ値にすること(この値を変えたら両方を直す)
 */
const E2E_TEST_USER_EMAIL = 'dev-e2e-login@example.com';
const E2E_TEST_USER_PASSWORD = 'dev-e2e-login-password';

/** firebase.json の emulators.auth の接続先 */
function readAuthEmulatorAddress() {
  const auth = readEmulatorsConfig().auth ?? {};
  if (typeof auth.host !== 'string' || typeof auth.port !== 'number') {
    throw new Error('firebase.json に emulators.auth.host・emulators.auth.port がありません');
  }
  return { host: auth.host, port: auth.port };
}

/** firebase.json の emulators.firestore の接続先 */
function readFirestoreEmulatorAddress() {
  const firestore = readEmulatorsConfig().firestore ?? {};
  if (typeof firestore.host !== 'string' || typeof firestore.port !== 'number') {
    throw new Error('firebase.json に emulators.firestore.host・emulators.firestore.port がありません');
  }
  return { host: firestore.host, port: firestore.port };
}

/** host・port への HTTP リクエストを1回行い、レスポンスボディを JSON として返す */
function requestJson(method, host, port, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        method,
        host,
        port,
        path: urlPath,
        headers: {
          'Content-Type': 'application/json',
          ...(payload === undefined ? {} : { 'Content-Length': Buffer.byteLength(payload) }),
          ...headers,
        },
      },
      (res) => {
        let responseBody = '';
        res.on('data', (chunk) => {
          responseBody += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = responseBody ? JSON.parse(responseBody) : null;
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode, body: parsed, raw: responseBody });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

/**
 * Auth Emulator の管理者向け(`Authorization: Bearer owner`)の accounts:lookup で、メールアドレスから
 * uid(localId)を調べる(タスク 8-6f-2。ensureE2ETestUser が EMAIL_EXISTS のときに使う)。
 * projectId は Emulator 専用(demo- で始まる)であることを確かめてから使う(assertEmulatorProjectId)
 */
async function lookupUidByEmail(projectId, email) {
  assertEmulatorProjectId(projectId);
  const { host, port } = readAuthEmulatorAddress();
  const urlPath = `/identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:lookup`;
  const response = await requestJson('POST', host, port, urlPath, {
    headers: { Authorization: 'Bearer owner' },
    body: { email: [email] },
  });
  const uid = response.body?.users?.[0]?.localId;
  if (response.status !== 200 || typeof uid !== 'string' || !uid) {
    throw new Error(
      `Auth Emulator から試験用ユーザーの uid を取得できませんでした: ${response.status} ${response.raw}`
    );
  }
  return uid;
}

/**
 * Firebase Auth Emulator に、開発用の E2E ログイン(dev-e2e-login.tsx)が使う試験用ユーザーを用意し、
 * その uid を返す(タスク 8-6f-2。users/{uid} への「契約中」「X 連携済み」の書き込みに使う)。
 * すでにあれば(EMAIL_EXISTS)作り直さず、lookupUidByEmail で uid を調べる(E2E はいつも Emulator を
 * まっさらな状態から起動するため、通常は毎回新規作成になる)。projectId は assertEmulatorProjectId の
 * 守りを通すため、呼び出し側(scripts/e2e.js)が確かめた Emulator 専用の値を渡すこと
 */
async function ensureE2ETestUser(projectId) {
  const { host, port } = readAuthEmulatorAddress();
  const response = await requestJson(
    'POST',
    host,
    port,
    '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=gokaku-e2e',
    { body: { email: E2E_TEST_USER_EMAIL, password: E2E_TEST_USER_PASSWORD, returnSecureToken: false } }
  );
  if (response.status === 200) {
    const uid = response.body?.localId;
    if (typeof uid !== 'string' || !uid) {
      throw new Error(`Auth Emulator の accounts:signUp の応答に localId がありません: ${response.raw}`);
    }
    return uid;
  }
  const errorMessage = response.body?.error?.message;
  if (errorMessage === 'EMAIL_EXISTS') {
    return lookupUidByEmail(projectId, E2E_TEST_USER_EMAIL);
  }
  throw new Error(`Auth Emulator に試験用ユーザーを作成できませんでした: ${response.status} ${response.raw}`);
}

/**
 * Auth Emulator の管理者向け accounts:delete で、指定した uid の試験用ユーザーを削除する
 * (タスク 8-6f-2。すでに無ければ何もしない)
 */
async function deleteAuthUser(projectId, uid) {
  assertEmulatorProjectId(projectId);
  const { host, port } = readAuthEmulatorAddress();
  const urlPath = `/identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:delete`;
  const response = await requestJson('POST', host, port, urlPath, {
    headers: { Authorization: 'Bearer owner' },
    body: { localId: uid },
  });
  if (response.status !== 200) {
    throw new Error(`Auth Emulator の試験用ユーザーの削除に失敗しました: ${response.status} ${response.raw}`);
  }
}

/**
 * register_and_timer/ の通し(8-6f-2)を機種ごとに流す前に呼ぶ。同じ試験用ユーザー(固定のメール
 * アドレス)を複数の機種で使い回すと、1機種目で登録・契約・X 連携済みにした状態がそのまま
 * Firestore Emulator に残り、2機種目はすでに登録済み(かつ契約中・X 連携済み)のアカウントとして
 * ログインしてしまい、オンボーディングから登録し直す流れを確かめられない(1回目の実行で確認済み)。
 * そのため機種ごとに、既存の試験用ユーザーがあれば削除してから作り直し、新しい uid を返す
 * (Firestore 側の古い users/{uid} は古い uid のままで新しい uid とは無関係になるため、消さなくてよい。
 * Emulator はこの実行が終われば消える)
 */
async function resetE2ETestUser(projectId) {
  let existingUid;
  try {
    existingUid = await lookupUidByEmail(projectId, E2E_TEST_USER_EMAIL);
  } catch {
    existingUid = null; // まだ存在しない(最初の機種など)
  }
  if (existingUid) {
    await deleteAuthUser(projectId, existingUid);
  }
  return ensureE2ETestUser(projectId);
}

/** requirements 9・docs/manual/w15-checklist.md 4-2 と同じ「遠い先」(2100-01-01T00:00:00Z のミリ秒) */
const FAR_FUTURE_EXPIRES_AT_MS = 4102444800000;

/**
 * Firestore Emulator の users/{uid} へ、指定したフィールドだけを書き込む(ほかの項目は変えない)。
 * `Authorization: Bearer owner` は Firestore Emulator が管理者として扱う特別なトークンで、
 * セキュリティルールを経由しない(アプリからの書き込みではないため)。projectId は Emulator 専用
 * (demo- で始まる)であることを確かめてから使う
 */
async function patchUserFields(projectId, uid, fields) {
  assertEmulatorProjectId(projectId);
  const { host, port } = readFirestoreEmulatorAddress();
  const updateMask = Object.keys(fields)
    .map((name) => `updateMask.fieldPaths=${encodeURIComponent(name)}`)
    .join('&');
  const urlPath =
    `/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}` +
    `?${updateMask}`;
  const response = await requestJson('PATCH', host, port, urlPath, {
    headers: { Authorization: 'Bearer owner' },
    body: { fields },
  });
  if (response.status !== 200) {
    throw new Error(`Firestore Emulator への書き込みに失敗しました: ${response.status} ${response.raw}`);
  }
}

/**
 * E2E のフローから、Emulator の users/{uid} に「契約中」を書き込む(requirements 9・
 * docs/manual/w15-checklist.md 4-2 と同じ形: subscription: {status: 'active', expiresAt: 遠い先}）
 */
function writeSubscriptionActive(projectId, uid) {
  return patchUserFields(projectId, uid, {
    subscription: {
      mapValue: {
        fields: {
          status: { stringValue: 'active' },
          expiresAt: { integerValue: String(FAR_FUTURE_EXPIRES_AT_MS) },
        },
      },
    },
  });
}

/**
 * E2E のフローから、Emulator の users/{uid} に「X 連携済み」を書き込む(requirements 9・
 * docs/manual/w15-checklist.md 4-3 と同じ形: xLinked: true)
 */
function writeXLinked(projectId, uid) {
  return patchUserFields(projectId, uid, { xLinked: { booleanValue: true } });
}

/**
 * gokaku の Metro のポート。別プロジェクトの Metro(既定の 8081)と重ならない番号にしている(problem P-190)。
 * package.json の start・ios(expo run:ios の --port)・scripts/e2e.js と同じ値にすること
 */
const METRO_PORT = 8181;

/** 確かめるポートの一覧(firebase.json の Emulator のポートのみ。Metro は含まない) */
function listEmulatorPorts() {
  const emulators = readEmulatorsConfig();
  return EMULATOR_PORT_KEYS.map(({ label, keys }) => {
    const port = keys.reduce((value, key) => value?.[key], emulators);
    if (typeof port !== 'number') {
      throw new Error(`firebase.json に emulators.${keys.join('.')} がありません`);
    }
    return { label, port };
  });
}

/** 確かめるポートの一覧(Metro と、firebase.json の Emulator のポート) */
function listRequiredPorts(metroPort) {
  return [{ label: 'Metro', port: metroPort }, ...listEmulatorPorts()];
}

/** ポートで待ち受けているプロセス(PID・コマンド)を返す。空いていれば空配列 */
function findListeners(port) {
  const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'], { encoding: 'utf8' });
  if (result.error) {
    throw new Error(`lsof を実行できませんでした: ${result.error.message}`);
  }
  const pids = [
    ...new Set(
      result.stdout
        .split('\n')
        .filter((line) => line.startsWith('p'))
        .map((line) => Number(line.slice(1)))
        .filter((pid) => Number.isInteger(pid) && pid > 0)
    ),
  ];
  return pids.map((pid) => {
    const ps = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    return { pid, command: ps.stdout.trim() || '(不明)' };
  });
}

/** 使われているポートと、使っているプロセスの一覧を返す。すべて空いていれば空配列 */
function findBusyPorts(requiredPorts) {
  return requiredPorts
    .map((entry) => ({ ...entry, listeners: findListeners(entry.port) }))
    .filter((entry) => entry.listeners.length > 0);
}

function formatBusyPorts(busyPorts) {
  return busyPorts
    .map(
      (entry) =>
        `  ${entry.label} (${entry.port}):\n` +
        entry.listeners.map((l) => `    PID ${l.pid}: ${l.command}`).join('\n')
    )
    .join('\n');
}

function isRunning(child) {
  return Boolean(child) && child.exitCode === null && child.signalCode === null;
}

function waitForExit(child, timeoutMs) {
  if (!isRunning(child)) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

/** 自分が作ったプロセスグループ(-PID)に、まだプロセスが残っているか */
function processGroupExists(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    // ESRCH: グループにプロセスが残っていない。EPERM: 残っている(送れないだけ)
    return err.code === 'EPERM';
  }
}

function signalProcessGroup(pgid, signal) {
  try {
    process.kill(-pgid, signal);
  } catch {
    // すでに終了している
  }
}

async function waitForProcessGroupExit(pgid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (processGroupExists(pgid)) {
    if (Date.now() >= deadline) {
      return false;
    }
    await delay(200);
  }
  return true;
}

/**
 * 先頭のプロセスが終わった後も、自分が作ったプロセスグループに残った子プロセス(Metro の worker、
 * Maestro の xcodebuild・driver など)を止める。対象は自分が起動したプロセスのグループ(-PID)だけ
 */
async function stopRemainingProcessGroup(pgid, label) {
  if (!processGroupExists(pgid)) {
    return;
  }
  console.log(`${label}(プロセスグループ ${pgid})に残った子プロセスを停止します...`);
  signalProcessGroup(pgid, 'SIGTERM');
  if (await waitForProcessGroupExit(pgid, GROUP_STOP_TIMEOUT_MS)) {
    return;
  }
  console.error(
    `${label}(プロセスグループ ${pgid})の子プロセスが ${GROUP_STOP_TIMEOUT_MS / 1000} 秒で終わらないため、SIGKILL で止めます`
  );
  signalProcessGroup(pgid, 'SIGKILL');
  if (!(await waitForProcessGroupExit(pgid, GROUP_STOP_TIMEOUT_MS))) {
    console.error(`${label}(プロセスグループ ${pgid})の子プロセスが残っています。ps -g ${pgid} で確かめてください`);
  }
}

/**
 * 自分が起動したプロセス(detached で起動し、自分専用のプロセスグループの先頭にしたもの)を止める。
 * まず PID に signal を送って片付けを待ち、終わらなければ自分が作ったプロセスグループ(-PID)を SIGKILL で止める。
 * 先頭のプロセスが終わった後も同じグループに子プロセスが残っていれば、それも止める
 */
async function stopOwnedProcess(child, label, signal) {
  if (!child || !Number.isInteger(child.pid)) {
    return;
  }
  if (isRunning(child)) {
    console.log(`${label}(PID ${child.pid})を停止します...`);
    try {
      process.kill(child.pid, signal);
    } catch {
      // すでに終了している
    }
    if (!(await waitForExit(child, STOP_TIMEOUT_MS))) {
      console.error(`${label}(PID ${child.pid})が ${STOP_TIMEOUT_MS / 1000} 秒で終わらないため、SIGKILL で止めます`);
      signalProcessGroup(child.pid, 'SIGKILL');
      await waitForExit(child, STOP_TIMEOUT_MS);
    }
  }
  await stopRemainingProcessGroup(child.pid, label);
}

function httpGetJson(host, port, urlPath) {
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: urlPath, timeout: 2000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve(res.statusCode === 200 ? JSON.parse(body) : null);
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildFunctions() {
  execFileSync('npm', ['--prefix', 'functions', 'run', 'build'], { cwd: ROOT_DIR, stdio: 'inherit' });
}

/** gokaku の Emulator を起動する(--import を付けないのでデータは読み込まない)。出力は logPath に書く */
function startEmulators(projectId, logPath) {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const logFd = fs.openSync(logPath, 'w');
  try {
    return spawn(
      FIREBASE_BIN,
      ['emulators:start', '--only', EMULATOR_ONLY.join(','), '--project', projectId],
      { cwd: ROOT_DIR, detached: true, stdio: ['ignore', logFd, logFd] }
    );
  } finally {
    fs.closeSync(logFd);
  }
}

/** Hub がアプリの使う Emulator をすべて報告し、CLI が準備完了を出力するまで待つ */
async function waitForEmulatorsReady(emulatorProcess, logPath) {
  const hubAddress = readEmulatorHub();
  const deadline = Date.now() + EMULATOR_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!isRunning(emulatorProcess)) {
      throw new Error(`Emulator が起動の途中で終了しました(ログ: ${logPath})`);
    }
    const hub = await httpGetJson(hubAddress.host, hubAddress.port, '/emulators');
    const allListed = hub !== null && EMULATOR_ONLY.every((name) => hub[name] !== undefined);
    const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
    if (allListed && log.includes(EMULATOR_READY_MESSAGE)) {
      return;
    }
    await delay(READY_POLL_MS);
  }
  throw new Error(`Emulator の準備ができたことを確認できませんでした(タイムアウト。ログ: ${logPath})`);
}

function startMetro(metroPort) {
  return spawn(EXPO_BIN, ['start', '--port', String(metroPort)], {
    cwd: ROOT_DIR,
    detached: true,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

async function waitForMetroReady(metroProcess, metroPort, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isRunning(metroProcess)) {
      throw new Error('Metro が起動の途中で終了しました');
    }
    const ready = await new Promise((resolve) => {
      const req = http.get({ host: 'localhost', port: metroPort, path: '/status', timeout: 2000 }, (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve(res.statusCode === 200 && body.includes('packager-status:running')));
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    });
    if (ready) {
      return;
    }
    await delay(READY_POLL_MS);
  }
  throw new Error('Metro(開発サーバー)の起動を確認できませんでした(タイムアウト)');
}

/**
 * app.json から bundleIdentifier・scheme を読む(タスク 9-T3。scripts/dev-state.js が使う。
 * scripts/e2e.js は独自の loadAppConfig を持ち続けており、この関数はそちらとは独立している)
 */
function loadAppConfig() {
  const appJsonPath = path.join(ROOT_DIR, 'app.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const bundleIdentifier = appJson?.expo?.ios?.bundleIdentifier;
  const scheme = appJson?.expo?.scheme;
  if (!bundleIdentifier || !scheme) {
    throw new Error('app.json に expo.ios.bundleIdentifier または expo.scheme がありません');
  }
  return { bundleIdentifier, scheme };
}

/**
 * 指定した UDID のシミュレータに bundleIdentifier のアプリがインストールされていれば、その .app の
 * パスを返す(タスク 9-T3)。インストールされていなければ null(ビルド・インストールはしない前提のため、
 * 呼び出し側はここで分かるメッセージを出して止まる)
 */
function findInstalledAppPath(udid, bundleIdentifier) {
  const result = spawnSync('xcrun', ['simctl', 'get_app_container', udid, bundleIdentifier, 'app'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

/** 指定した UDID のシミュレータが存在し、Booted でなければ起動する(タスク 9-T3) */
function bootSimulatorIfNeeded(udid) {
  const raw = execFileSync('xcrun', ['simctl', 'list', 'devices', '-j'], { encoding: 'utf8' });
  const json = JSON.parse(raw);
  const device = Object.values(json.devices)
    .flat()
    .find((candidate) => candidate.udid === udid);
  if (!device) {
    throw new Error(`シミュレータ(UDID: ${udid})が見つかりません。xcrun simctl list devices で確かめてください`);
  }
  if (device.state === 'Booted') return;
  execFileSync('xcrun', ['simctl', 'boot', udid], { stdio: 'ignore' });
  execFileSync('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'ignore' });
}

/**
 * アプリのデータとキーチェーンを消す(problem P-220 の対策と同じ考え方。タスク 9-T3)。
 * scripts/e2e.js の resetAppState と違い uninstall はしない(9-T3 はビルド・インストール済みの
 * アプリを使い回す前提のため)。アプリのローカルの保存内容は各フロー先頭の Maestro の `clearState` で消す
 */
function resetAppDataAndKeychain(udid, bundleIdentifier) {
  spawnSync('xcrun', ['simctl', 'terminate', udid, bundleIdentifier], { stdio: 'ignore' });
  execFileSync('xcrun', ['simctl', 'keychain', udid, 'reset'], { stdio: 'inherit' });
}

/** 自分が作ったプロセスグループ(-pid)に、まだプロセスが残っているか(タスク 9-T3。raw pid 版) */
function processGroupExistsByPid(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    // ESRCH: グループにプロセスが残っていない。EPERM: 残っている(送れないだけ)
    return err.code === 'EPERM';
  }
}

/**
 * ChildProcess オブジェクトを持たない別の node プロセスから、PID だけで起動済みのプロセスグループを
 * 止める(タスク 9-T3。`npm run dev:state -- stop` が、`home` を起動したプロセスの終了後に使う)。
 * stopOwnedProcess と同じ手順(signal → 待つ → 終わらなければ SIGKILL)
 */
async function stopProcessGroupByPid(pid, label, signal) {
  if (!Number.isInteger(pid)) return;
  if (!processGroupExistsByPid(pid)) {
    console.log(`${label}(PID ${pid})はすでに終了しています`);
    return;
  }
  console.log(`${label}(PID ${pid})を停止します...`);
  try {
    process.kill(-pid, signal);
  } catch {
    // すでに終了している
  }
  const stopDeadline = Date.now() + STOP_TIMEOUT_MS;
  while (processGroupExistsByPid(pid) && Date.now() < stopDeadline) {
    await delay(200);
  }
  if (!processGroupExistsByPid(pid)) return;
  console.error(`${label}(PID ${pid})が ${STOP_TIMEOUT_MS / 1000} 秒で終わらないため、SIGKILL で止めます`);
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // すでに終了している
  }
  const killDeadline = Date.now() + STOP_TIMEOUT_MS;
  while (processGroupExistsByPid(pid) && Date.now() < killDeadline) {
    await delay(200);
  }
  if (processGroupExistsByPid(pid)) {
    console.error(`${label}(PID ${pid})が残っています。ps -g ${pid} で確かめてください`);
  }
}

/** scripts/e2e.js と同じ開発クライアントの接続先 URL を組み立てる(タスク 9-T3。problem P-191 対応込み) */
function buildDevClientUrl(scheme, metroPort) {
  return `${scheme}://expo-development-client/?url=${encodeURIComponent(
    `http://localhost:${metroPort}`
  )}&disableAutoLaunch=1`;
}

module.exports = {
  FIREBASE_BIN,
  EXPO_BIN,
  METRO_PORT,
  readEmulatorProjectId,
  listEmulatorPorts,
  listRequiredPorts,
  findBusyPorts,
  formatBusyPorts,
  isRunning,
  stopOwnedProcess,
  buildFunctions,
  startEmulators,
  waitForEmulatorsReady,
  startMetro,
  waitForMetroReady,
  E2E_TEST_USER_EMAIL,
  E2E_TEST_USER_PASSWORD,
  ensureE2ETestUser,
  resetE2ETestUser,
  writeSubscriptionActive,
  writeXLinked,
  loadAppConfig,
  findInstalledAppPath,
  bootSimulatorIfNeeded,
  resetAppDataAndKeychain,
  stopProcessGroupByPid,
  buildDevClientUrl,
};
