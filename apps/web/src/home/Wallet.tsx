import { PhoneArt } from './art/PhoneArt';

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} aria-hidden="true">
      <path
        fill="currentColor"
        d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
      />
    </svg>
  );
}

function PlayMark() {
  return (
    <svg viewBox="0 0 24 24" width={20} height={20} aria-hidden="true">
      <path
        fill="#00d7fe"
        d="M1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924z"
      />
      <path
        fill="#00f076"
        d="M13.544 10.989l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973z"
      />
      <path
        fill="#ffc900"
        d="M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594z"
      />
      <path
        fill="#ff3a44"
        d="M13.544 13.056l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z"
      />
    </svg>
  );
}

const STORES = [
  { name: 'App Store', Mark: AppleMark },
  { name: 'Google Play', Mark: PlayMark },
];

const POINTS = [
  'Your keys stay on your phone',
  'Send, swap, deposit and withdraw',
  'An activity list only you can read',
  'One tap covers your balances',
  'The same shared pool as the web app',
];

export function Wallet() {
  return (
    <section aria-labelledby="wallet-title" className="fr-section">
      <div className="fr-poster">
        {/* The phone stands inside the headline: its last two words sit on either side. */}
        <h2 id="wallet-title">
          <span>Carry your private</span> <span>balance</span> <span>everywhere</span>
        </h2>
        <div className="fr-poster__phone">
          <PhoneArt />
        </div>
        <div className="fr-poster__about">
          <h3>Moor Wallet is coming to iPhone and Android</h3>
          <p>
            A self-custodial wallet with your private balance built in. You hold the keys; Moor
            never does.
          </p>
          <ul className="fr-stores" aria-label="Phone apps">
            {STORES.map(({ name, Mark }) => (
              <li key={name}>
                <Mark />
                <span>
                  <small>Coming soon</small>
                  {name}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <ul className="fr-poster__points">
          {POINTS.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}
