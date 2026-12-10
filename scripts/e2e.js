#!/usr/bin/env node
/**
 * Maestro E2E の実行ハーネス(`npm run e2e`)。毎回まっさらな状態で流す(problem P-151・タスク 3-E2E-0)。
 *
 * - 対象シミュレータは .maestro/devices.json(機種名+iOSバージョン)で指定する。UDID はマシンごとに
 *   変わるため、実行時に `xcrun simctl list devices` から解決する(ハードコードしない)
 * - appId・接続先 URL は app.json(expo.ios.bundleIdentifier / expo.scheme)から読み、
 *   .maestro/flows/ のフローには `-e` で渡す(フロー側に直書きしない)
 * - 始める前に Metro・Emulator のポートが空いていることを確かめる。使われていれば、使っているプロセス
 *   (PID・コマンド)を表示し、何も変えずに止まる(別プロジェクトの Metro・Emulator を自分のものと取り違えない)
 * - 各シミュレータ(devices.json のものだけ)の gokaku のアプリを消してキーチェーンを初期化し、ビルド済みの
 *   .app を入れ直す(iOS はアプリを消してもキーチェーンに Firebase Auth のログインが残るため)
 * - gokaku の Firebase Emulator(Emulator 専用 projectId。データは読み込まない)と Metro を自分で起動し、
 *   終了時(失敗・Ctrl+C を含む)に自分が起動した PID で止める
 * - Maestro の出力(--test-output-dir)はリポジトリの外(os.tmpdir() の下に実行ごとに作る場所)に書く。
 *   Metro はリポジトリ全体を監視しており、出力の PNG・JSON が書かれるたびに HMR の update-start を送るため、
 *   開発ビルドが画面上端に「Refreshing...」の帯を出し、直後のタップが帯に当たって失われる(problem P-016)。
 *   スクリーンショットは各機種の Maestro が終わった後に .maestro/screenshots/<機種>/ へ集める。
 *   一時的な出力は、全機種が緑なら消し、失敗・中断のときは調べられるよう残して場所を表示する
 * - アプリは Expo の開発ビルド(expo-dev-client。Expo Go 不可)。ビルド自体はこのスクリプトでは行わない
 *   (事前に `npx expo run:ios` 等でビルドしておくこと)
 * - 「登録 → 課金/ホーム」「タイマー」の通し(タスク 8-6f-2)は、途中で Emulator に「契約中」
 *   「X 連携済み」を書き込む必要があるため、.maestro/flows/ 直下のフロー(1回の `maestro test` で
 *   まとめて流す)とは別に、.maestro/flows/register_and_timer/ の各ファイルを段ごとに別の
 *   `maestro test` で流し、段の間で scripts/e2e-env.js の writeSubscriptionActive・writeXLinked を呼ぶ
 *   (buildRegisterAndTimerStages)。register_and_timer/ はサブディレクトリなので、既定の
 *   「.maestro/flows/ 直下の .yaml を全部流す」には含まれない(resolveFlowPaths)
 *
 * 使い方: `npm run e2e`(全フロー + register_and_timer の通し) /
 *        `npm run e2e -- home_screen.yaml`(.maestro/flows/ 直下の指定したフローだけ) /
 *        `npm run e2e -- register_and_timer`(register_and_timer の通しだけ)
 */

'use strict';

const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const env = require('./e2e-env');

const ROOT_DIR = path.resolve(__dirname, '..');
const APP_JSON_PATH = path.join(ROOT_DIR, 'app.json');
const DEVICES_JSON_PATH = path.join(ROOT_DIR, '.maestro', 'devices.json');
const FLOWS_DIR = path.join(ROOT_DIR, '.maestro', 'flows');
/** タスク 8-6f-2 の「登録 → 課金/ホーム」「タイマー」の通し(段ごとに分けたフロー)の置き場所 */
const REGISTER_AND_TIMER_DIR = path.join(FLOWS_DIR, 'register_and_timer');
const REGISTER_AND_TIMER_SEQUENCE_NAME = 'register_and_timer';
const SCREENSHOTS_ROOT_DIR = path.join(ROOT_DIR, '.maestro', 'screenshots');
/** Emulator のログはリポジトリ内に置く(.log は Metro の監視の対象外なので HMR を起こさない) */
const EMULATOR_LOG_PATH = path.join(ROOT_DIR, '.maestro', 'output', 'firebase-emulators.log');
/** 実行ごとの Maestro の出力の置き場所の接頭辞(os.tmpdir() の下に作る。problem P-016) */
const MAESTRO_OUTPUT_PREFIX = 'gokaku-e2e-maestro-';

