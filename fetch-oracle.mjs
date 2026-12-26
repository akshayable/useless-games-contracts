// Read-only dependency fetch. Reject changes to the external program until reviewed.
import { PublicKey } from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { oracle } from "./client.mjs";
const read = (address) => {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "getAccountInfo",
    params: [address, { encoding: "base64", commitment: "finalized" }],
  });
  const info = JSON.parse(
    execFileSync(
      "curl",
      [
        "-fsS",
        "--retry",
        "2",
        "--max-time",
        "40",
        "-H",
        "Content-Type: application/json",
        "https://api.mainnet-beta.solana.com",
        "-d",
        body,
      ],
      { maxBuffer: 8e6 },
    ),
  ).result.value;
  if (info.owner !== "BPFLoaderUpgradeab1e11111111111111111111111")
    throw Error("Unexpected program loader");
  return Buffer.from(info.data[0], "base64");
};
const program = read(oracle.toString());
const data = read(new PublicKey(program.subarray(4, 36)).toString());
const elf = data.subarray(45);
const hash = createHash("sha256").update(elf).digest("hex");
if (hash !== "fe879afa2f899ad0fa2efbc876bccfea0529d89df4c1d46963292f9e05675330")
  throw Error(
    "External ORAO version changed. Review before updating the fixture.",
  );
writeFileSync("orao.so", elf);
console.log("ORAO v2 program checked", hash);
