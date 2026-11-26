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
  if (!projectId.startsWith('demo-')) {
    throw new Error(`Emulator 専用ではない projectId です(${projectId})。E2E では使いません`);
  }
  return projectId;
}

/** 確かめるポートの一覧(Metro と、firebase.json の Emulator のポート) */
function listRequiredPorts(metroPort) {
  const emulators = readEmulatorsConfig();
  const ports = [{ label: 'Metro', port: metroPort }];
  for (const { label, keys } of EMULATOR_PORT_KEYS) {
    const port = keys.reduce((value, key) => value?.[key], emulators);
    if (typeof port !== 'number') {
      throw new Error(`firebase.json に emulators.${keys.join('.')} がありません`);
    }
    ports.push({ label, port });
  }
  return ports;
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

module.exports = {
  FIREBASE_BIN,
  EXPO_BIN,
  readEmulatorProjectId,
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
};
