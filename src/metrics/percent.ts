/** Share as a signed percentage, "+1.2%" / "-0.4%". A value that rounds to zero is "0.0%", never "-0.0%". */
export function signedPercent(share: number): string {
  const rounded = Number((share * 100).toFixed(1));
  if (rounded === 0) return '0.0%';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`;
}
