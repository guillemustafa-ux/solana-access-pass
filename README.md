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
anchor build && anchor keys sync && anchor build
anchor deploy --provider.cluster devnet
```

<!-- Program id + tx real de suscripción en devnet: completar tras el deploy (mismo estándar de evidencia que las piezas EVM — direcciones y hashes reales, nunca inventados). -->

## Next steps

- Clock-warp tests with LiteSVM (expiry actually elapsing, not just arithmetic)
- Minimal frontend: Vite + React + `@solana/wallet-adapter` (Subscribe button + live pass status card)
- Transferable passes (Metaplex Core asset per pass — the true BotPassNFT parity)

## Part of a cross-chain portfolio

- **Ethereum:** [BotPass](https://github.com/guillemustafa-ux/botpass) (ERC-721 subscriptions) · [YieldVault](https://github.com/guillemustafa-ux/yield-vault) (ERC-4626/7540) · [RWA Yield Protocol](https://github.com/guillemustafa-ux/rwa-yield-protocol) (flagship: NAV-oracle vault, UUPS live-upgraded on Sepolia, Chainlink Automation + CCIP)
- **Solana:** this repo
