# poidh Smart — a smart wallet-friendly poidh frontend

Built for [poidh bounty 1608: Build a smart wallet-friendly poidh frontend](https://poidh.xyz/base/bounty/1608).

Paste an existing poidh bounty draft URL, connect a smart wallet, create and fund
the bounty, manage it, confirm the winning claim, and the winning poidh NFT ends
up in your smart wallet. The existing poidh contracts are used unchanged. There is
no backend, no account system, and no custody at any point.

> Status: working prototype, not yet deployed and not yet run end to end with real
> funds. See "Honest gaps" and "Remaining steps" below. Nothing in this repo signs
> or sends a transaction automatically; every write needs a button click, a
> confirmation dialog, and a signature in the user's own wallet.

## The core problem, and the design that follows from it

PoidhV3 enforces `msg.sender == tx.origin` on bounty creation and claim
acceptance. A pure contract wallet (Safe, a classic ERC-4337 account, Coinbase
Smart Wallet) is never the transaction origin, so calling poidh from one reverts
with `ContractsCannotCreateBounties`. Any "smart wallet frontend" that ignores
this will fail on its first real transaction.

This app therefore detects what kind of account you connected and routes you to
one of two lanes:

### Lane 1 — Direct: EIP-7702 smart EOA (recommended)

An EIP-7702 delegated account keeps its EOA address while gaining smart-account
features (batching, session-style permissions, passkey signing where the wallet
supports it). Because the address is still the transaction origin,
`msg.sender == tx.origin` holds and PoidhV3 accepts calls directly.

- No intermediary account, no relayer, no module, no extra trust.
- Create, fund, confirm winner: plain calls from your wallet to PoidhV3.
- The winning NFT is transferred by poidh to the issuer, which is your smart
  wallet address itself. Delivery is automatic; the app verifies with `ownerOf`.
- Detection: `eth_getCode` returns the EIP-7702 delegation designator
  `0xef0100 || delegateAddress`; the app reads and displays the delegate.
- Where the wallet reports atomic batching via EIP-5792
  (`wallet_getCapabilities`), that is shown to the user. The current build sends
  single transactions via `eth_sendTransaction` for maximum wallet compatibility;
  `wallet_sendCalls` batching is a small, isolated upgrade (see gaps).

### Lane 2 — Delegate: Safe / ERC-4337 contract wallets

A contract wallet cannot call PoidhV3 at all, so pretending otherwise would be
dishonest. Instead:

1. The user connects the contract wallet (identity, funding source, NFT
   destination) and names a delegate EOA that only they control. For a Safe, one
   of its owner wallets is a natural delegate.
2. The smart wallet sends the exact reward (plus a small gas buffer the user
   chooses) to the delegate. The user approves this in the smart wallet.
3. The user reconnects with the delegate and creates the bounty; on poidh, the
   delegate is the issuer.
4. The delegate confirms the winning claim (`acceptClaim`), receiving the NFT.
5. The delegate forwards the NFT to the smart wallet with ERC-721
   `transferFrom`, and the app verifies delivery with `ownerOf`. Leftover ETH
   should be swept back to the smart wallet.

Tradeoff, stated plainly: between steps 2 and 3 the reward sits in the delegate
wallet. It is the user's own wallet and key, and no third party is involved, but
it is a real, if brief, custody step, and the bounty issuer identity on poidh is
the delegate, not the Safe. Mitigations in the UI: exact-amount funding, a
prominent warning, a check that delegate != smart wallet, and guidance to use a
fresh delegate and finish in one sitting. If that tradeoff is unacceptable, use
Lane 1.

A plain EOA with no delegation also works in the direct lane, and the app says so
while suggesting an EIP-7702 upgrade in place (same address).

## Supported wallets

- Any EIP-6963-discovered injected wallet, with a `window.ethereum` fallback.
- EIP-7702 smart EOAs (for example MetaMask Smart Account style delegation):
  direct lane.
- Safe and ERC-4337 contract wallets (including Coinbase Smart Wallet) reached
  through an injected provider or a Safe signer: delegate lane.
- Chain: Base (8453). The app checks the chain and offers a switch; it refuses
  to prepare transactions on the wrong chain.

Not supported yet: WalletConnect-only wallets with no injected provider, and
chains other than Base (Arbitrum/mainnet drafts are detected and explained, not
silently mishandled).

## Architecture

Static site, no build step, no dependencies, no backend. That is a deliberate
security choice: there is no server to trust, phish, or go down, and the whole
app can be audited in four files and hosted anywhere (GitHub Pages included).

| File | Role |
| --- | --- |
| `index.html` | Page structure, OG/Twitter meta, link to bounty 1608 |
| `styles.css` | Responsive layout; no floating buttons over content |
| `config.js` | Chain, contract addresses, IPFS gateways. Re-verify before use |
| `logic.js` | Pure logic shared by browser and tests: Keccak-256, minimal ABI encoding, draft URL parsing/validation, account classification, demo state machine |
| `app.js` | UI wiring: EIP-6963 discovery, capabilities, draft loading, confirmation-gated transactions, demo |
| `test/logic.test.js` | Dependency-free Node tests |
| `og.png` | 1200x630 Open Graph image |

Drafts: poidh drafts are JSON pinned to IPFS and shown at
`https://poidh.xyz/d/<CID>`. The app validates the URL/CID shape
(`bafkrei` + 52 base32 chars), fetches the JSON from public IPFS gateways
(Pinata, ipfs.io, dweb.link; first success wins, 12s timeout each), validates
the fields, and prefills an editable form. If every gateway fails, the user gets
a clear error and a manual-entry form. Editing changes only the local copy; the
shared draft is untouched.

Contract calls prepared by the app (all confirmation-gated):

- `createSoloBounty(string,string)` / `createOpenBounty(string,string)` with the
  reward as `msg.value` (minimum 0.001 ETH on Base).
- `acceptClaim(uint256,uint256)` for solo bounties (open bounties with outside
  contributors resolve through poidh's 48 hour contributor vote).
- ERC-721 `ownerOf(uint256)` reads and `transferFrom(address,address,uint256)`
  for NFT delivery in the delegate lane.
- Frontend bounty ids are converted to contract ids with the Base v2 offset
  (986), so users paste the id they see on poidh.xyz.

### Contracts used (Base)

- PoidhV3 core: `0x5555Fa783936C260f77385b4E153B9725feF1719`
- Claim NFT: `0x27e117cc9a8da363442e7bd0618939e3eeeacf6a`

Verify both on Basescan before signing anything. Never interact with poidh v2
contracts.

### Sources for the protocol facts above

- Bounty text and requirements: https://poidh.xyz/base/bounty/1608
- Example draft (read live from IPFS while building this): 
  https://poidh.xyz/d/bafkreibk5inddzrd6obxrrc4jlih3icpdsoperai7w3a2upak72fhjkgkm
  — "Visualize the global Base economy", 0.004 ETH, open bounty, Base.
- poidh docs: https://docs.poidh.xyz/
- PoidhV3 addresses, EOA requirement (`msg.sender == tx.origin`,
  `ContractsCannotCreateBounties`), function signatures, 2.5% payout fee,
  minimums and the Base frontend-id offset of 986 are documented in the public
  poidh agent skill in the official app repo:
  https://github.com/picsoritdidnthappen/poidh-app (SKILL.md). Cross-checked
  against multiple public mirrors of that skill on 17 Dec 2026. These should
  still be re-verified on Basescan before any real transaction.

## Security assumptions and limitations

- Non-custodial: keys and seed phrases never touch this page. It cannot sign for
  you; your wallet shows every transaction.
- No relayer, bundler, paymaster, session key service, or backend is involved.
  Gas is paid by the signing wallet.
- Direct lane adds zero trust beyond poidh itself and your wallet's 7702
  delegate implementation. Choosing a trustworthy 7702 delegate is the user's
  wallet decision; the app displays the delegate address it detects.
- Delegate lane trusts the user's own delegate key briefly, for the exact reward
  amount. See the tradeoff discussion above.
- IPFS gateways are untrusted transport: draft JSON is field-validated, amounts
  are re-checked against the minimum, and the user reviews title, description and
  amount in the confirmation dialog before signing. A malicious draft can only
  propose a bounty the user still has to approve.
- The confirmation dialog shows contract, function, amount and destination, and
  requires an explicit checkbox. Users should still verify the contract address
  in their wallet prompt against this README.
- Known limitation: claim browsing is not built; the manage step takes bounty and
  claim ids from poidh.xyz. Reading claims on-chain is possible but the deployed
  convenience getters have a known pagination bug, so a careful implementation
  should index events or walk claim ids directly.

## UX details

Built against real poidh frontend friction: image previews fall back to a
labelled tile instead of a blank placeholder; no floating button obscures
content; one consistent loading/status region; counts and labels are consistent
("3 claims", step numbers match the nav); the mobile menu closes on navigation;
fully responsive down to small phones; keyboard-focusable controls and an
aria-live status region.

## Demo mode

The page includes a no-wallet simulation that walks the full lifecycle (draft,
connect, create and fund, claims with winner selection, confirm, NFT delivery)
with mock data. Simulated hashes are labelled as simulated. It exists so judges
can evaluate the flow without funds, and it is not presented as on-chain evidence.

## Setup and testing

No install, no build:

```bash
# logic tests (Node 18+, no dependencies)
node test/logic.test.js

# serve locally
python3 -m http.server 8000
# open http://localhost:8000
```

Test coverage includes Keccak-256 against known vectors and known ERC-20/721
selectors, ABI encoding shapes for the poidh calls, ETH/wei conversion, draft
URL parsing (including the bounty 1608 example), draft validation, account
classification for EOA / EIP-7702 / contract wallets, frontend-to-contract id
conversion, and the demo state machine.

Manual test checklist (needs a wallet, tiny amounts only):

1. Load the example draft; confirm title, 0.004 ETH, open type, Base.
2. Connect an EIP-7702 wallet on Base; confirm the app reports the direct lane
   and shows the delegate address.
3. Connect a Safe signer / contract wallet; confirm the delegate lane warning.
4. Create a 0.001 ETH solo bounty from a draft; verify on poidh.xyz and Basescan.
5. Submit a claim from a second wallet, accept it here, verify payout and that
   `ownerOf` returns the smart wallet.
6. Repeat via the delegate lane and verify the NFT forward.

## Deploy (GitHub Pages)

1. Create the repository and push these files to `main`.
2. Settings, Pages, deploy from branch `main`, root folder.
3. The site is live at `https://<user>.github.io/<repo>/`. Update the
   `og:image` meta to the absolute URL of `og.png` after the first deploy so
   social cards resolve everywhere.

## Honest gaps vs the bounty requirements

- Not yet deployed publicly and no public GitHub repo yet (by design at this
  stage; see remaining steps).
- No live end-to-end lifecycle evidence yet: no real bounty has been created,
  won, and delivered through this UI. The demo is a simulation and is labelled
  as one.
- EIP-5792 capabilities are detected and displayed, but transactions are sent
  one at a time with `eth_sendTransaction`; atomic `wallet_sendCalls` batching
  (for example accept + forward in one prompt) is not wired yet.
- Delegate lane is a guided two-wallet flow, not a one-click Safe App. A Safe
  App manifest plus a session-key module could make it smoother, at the cost of
  more trust surface.
- Base only. Arbitrum and mainnet need config entries and offset checks.
- Claim browsing inside the app is not built (ids come from poidh.xyz).

## Remaining steps to a submittable entry

1. Create the public GitHub repo under the author's account, push this code,
   enable GitHub Pages, set the absolute `og:image` URL.
2. With explicit approval for gas and a tiny amount (0.001 ETH minimum bounty),
   run the manual checklist above with a real EIP-7702 wallet on Base: create
   from the example draft shape, claim from a second wallet, accept, verify the
   NFT owner is the smart wallet. Record tx hashes and screenshots in this
   README as lifecycle evidence.
3. Screenshot the live interface for the poidh claim image.
4. Submit the claim on bounty 1608 with the screenshot, live app link, and repo
   link before the deadline (about 20 Dec 2026, 06:37 WAT).

## Licence

MIT. See `LICENSE`.
