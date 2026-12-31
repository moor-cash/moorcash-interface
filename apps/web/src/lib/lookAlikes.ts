/** Cyrillic and Greek letters that look like a Latin one, small or capital, each beside the one it passes for. */
const PAIRS =
  'аa вb сc ԁd еe ѕs һh нh іi јj кk ӏl мm оo рp ԛq тt уy ѵv ԝw хx ԍg ' +
  'αa βb εe ζz ηh ιi κk μm νn οo ρp τt υy χx ϲc ϳj';
const LATIN = new Map(PAIRS.split(' ').map(([other, latin]) => [other!, latin!]));

/** Text as somebody reads it who takes it for Latin: other alphabets' twins of its letters, without accents. */
export const readAsLatin = (text: string) =>
  Array.from(text.normalize('NFKD').replace(/\p{M}/gu, ''), (char) => {
    const small = char.toLowerCase();
    const latin = LATIN.get(small);
    if (!latin) return char;
    return small === char ? latin : latin.toUpperCase();
  }).join('');
