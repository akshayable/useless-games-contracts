// Both clients consume the same round format. All monetary units here are devnet TEST.
export const SPACE = 704,
  DRAW_SPACE = 7704;
export const isDuel = (g) => [1, 2, 5].includes(g);
export const validStake = (amount) =>
  Number.isInteger(amount) && amount >= 250 && amount <= 10000;
export function initBytes(game, cap, entry, side, bump) {
  if (isDuel(game)) {
    if (!validStake(entry) || cap !== 2)
      throw Error("Choose 250 to 10,000 whole tokens");
    return [0, game, 2, 0, side, bump, entry & 255, entry >> 8];
  }
  if (
    !Number.isInteger(entry) ||
    entry < 0 ||
    entry > 2 ||
    (game === 6 && (cap !== 200 || entry !== 0))
  )
    throw Error("Invalid room settings");
  return [0, game, cap, entry, side, bump];
}
export function joinBytes(quantity) {
  if (quantity === undefined) return [1];
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5)
    throw Error("Select one to five tickets");
  return [1, quantity];
}
export const won = (r, i) =>
  r.multi ? r.winners === i + 1 : !!(r.winners & (1 << i));
export const paid = (r, i) => (r.multi ? !!r.claims[i] : !!(r.paid & (1 << i)));
export const feeIndex = (r) => (r.multi ? 255 : 16);
export function finished(r) {
  if (r.phase < 2) return false;
  if (r.multi)
    return r.phase === 2
      ? r.paid === r.players.length
      : !!r.feePaid && paid(r, r.winners - 1);
  return r.phase === 2
    ? r.paid === (1 << r.count) - 1
    : (r.paid & r.winners) === r.winners && (!r.fee || r.feePaid);
}
export function readRound(b, address) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const multi = b.length === DRAW_SPACE;
  const start = multi ? SPACE : 96,
    size = multi ? b[91] : b[82];
  if (
    (!multi && b.length !== SPACE) ||
    (multi && (b[80] !== 6 || b[81] !== 200 || size > b[82] || b[82] > 200)) ||
    (!multi && size > 16) ||
    v.getBigUint64(0, true) !== 0x3150475353454c55n
  )
    throw Error("Unknown state");
  return {
    multi,
    quantities: multi
      ? Array.from(b.subarray(7104, 7104 + size))
      : Array(size).fill(1),
    claims: multi ? Array.from(b.subarray(7304, 7304 + size)) : [],
    tickets: multi ? Array.from(b.subarray(7504, 7504 + b[82])) : [],
    stake: v.getBigUint64(40, true),
    end: v.getBigUint64(48, true),
    lock: v.getBigUint64(56, true),
    fee: v.getBigUint64(64, true),
    eliminated: v.getUint16(72, true),
    winners: v.getUint16(74, true),
    paid: v.getUint16(76, true),
    roll: v.getUint16(78, true),
    game: b[80],
    cap: b[81],
    count: b[82],
    side: b[83],
    phase: b[85],
    committed: b[88],
    hands: [b[86], b[87]],
    feePaid: b[89],
    players: Array.from({ length: size }, (_, i) =>
      address(b.subarray(start + i * 32, start + 32 + i * 32)),
    ),
    request: b[90] ? address(b.subarray(672, 704)) : null,
  };
}