/**
 * gokaku の Metro のポート。別プロジェクトの Metro(既定の 8081)と重ならない番号にしている(problem P-190)。
 * package.json の start・ios(expo start / expo run:ios の --port)と同じ値にすること
 */
const METRO_PORT = 8181;
const METRO_READY_TIMEOUT_MS = 60_000;

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+|-+$)/g, '');
}

function loadAppConfig() {
  const appJson = readJson(APP_JSON_PATH);
  const bundleIdentifier = appJson?.expo?.ios?.bundleIdentifier;
  const scheme = appJson?.expo?.scheme;
  if (!bundleIdentifier || !scheme) {
    throw new Error('app.json に expo.ios.bundleIdentifier または expo.scheme がありません');
  }
  return { bundleIdentifier, scheme };
}

function loadDevices() {
  const config = readJson(DEVICES_JSON_PATH);
  if (!Array.isArray(config.devices) || config.devices.length === 0) {
    throw new Error(`${DEVICES_JSON_PATH} に devices が定義されていません`);
  }
  return config.devices.map((device) => ({ ...device, slug: slugify(device.name) }));
}

function listSimulators() {
  const raw = execFileSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], {
    encoding: 'utf8',
  });
  const json = JSON.parse(raw);
  const simulators = [];
  for (const [runtime, devices] of Object.entries(json.devices)) {
    for (const device of devices) {
      simulators.push({ runtime, ...device });
    }
  }
  return simulators;
}

function resolveUdid(device, simulators) {
  const runtimeSuffix = `iOS-${device.osVersion.replace(/\./g, '-')}`;
  const match = simulators.find(
    (sim) => sim.name === device.name && sim.runtime.endsWith(runtimeSuffix)
  );
  if (!match) {
    throw new Error(
      `シミュレータ "${device.name}" (iOS ${device.osVersion}) が見つかりません。Xcode で作成してください`
    );
  }
  return match.udid;
}

