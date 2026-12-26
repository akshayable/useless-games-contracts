// Recover the on-chain fee recipient from the published devnet fee token account.
// No secret, CLI wallet or personal account is needed to reproduce this release.
import { PublicKey } from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import {
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
const receipt = new PublicKey("Gt9BtY7zHYTE7cBpbRFzYvgFs7FNbjXMwLPUJ6nsknt2");
const mint = new PublicKey("9Ue7jtTGnXifdmQyTfFyAaY37uNyAks69UBYwcoY9JVx");
const payload = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "getAccountInfo",
  params: [receipt.toString(), { encoding: "base64", commitment: "finalized" }],
});
const info = JSON.parse(
  execFileSync("curl", [
    "-fsS",
    "--max-time",
    "30",
    "--retry",
    "2",
    "-H",
    "Content-Type: application/json",
    "https://api.devnet.solana.com",
    "-d",
    payload,
  ]),
).result.value;
const data = Buffer.from(info.data[0], "base64");
const owner = new PublicKey(data.subarray(32, 64));
if (
  info.owner !== TOKEN_PROGRAM_ID.toString() ||
  !mint.equals(new PublicKey(data.subarray(0, 32))) ||
  !receipt.equals(getAssociatedTokenAddressSync(mint, owner))
)
  throw Error("Invalid fee token account");
const words = Array.from(
  { length: 4 },
  (_, i) =>
    "#define FEE_" +
    i +
    " 0x" +
    owner
      .toBuffer()
      .readBigUInt64LE(i * 8)
      .toString(16) +
    "ULL",
).join("\n");
writeFileSync("fee.h", words + "\n");
writeFileSync("fee.mjs", 'export default "' + owner.toString() + '";\n');
