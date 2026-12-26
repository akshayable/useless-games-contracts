// One permissionless devnet settlement pass. No user signature or destination input.
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import {
  program,
  roundClient,
  oracle,
  config,
  decode,
  pending,
  treasury,
  token,
  mint,
} from "./client.mjs";
import { createAssociatedTokenAccountIdempotentInstruction as ata } from "@solana/spl-token";
export async function plan(rpc, id, payer) {
  const client = roundClient(program, id);
  const [data, clock] = await rpc.getMultipleAccountsInfo([
    id,
    SYSVAR_CLOCK_PUBKEY,
  ]);
  if (!data?.owner.equals(program) || !clock) throw Error("Unknown round");
  const state = decode(data.data),
    now = clock.data.readBigInt64LE(32);
  if (!state.count) return { state, now, status: "empty", ix: [] };
  let fulfilled = false;
  if (state.request && state.phase < 2) {
    const info = await rpc.getAccountInfo(state.request);
    if (!info?.owner.equals(oracle)) throw Error("Missing oracle request");
    fulfilled = info.data[8] === 1;
  }
  let due = pending(client, state, now, fulfilled);
  if (state.phase >= 2 && due.length) {
    const ix = [];
    for (const job of due.slice(0, 4)) {
      const owner =
        job.data[1] === (state.multi ? 255 : 16)
          ? treasury
          : state.players[job.data[1]];
      ix.push(ata(payer, token(owner), owner, mint), job);
    }
    return { state, now, status: state.phase === 2 ? "refund" : "payout", ix };
  }
  if (due.length) return { state, now, status: "finalize", ix: due };
  if (state.phase >= 2) return { state, now, status: "settled", ix: [] };
  if (now < state.end || state.request)
    return { state, now, status: "waiting", ix: [] };
  const net = await rpc.getAccountInfo(config);
  if (!net?.owner.equals(oracle) || net.data.readBigUInt64LE(72) > 1000000n)
    throw Error("Unexpected oracle configuration");
  return {
    state,
    now,
    status: "request",
    ix: [
      client.request(
        crypto.getRandomValues(new Uint8Array(32)),
        payer,
        new PublicKey(net.data.subarray(40, 72)),
      ),
    ],
  };
}
