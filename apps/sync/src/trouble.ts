/** What keeps a list from growing, in words for the status page. The next run tries again. */
export class Trouble extends Error {
  override name = 'Trouble';
}

/** A smaller question may be answered. */
export class TooMuch extends Trouble {}
