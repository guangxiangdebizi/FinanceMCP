// Preserve the exact numerator and denominator. Only the display quotient
// is rounded, to six decimals, nearest with ties away from zero.
export function ratio(numerator: string, denominator: string) {
  const parts = (text: string) => {
    const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
    return { value: BigInt(whole + fraction), scale: 10n ** BigInt(fraction.length) };
  };
  const a = parts(numerator), b = parts(denominator);
  if (b.value === 0n) return { numerator, denominator, value: null, reason: 'zero_denominator' };
  const n = a.value * b.scale * 10n ** 6n;
  const d = b.value * a.scale;
  const rounded = (n + d / 2n) / d;
  const digits = String(rounded).padStart(7, '0');
  const sign = rounded && numerator.startsWith('-') !== denominator.startsWith('-') ? '-' : '';
  return { numerator, denominator, value: sign + digits.slice(0, -6) + '.' + digits.slice(-6) };
}
