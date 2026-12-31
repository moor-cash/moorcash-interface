/** What keeps a list from growing, or had to be got around, in words for `/health`. The next run tries again. */
export class Trouble extends Error {
  override name = 'Trouble';
}

/** A smaller question may be answered. */
export class TooMuch extends Trouble {}
