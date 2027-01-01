import ts from 'typescript';
import { expect, it } from 'vitest';

const sources = import.meta.glob<string>(
  ['../src/**/*.{ts,tsx}', '../../../packages/shielded/src/**/*.ts', '!**/*.d.ts'],
  { query: '?raw', import: 'default', eager: true },
);
/** As the file is called from the top of the repository. */
const nameIn = (path: string) => path.replace(/^(\.\.\/){3}/, '').replace(/^\.\.\//, 'apps/web/');

const RULE = `Every place that goes on after a failure without a word. Each was read: something asks again, or nothing is lost.

A new line is a question that may never be asked again, and an empty answer then looks as if there were nothing. Where a
node, a server or the browser can fail, ask with keepAsking, untilAnswered (apps/web/src/lib/keepAsking.ts) or usePoolRead
(apps/web/src/swap/usePoolRead.ts) instead. Where that is not needed, find what asks again first, then accept the line with
pnpm --filter @moor/web exec vitest run test/silentFailures.test.ts -u
`;

const isFunction = (node: ts.Node | undefined) =>
  !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
/** A handler that does not even take the reason. */
const isDeaf = (node: ts.Node | undefined) =>
  isFunction(node) && (node as ts.ArrowFunction).parameters.length === 0;

function some(node: ts.Node, test: (node: ts.Node) => boolean): boolean {
  return test(node) || !!ts.forEachChild(node, (child) => some(child, test) || undefined);
}
const waits = (node: ts.Node) => some(node, ts.isAwaitExpression);
const nameOf = (call: ts.Node) =>
  ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)
    ? call.expression.name.text
    : '';
/** `void f()` with nobody to hear of a failure. */
const isLeftAlone = (call: ts.Expression) =>
  ts.isCallExpression(call) &&
  !some(
    call,
    (n) =>
      nameOf(n) === 'catch' ||
      (nameOf(n) === 'then' && (n as ts.CallExpression).arguments.length > 1) ||
      (ts.isIdentifier(n) && n.text === 'keepAsking'),
  );

/** What was asked, where the failure is passed over; undefined anywhere else. */
function askedAt(node: ts.Node): ts.Node | undefined {
  if (ts.isVoidExpression(node)) return isLeftAlone(node.expression) ? node.expression : undefined;
  if (ts.isCatchClause(node)) {
    const { tryBlock } = node.parent;
    return !node.variableDeclaration && waits(tryBlock) ? tryBlock.statements[0] : undefined;
  }
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
  const { name, expression } = node.expression;
  const [first, second] = node.arguments;
  if (name.text === 'allSettled') return node;
  const handler = name.text === 'catch' ? first : name.text === 'then' ? second : undefined;
  return isDeaf(handler) ? expression : undefined;
}

function silentIn(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const asked = askedAt(node)?.getText().replace(/\s+/g, ' ');
    if (asked) found.push(asked.length > 90 ? `${asked.slice(0, 89)}…` : asked);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found.sort();
}

// Money that waited for its owner stayed hidden because one read failed and the comment beside it was wrong.
it('passes over no failure that nobody has looked at', async () => {
  const places = Object.entries(sources)
    .map(([path, source]) => ({ path: nameIn(path), silent: silentIn(path, source) }))
    .filter(({ silent }) => silent.length > 0)
    .sort((a, b) => (a.path < b.path ? -1 : 1))
    .map(({ path, silent }) => [path, ...silent.map((asked) => `  ${asked}`)].join('\n'));
  await expect(`${RULE}\n${places.join('\n\n')}\n`).toMatchFileSnapshot('./silentFailures.txt');
});
