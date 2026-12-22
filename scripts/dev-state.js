#!/usr/bin/env node
/**
 * 画面の確認用の状態を1つのコマンドで作る(`npm run dev:state`。タスク 9-T3)。
 *
 * - `npm run dev:state -- home --device <UDID> [--route exam|cert] [--cert <資格のid>] [--other-name <名前>]`:
 *   指定したシミュレータで「ログイン済み・登録済み(受験または資格)・課金済み・X 連携済みでホームにいる」
 *   状態を作る。中身: ポートが空くのを待つ(scripts/wait-for-ports.js)→ Cloud Functions をビルドし
 *   Firebase Emulator・Metro を起動 → アプリのデータとキーチェーンを消す(problem P-220 対策と同じ考え方。
 *   uninstall はしない)→ 開発用 E2E ログイン(dev-e2e-login)で Maestro を使い登録 → 課金画面まで進める →
 *   Firestore に課金済み・X 連携済みを書き込む → アプリを起動し直してホームに着くことを確かめる(スクショ)
 * - `npm run dev:state -- stop`: 前の `home` が残した Firebase Emulator・Metro を PID で止める
 * - アプリのビルド・インストールはしない(済んでいる前提。入っていなければ分かるメッセージで止まる。
 *   `npx expo run:ios` 等で先にビルド・インストールしておくこと)
 * - 既存の `npm run e2e`(scripts/e2e.js)・register_and_timer/ のフローは変えない。
 *   .maestro/flows/dev_state/ に専用のフローを置き、共通で使える部品(ポート待ち・Emulator/Metro の
 *   起動・Firestore への書き込みなど)は scripts/e2e-env.js の既存の関数を使う
 * - `home` が成功した後は Emulator・Metro を動かしたまま残す(スクショを撮るため)。PID はリポジトリの
 *   外(os.tmpdir() の下の固定ファイル)に記録し、`stop` はそこから読んで PID で止める
 */

'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const env = require('./e2e-env');
const { waitUntilPortsFree } = require('./wait-for-ports');

const ROOT_DIR = path.resolve(__dirname, '..');
const FLOWS_DIR = path.join(ROOT_DIR, '.maestro', 'flows', 'dev_state');
const EMULATOR_LOG_PATH = path.join(ROOT_DIR, '.maestro', 'output', 'dev-state-emulators.log');
const SCREENSHOTS_ROOT_DIR = path.join(ROOT_DIR, '.maestro', 'screenshots', 'dev-state');
const MAESTRO_OUTPUT_PREFIX = 'gokaku-dev-state-maestro-';
/** `home` が残した Emulator・Metro の PID の記録先(リポジトリの外。固定の1ファイルなので、
 *  同時に2つの `home` は扱わない。別の `home` を始める前に `stop` で片付けること) */
const STATE_FILE_PATH = path.join(os.tmpdir(), 'gokaku-dev-state.json');
const METRO_PORT = env.METRO_PORT;
const METRO_READY_TIMEOUT_MS = 60_000;
/** Cloud Functions のビルド後に生成される shared/certifications.ts の出力先(タスク 9-T3)。
 * --cert <id> の検証・絞り込み文字列(資格名)を、ここから読んで求める(一覧をこのファイルに書き写さない) */
const FUNCTIONS_CERTIFICATIONS_PATH = path.join(ROOT_DIR, 'functions', 'lib', 'shared', 'certifications.js');

const USAGE =
  '使い方:\n' +
  '  npm run dev:state -- home --device <UDID> [--route exam|cert] [--cert <資格のid>] [--other-name <名前>]\n' +
  '  npm run dev:state -- stop\n';

