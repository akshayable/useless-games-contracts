// For use with a local adapter. No key material, RPC or background job is bundled.
import { pending } from "./client.mjs";
// Run repeatedly against a known round. Each tick submits at most one instruction.
// The program independently checks time, request, recipient, balance and prior claims.
export async function tick({
  client,
  read,
  submit,
  payer,
  oracleTreasury,
  seed,
}) {
  const { state, now, fulfilled } = await read();
  const due = pending(client, state, now, fulfilled);
  if (due.length) {
    await submit(due[0]);
    return due[0].data[0] === 6 ? "finalized" : "transferred";
  }
  if (state.phase >= 2) return "done";
  if (now < state.end || state.request) return "waiting";
  await submit(client.request(seed(), payer, oracleTreasury));
  return "requested";
}
