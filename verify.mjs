import { Connection, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { program } from "./client.mjs";
const rpc = new Connection("https://api.devnet.solana.com", "finalized");
assert.equal(
  await rpc.getGenesisHash(),
  "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
);
const loader = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const [address] = PublicKey.findProgramAddressSync(
  [program.toBuffer()],
  loader,
);
const [p, d] = await rpc.getMultipleAccountsInfo([program, address]);
assert.ok(
  p.executable &&
    p.owner.equals(loader) &&
    d.owner.equals(loader) &&
    address.equals(new PublicKey(p.data.subarray(4, 36))),
);
assert.ok(
  d.data.subarray(45).equals(readFileSync("arcade.so")),
  "Program bytes differ",
);
console.log("Devnet ELF matches", program.toString());