/** CLI 引数(サブコマンドの後ろ)を検証して返す。不正なら Error を投げる(タスク 9-T3) */
function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === 'stop') {
    if (rest.length > 0) {
      throw new Error(`stop に余分な引数があります: ${rest.join(' ')}\n${USAGE}`);
    }
    return { command: 'stop' };
  }
  if (command !== 'home') {
    throw new Error(`最初の引数は home か stop で指定してください(指定: ${command ?? '(なし)'})\n${USAGE}`);
  }
  const options = { command: 'home', device: null, route: 'exam', certId: null, otherName: null };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const takeValue = () => {
      const value = rest[i + 1];
      if (value === undefined) throw new Error(`${arg} には値が必要です\n${USAGE}`);
      i += 1;
      return value;
    };
    if (arg === '--device') options.device = takeValue();
    else if (arg === '--route') options.route = takeValue();
    else if (arg === '--cert') options.certId = takeValue();
    else if (arg === '--other-name') options.otherName = takeValue();
    else throw new Error(`不明な引数です: ${arg}\n${USAGE}`);
  }
  if (!options.device) {
    throw new Error(`--device <UDID> を指定してください\n${USAGE}`);
  }
  if (options.route !== 'exam' && options.route !== 'cert') {
    throw new Error(`--route は exam か cert で指定してください(指定: ${options.route})\n${USAGE}`);
  }
  if (options.route === 'exam') {
    if (options.certId !== null || options.otherName !== null) {
      throw new Error(`--route exam のときは --cert・--other-name を指定しないでください\n${USAGE}`);
    }
  } else {
    if (options.certId !== null && options.otherName !== null) {
      throw new Error(`--cert と --other-name は同時に指定できません\n${USAGE}`);
    }
    if (options.certId === null && options.otherName === null) {
      throw new Error(`--route cert のときは --cert <資格のid> か --other-name <名前> を指定してください\n${USAGE}`);
    }
    if (options.otherName !== null && options.otherName.trim().length === 0) {
      throw new Error(`--other-name は空にできません\n${USAGE}`);
    }
  }
  return options;
}

/** 資格IDから shared/certifications.ts(のビルド後の出力)の資格データを引く。一覧になければ Error */
function resolveCertById(certifications, certId) {
  const cert = certifications.find((c) => c.id === certId);
  if (!cert) {
    const ids = certifications.map((c) => c.id).join(', ');
    throw new Error(`--cert に一覧にない id が指定されました: ${certId}\n一覧: ${ids}`);
  }
  return cert;
}

/** Cloud Functions のビルド後の shared/certifications.js を読む(env.buildFunctions() の後に呼ぶこと) */
function loadCertifications() {
  if (!fs.existsSync(FUNCTIONS_CERTIFICATIONS_PATH)) {
    throw new Error(`${FUNCTIONS_CERTIFICATIONS_PATH} がありません(Cloud Functions のビルドが先に必要です)`);
  }
  return require(FUNCTIONS_CERTIFICATIONS_PATH).CERTIFICATIONS;
}

function readState(filePath = STATE_FILE_PATH) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeState(state, filePath = STATE_FILE_PATH) {
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2));
}

function removeState(filePath = STATE_FILE_PATH) {
  fs.rmSync(filePath, { force: true });
}

function isCommandAvailable(command) {
  return spawnSync('which', [command], { stdio: 'ignore' }).status === 0;
}

/** .maestro/flows/dev_state/ の対象フローと、渡す env 変数を決める(route・cert の組み合わせから) */
function resolveRegisterFlow(options, cert) {
  if (options.route === 'exam') {
    return { label: '受験ルート', flowPath: path.join(FLOWS_DIR, 'register_exam_to_billing.yaml'), extraEnv: {} };
  }
  if (options.certId !== null) {
    return {
      label: `資格ルート(一覧: ${cert.name})`,
      flowPath: path.join(FLOWS_DIR, 'register_cert_list_to_billing.yaml'),
      extraEnv: { CERT_SEARCH_TEXT: cert.name, CERT_ROW_ID: options.certId },
    };
  }
  return {
    label: `資格ルート(その他: ${options.otherName})`,
    flowPath: path.join(FLOWS_DIR, 'register_cert_other_to_billing.yaml'),
    extraEnv: { CERT_OTHER_NAME: options.otherName },
  };
}

/** Maestro を1フローだけ起動する(非同期。自分専用のプロセスグループで起動し、中断時は PID で止められる) */
function startMaestro({ udid, appId, devClientUrl, appScheme, outputDir, flowPath, extraEnv }) {
  fs.rmSync(outputDir, { recursive: true, force: true });
  const envArgs = Object.entries({ APP_ID: appId, DEV_CLIENT_URL: devClientUrl, APP_SCHEME: appScheme, ...extraEnv })
    .flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  return spawn('maestro', ['--device', udid, 'test', ...envArgs, '--test-output-dir', outputDir, flowPath], {
    cwd: ROOT_DIR,
    detached: true,
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ...process.env,
      MAESTRO_CLI_NO_ANALYTICS: '1',
      MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
    },
  });
}

