import { useWide } from '../lib/motion';
import { TokenStrip } from './art/Coverage';
import { PaymentsGlobe, Specks } from './art/Globe';
import { Slogan } from './art/Slogan';

/** The globe's size on each layout, and where that puts it in .fr-horizon. */
const WIDE = { scale: 1.9, at: { y: 710, radius: 608 } };
const NARROW = { scale: 0.86, at: { y: 304, radius: 275 } };

export function Products() {
  const { scale, at } = useWide() ? WIDE : NARROW;
  return (
    <section id="products" aria-labelledby="products-title" className="fr-products">
      <div className="hm-wrap fr-open">
        <Slogan id="products-title" />
      </div>
      <div className="fr-horizon" aria-hidden="true">
        <Specks globe={at} />
        <PaymentsGlobe key={scale} scale={scale} />
      </div>
      <TokenStrip />
    </section>
  );
}