function bootSimulatorIfNeeded(udid, simulators) {
  const sim = simulators.find((candidate) => candidate.udid === udid);
  if (sim && sim.state === 'Booted') {
    return;
  }
  execFileSync('xcrun', ['simctl', 'boot', udid], { stdio: 'ignore' });
  execFileSync('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdio: 'ignore' });
}

/** DerivedData から bundleIdentifier の一致する Debug 用シミュレータビルド(.app)を探す */
function findBuiltApp(bundleIdentifier) {
  const derivedDataDir = path.join(os.homedir(), 'Library', 'Developer', 'Xcode', 'DerivedData');
  if (!fs.existsSync(derivedDataDir)) {
    return null;
  }
  for (const entry of fs.readdirSync(derivedDataDir)) {
    const productsDir = path.join(derivedDataDir, entry, 'Build', 'Products', 'Debug-iphonesimulator');
    if (!fs.existsSync(productsDir)) {
      continue;
    }
    for (const candidate of fs.readdirSync(productsDir)) {
      if (!candidate.endsWith('.app')) {
        continue;
      }
      const appPath = path.join(productsDir, candidate);
      const infoPlistPath = path.join(appPath, 'Info.plist');
      if (!fs.existsSync(infoPlistPath)) {
        continue;
      }
      const result = spawnSync(
        '/usr/libexec/PlistBuddy',
        ['-c', 'Print :CFBundleIdentifier', infoPlistPath],
        { encoding: 'utf8' }
      );
      if (result.status === 0 && result.stdout.trim() === bundleIdentifier) {
        return appPath;
      }
    }
  }
  return null;
}

function terminateApp(udid, bundleIdentifier) {
  // 動いていなければ失敗するが、止める対象がないだけなので結果は見ない
  spawnSync('xcrun', ['simctl', 'terminate', udid, bundleIdentifier], { stdio: 'ignore' });
}

/**
 * 未ログインの状態から始めるため、アプリを消し(アプリのデータ・保存内容ごと)、シミュレータのキーチェーンを
 * 初期化する。キーチェーンの初期化は、アプリを消しても残る Firebase Auth のログインを消すため。
 * 対象は devices.json で指定したシミュレータだけ(udid で指定する)
 */
function resetAppState(udid, bundleIdentifier) {
  terminateApp(udid, bundleIdentifier);
  execFileSync('xcrun', ['simctl', 'uninstall', udid, bundleIdentifier], { stdio: 'inherit' });
  execFileSync('xcrun', ['simctl', 'keychain', udid, 'reset'], { stdio: 'inherit' });
}

function installApp(udid, appPath) {
  execFileSync('xcrun', ['simctl', 'install', udid, appPath], { stdio: 'inherit' });
}

/** Maestro を起動する。終了を待つ間も Ctrl+C を受け取れるよう、非同期で起動する */
function startMaestro({ udid, appId, devClientUrl, appScheme, outputDir, isPrimary, flowPaths }) {
  fs.rmSync(outputDir, { recursive: true, force: true });
  return spawn(
    'maestro',
    [
      '--device',
      udid,
      'test',
      '-e',
      `APP_ID=${appId}`,
      '-e',
      `DEV_CLIENT_URL=${devClientUrl}`,
      '-e',
      `APP_SCHEME=${appScheme}`,
      '--test-output-dir',
      outputDir,
      // single-device タグのフロー(2機種で確認する必要がないもの)は primary の機種だけで実行する
      ...(isPrimary ? [] : ['--exclude-tags', 'single-device']),
      ...flowPaths,
    ],
    {
      cwd: ROOT_DIR,
      // 自分専用のプロセスグループで起動し、中断時はこのスクリプトが PID で止める
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: {
        ...process.env,
        // Maestro は既定で匿名の利用統計を送信するため無効化する
        MAESTRO_CLI_NO_ANALYTICS: '1',
        MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
      },
    }
  );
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

/**
 * Maestro の出力をリポジトリの外(Metro の監視の外)に、実行ごとの場所として作る(problem P-016)。
 * 万一リポジトリの中になる設定(TMPDIR など)なら、フローを流さずに止まる
 */
function createMaestroOutputRoot() {
  const outputRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), MAESTRO_OUTPUT_PREFIX));
  const relative = path.relative(fs.realpathSync(ROOT_DIR), outputRoot);
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
    fs.rmSync(outputRoot, { recursive: true, force: true });
    throw new Error(
      `Maestro の出力先(${outputRoot})がリポジトリの中です。Metro が出力の書き込みを変更として扱うため使いません(problem P-016)`
    );
  }
  return outputRoot;
}

/**
 * 一時的な Maestro の出力を片付ける。全機種が緑なら消し、失敗・中断なら調べられるよう残す。
 * どちらにしたかを表示する
 */
function finishMaestroOutputRoot(outputRoot, allPassed) {
  if (!outputRoot || !fs.existsSync(outputRoot)) {
    return;
  }
  if (allPassed) {
    fs.rmSync(outputRoot, { recursive: true, force: true });
    console.log(`Maestro の一時的な出力(${outputRoot})は、すべて緑のため削除しました`);
    return;
  }
  console.log(
    `Maestro の一時的な出力を、調べられるよう残しています: ${outputRoot}\n` +
      '  (調べ終わったら削除してください。OS の一時ディレクトリの下にあります)'
  );
}

/** Maestro の出力(<一時的な出力>/<device>/<timestamp>/<flow>/takeScreenshot/*.png)を
 *  確認しやすい固定パス(.maestro/screenshots/<device>/)へコピーする */
function collectScreenshots(outputDir, destDir) {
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
  if (fs.existsSync(outputDir)) {
    walk(outputDir);
  }
  for (const file of found) {
    fs.copyFileSync(file, path.join(destDir, path.basename(file)));
  }
  return found.length;
}

/**
 * 引数のフロー名(.maestro/flows/ 直下のファイル名)を検証してパスにする。指定がなければ
 * .maestro/flows/ 直下の .yaml を全部(register_and_timer/ 等のサブディレクトリは含まない。
 * サブディレクトリの扱いは main() の shouldRunRegisterAndTimerSequence に分けている)
 */
