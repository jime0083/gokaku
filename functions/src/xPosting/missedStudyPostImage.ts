/**
 * Reads the bundled "missed study" post image from disk (requirements 12章
 * 10-3). The image is deployed as part of the Functions bundle under
 * `functions/assets/` (not Cloud Storage; 2026-12-25 decision). Reading
 * never throws: a missing or unreadable file is a MissedStudyPostImageResult
 * failure, so the caller (10-3e) can post without an image.
 *
 * 10-3x: 10-3(画像付き投稿)は 2026-12-25 ユーザー決定で却下。10-3e(この部品を投稿の流れに
 * つなぐタスク)は取り込まれておらず、この部品はどこからも呼ばれていない。コードは残す方針。
 *
 * Path arithmetic: tsc compiles this file (functions/src/xPosting/...) with
 * rootDir ".." and outDir "lib" (functions/tsconfig.build.json), so at
 * runtime it lives at functions/lib/functions/src/xPosting/*.js. From that
 * directory, four ".." segments reach the Functions package root
 * (functions/), where `assets/` sits alongside `lib/`. This matches
 * package.json's main (lib/functions/src/index.js) and is covered by a
 * fixture-based test (no build step required to exercise it), not by a
 * fixed assumption checked only indirectly.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

const PACKAGE_ROOT_UP_SEGMENTS = ['..', '..', '..', '..'] as const;
const ASSET_DIR_NAME = 'assets';

export const MISSED_STUDY_POST_IMAGE_FILE_NAME = 'missed-study-post.png';

export type MissedStudyPostImageResult =
  | { readonly kind: 'loaded'; readonly bytes: Buffer }
  | { readonly kind: 'failed'; readonly reason: 'read_error' };

/** Pure path arithmetic from a compiled-module directory to the asset file. */
export function resolveMissedStudyPostImagePath(compiledModuleDir: string): string {
  return path.join(
    compiledModuleDir,
    ...PACKAGE_ROOT_UP_SEGMENTS,
    ASSET_DIR_NAME,
    MISSED_STUDY_POST_IMAGE_FILE_NAME,
  );
}

/**
 * `compiledModuleDir` defaults to this module's own directory (`__dirname`),
 * which at runtime is the compiled `lib/functions/src/xPosting` directory.
 */
export async function loadMissedStudyPostImage(
  compiledModuleDir: string = __dirname,
): Promise<MissedStudyPostImageResult> {
  try {
    const bytes = await fs.readFile(resolveMissedStudyPostImagePath(compiledModuleDir));
    return { kind: 'loaded', bytes };
  } catch {
    return { kind: 'failed', reason: 'read_error' };
  }
}