function waitForChild(child) {
  return new Promise((resolve) => {
    if (!env.isRunning(child)) {
      resolve(child.exitCode === 0);
      return;
    }
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
  });
}

async function runMaestroFlow(args) {
  const child = startMaestro(args);
  const passed = await waitForChild(child);
  await env.stopOwnedProcess(child, 'Maestro', 'SIGTERM');
  return passed;
}

/** Maestro の出力(<出力先>/**\/takeScreenshot/*.png)を集めて destDir へコピーする */
function collectScreenshots(outputRoot, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.png') &&
        path.basename(path.dirname(fullPath)) === 'takeScreenshot'
      ) {
        found.push(fullPath);
      }
    }
  };
  if (fs.existsSync(outputRoot)) walk(outputRoot);
  for (const file of found) {
    fs.copyFileSync(file, path.join(destDir, path.basename(file)));
  }
  return found.length;
}

async function runHome(options) {
  if (readState() !== null) {
    throw new Error(
      `すでに dev:state が動いています(${STATE_FILE_PATH})。先に \`npm run dev:state -- stop\` を実行してください`
    );
  }
  const { bundleIdentifier, scheme } = env.loadAppConfig();

  console.log('ポートが空いているか確かめています...');
  await waitUntilPortsFree(env.listRequiredPorts(METRO_PORT));

  const appPath = env.findInstalledAppPath(options.device, bundleIdentifier);
  if (!appPath) {
    throw new Error(
      `シミュレータ(${options.device})に ${bundleIdentifier} がインストールされていません。` +
        '先に `npx expo run:ios` 等でビルド・インストールしてください'
    );
  }
  const projectId = env.readEmulatorProjectId(appPath);
  if (!isCommandAvailable('maestro')) {
    throw new Error('maestro コマンドが見つかりません。Maestro をインストールしてください');
  }

  console.log('Cloud Functions をビルドしています...');
  env.buildFunctions();

  let cert = null;
  if (options.route === 'cert' && options.certId !== null) {
    cert = resolveCertById(loadCertifications(), options.certId);
  }

  console.log(`シミュレータ(${options.device})のアプリのデータとキーチェーンを消しています...`);
  env.bootSimulatorIfNeeded(options.device);
  env.resetAppDataAndKeychain(options.device, bundleIdentifier);

  const owned = { emulators: null, metro: null };
  let maestroOutputRoot = null;
  let succeeded = false;
  let interrupted = false;
  const throwIfInterrupted = () => {
    if (interrupted) throw new Error('中断したため、以降の手順を行いません');
  };
  let cleanupPromise = null;
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      await env.stopOwnedProcess(owned.metro, 'Metro(開発サーバー)', 'SIGTERM');
      await env.stopOwnedProcess(owned.emulators, 'Firebase Emulator', 'SIGINT');
    })();
    return cleanupPromise;
  };
  const onSignal = (signal) => {
    interrupted = true;
    console.error(`\n${signal} を受け取ったため中断します`);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    console.log(`Firebase Emulator(${projectId})を起動しています... (ログ: ${EMULATOR_LOG_PATH})`);
    owned.emulators = env.startEmulators(projectId, EMULATOR_LOG_PATH);
    await env.waitForEmulatorsReady(owned.emulators, EMULATOR_LOG_PATH);
    console.log('Firebase Emulator の準備ができました');
    throwIfInterrupted();

    console.log('Metro(開発サーバー)を起動しています...');
    owned.metro = env.startMetro(METRO_PORT);
    await env.waitForMetroReady(owned.metro, METRO_PORT, METRO_READY_TIMEOUT_MS);
    console.log('Metro の起動を確認しました');
    throwIfInterrupted();

    const e2eTestUserUid = await env.resetE2ETestUser(projectId);
    console.log(`開発用 E2E ログインの試験用ユーザーを作り直しました(uid=${e2eTestUserUid})`);

    const devClientUrl = env.buildDevClientUrl(scheme, METRO_PORT);
    maestroOutputRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), MAESTRO_OUTPUT_PREFIX));

    const registerFlow = resolveRegisterFlow(options, cert);
    console.log(`登録を進めています(${registerFlow.label})...`);
    throwIfInterrupted();
    const registerPassed = await runMaestroFlow({
      udid: options.device,
      appId: bundleIdentifier,
      devClientUrl,
      appScheme: scheme,
      outputDir: path.join(maestroOutputRoot, 'register'),
      flowPath: registerFlow.flowPath,
      extraEnv: registerFlow.extraEnv,
    });
    if (!registerPassed) {
      throw new Error('登録 → 課金画面までの Maestro フローが失敗しました(出力を確かめてください)');
    }

    console.log('課金済み・X 連携済みを Firestore Emulator に書き込んでいます...');
    throwIfInterrupted();
    await env.writeSubscriptionActive(projectId, e2eTestUserUid);
    await env.writeXLinked(projectId, e2eTestUserUid);

    console.log('アプリを起動し直し、ホームに着くことを確かめています...');
    throwIfInterrupted();
    const homePassed = await runMaestroFlow({
      udid: options.device,
      appId: bundleIdentifier,
      devClientUrl,
      appScheme: scheme,
      outputDir: path.join(maestroOutputRoot, 'home'),
      flowPath: path.join(FLOWS_DIR, 'launch_to_home.yaml'),
      extraEnv: {},
    });
    if (!homePassed) {
      throw new Error('ホームに着くことを確かめる Maestro フローが失敗しました(出力を確かめてください)');
    }

    const screenshotDir = path.join(
      SCREENSHOTS_ROOT_DIR,
      options.route === 'exam' ? 'exam' : options.certId !== null ? options.certId : 'other'
    );
    const screenshotCount = collectScreenshots(maestroOutputRoot, screenshotDir);
    console.log(`スクリーンショット: ${screenshotCount}枚 -> ${screenshotDir}`);

    writeState({
      emulatorPid: owned.emulators.pid,
      metroPid: owned.metro.pid,
      projectId,
      startedAt: new Date().toISOString(),
    });
    succeeded = true;
    console.log(
      'ホームまで進みました。Emulator・Metro は動かしたままにしています。\n' +
        '確認が終わったら `npm run dev:state -- stop` で止めてください'
    );
    // 成功したときだけ、Emulator・Metro の子プロセスの参照を外す(detached で起動しているため OS 上は
    // 動き続けるが、参照したままだと Node のイベントループがこのプロセスの終了を待ち続けてしまう。
    // `stop` が PID で別途止めるので、ここで参照を外してこのプロセス自体は終われるようにする)
    owned.emulators.unref();
    owned.metro.unref();
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (maestroOutputRoot && fs.existsSync(maestroOutputRoot)) {
      if (succeeded) {
        fs.rmSync(maestroOutputRoot, { recursive: true, force: true });
      } else {
        console.log(`Maestro の一時的な出力を、調べられるよう残しています: ${maestroOutputRoot}`);
      }
    }
    if (!succeeded) {
      await cleanup();
    }
  }
}

async function runStop() {
  const state = readState();
  if (!state) {
    console.log('dev:state は動いていません(何もしません)');
    return;
  }
  await env.stopProcessGroupByPid(state.metroPid, 'Metro(開発サーバー)', 'SIGTERM');
  await env.stopProcessGroupByPid(state.emulatorPid, 'Firebase Emulator', 'SIGINT');
  const busy = env.findBusyPorts(env.listRequiredPorts(METRO_PORT));
  if (busy.length > 0) {
    throw new Error(`停止させましたが、まだ使われているポートがあります:\n${env.formatBusyPorts(busy)}`);
  }
  removeState();
  console.log('Emulator・Metro を停止し、ポートが空いたことを確認しました');
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message || err);
    process.exitCode = 1;
    return;
  }
  try {
    if (options.command === 'stop') {
      await runStop();
    } else {
      await runHome(options);
    }
  } catch (err) {
    console.error(err.message || err);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  parseArgs,
  resolveCertById,
  resolveRegisterFlow,
  readState,
  writeState,
  removeState,
  STATE_FILE_PATH,
};
