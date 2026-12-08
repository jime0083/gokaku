/// <reference types="node" />
import fs from 'fs';
import path from 'path';

import { GOOGLE_SANS_LICENSE_TEXT } from '../googleSansLicense';

// assets/fonts/OFL.txt (3-11g で同梱、3-11h/P-207 で google/fonts の原本と完全一致させた) との
// ズレを検知する。OFL.txt が更新されたら、このテストが落ちて googleSansLicense.ts の更新を促す。
it('matches assets/fonts/OFL.txt exactly (CRLF normalized to LF)', () => {
  const ofl = fs.readFileSync(path.join(__dirname, '../../../../assets/fonts/OFL.txt'), 'utf8')
    .replace(/\r\n/g, '\n');
  expect(GOOGLE_SANS_LICENSE_TEXT).toBe(ofl);
});

it('starts with the copyright notice and includes the SIL Open Font License heading', () => {
  expect(GOOGLE_SANS_LICENSE_TEXT.startsWith('Copyright 2025 The Google Sans Project Authors')).toBe(true);
  expect(GOOGLE_SANS_LICENSE_TEXT).toContain('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007');
});
