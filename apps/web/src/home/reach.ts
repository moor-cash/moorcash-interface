/** Where Moor runs today: a count for the line, and the names for the note beside it. */
export function reach(chains: string[]) {
  const last = chains.at(-1);
  if (!last) return null;
  const names = chains.length > 1 ? `${chains.slice(0, -1).join(', ')} and ${last}` : last;
  return {
    text: `Live on ${chains.length > 1 ? chains.length : last} today.`,
    tip: `${names}, with more to come. You pick the network in the token list.`,
  };
}
