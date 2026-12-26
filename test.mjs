import { tick } from "./keeper.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { getTransactionDecoder } from "@solana/kit";
import { LiteSVM, FailedTransactionMetadata } from "litesvm";
import {
  TransactionInstruction,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  Ed25519Program,
  PublicKey,
  Keypair,
  Transaction,
  SystemProgram,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  MINT_SIZE,
  createInitializeMintInstruction,
  createAssociatedTokenAccountInstruction,
  createMintToCheckedInstruction,
  AccountLayout,
} from "@solana/spl-token";
import {
  roundClient,
  faucet,
  oracle,
  config,
  requestAddress,
  mint,
  treasury,
  token,
  SPACE,
  DRAW_SPACE,
  decode,
  pending,
} from "./client.mjs";
const sha = (...data) =>
  createHash("sha256").update(Buffer.concat(data)).digest();
const ELF = readFileSync("arcade.so");
const UNIT = 1000000n,
  initial = 2000n * UNIT;
function fixture(
  game,
  cap,
  {
    count = cap,
    tier = [1, 2, 5].includes(game) ? 250 : 0,
    side = 0,
    raw,
    error,
    quantity = 1,
  } = {},
) {
  const sim = new LiteSVM(),
    payer = Keypair.generate(),
    round = Keypair.generate();
  const program = Keypair.generate().publicKey;
  sim.addProgram(program.toString(), ELF);
  const key = round.publicKey,
    c = roundClient(program, key);
  const users = Array.from({ length: Math.max(count, cap) + 1 }, () =>
    Keypair.generate(),
  );
  const pk = users.map((k) => k.publicKey);
  const treasuryKey = new PublicKey(Buffer.alloc(32, 17));
  const authorities = Array.from({ length: 3 }, () => Keypair.generate());
  if (![0, 2].includes(game)) {
    sim.addProgram(oracle.toString(), readFileSync("orao.so"));
    const network = Buffer.alloc(472);
    network.set([212, 237, 148, 56, 97, 245, 51, 169]);
    payer.publicKey.toBuffer().copy(network, 8);
    treasuryKey.toBuffer().copy(network, 40);
    network.writeBigUInt64LE(500000n, 72);
    network.writeUInt32LE(3, 80);
    authorities.forEach((v, i) =>
      v.publicKey.toBuffer().copy(network, 84 + i * 32),
    );
    sim.setAccount({
      address: config.toString(),
      lamports: 9000000n,
      programAddress: oracle.toString(),
      executable: false,
      data: network,
    });
    sim.airdrop(treasuryKey.toString(), 10000000n);
  }
  const set = (time) => {
    let clock = sim.getClock();
    clock.unixTimestamp = BigInt(time);
    sim.setClock(clock);
  };
  set(5000);
  sim.airdrop(payer.publicKey.toString(), 10000000000n);
  function send(ix, signers = [], error = 0) {
    sim.expireBlockhash();
    const tx = new Transaction({
      feePayer: payer.publicKey,
      recentBlockhash: sim.latestBlockhash(),
    }).add(...[ix].flat());
    tx.sign(payer, ...signers);
    const res = sim.sendTransaction(
      getTransactionDecoder().decode(tx.serialize()),
    );
    const log = (res instanceof FailedTransactionMetadata ? res.meta() : res)
      .logs()
      .join("\n");
    assert.equal(res instanceof FailedTransactionMetadata, Boolean(error), log);
    if (error)
      assert.ok(
        log.includes("custom program error: 0x" + error.toString(16)),
        log,
      );
  }
  const alloc = (pubkey, space, programId) =>
    SystemProgram.createAccount({
      fromPubkey: payer.publicKey,
      newAccountPubkey: pubkey,
      space,
      programId,
      lamports: Number(sim.minimumBalanceForRentExemption(BigInt(space))),
    });
  sim.setAccount({
    address: mint.toString(),
    lamports: 2000000n,
    programAddress: TOKEN_PROGRAM_ID.toString(),
    executable: false,
    data: Buffer.alloc(MINT_SIZE),
  });
  const auth = PublicKey.findProgramAddressSync([mint.toBuffer()], program)[0];
  send(createInitializeMintInstruction(mint, 6, auth, null));
  const ata = (owner) =>
    createAssociatedTokenAccountInstruction(
      payer.publicKey,
      token(owner),
      owner,
      mint,
    );
  for (const [i, k] of pk.entries())
    send([ata(k), faucet(program, k)], [users[i]]);
  if ([1, 2, 5].includes(game) && tier > 2000)
    for (const [i, k] of pk.entries())
      for (let j = 1; j < Math.ceil(tier / 2000); j++)
        send(faucet(program, k), [users[i]]);
  send(ata(treasury));
  const init = c.init(game, game === 6 ? 200 : cap, tier, side);
  if (raw) init.data = Buffer.from(raw(Array.from(init.data)));
  send(
    [
      alloc(key, game === 6 ? DRAW_SPACE : SPACE, program),
      ata(c.authority),
      init,
    ],
    [round],
    error,
  );
  if (error) return;
  const join = (i, error, qty = quantity) =>
    send(c.join(pk[i], game === 6 ? qty : undefined), [users[i]], error);
  for (let i = 0; i < count; i++) join(i);
  const state = () => decode(sim.getAccount(key.toString()).data);
  const balance = (addr) =>
    AccountLayout.decode(sim.getAccount(addr.toString()).data).amount;
  const bal = (i) => balance(token(i === 255 ? treasury : pk[i]));
  const vault = () => balance(c.vault);
  const drain = () => {
    for (let j = 0; j < 205; j++) {
      const jobs = pending(c, state(), sim.getClock().unixTimestamp);
      if (!jobs.length) return;
      send(jobs[0]);
    }
    throw Error("Keeper did not converge");
  };
  const end = state().end;
  const request = (err) => {
    const seed = randomBytes(32);
    send(c.request(seed, payer.publicKey, treasuryKey), [], err);
    return requestAddress(seed);
  };
  // Local oracle nodes sign a fresh request in LiteSVM, using the published v2 ABI.
  const step = () =>
    tick({
      client: c,
      payer: payer.publicKey,
      oracleTreasury: treasuryKey,
      seed: () => randomBytes(32),
      read: () => ({
        state: state(),
        now: sim.getClock().unixTimestamp,
        fulfilled: state().request
          ? sim.getAccount(state().request.toString()).data[8] === 1
          : false,
      }),
      submit: send,
    });
  const fulfill = () => {
    const seed = randomBytes(32),
      addr = requestAddress(seed);
    send(c.request(seed, payer.publicKey, treasuryKey));
    request(24);
    send(c.finalize(addr), [], 23);
    send(c.finalize(pk[0]), [], 39);
    for (const node of authorities) {
      const verify = Ed25519Program.createInstructionWithPrivateKey({
        privateKey: node.secretKey,
        message: seed,
      });
      const keys = [
        payer.publicKey,
        SYSVAR_INSTRUCTIONS_PUBKEY,
        config,
        addr,
        payer.publicKey,
        SystemProgram.programId,
      ].map((pubkey, i) => ({
        pubkey,
        isWritable: i !== 1 && i !== 5,
        isSigner: i === 0,
      }));
      send([
        verify,
        new TransactionInstruction({
          programId: oracle,
          keys,
          data: Buffer.from([164, 227, 237, 84, 112, 111, 147, 196]),
        }),
      ]);
      if (sim.getAccount(addr.toString()).data[8] === 1) break;
    }
    const result = sim.getAccount(addr.toString()).data;
    assert.equal(result[8], 1);
    send(c.finalize(addr));
    return result.subarray(73, 137);
  };
  // Controlled fulfilled-account fixtures exercise specific tie and split branches.
  const sample = (b = randomBytes(64), err) => {
    const addr = request(err);
    if (err) return;
    const acc = sim.getAccount(addr.toString());
    assert.ok(acc.programAddress === oracle.toString());
    assert.equal(acc.data[8], 0);
    send(c.finalize(addr), [], 23);
    const data = Buffer.from(acc.data.subarray(0, 137));
    data[8] = 1;
    b.copy(data, 73);
    sim.setAccount({ ...acc, data });
    send(c.finalize(addr));
  };
  return {
    set,
    join,
    send,
    state,
    bal,
    vault,
    drain,
    users,
    pk,
    c,
    key,
    end,
    sample,
    request,
    fulfill,
    step,
  };
}
test("jackpot under threshold refunds all 3 after four-hour boundary", () => {
  const f = fixture(6, 16, { count: 3 });
  assert.equal(f.end, 14400n);
  assert.equal(f.vault(), 300n * UNIT);
  f.set(f.end);
  f.drain();
  assert.equal(f.vault(), 0n);
  assert.equal(f.bal(255), 0n);
  for (let i = 0; i < 3; i++) assert.equal(f.bal(i), initial);
});
for (const [name, g, cap, count, denom, side] of [
  ["coin flip", 1, 2, 2, 500, 1],
  ["quick draw", 3, 8, 8, 200, 0],
  ["kart rush", 4, 4, 4, 500, 0],
  ["scheduled jackpot", 6, 16, 5, 200, 0],
  ["200 distinct jackpot wallets", 6, 200, 200, 200, 0],
]) {
  test(name + " uses an equal stake, reproducible winner and exact fee", () => {
    const f = fixture(g, cap, { count, side });
    const b = randomBytes(64);
    const roll = Number(
      sha(f.key.toBuffer(), b).readBigUInt64LE() % BigInt(count),
    );
    const win = roll ^ side;
    f.sample(b, 21);
    f.set(f.end);
    f.sample(b);
    f.sample(b, 21);
    const price = (g === 1 ? 250n : 100n) * UNIT,
      gross = BigInt(count) * price,
      fee = gross / BigInt(denom);
    assert.equal(f.state().winners, g === 6 ? win + 1 : 1 << win);
    assert.equal(f.state().roll, roll);
    assert.ok(f.state().request);
    f.send(f.c.pay(win, f.pk[(win + 1) % count]), [], 37);
    f.send(f.c.pay(g === 6 ? 255 : 16, f.pk[win]), [], 36);
    f.drain();
    f.drain();
    assert.equal(f.vault(), 0n);
    assert.equal(f.bal(255), fee);
    assert.equal(f.bal(win), initial - price + gross - fee);
    f.send(f.c.pay(win, f.pk[win]), [], 37);
    f.send(f.c.pay(g === 6 ? 255 : 16, treasury), [], 36);
  });
}
test("Dice Duel handles tied dice and both winners", () => {
  for (const result of [-1, 0, 1]) {
    const f = fixture(5, 2);
    f.set(f.end);
    let b, v;
    do {
      b = randomBytes(64);
      v = Number(sha(f.key.toBuffer(), b).readBigUInt64LE() % 36n);
    } while (Math.sign(Math.floor(v / 6) - (v % 6)) !== result);
    f.sample(b);
    f.drain();
    assert.equal(f.vault(), 0n);
    assert.equal(f.bal(255), result === 0 ? 0n : 1000000n);
    assert.equal(f.state().winners, result === 0 ? 0 : result > 0 ? 1 : 2);
  }
});
test("a missing callback refunds, including after months offline", () => {
  const f = fixture(6, 16, { count: 4 });
  f.set(f.end);
  f.send(f.c.finalize(), [], 23);
  f.send(f.c.finalize(f.pk[0]), [], 22);
  f.set(f.end + 300n);
  f.sample(randomBytes(32), 25);
  f.set(f.end + 9000000n);
  f.drain();
  assert.equal(f.vault(), 0n);
  assert.equal(f.bal(255), 0n);
  for (let i = 0; i < 4; i++) assert.equal(f.bal(i), initial);
});
test("room expires with no opponent, no duplicate seat or late join", () => {
  const f = fixture(1, 2, { count: 1 });
  f.join(0, 34);
  f.set(f.end);
  f.join(1, 33);
  f.drain();
  assert.equal(f.bal(0), initial);
  assert.equal(f.vault(), 0n);
});
test("Do Nothing has no fee when all four players wait", () => {
  const f = fixture(0, 4);
  f.set(f.end);
  f.drain();
  assert.equal(f.state().phase, 2);
  assert.equal(f.bal(255), 0n);
  for (let i = 0; i < 4; i++) assert.equal(f.bal(i), initial);
});
test("Do Nothing splits every base unit among survivors", () => {
  const f = fixture(0, 4, { tier: 1 });
  f.send(f.c.press(f.pk[1], 0), [f.users[1]], 15);
  f.send(f.c.press(f.pk[0], 0), [f.users[0]]);
  f.set(f.end);
  f.drain();
  assert.equal(f.bal(255), 4n * UNIT);
  assert.equal(f.vault(), 0n);
  assert.equal(f.bal(1), 1500n * UNIT + 665333334n);
  assert.equal(f.bal(3), 1500n * UNIT + 665333333n);
});
test("Do Nothing ends immediately with the final survivor", () => {
  const f = fixture(0, 4);
  for (let i = 0; i < 3; i++) f.send(f.c.press(f.pk[i], i), [f.users[i]]);
  f.drain();
  assert.equal(f.vault(), 0n);
  assert.equal(f.state().winners, 8);
});
for (const [a, b, w] of [
  [0, 2, 1],
  [1, 2, 2],
  [1, 1, 0],
  [0, null, 1],
  [null, null, 0],
]) {
  test("RPS commit and reveal " + a + " vs " + b, () => {
    const f = fixture(2, 2, { tier: 1000 }),
      salt = [randomBytes(32), randomBytes(32)];
    const reveals = [];
    for (const [i, move] of [a, b].entries()) {
      if (move === null) continue;
      const digest = sha(
        f.key.toBuffer(),
        f.pk[i].toBuffer(),
        Buffer.of(move),
        salt[i],
      );
      f.send(f.c.commit(f.pk[i], i, digest), [f.users[i]]);
      const reveal = f.c.reveal(f.pk[i], i, move, salt[i]);
      f.send(reveal, [f.users[i]], 19);
      reveals.push([reveal, [f.users[i]]]);
    }
    f.set(f.end - 15n);
    if (a !== null)
      f.send(f.c.reveal(f.pk[0], 0, a, randomBytes(32)), [f.users[0]], 20);
    for (const args of reveals) f.send(...args);
    f.set(f.end);
    f.drain();
    assert.equal(f.vault(), 0n);
    assert.equal(f.state().winners, w);
    assert.equal(f.bal(255), w ? 4n * UNIT : 0n);
  });
}

