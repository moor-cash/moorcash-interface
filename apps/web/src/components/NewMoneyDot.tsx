import { useSessionStatus } from '../lib/session';

/** The red dot on the way into History while it holds a payment nobody has looked at yet. */
export function NewMoneyDot() {
  const { newMoney } = useSessionStatus();
  if (!newMoney) return null;
  return (
    <span className="newdot">
      <span className="sr-only">New payment</span>
    </span>
  );
}
