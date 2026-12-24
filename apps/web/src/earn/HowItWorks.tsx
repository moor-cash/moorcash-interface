import {
  CoinsBold,
  HandMoneyBold,
  PieChart2Bold,
  ShieldCheckBold,
  type Icon,
} from '../components/icons';
import { FEE, feePct } from '../lib/market';
import { Head } from './pieces';
import { useFocusIn } from './useFocusIn';

const fee = feePct(FEE.privateSwap);
const FACTS: { Icon: Icon; hue: string; title: string; text: string }[] = [
  {
    Icon: CoinsBold,
    hue: 'robin',
    title: 'Interest starts at once',
    text: 'Your part of the vault grows as borrowers pay. There is nothing to claim.',
  },
  {
    Icon: PieChart2Bold,
    hue: 'sky',
    title: 'The rate moves',
    text: 'It follows what borrowers pay and can drop to zero.',
  },
  {
    Icon: HandMoneyBold,
    hue: 'orange',
    title: 'No lock-up',
    text: `Withdraw whenever the vault has the cash. Moor takes ${fee} on the way in and ${fee} on the way out, so it suits months, not days.`,
  },
  {
    Icon: ShieldCheckBold,
    hue: 'blue',
    title: 'Your private balance stays private',
    text: 'The amount, the vault and the time are public. Whose balance they came from is not.',
  },
];

/** Shown before the first deposit on this device. */
export function HowItWorks({
  onBack,
  onContinue,
  onClose,
}: {
  onBack: () => void;
  onContinue: () => void;
  onClose: () => void;
}) {
  const next = useFocusIn<HTMLButtonElement>();
  return (
    <div className="earnd__view">
      <Head title="How it works" onBack={onBack} onClose={onClose} />
      <ul className="earnd__facts">
        {FACTS.map(({ Icon, hue, title, text }) => (
          <li key={title} data-hue={hue}>
            <Icon size={24} aria-hidden="true" />
            <div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ul>
      <button ref={next} type="button" className="act act--primary" onClick={onContinue}>
        Continue
      </button>
      <p className="earnd__small earnd__small--mid">
        You can lose some or all of what you deposit. If a loan is not repaid, everyone in the vault
        shares the loss, and nothing here is insured.
      </p>
    </div>
  );
}