test("ORAO v2 request, local node fulfillment and on-chain payout", () => {
  const f = fixture(6, 16, { count: 4 });
  f.set(f.end);
  const bytes = f.fulfill();
  const winner = Number(sha(f.key.toBuffer(), bytes).readBigUInt64LE() % 4n);
  assert.equal(f.state().winners, winner + 1);
  f.drain();
  assert.equal(f.bal(winner), initial + 298n * UNIT);
  assert.equal(f.bal(255), 2n * UNIT);
  assert.equal(f.vault(), 0n);
});
test("Pending oracle request times out without charging", () => {
  const f = fixture(1, 2);
  f.set(f.end);
  f.request();
  f.set(f.end + 300n);
  f.drain();
  assert.equal(f.bal(255), 0n);
  assert.equal(f.bal(1), initial);
  assert.equal(f.vault(), 0n);
});

test("restartable keeper requests once, waits, and recovers a failed draw", async () => {
  const f = fixture(3, 4);
  assert.equal(await f.step(), "waiting");
  f.set(f.end);
  assert.equal(await f.step(), "requested");
  assert.equal(await f.step(), "waiting");
  f.set(f.end + 300n);
  assert.equal(await f.step(), "finalized");
  for (let i = 0; i < 4; i++) assert.equal(await f.step(), "transferred");
  assert.equal(await f.step(), "done");
  assert.equal(f.vault(), 0n);
});
test("keeper pays winner then fee without a winner signature", async () => {
  const f = fixture(1, 2);
  f.set(f.end);
  f.fulfill();
  assert.equal(await f.step(), "transferred");
  assert.equal(await f.step(), "transferred");
  assert.equal(await f.step(), "done");
  assert.equal(f.vault(), 0n);
  assert.equal(f.bal(255), 1000000n);
});
test("Contract rejects legacy and out of range duel instructions", () => {
  for (const n of [0, 100, 249, 10001, 65535])
    fixture(1, 2, {
      raw: (d) => [...d.slice(0, 6), n & 255, n >> 8],
      error: 45,
    });
  fixture(2, 2, { raw: (d) => d.slice(0, 6), error: 44 });
  fixture(5, 2, {
    raw: (d) => [...d.slice(0, 3), 1, ...d.slice(4)],
    error: 44,
  });
});
test("Duel custom entries, 10k max and 0.2% fees", () => {
  for (const [g, stake] of [
    [1, 250],
    [1, 777],
    [1, 10000],
    [2, 9999],
    [5, 500],
  ]) {
    const f = fixture(g, 2, { tier: stake });
    assert.equal(f.vault(), BigInt(2 * stake) * UNIT);
    f.set(f.end);
    if (g === 1) f.sample(randomBytes(64));
    if (g === 5) f.set(f.end + 301n);
    f.drain();
    assert.equal(f.vault(), 0n);
    assert.equal(f.bal(255), g === 1 ? BigInt(stake) * 4000n : 0n);
  }
});
test("Multiple buys respect wallet limits and refund all tickets to three wallets", () => {
  const f = fixture(6, 4, { count: 3, quantity: 2 });
  f.join(0, 0, 3);
  f.join(0, 47, 1);
  f.join(1, 47, 4);
  assert.deepEqual(f.state().quantities, [5, 2, 2]);
  assert.deepEqual(f.state().tickets, [0, 0, 1, 1, 2, 2, 0, 0, 0]);
  assert.equal(f.vault(), 900n * UNIT);
  f.set(f.end);
  f.drain();
  assert.equal(f.vault(), 0n);
  assert.equal(f.bal(255), 0n);
  for (let i = 0; i < 3; i++) assert.equal(f.bal(i), initial);
  f.send(f.c.pay(0, f.pk[0]), [], 37);
});
test("No oversell at 199, owner 16 receives prize independently of fee slot", () => {
  const f = fixture(6, 41, { count: 39, quantity: 5 });
  f.join(39, 0, 4);
  f.join(40, 46, 2);
  f.join(39, 0, 1);
  f.join(40, 33, 1);
  assert.equal(f.state().count, 200);
  assert.equal(f.vault(), 20000n * UNIT);
  f.set(f.end);
  let b;
  do {
    b = randomBytes(64);
  } while (sha(f.key.toBuffer(), b).readBigUInt64LE() % 200n !== 84n);
  f.sample(b);
  assert.equal(f.state().winners, 17);
  f.drain();
  assert.equal(f.bal(16), 21400n * UNIT);
  assert.equal(f.bal(255), 100n * UNIT);
  assert.equal(f.vault(), 0n);
});
test("200-wallet timeout refunds every owner once", () => {
  const f = fixture(6, 200);
  f.set(f.end + 301n);
  f.drain();
  assert.equal(f.state().paid, 200);
  assert.equal(f.bal(199), initial);
  assert.equal(f.bal(255), 0n);
  assert.equal(f.vault(), 0n);
});
test("Interleaved top-ups retain numbers and credited wallet through a real oracle fulfillment", () => {
  const f = fixture(6, 4, { count: 4 });
  f.join(0, 0, 4);
  f.join(2, 0, 3);
  const tickets = [0, 1, 2, 3, 0, 0, 0, 0, 2, 2, 2];
  assert.deepEqual(f.state().tickets, tickets);
  f.set(f.end);
  const bytes = f.fulfill();
  const ticket = Number(sha(f.key.toBuffer(), bytes).readBigUInt64LE() % 11n);
  assert.equal(f.state().roll, ticket);
  assert.equal(f.state().winners, tickets[ticket] + 1);
  f.drain();
  assert.equal(f.bal(255), 5500000n);
  assert.equal(f.vault(), 0n);
});
test("Quantity cannot be zero or six, even when bypassing client checks", () => {
  const f = fixture(6, 2, { count: 1 });
  for (const n of [0, 6, 255]) {
    const ix = f.c.join(f.pk[1], 1);
    ix.data[1] = n;
    f.send(ix, [f.users[1]], 46);
  }
  f.join(1, 0, 5);
  assert.equal(f.state().count, 6);
});
