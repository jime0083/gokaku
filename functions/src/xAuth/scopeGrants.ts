/**
 * Pure scope-string check; no I/O, no Firestore, no HTTP.
 * `media` is the current scope name; `media.write` is its deprecated alias
 * (X's docs: existing `media.write` tokens continue to work). Either one
 * grants the ability to upload media (10-3f).
 */
export function hasMediaScope(scope: string): boolean {
  const granted = new Set(scope.split(' '));
  return granted.has('media') || granted.has('media.write');
}
