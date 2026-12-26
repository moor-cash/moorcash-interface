import { act, render } from '@testing-library/react';
import { beforeAll, expect, test } from 'vitest';

import { surviveTranslation } from '../src/lib/translated';

beforeAll(surviveTranslation);

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

/** What a browser translator does to the page: every text node gives its place to nested <font> elements. */
function translate(root: HTMLElement, put: (font: Element, text: Text) => void) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts.filter((t) => !t.parentElement?.closest('font'))) {
    const font = document.createElement('font');
    font.append(document.createElement('font'));
    font.firstElementChild!.textContent = `vi:${text.data}`;
    put(font, text);
  }
}

const WAYS: [string, (font: Element, text: Text) => void][] = [
  ['replaced', (font, text) => text.replaceWith(font)],
  [
    'inserted before, then removed',
    (font, text) => {
      text.before(font);
      text.remove();
    },
  ],
];

function Fee({ fee, note }: { fee: string; note?: string }) {
  return (
    <p>
      You pay {fee} ETH{note && ` (${note})`}
      {note ? <b>now</b> : 'later'}
    </p>
  );
}

test.each(WAYS)('a translated page keeps working when text is %s', async (_, put) => {
  const { container, rerender } = render(<Fee fee="0.1" />);
  translate(container, put);
  await settle();
  expect(container.textContent).toBe('vi:You pay vi:0.1vi: ETHvi:later');

  rerender(<Fee fee="0.2" note="network" />);
  await settle();
  expect(container.textContent).toBe('vi:You pay 0.2vi: ETH (network)now');

  translate(container, put);
  await settle();
  rerender(<Fee fee="0.3" />);
  await settle();
  expect(container.textContent).toBe('vi:You pay 0.3vi: ETHlater');
});
