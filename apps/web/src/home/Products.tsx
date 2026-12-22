import { useWide } from '../lib/motion';
import { Networks, TokenStrip } from './art/Coverage';
import { PaymentsGlobe, Specks } from './art/Globe';

/** The globe's size on each layout, and where that puts it in .fr-horizon. */
const WIDE = { scale: 1.9, at: { y: 710, radius: 608 } };
const NARROW = { scale: 0.86, at: { y: 304, radius: 275 } };

export function Products() {
  const { scale, at } = useWide() ? WIDE : NARROW;
  return (
    <section id="products" aria-labelledby="products-title" className="fr-products">
      <div className="hm-wrap fr-open">
        <h2 id="products-title" className="hx-title">
          Move money privately, <span>all from one balance</span>
        </h2>
        <p className="hx-lede">
          Pay anyone with a Moor address. The payment moves inside the shared pool, so the chain
          never shows who paid whom, or how much.
        </p>
      </div>
      <div className="fr-horizon" aria-hidden="true">
        <Specks globe={at} />
        <PaymentsGlobe key={scale} scale={scale} />
      </div>
      <div className="hm-wrap">
        <Networks />
      </div>
      <TokenStrip />
    </section>
  );
}
