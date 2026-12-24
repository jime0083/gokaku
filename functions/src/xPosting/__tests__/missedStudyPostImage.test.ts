import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  MISSED_STUDY_POST_IMAGE_FILE_NAME,
  loadMissedStudyPostImage,
  resolveMissedStudyPostImagePath,
} from '../missedStudyPostImage';

describe('resolveMissedStudyPostImagePath (10-3d path arithmetic)', () => {
  it('walks up four levels from a compiled xPosting directory to <root>/assets/<file>', () => {
    const compiledDir = path.join('/fake', 'functions', 'lib', 'functions', 'src', 'xPosting');
    expect(resolveMissedStudyPostImagePath(compiledDir)).toBe(
      path.join('/fake', 'functions', 'assets', MISSED_STUDY_POST_IMAGE_FILE_NAME),
    );
  });

  it('resolves relative to whatever directory it is given, not a fixed absolute path', () => {
    const compiledDir = path.join('other', 'root', 'lib', 'functions', 'src', 'xPosting');
    expect(resolveMissedStudyPostImagePath(compiledDir)).toBe(
      path.join('other', 'root', 'assets', MISSED_STUDY_POST_IMAGE_FILE_NAME),
    );
  });
});

describe('loadMissedStudyPostImage (10-3d: build した lib から読める道筋)', () => {
  let packageRoot: string;
  let compiledModuleDir: string;

  beforeEach(async () => {
    packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'gokaku-media-asset-'));
    // Mirrors the real compiled shape: <packageRoot>/lib/functions/src/xPosting
    compiledModuleDir = path.join(packageRoot, 'lib', 'functions', 'src', 'xPosting');
    await fs.mkdir(compiledModuleDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(packageRoot, { recursive: true, force: true });
  });

  it('reads the exact bytes placed at <packageRoot>/assets/<file>', async () => {
    await fs.mkdir(path.join(packageRoot, 'assets'), { recursive: true });
    const expected = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);
    await fs.writeFile(
      path.join(packageRoot, 'assets', MISSED_STUDY_POST_IMAGE_FILE_NAME),
      expected,
    );

    expect(await loadMissedStudyPostImage(compiledModuleDir)).toEqual({
      kind: 'loaded',
      bytes: expected,
    });
  });

  it('returns a read failure, not a throw, when assets/ does not exist at all', async () => {
    expect(await loadMissedStudyPostImage(compiledModuleDir)).toEqual({
      kind: 'failed',
      reason: 'read_error',
    });
  });

  it('returns a read failure, not a throw, when the file is missing from an existing assets/', async () => {
    await fs.mkdir(path.join(packageRoot, 'assets'), { recursive: true });
    expect(await loadMissedStudyPostImage(compiledModuleDir)).toEqual({
      kind: 'failed',
      reason: 'read_error',
    });
  });

  it('returns a read failure, not a throw, when the asset path is a directory', async () => {
    await fs.mkdir(path.join(packageRoot, 'assets', MISSED_STUDY_POST_IMAGE_FILE_NAME), {
      recursive: true,
    });
    expect(await loadMissedStudyPostImage(compiledModuleDir)).toEqual({
      kind: 'failed',
      reason: 'read_error',
    });
  });

  it('defaults compiledModuleDir to its own __dirname when omitted', async () => {
    // Exercises the default-parameter branch; from the real __dirname (functions/src/xPosting)
    // this does not reach the repo's real assets/ (that directory sits 3 "..", not 4, above
    // __dirname in the uncompiled source tree), so it must fail safely rather than throw.
    expect(await loadMissedStudyPostImage()).toEqual({ kind: 'failed', reason: 'read_error' });
  });
});

describe('the real bundled asset (10-3d: 中身を変えずに同梱)', () => {
  it('exists at functions/assets/<file>, is non-empty, and fits the tweet_image 5 MB cap', async () => {
    // From functions/src/xPosting/__tests__, three ".." reach functions/ (confirmed against
    // the actual tsconfig rootDir/outDir shape; see missedStudyPostImage.ts's comment).
    const realAssetPath = path.join(
      __dirname,
      '..',
      '..',
      '..',
      'assets',
      MISSED_STUDY_POST_IMAGE_FILE_NAME,
    );
    const bytes = await fs.readFile(realAssetPath);
    expect(bytes.length).toBeGreaterThan(0);
    expect(bytes.length).toBeLessThanOrEqual(5 * 1024 * 1024);
    // PNG signature, confirming the file was copied byte-for-byte (not re-encoded).
    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
  });
});
