import { hasMediaScope } from '../scopeGrants';

describe('hasMediaScope', () => {
  it.each([
    'tweet.read tweet.write users.read offline.access media',
    'tweet.read tweet.write users.read offline.access media.write',
    'media',
    'media.write',
  ])('returns true when the scope string includes %s', (scope) => {
    expect(hasMediaScope(scope)).toBe(true);
  });

  it.each([
    'tweet.read tweet.write users.read offline.access',
    'tweet.read tweet.write users.read offline.access medias',
    'tweet.read tweet.write users.read offline.access media.extra',
    '',
  ])('returns false when the scope string does not include media (%s)', (scope) => {
    expect(hasMediaScope(scope)).toBe(false);
  });
});
