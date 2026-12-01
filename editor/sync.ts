/** The only code that talks to Orca: sends edits and takes outside writes. No `merge` on purpose:
 *  ZPL has no ids to merge by, so a conflict gets Orca's Reload/Overwrite banner instead of a guess. */
export function start() {
  const document = orca.document
  if (!document) {
    throw new Error('this file runs as a custom editor')
  }
  return document.session<string>()
}
