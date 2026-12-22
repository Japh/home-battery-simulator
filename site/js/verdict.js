// What a quote's results amount to. docs/METHOD.md, section 9.

// `quote` is one of the quotes returned by calculate(), and `quality` its dataQuality. Without
// export data there is nothing to calculate: pass null and { exportMissing: true }.
// Returns { kind, doubtful, reasons }, where reasons say why it cannot be judged or is doubtful.
export function judge(quote, quality) {
  if (quality.exportMissing) return { kind: 'cannot-say', doubtful: false, reasons: [{ code: 'export-missing' }] };

  const { periodMinutes, missingMinutes, intervals, estimatedIntervals, thinMonths } = quality;
  const missing = { code: 'missing-data', share: missingMinutes / periodMinutes };
  const thin = { code: 'thin-months', months: thinMonths };
  const estimated = { code: 'estimated-data', share: estimatedIntervals / intervals };

  const blocking = [];
  if (missingMinutes * 10 > periodMinutes) blocking.push(missing);
  if (thinMonths.length >= 3) blocking.push(thin);
  if (blocking.length > 0) return { kind: 'cannot-say', doubtful: false, reasons: blocking };

  const reasons = [];
  if (missingMinutes * 100 > periodMinutes) reasons.push(missing);
  if (thinMonths.length > 0) reasons.push(thin);
  if (estimatedIntervals * 10 > intervals) reasons.push(estimated);
  return { kind: kindOf(quote), doubtful: reasons.length > 0, reasons };
}

function kindOf({ price, best, strategies }) {
  const { annualSavings, gain } = strategies[best];
  if (annualSavings <= 0) return 'does-not-save';
  if (Math.abs(gain) <= 0.05 * price) return 'too-close';
  return gain > 0 ? 'pays-back' : 'does-not-pay-back';
}
