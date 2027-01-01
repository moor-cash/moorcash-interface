export const addresses = (n: number) => (n === 1 ? '1 Moor address' : `${n} Moor addresses`);
export const paidText = (n: number) => {
  if (n === 0) return 'Everyone was paid already.';
  return n === 1
    ? 'Paid the last address of your swap.'
    : `Paid the ${n} remaining addresses of your swap.`;
};
