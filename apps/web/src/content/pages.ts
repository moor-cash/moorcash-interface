import { getAddress, type Address } from 'viem';

import { SWAPS_BETWEEN_CHAINS } from '../lib/crossingsAt';
import { SWAPS_TO_SOLANA } from '../lib/poolChains';
import { usernamesOn } from '../lib/usernames';
import { parseMarkdown, type Block } from './parse';
import privacySource from './legal/privacy-policy.md?raw';
import termsSource from './legal/terms-of-use.md?raw';

export interface LegalPage {
  path: string;
  title: string;
  updated: string;
  blocks: Block[];
}

export interface DocPage {
  slug: string;
  path: string;
  title: string;
  description: string;
  group: string;
  order: number;
  blocks: Block[];
}

const LAST_UPDATED = 'Last Updated:';

/** What a build may be without, by the name its passages carry. */
type Features = Record<'usernames' | 'swaps to solana' | 'swaps between chains', boolean>;
const PASSAGE = /<!-- with ([a-z ]+) -->\n([^]*?)(?:<!-- without \1 -->\n([^]*?))?<!-- end -->\n/g;

/** Keeps the pages true of a build: what they say about a feature appears only where it has that feature. */
export function passagesFor(source: string, has: Features): string {
  return source
    .replaceAll('\r', '')
    .replace(PASSAGE, (_, feature: keyof Features, on: string, off: string | undefined) =>
      has[feature] ? on : (off ?? ''),
    );
}

const inThisBuild = (source: string) =>
  passagesFor(source, {
    usernames: usernamesOn(),
    'swaps to solana': SWAPS_TO_SOLANA,
    'swaps between chains': SWAPS_BETWEEN_CHAINS,
  });

/** A legal file opens with its title (H1) and a "Last Updated" line; the page draws both itself, above the text. */
export function legalPage(path: string, source: string): LegalPage {
  const { blocks } = parseMarkdown(inThisBuild(source));
  const titleBlock = blocks.find((b) => b.type === 'heading' && b.level === 1);
  const dateBlock = blocks.find((b) => b.type === 'paragraph' && b.text.startsWith(LAST_UPDATED));
  return {
    path,
    title: titleBlock?.type === 'heading' ? titleBlock.text : '',
    updated:
      dateBlock?.type === 'paragraph' ? dateBlock.text.slice(LAST_UPDATED.length).trim() : '',
    blocks: blocks.filter((b) => b !== titleBlock && b !== dateBlock),
  };
}

/** A doc file carries its slug, title, group and order in front matter; its H1 is drawn by the docs page. */
export function docPage(source: string): DocPage {
  const { meta, blocks } = parseMarkdown(inThisBuild(source));
  const slug = meta.slug ?? '';
  return {
    slug,
    path: `/docs/${slug}`,
    title: meta.title ?? slug,
    description: meta.description ?? '',
    group: meta.group ?? '',
    order: Number(meta.order ?? Infinity),
    blocks: blocks.filter((b) => !(b.type === 'heading' && b.level === 1)),
  };
}

export const LEGAL_PAGES: LegalPage[] = [
  legalPage('/privacy-policy', privacySource),
  legalPage('/terms-of-use', termsSource),
];

const docSources = import.meta.glob<string>('./docs/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const DOC_PAGES: DocPage[] = Object.values(docSources)
  .map(docPage)
  .sort((a, b) => a.order - b.order);

/** Pages in sidebar order, grouped by their `group` (the ungrouped ones first, as they sort first). */
export const DOC_GROUPS = DOC_PAGES.reduce<{ label: string; pages: DocPage[] }[]>(
  (groups, page) => {
    const current = groups.at(-1);
    if (current && current.label === page.group) current.pages.push(page);
    else groups.push({ label: page.group, pages: [page] });
    return groups;
  },
  [],
);

/** The app (Swap, Portfolio, wallet); the root path is the home page. */
export const APP_PATH = '/swap';
/** Portfolio is its own path, so it can be linked, reloaded and reached with Back. */
export const PORTFOLIO_PATH = '/portfolio';
/** Governance: the proposal list and lock panel; `/vote/{id}` is a proposal, `/vote/new` the propose flow. */
export const VOTE_PATH = '/vote';

export type VoteView =
  | { view: 'list' }
  | { view: 'proposal'; id: bigint }
  | { view: 'new' }
  /** The illustrative proposal that shows how a vote works; nothing in it is onchain. */
  | { view: 'example' }
  /** Any other path under /vote: a not-found message inside the vote layout. */
  | { view: 'missing' };

/** Relayer registry: the list, one relayer at /relayers/{address}, and /relayers/join to register. */
export const RELAYERS_PATH = '/relayers';

export type RelayersView =
  | { view: 'list' }
  /** Checksummed. */
  | { view: 'relayer'; address: Address }
  | { view: 'join' }
  /** An illustrative relayer page, clearly labelled, with no chain behind it. */
  | { view: 'example' }
  /** Any other path under /relayers, a malformed address included. */
  | { view: 'missing' };

export type Route =
  | { kind: 'home' }
  | { kind: 'app'; page: 'swap' | 'portfolio' }
  | { kind: 'legal'; page: LegalPage }
  | { kind: 'doc'; page: DocPage }
  | { kind: 'ceremony' }
  | ({ kind: 'vote' } & VoteView)
  | ({ kind: 'relayers' } & RelayersView)
  | { kind: 'notFound' };

/** Proposal ids count from 1; ten digits is far past any id the chain will reach. */
const PROPOSAL_PATH = /^\/vote\/([1-9]\d{0,9})$/;
const RELAYER_PATH = /^\/relayers\/(0x[0-9a-fA-F]{40})$/;

function relayersRoute(path: string): RelayersView | null {
  if (path === RELAYERS_PATH) return { view: 'list' };
  if (path === `${RELAYERS_PATH}/join`) return { view: 'join' };
  if (path === `${RELAYERS_PATH}/example`) return { view: 'example' };
  const relayer = RELAYER_PATH.exec(path);
  if (relayer?.[1]) return { view: 'relayer', address: getAddress(relayer[1].toLowerCase()) };
  return path.startsWith(`${RELAYERS_PATH}/`) ? { view: 'missing' } : null;
}

/** Maps a normalized path to the page it shows. `/docs` opens the first doc. */
export function resolveRoute(path: string): Route {
  if (path === '/') return { kind: 'home' };
  if (path === APP_PATH) return { kind: 'app', page: 'swap' };
  if (path === PORTFOLIO_PATH) return { kind: 'app', page: 'portfolio' };
  if (path === '/ceremony') return { kind: 'ceremony' };
  if (path === VOTE_PATH || path === '/governance') return { kind: 'vote', view: 'list' };
  if (path === `${VOTE_PATH}/new`) return { kind: 'vote', view: 'new' };
  if (path === `${VOTE_PATH}/example`) return { kind: 'vote', view: 'example' };
  const proposal = PROPOSAL_PATH.exec(path);
  if (proposal?.[1]) return { kind: 'vote', view: 'proposal', id: BigInt(proposal[1]) };
  if (path.startsWith(`${VOTE_PATH}/`)) return { kind: 'vote', view: 'missing' };
  const relayers = relayersRoute(path);
  if (relayers) return { kind: 'relayers', ...relayers };
  const legal = LEGAL_PAGES.find((p) => p.path === path);
  if (legal) return { kind: 'legal', page: legal };
  const doc = path === '/docs' ? DOC_PAGES[0] : DOC_PAGES.find((p) => p.path === path);
  if (doc) return { kind: 'doc', page: doc };
  return { kind: 'notFound' };
}
