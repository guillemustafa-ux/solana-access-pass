# AccessPass — time-based subscriptions on Solana

The same product I built on Ethereum ([BotPass](https://github.com/guillemustafa-ux/botpass), an on-chain subscription pass that off-chain bots check before serving a user) — rebuilt natively for Solana with [Anchor](https://www.anchor-lang.com/). One program, one instruction that both subscribes and renews, and a per-wallet PDA holding the expiry.

**Why this repo exists:** porting the *same* product across the two dominant smart-contract platforms is the clearest way to show I understand both models — not just their syntax, but *why* the same feature is architected differently on each.

## The interesting part: what changed in the port, and why

| Concept | Ethereum (BotPass) | Solana (AccessPass) |
| --- | --- | --- |
| Where state lives | The contract stores `mapping(tokenId => expiresAt)` | Programs are **stateless**; each subscriber's expiry lives in its own **PDA** (Program Derived Address), derived from `[b"pass", wallet]` |
| Identifying the caller's record | `msg.sender` indexes into the mapping | The PDA's seeds *are* the index — the account address itself encodes who owns it |
| Payment | `require(msg.value >= price)` — callers can overpay | A CPI `transfer` of the **exact** price — overpaying is structurally impossible |
| Collecting revenue | Funds accumulate in the contract; owner calls `withdraw()` | No `withdraw` needed: SOL goes **directly to the treasury wallet** inside the same instruction |
| Reading state | `isActive()` is an on-chain `view` function | No view functions exist — the client **reads the `Pass` account** and compares `expires_at` locally ([`isActive` helper in the tests](tests/access-pass.ts)) |
| Access control | `onlyOwner` modifier | `has_one = authority` account constraint, enforced by Anchor before the handler runs |
| Storage cost | Gas paid once on `SSTORE` | **Rent**: the subscriber funds their own `Pass` account's rent-exempt balance at creation |
| The idiomatic attack test | Reentrancy (see BotPass's `ReentrancyAttack.t.sol`) | **Account substitution**: the caller chooses which accounts to pass in, so the test that matters is "can I route the payment to my own wallet?" (blocked by `has_one = treasury` — [covered in the tests](tests/access-pass.ts)) |

Two design notes worth calling out:

- **`subscribe` and `renew` are one instruction.** On Ethereum they were separate because minting an NFT and extending one differ. Here, `init_if_needed` creates the PDA on first call and reuses it afterwards, and `expires_at.max(now) + period` handles first-subscribe / renew-active / renew-expired with a single expression. Renewing early extends from the current expiry — no days lost, same semantics as BotPass's `renew`.
- **This is deliberately *not* an NFT.** The Ethereum version's final form (BotPassNFT, v5) makes the pass a transferable ERC-721. The Solana-native equivalent of the *core* product is a plain per-wallet record — reaching for Metaplex here would add machinery without teaching anything new about Solana's model. Transferable passes are listed under "next steps".

## Program surface

| Instruction | Who | What |
| --- | --- | --- |
| `initialize(price_lamports, period_secs)` | admin, once | Creates the `Config` PDA: authority, treasury, price, period |
| `subscribe()` | anyone | Pays exact price to treasury (CPI), creates or extends the caller's `Pass` PDA |
| `set_price(new_price)` | authority only | Updates the price (`has_one = authority`) |

State accounts: `Config` (`[b"config"]`, one per deploy) and `Pass` (`[b"pass", subscriber]`, one per wallet).

## Build & test

```bash
anchor build          # first time: then run `anchor keys sync` to set the real program id
anchor test           # spins up a local validator, runs tests/access-pass.ts
```

On a machine where both of those actually work, that's it. On native Windows they currently don't (see "Windows native gotchas" below) — the tests in `tests/access-pass.ts` are written and ready, but **unrun on this box**; they were validated by reading, not by a green CI run. Say so plainly rather than claim a pass that didn't happen.

Test suite (mirrors the Foundry suite of the EVM version where concepts transfer):

- `initialize` sets config correctly and **cannot run twice** (the PDA already exists)
- first `subscribe` creates the pass, charges the treasury the **exact** price, expiry lands in `[before+period, after+period]`
- re-subscribing while active extends **from `expires_at`, not from `now`** (exact arithmetic assertion)
- payment **cannot be diverted to a fake treasury** (`has_one = treasury` — the idiomatic Solana attack test)
- `is_active` is `false` for a wallet that never subscribed (account doesn't exist)
- `set_price` rejects non-authority and works for authority; the next subscription charges the new price

Honest limitation: expiry is tested arithmetically, not by warping the clock — `anchor test` runs against a real local validator whose clock can't be warped mid-test. Clock-warp coverage via [LiteSVM](https://github.com/LiteSVM/litesvm) is the first item under next steps.

## Deploy (devnet)

```bash
solana config set --url devnet
solana airdrop 2
cargo-build-sbf                 # see "Windows native gotchas" below re: `anchor build`
anchor keys sync
anchor idl build -o target/idl/access_pass.json -t target/types/access_pass.ts
solana program deploy target/deploy/access_pass.so --program-id target/deploy/access_pass-keypair.json
```

**Live on devnet** (deployed 2026-07-08):

- Program: [`E2actqtQzZvGxepWKvxb6xiyQ6LSmeYSN7U5vbu6KUC2`](https://explorer.solana.com/address/E2actqtQzZvGxepWKvxb6xiyQ6LSmeYSN7U5vbu6KUC2?cluster=devnet)
- Deploy tx: [`6753qfrkmh7Jh4nhYm1pmusppUTGYDnCXZp6FPRMoydYWqJ43p7irbzJuoYwm5Yy2mDDUkq5ury4cL2XzCr1gawp`](https://explorer.solana.com/tx/6753qfrkmh7Jh4nhYm1pmusppUTGYDnCXZp6FPRMoydYWqJ43p7irbzJuoYwm5Yy2mDDUkq5ury4cL2XzCr1gawp?cluster=devnet)
- Real `initialize()` tx: [`3sXxa761PRxvPGuzfXYv7jbXfmP5sSSMnUZn9Sj6cjKn6Z3zRVvcKrDc5YZkpN3tU5nNJFm8zJAqVXEX5nDwcZTH`](https://explorer.solana.com/tx/3sXxa761PRxvPGuzfXYv7jbXfmP5sSSMnUZn9Sj6cjKn6Z3zRVvcKrDc5YZkpN3tU5nNJFm8zJAqVXEX5nDwcZTH?cluster=devnet)
- Real `subscribe()` tx: [`2DPyqW22Ut9SX8rLZ2xasMSuT1od7QqGAtqNXnu5N673AqK9DVhVcE9HyFXXCeW1NptjXwUGzJ9FjfvkBP37WAva`](https://explorer.solana.com/tx/2DPyqW22Ut9SX8rLZ2xasMSuT1od7QqGAtqNXnu5N673AqK9DVhVcE9HyFXXCeW1NptjXwUGzJ9FjfvkBP37WAva?cluster=devnet) — independently confirmed via `solana confirm -v` (`Status: Ok`), Pass PDA created with `expires_at` 30 days out
- Reproduce it yourself: `npx ts-node scripts/live-demo.ts`

## Windows native gotchas (this box has no WSL2)

Built and deployed on native Windows (no WSL) — three real issues, all worked around, none silently ignored:

1. **No MSVC linker.** `rustup`'s default toolchain needs `link.exe` from Visual Studio; this box had none. Fixed by installing VS 2022 Build Tools (`Microsoft.VisualStudio.Workload.VCTools`) via winget.
2. **`anchor build` panics on this machine** (`cargo-build-sbf-4.0.0/src/toolchain.rs:357`, `unwrap()` on `None`) — reproducible even with `--no-idl`, a real gap in this anchor-cli/platform-tools combo on native Windows, not a code issue. Worked around by calling the two things `anchor build` wraps directly: `cargo-build-sbf` (compiles the `.so`) and `anchor idl build` (generates the IDL via `cargo test`, a different code path that doesn't hit the panic).
3. **`solana-test-validator` can't unpack its own genesis archive** (`IO error: Acceso denegado`, reproducible 5/5 tries, survived a Defender exclusion) — so `anchor test` doesn't run on this box. The devnet deploy + the two real transactions above are the actual proof the program works; local-validator support is the honest gap, not silently worked around. Next real fix: WSL2 (needs a reboot — deferred, not attempted without asking first).

## Next steps

- Get `anchor test` running (WSL2, most likely — see gotcha #3)
- Clock-warp tests with LiteSVM (expiry actually elapsing, not just arithmetic)
- Transferable passes (Metaplex Core asset per pass — the true BotPassNFT parity)

## Part of a cross-chain portfolio

- **Ethereum:** [BotPass](https://github.com/guillemustafa-ux/botpass) (ERC-721 subscriptions) · [YieldVault](https://github.com/guillemustafa-ux/yield-vault) (ERC-4626/7540) · [RWA Yield Protocol](https://github.com/guillemustafa-ux/rwa-yield-protocol) (flagship: NAV-oracle vault, UUPS live-upgraded on Sepolia, Chainlink Automation + CCIP)
- **Solana:** this repo
