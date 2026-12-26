import {
  initBytes,
  joinBytes,
  readRound,
  won,
  paid,
  feeIndex,
} from "./rules.mjs";
export { DRAW_SPACE } from "./rules.mjs";
// Instruction builder. No RPC or private keys.
import {
  PublicKey,
  TransactionInstruction,
  SystemProgram,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Buffer } from "buffer";
export const program = new PublicKey(
  "DsZMXV4NeFBnC9xwk8AhkdPX1cvfnbJptkY5dAZU29HC",
);
export const mint = new PublicKey(
  "9Ue7jtTGnXifdmQyTfFyAaY37uNyAks69UBYwcoY9JVx",
);
import feeRecipient from "./fee.mjs";
export const treasury = new PublicKey(feeRecipient);
export const oracle = new PublicKey(
  "VRFzZoJdhFWL8rkvu87LpKM3RbcVezpMEc6X5GVDr7y",
);
export const token = (owner) =>
  getAssociatedTokenAddressSync(mint, owner, true);
export const config = PublicKey.findProgramAddressSync(
  [Buffer.from("orao-vrf-network-configuration")],
  oracle,
)[0];
export const requestAddress = (seed) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("orao-vrf-randomness-request"), seed],
    oracle,
  )[0];
export const SPACE = 704;
const key = (pubkey, isWritable = false, isSigner = false) => ({
  pubkey,
  isWritable,
  isSigner,
});
export function roundClient(programId, round) {
  const [authority, bump] = PublicKey.findProgramAddressSync(
    [round.toBuffer()],
    programId,
  );
  const vault = token(authority);
  const common = [
    key(vault, true),
    key(authority),
    key(mint),
    key(TOKEN_PROGRAM_ID),
  ];
  const ix = (bytes, more = [], init = false) =>
    new TransactionInstruction({
      programId,
      keys: [key(round, true, init), ...more],
      data: Buffer.from(bytes),
    });
  return {
    authority,
    vault,
    init: (game, cap, entry, side = 0) =>
      ix(initBytes(game, cap, entry, side, bump), common, true),
    join: (owner, quantity) =>
      ix(joinBytes(quantity), [
        ...common,
        key(token(owner), true),
        key(owner, false, true),
      ]),
    press: (owner, i) => ix([2, i], [key(owner, false, true)]),
    commit: (owner, i, hash) => ix([3, i, ...hash], [key(owner, false, true)]),
    reveal: (owner, i, choice, salt) =>
      ix([4, i, choice, ...salt], [key(owner, false, true)]),
    request: (seed, payer, oracleTreasury) =>
      ix(
        [5, ...seed],
        [
          key(payer, true, true),
          key(config, true),
          key(oracleTreasury, true),
          key(requestAddress(seed), true),
          key(SystemProgram.programId),
          key(oracle),
        ],
      ),
    finalize: (request) => ix([6], request ? [key(request)] : []),
    pay: (i, owner) => ix([7, i], [...common, key(token(owner), true)]),
  };
}
export function decode(data) {
  return readRound(Buffer.from(data), (bytes) => new PublicKey(bytes));
}
// Stateless keeper planning. Re-read after submission. No winner or destination input.
export function pending(client, state, now, fulfilled = false) {
  if (state.phase < 2) {
    if (now < state.end) return [];
    const waiting =
      state.game === 6 ? state.players.length < 4 : state.phase === 0;
    if (
      waiting ||
      [0, 2].includes(state.game) ||
      now >= state.end + 300n ||
      fulfilled
    )
      return [client.finalize(state.request)];
    return []; // request randomness once and poll the linked account
  }
  const jobs = state.players.flatMap((pk, i) =>
    !paid(state, i) && (state.phase === 2 || won(state, i))
      ? [client.pay(i, pk)]
      : [],
  );
  if (state.fee && !state.feePaid)
    jobs.push(client.pay(feeIndex(state), treasury));
  return jobs;
}

export function faucet(programId, owner) {
  const [authority, bump] = PublicKey.findProgramAddressSync(
    [mint.toBuffer()],
    programId,
  );
  return new TransactionInstruction({
    programId,
    keys: [
      key(mint, true),
      key(token(owner), true),
      key(authority),
      key(TOKEN_PROGRAM_ID),
      key(owner, false, true),
    ],
    data: Buffer.from([8, bump]),
  });
}
