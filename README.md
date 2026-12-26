# Useless Games contracts

**Solana devnet • MIT • Test tokens only • Unaudited**

This repository contains a Solana escrow program, a JavaScript instruction builder, a settlement worker and LiteSVM integration tests. The code accepts only a synthetic six-decimal mint and pays a public test beneficiary. Use the devnet dispenser to obtain 2,000 valueless TEST per claim. Do not send real assets.

[Inspect the devnet program](https://explorer.solana.com/address/DsZMXV4NeFBnC9xwk8AhkdPX1cvfnbJptkY5dAZU29HC?cluster=devnet) · [200-ticket upgrade](https://explorer.solana.com/tx/5GmaDtPcUW8WkRJhWRXWELpBiaKVimm1vFz7Tm1t4eUHTnvgtwfQDuXGiRGg6d9GizGhfggHPNDWss9Z4oisFRpL?cluster=devnet) · [Original deployment transaction](https://explorer.solana.com/tx/3w6uPXqEy4YPiwQTp4cjxZkgjMYUwoo6ef6XaV7YHdM4z6DJXEQVCyr8J6yCe1mom5eQ9RxVo6iiYHpGxRiaTyz2?cluster=devnet)

The private web client offers devnet and practice modes. The program can be upgraded. Anyone can use the client instructions independently. All addresses can be inspected on the public test network. The fee owner is recovered from the designated devnet token account at build time. The client has no access to a treasury key.

## What players can check

- The program in [program.c](program.c) records each wallet once per round, transfers the same stake per seat or ticket and uses a program-derived authority to pay from the vault. The treasury has no vault key. Every join requires the player's signature.
- Each wallet has one seat per game. A scheduled jackpot allows up to five tickets per wallet. Wallets do not prove unique people.
- Anyone can submit a payout for an eligible wallet. The program checks the receiving SPL account owner and mint. The payer cannot pick a different winning seat. Successful claims are recorded. There is no discretionary withdrawal from an active match.
- Fees apply to the gross pot once, rounded down in token base units. A 400-token jackpot pays 398 tokens to the winner and 2 to the treasury. A 500-token duel pays 499 and 1. A full 200-ticket jackpot pays 19,900 and 100. Ties, incomplete rooms and oracle timeouts return the full stake with zero platform fee. Network expenses are separate.
- [client.mjs](client.mjs) builds instructions and decodes round state. [keeper.mjs](keeper.mjs) plans one permissionless step at a time. A live operator would need to schedule, fund, monitor and retry submissions. No process runs in this repository when the simulator stops.

## Games

| Mode | Seats | Duration once full | Result | Fee |
|---|---:|---|---|---:|
| Scheduled Jackpot | 4+ wallets, 200 tickets max | Every four hours from midnight UTC, even if already full | One random ticket | 0.5% |
| Lucky Draw | 4, 8 or 16 | 10 s | One random ticket | 0.5% |
| Coin Flip | 2 | 5 s | Host selects a side at setup | 0.2% |
| Rock Paper Scissors | 2 | 15 s commit + 15 s reveal | A missing reveal loses to a valid one | 0.2% |
| Do Nothing | 4 | Up to 60 s | A press eliminates its signer. Survivors split the pot | 0.2% |
| Kart Rush | 4 | 12 s | One random lane | 0.2% |
| Dice Duel | 2 | 6 s | One of 36 ordered dice pairs | 0.2% |

A scheduled jackpot ticket costs 100 TEST. Each wallet can buy one to five in total, across one or more transactions, up to 200 per draw. A purchase that exceeds either limit fails in full. Every ticket has equal weight. Fewer than four distinct wallets at close triggers a single full refund per wallet for all its tickets with no fee. Completing ticket sales early does not advance the deadline. The cap applies per round account.

Coin Flip, Rock Paper Scissors and Dice Duel accept any whole number of TEST from 250 to 10,000 per wallet. Both players pay the stake set by the host. Lucky Draw, Do Nothing and Kart Rush retain 100, 500 and 1,000 TEST tiers. All non-jackpot rooms have a 90-second fill deadline. No press in Do Nothing, equal RPS hands, two missing reveals or equal dice cause a refund. A sole survivor wins immediately. Any indivisible remainder goes to the earliest surviving seats. RPS uses SHA-256 over the concatenation of round public key, wallet public key, one move byte and 32 random secret bytes. A player must preserve that secret until reveal.

### Instruction and account compatibility

Use the new client when creating rooms. For duels call `init(game, 2, stake, side)`. The eight-byte instruction appends the whole stake as a little-endian unsigned 16-bit integer to a six-byte init with the tier byte set to zero. For the other games the third argument is a tier index. New scheduled draws use `DRAW_SPACE` (7,704 bytes), `init(6, 200, 0, 0)` and `join(owner, quantity)`. Other rooms use `SPACE` (704 bytes) and `join(owner)`. Prior 704-byte jackpots continue to settle under their original rules.

The expanded draw stores ticket count at offset 82 and distinct wallets at 91. Starting at byte 704 are 200 wallet addresses, 200 quantity bytes, 200 claim flags and 200 owner indices in ticket purchase order. For this format only, winners is the winning wallet index plus one, paid counts claimed wallets, and payout index 255 denotes the fee. The roll is the zero-based winning ticket number. See [rules.mjs](rules.mjs) for decoding and settlement helpers.

### Draw verification

After entries close, the program invokes [ORAO v2](https://github.com/orao-network/solana-vrf) and stores the unique request account. It checks the owner, address, account discriminator and fulfillment state on settlement. A caller cannot pass a winner or supply the result in the instruction. An unrequested or still pending draw becomes refundable after five minutes. If fulfillment is already recorded when finalization runs, the result is used even when the worker was offline. Refund and fulfillment order depends on which transaction lands first.

To reproduce a draw, fetch the recorded ORAO request. Hash the 32-byte round public key followed by the 64 fulfilled bytes with SHA-256. Read the first eight digest bytes as an unsigned little-endian integer. Drop the incomplete upper bucket by refunding if that value is at least floor(2^64 / range) × range. Otherwise take the remainder modulo the ticket count for jackpots, the seat count for other draws, or 36 for dice. Dice use quotient and remainder on division by six, plus one. Coin Flip maps the side to player zero when it matches the host's choice.

## Reproduce the tests

Linux x64 was used with Node 24, Python 3.12 and curl. No wallet, seed phrase or SOL is required. The dependency fetch only reads public data.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
npm ci --ignore-scripts
node configure.mjs
python build.py
sha256sum -c SHA256SUMS
node verify.mjs
node fetch-oracle.mjs
npm test
python quote.py
```

The compiler is Zig's bundled Clang targeting BPF. The small test linker in build.py emits a 16,976-byte SBPF v3 ELF with static syscall references. verify.mjs checks the entire built ELF against the deployed program data on devnet. The read-only fetch checks the pinned external program hash before loading it. A future ORAO upgrade can make the fetch stop. Review any version change before updating the pin. The external program is not redistributed here. Tests run offline once dependencies are present.

The 28 tests in [test.mjs](test.mjs) include a real ORAO program invocation with local test authorities signing in LiteSVM. Selected tests also supply controlled account fixtures to exercise exact dice and payout outcomes. These tests do not contact live oracle nodes or submit to a public cluster.

## Before any mainnet deployment

- Independent review is needed for the C account parser and linker, authority and account checks, oracle integration, economic incentives, cancellation, payout ordering and operational risks. Test against the production validator toolchain and devnet. Check that a verified build matches the final deployed bytes and publish the program ID, upgrade authority, vault, mint and fee beneficiary.
- The 200-ticket limit, separate RPS reveal period and stake ranges are prototype choices. Any signer can create a new round. Add a canonical round registry with one official jackpot per interval and a scheduler before public use. There is no round or vault rent reclamation yet. Direct token transfers to the vault outside the join instruction do not create seats or refund rights.
- Review the wallet client, manage RPS secret recovery, run durable keepers and validate the complete deposit, payout, refund and reconciliation flow. Delivering funds currently requires a valid recipient token account. Use a separately controlled treasury and multisignature upgrade authority. No production credentials belong in Git.
- The program cannot guarantee continuous network availability, fair oracle behavior or protection from colluding wallets. Publishing the code alone does not prove the hosted games run it.
- quote.py calls getMinimumBalanceForRentExemption for loader-v3 program, program data, temporary upload buffer, round and token account sizes. The optional argument is a replacement binary size in bytes. The separate upload reserve is conservative and is not a permanent charge. Requote the final binary. Budget for ongoing validator fees, account creation, oracle requests, keeper operation and independent review separately.