function resolveFlowPaths(args) {
  if (args.length === 0) {
    return listTopLevelFlowFiles();
  }
  return args.map((name) => {
    const flowPath = path.join(FLOWS_DIR, name);
    if (path.basename(name) !== name || !name.endsWith('.yaml') || !fs.existsSync(flowPath)) {
      throw new Error(`.maestro/flows/ にフロー "${name}" がありません(ファイル名で指定してください)`);
    }
    return flowPath;
  });
}

/** .maestro/flows/ 直下(サブディレクトリを除く)の .yaml ファイルのパス一覧 */
function listTopLevelFlowFiles() {
  return fs
    .readdirSync(FLOWS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.yaml'))
    .map((entry) => path.join(FLOWS_DIR, entry.name));
}

/**
 * タスク 8-6f-2「登録 → 課金/ホーム」「タイマー」の通しの段。flow は
 * .maestro/flows/register_and_timer/ のファイル名(別の `maestro test` で単独に流す)、
 * write は scripts/e2e-env.js の Emulator への書き込み(このスクリプトが段の間に直接呼ぶ)。
 * P-211(8-6f-0)の「エラー系は iPhone SE のみ」を満たすため、X 連携の通信エラーで
 * 「再試行」を押し直す段(02b)は primary(SE)の機種だけに加える
 */
function buildRegisterAndTimerStages(isPrimary) {
  const stages = [
    { kind: 'flow', file: '01_register_to_billing.yaml' },
    { kind: 'write', action: 'subscriptionActive' },
    { kind: 'flow', file: '02_billing_to_xlink.yaml' },
  ];
  if (isPrimary) {
    stages.push({ kind: 'flow', file: '02b_xlink_retry_error.yaml' });
  }
  stages.push({ kind: 'write', action: 'xLinked' });
  stages.push({ kind: 'flow', file: '03_home_timer.yaml' });
  return stages;
}

function isCommandAvailable(command) {
  return spawnSync('which', [command], { stdio: 'ignore' }).status === 0;
}

/**
 * フローを流す前の前提を確かめる。整っていなければ理由を返す(何も変えずに止まるため、
 * シミュレータ・プロセスに触れる前に呼ぶ)
 */
function checkPrerequisites(bundleIdentifier, devices) {
  const busyPorts = env.findBusyPorts(env.listRequiredPorts(METRO_PORT));
  if (busyPorts.length > 0) {
    return {
      error:
        'Metro・Emulator のポートが使われています。別のプロジェクトのものを取り違えないよう、フローを流さずに止まります。\n' +
        '使っているプロセスを止めてから、もう一度実行してください:\n' +
        env.formatBusyPorts(busyPorts),
    };
  }
  for (const [label, file] of [
    ['Firebase CLI', env.FIREBASE_BIN],
    ['Expo CLI', env.EXPO_BIN],
  ]) {
    if (!fs.existsSync(file)) {
      return { error: `${label} が見つかりません(${file})。npm install を実行してください` };
    }
  }
  if (!isCommandAvailable('maestro')) {
    return { error: 'maestro コマンドが見つかりません。Maestro をインストールしてください' };
  }
  const appPath = findBuiltApp(bundleIdentifier);
  if (!appPath) {
    return {
      error:
        `ビルド済みの .app (bundle id: ${bundleIdentifier}) が DerivedData の Debug-iphonesimulator に見つかりません。` +
        '先に `npx expo run:ios` でビルドしてください',
    };
  }
  // 入れる .app の中の Firebase 設定が Emulator 専用であることを確かめる(本番につながるビルドでは流さない)
  const projectId = env.readEmulatorProjectId(appPath);
  const simulators = listSimulators();
  const targets = devices.map((device) => ({ device, udid: resolveUdid(device, simulators) }));
  return { appPath, projectId, targets };
}

async function main() {
  const rawArgs = process.argv.slice(2);
  // `npm run e2e -- register_and_timer`: register_and_timer/ の通しだけを流す(flows 直下は流さない)
  const runSequenceOnly = rawArgs.length === 1 && rawArgs[0] === REGISTER_AND_TIMER_SEQUENCE_NAME;
  const flowPaths = runSequenceOnly ? [] : resolveFlowPaths(rawArgs);
  // 引数なし(全フロー)のときだけ register_and_timer/ の通しも流す。特定のフローだけを指定した
  // ときは対象外(動かす試験用ユーザーの状態を増やさない。register_and_timer という名前を
  // 指定したときは runSequenceOnly で上の分岐に入る)
  const shouldRunRegisterAndTimerSequence = runSequenceOnly || rawArgs.length === 0;
  const { bundleIdentifier, scheme } = loadAppConfig();
  const devices = loadDevices();

  const prerequisites = checkPrerequisites(bundleIdentifier, devices);
  if (prerequisites.error) {
    console.error(prerequisites.error);
    process.exitCode = 1;
    return;
  }
  const { appPath, projectId, targets } = prerequisites;
  console.log(`対象アプリ: ${appPath}`);

  const owned = { emulators: null, metro: null, maestro: null };
  let maestroOutputRoot = null;
  // 全機種が緑と分かるまでは、一時的な出力を残す扱いにする(失敗・中断のときは残る)
  let allPassed = false;
  let interrupted = false;
  const throwIfInterrupted = () => {
    if (interrupted) {
      throw new Error('中断したため、以降の手順を行いません');
    }
  };
  let cleanupPromise = null;
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      await env.stopOwnedProcess(owned.maestro, 'Maestro', 'SIGTERM');
      await env.stopOwnedProcess(owned.metro, 'Metro(開発サーバー)', 'SIGTERM');
      // Firebase CLI は SIGINT で各 Emulator を片付けてから終わる
      await env.stopOwnedProcess(owned.emulators, 'Firebase Emulator', 'SIGINT');
      // Maestro を止めた後に片付ける(書き込みの途中で消さないため)
      finishMaestroOutputRoot(maestroOutputRoot, allPassed);
    })();
    return cleanupPromise;
  };
  const onSignal = (signal) => {
    interrupted = true;
    console.error(`\n${signal} を受け取ったため中断します`);
    cleanup().finally(() => process.exit(130));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  let devicesPassed = true;
  try {
    maestroOutputRoot = createMaestroOutputRoot();
    console.log(`Maestro の出力先(リポジトリの外): ${maestroOutputRoot}`);

    for (const { device, udid } of targets) {
      console.log(`${device.name} (iOS ${device.osVersion}, ${udid}) のアプリを入れ直し、未ログインにします`);
      throwIfInterrupted();
      bootSimulatorIfNeeded(udid, listSimulators());
      resetAppState(udid, bundleIdentifier);
      installApp(udid, appPath);
    }

    console.log('Cloud Functions をビルドしています...');
    env.buildFunctions();
    throwIfInterrupted();
    console.log(`Firebase Emulator(${projectId})を起動しています... (ログ: ${EMULATOR_LOG_PATH})`);
    owned.emulators = env.startEmulators(projectId, EMULATOR_LOG_PATH);
    await env.waitForEmulatorsReady(owned.emulators, EMULATOR_LOG_PATH);
    console.log('Firebase Emulator の準備ができました');

    throwIfInterrupted();
    console.log('Metro(開発サーバー)を起動しています...');
    owned.metro = env.startMetro(METRO_PORT);
    await env.waitForMetroReady(owned.metro, METRO_PORT, METRO_READY_TIMEOUT_MS);
    console.log('Metro の起動を確認しました');

    // disableAutoLaunch=1: 開発メニューを自動で開かせない(expo-dev-launcher が URL を開いた時点で
    // EXDevMenuShowsAtLaunch・EXDevMenuIsOnboardingFinished を書き換える)。入れ直し・clearState の直後は
    // EXDevMenuShowsAtLaunch が既定の true に戻り、開発メニューのシートが画面を覆うため(problem P-191)。
    // シートの閉じるボタンの名前は端末の言語で変わる(Close / 閉じる)ので、フロー側で閉じる方式にはしない
    const devClientUrl = `${scheme}://expo-development-client/?url=${encodeURIComponent(
      `http://localhost:${METRO_PORT}`
    )}&disableAutoLaunch=1`;

    for (const { device, udid } of targets) {
      throwIfInterrupted();
      console.log(`\n=== ${device.name} (iOS ${device.osVersion}) ===`);
      const outputDir = path.join(maestroOutputRoot, device.slug);
      let devicePassed = true;

      if (flowPaths.length > 0) {
        const maestro = startMaestro({
          udid,
          appId: bundleIdentifier,
          devClientUrl,
          appScheme: scheme,
          outputDir,
          isPrimary: device.primary === true,
          flowPaths,
        });
        owned.maestro = maestro;
        const passed = await waitForChild(maestro);
        // Maestro が終わった後も同じプロセスグループに残った子プロセス(xcodebuild・driver など)を止める
        await env.stopOwnedProcess(maestro, 'Maestro', 'SIGTERM');
        owned.maestro = null;
        devicePassed = devicePassed && passed;
      }

      if (shouldRunRegisterAndTimerSequence) {
        // 「登録 → 課金/ホーム」「タイマー」の通し(8-6f-2)。段ごとに別の `maestro test` を起動し、
        // 段の間で Emulator に書き込む(アプリは launchApp の stopApp を使い分けて同じプロセスを保つ・
        // 起動し直す)。段の出力は outputDir の下に集め、最後に collectScreenshots が1回でまとめて拾う。
        //
        // dev-e2e-login.tsx(8-6f-1)が使う試験用ユーザーは固定のメールアドレス1つのため、機種をまたいで
        // 使い回すと1機種目で登録・契約・X 連携済みにした状態がそのまま残り、2機種目は登録済みの
        // アカウントとしてログインしてしまう(1回目の実行で確認済み)。機種ごとに作り直し、
        // この機種のためだけの新しい uid を使う
        const e2eTestUserUid = await env.resetE2ETestUser(projectId);
        console.log(
          `${device.name}: 開発用 E2E ログインの試験用ユーザーを Auth Emulator に作り直しました(uid=${e2eTestUserUid})`
        );
        // ある段が FAIL したら、後の段(Emulator への書き込みや次の maestro test)は流さずに止める。
        // 後の段は前の段が正しく終わっている前提(画面の状態・Emulator への書き込み)のため、続けても
        // 無意味な FAIL が積み重なるだけで、デバッグ出力だけが増える(8-6f-2 差し戻しで確認)
        for (const stage of buildRegisterAndTimerStages(device.primary === true)) {
          if (!devicePassed) break;
          throwIfInterrupted();
          if (stage.kind === 'write') {
            if (stage.action === 'subscriptionActive') {
              await env.writeSubscriptionActive(projectId, e2eTestUserUid);
            } else {
              await env.writeXLinked(projectId, e2eTestUserUid);
            }
            continue;
          }
          const stageOutputDir = path.join(
            outputDir,
            REGISTER_AND_TIMER_SEQUENCE_NAME,
            path.basename(stage.file, '.yaml')
          );
          const maestro = startMaestro({
            udid,
            appId: bundleIdentifier,
            devClientUrl,
            appScheme: scheme,
            outputDir: stageOutputDir,
            isPrimary: true, // register_and_timer/ のファイルは single-device タグを使わないため関係ない
            flowPaths: [path.join(REGISTER_AND_TIMER_DIR, stage.file)],
          });
          owned.maestro = maestro;
          const passed = await waitForChild(maestro);
          await env.stopOwnedProcess(maestro, 'Maestro', 'SIGTERM');
          owned.maestro = null;
          devicePassed = devicePassed && passed;
        }
      }

      const screenshotDir = path.join(SCREENSHOTS_ROOT_DIR, device.slug);
      const screenshotCount = collectScreenshots(outputDir, screenshotDir);
      const ok = devicePassed && screenshotCount > 0;
      console.log(
        `${device.name}: ${ok ? 'PASS' : 'FAIL'} (screenshots: ${screenshotCount} -> ${screenshotDir})`
      );
      devicesPassed = devicesPassed && ok;
    }
    allPassed = devicesPassed;
  } finally {
    console.log('');
    await cleanup();
    for (const { udid } of targets) {
      terminateApp(udid, bundleIdentifier);
    }
  }

  process.exitCode = allPassed ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
