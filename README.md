# ParityX — Institutional Solana 24/7 Tokenized Equity Parity, Basis Hedge & Execution Desk

> **Live Demo**: https://parityx-solana-rwa-desk.vercel.app  
> **Track**: Long Tail: Trading & Financial Markets with CoinGecko Data (CoinGecko × Superteam Hackathon)  
> **Core Thesis**: *"Are the numbers right, and is the risk handled?"* — ParityX eliminates phantom corporate-action arbitrage illusions on Solana tokenized equities (`xStocks`), prices real post-friction Cash-and-Carry basis against 24/7 perpetual CLOBs, detects Prop-AMM liquidity cliffs, optimizes Almgren-Chriss TWAP splits, and verifies every order inside Solana Mainnet's BPF runtime with zero capital required.

![ParityX Full Desk Overview](docs/screenshots/01-parity-radar-overview.png)

---

## 1. The Market Microstructure Problem ParityX Solves

Standard DEX screeners and naive RWA trackers misprice Solana tokenized equities (`xStocks`) in four systematic ways:

1. **SPL Token-2022 Corporate-Action Illusions (`scaledUiAmountConfig`)**:  
   Solana `xStocks` encode stock splits and dividend reinvestments via the SPL Token-2022 `scaledUiAmountConfig` extension (`multiplier`, `newMultiplier`, `newMultiplierEffectiveTimestamp`). Raw DEX pool indexers omit this factor—reporting **+699%+ phantom premiums** on `SNDKx` (`8.0000x` split) or flipping a true on-chain discount into an apparent premium on dividend-accruing equities like `MCDx` (`1.0261x`) and `SPYx` (`1.0075x`).
2. **Share-Class Isomorphism Traps on Pre-IPO Unicorns**:  
   Matching tickers by name conflates distinct share lots—for example, Solana `ANTx` (`rwa_id = "anthropic"`, ~$114/sh) vs. Hyperliquid `IO:ANTH-USD` (`rwa_id = "anthropic-pre-ipo"`, ~$2,050/sh) or zero-open-interest ghost perpetuals.
3. **Prop-AMM Liquidity Cliffs vs. Naive `x * y = k` Assumptions**:  
   Active Solana market makers (`Scorch`, `GoonFi V2`) quote tight spreads on small clips even when public CLMM TVL looks shallow, yet exhibit sharp inventory exhaustion cliffs at larger notionals ($25k–$50k+).
4. **Blind Market Sweeps Without Timing-Risk Accounting**:  
   Splitting a large order across $K$ clips saves immediate price impact but exposes unexecuted inventory to underlying price volatility during market-maker quote replenishment intervals ($\Delta t$).

---

## 2. Quantitative Architecture & Core Workflow

ParityX connects four live stages into a single institutional execution workflow:

| Stage | Module | Live Computation |
| :--- | :--- | :--- |
| **Stage 1** | **Corporate-Action Parity Radar** | Decodes live Solana Token-2022 `scaledUiAmountConfig` (`now >= newMultiplierEffectiveTimestamp`), calibrates raw pool prices (`Raw / ActiveMultiplier`), and compares against live US extended-hours equity quotes and CoinGecko RWA institutional VWAPs. |
| **Stage 2** | **Real Pool Impact & Hourly Volatility** | Queries parallel Jupiter Swap v1 quotes (`$100` to `$50,000` + custom notional) to contrast real Prop-AMM/CLMM slippage against naive `x * y = k` TVL estimates, paired with 72h empirical hourly log-return volatility ($\sigma_{1\text{h}}$). |
| **Stage 3** | **Cash-and-Carry Sizer & Almgren-Chriss Split** | Computes a penny-additive post-friction PnL waterfall (Gross Basis − DEX Slippage − Perp Round-Trip Taker Fee & Half-Spread − Solana Gas + Horizon Funding Sensitivity) and discrete Almgren-Chriss optimal tranche schedule ($K^*$). |
| **Stage 4** | **Pre-Trade Risk Gate, Mainnet BPF Preview & Paper Ledger** | Enforces 5 pre-trade risk guardrails, inspects binary `VersionedTransaction` payloads, executes zero-signature `simulateTransaction` on Solana Mainnet RPC, and books live mark-to-market paper positions with authentic BPF compute-unit receipts. |

![Slippage Ladder & Cash-and-Carry Sizer](docs/screenshots/02-execution-and-bpf-receipt.png)

![Pre-Trade Risk Guardrails, Solana Mainnet BPF Receipt & Paper Ledger](docs/screenshots/03-guardrails-bpf-and-ledger.png)

### Key Mathematical Identities (`src/lib/math/parityEngine.ts`)

- **Active Token-2022 Multiplier Resolution**:
  $$M_{\text{active}}(t) = \begin{cases} M_{\text{new}}, & \text{if } T_{\text{eff}} > 0 \land t \ge T_{\text{eff}} \\ M_{\text{curr}}, & \text{otherwise} \end{cases}$$
- **Calibrated Execution Price, Share Count & Bounded Notional Haircut (`BUY` clip $N$ USDC)**:
  $$Q_{\text{calib}} = \frac{\text{outAmount}}{10^{d_{\text{token}}}} \cdot M_{\text{active}}, \qquad P_{\text{exec}} = \frac{N}{Q_{\text{calib}}}, \qquad \delta_{\text{BUY}} = 1 - \frac{P_{\text{mid}}}{P_{\text{exec}}} \in [0, 1)$$
- **Penny-Additive Cash-and-Carry Waterfall**:
  $$\underbrace{Q_{\text{calib}}(P_{\text{target}} - P_{\text{mid}})}_{\text{Gross Edge}} - \underbrace{Q_{\text{calib}}(P_{\text{exec}} - P_{\text{mid}})}_{\text{DEX Slippage}} - \text{Fee}_{\text{hedge}} - \text{Gas}_{\text{SOL}} + \text{Carry}_{\text{funding}} \equiv \text{Net Expected PnL}$$
- **Discrete Almgren-Chriss Trajectory Shortfall Variance ($K$ uniform tranches spaced by $\Delta t$ minutes)**:
  $$\text{Var}(\text{Shortfall}_K) = \sigma_{\text{1h}}^2 \cdot \left(\frac{\Delta t}{60}\right) \cdot N^2 \cdot \frac{(K - 1)(2K - 1)}{6K}, \qquad \text{VaR}_{95\%}(K) = 1.64485 \sqrt{\text{Var}(\text{Shortfall}_K)}$$

---

## 3. How CoinGecko API is Used

All CoinGecko Pro / Analyst requests execute strictly inside Next.js server-side Route Handlers (`src/lib/server/coingecko.ts`), keeping `COINGECKO_PRO_API_KEY` 100% isolated from client bundles and protected by a **30-second TTL + Stale-While-Revalidate + In-Flight Request Coalescing cache** (`src/lib/server/cache.ts`):

1. **`GET /onchain/networks/solana/tokens/multi/{mints}?include=top_pools`** — Fetches live unadjusted Solana pool prices, 24h DEX volume, pool USD reserves (`total_reserve_in_usd`), and primary pool addresses across all tracked `xStocks`.
2. **`GET /coins/markets?vs_currency=usd&ids=...`** — Cross-checks CoinGecko aggregated market prices and 24h turnover.
3. **`GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?limit=72`** — Retrieves 72 hours of real hourly on-chain pool candles, calibrated by `activeMultiplier` to compute empirical hourly volatility ($\sigma_{1\text{h}}$) for Almgren-Chriss `95% VaR`.
4. **`GET /rwas/{rwa_id}/tickers`** — Computes volume-weighted institutional off-chain CEX benchmarks and bid-ask spreads for Pre-IPO unicorns (`anthropic`, `spacex`), filtering out `is_stale`, `is_anomaly`, and Solana self-pools.
5. **`GET /derivatives/exchanges/backpack-futures?include_tickers=all` & `GET /derivatives/exchanges/hyperliquid?include_tickers=all`** — Sources live 24/7 perpetual mark prices, oracle index prices, hourly funding rates, and open interest, strictly validated by `rwa_id` foreign-key isomorphism and a `$10,000` Open Interest minimum.
6. **`GET /simple/price?ids=solana&vs_currencies=usd`** — Converts live Solana base + priority lamport fees into exact USD execution friction.

**Attribution & Model Provenance**: Every view displays clickable `"Data by CoinGecko API"` and `"On-chain data provided by GeckoTerminal"` links alongside explicit disclosure that adjusted parity, waterfalls, and Almgren-Chriss VaR metrics are computed by the ParityX Quant Engine.

---

## 4. How Solana is Used

1. **Direct Mainnet SPL Token-2022 State Decoding (`src/lib/server/solanaRpc.ts`)**:  
   Batch `getMultipleAccounts` (`jsonParsed`) RPC calls decode `scaledUiAmountConfig`, `pausableConfig`, `permanentDelegate`, and `transferHook` state directly from Solana Mainnet Mint accounts, alongside live `getLatestBlockhash` slot and `getRecentPrioritizationFees` telemetry.
2. **Standard Solana Wallet Adapter + Optional Read-Only Address Auditor**:  
   Supports connecting **Phantom** or **Solflare** (`@solana/wallet-adapter-react`) to inspect live SOL, canonical USDC, and multiplier-calibrated `xStock` holdings—while also allowing walletless inspection of any pasted Solana address.
3. **Live Jupiter Swap v1 Routing + Zero-Fund Mainnet BPF Transaction Simulation**:  
   Assembles real `VersionedTransaction` payloads via `https://lite-api.jup.ag/swap/v1/swap`, deserializes compiled instructions and Address Lookup Tables via `@solana/web3.js`, and runs `simulateTransaction` (`sigVerify: false`, `replaceRecentBlockhash: true`) against Solana Mainnet RPC using either the connected funded wallet or a verified Mainnet `SystemProgram` EOA sandbox pool—returning authentic BPF `unitsConsumed` (`CU`) and CPI execution logs with zero user gas or private-key risk.

---

## 5. Local Setup & Verification

### Prerequisites
- Node.js `>= 18.18`
- A CoinGecko Pro / Analyst API Key

### Quick Start

```bash
# 1. Configure environment variables
cp .env.example .env.local
# Edit .env.local and set COINGECKO_PRO_API_KEY=...

# 2. Install dependencies
npm install

# 3. Run the Vitest quantitative & cache unit test suite
npm test

# 4. Launch development server
npm run dev
```

Open `http://localhost:3000` to access the desk. No wallet funding is required to run full parity calibration, liquidity cliff analysis, Mainnet BPF transaction simulation, or Paper Cash-and-Carry execution.

---

## 6. Security & Reliability Guardrails

- **Zero Client Key Exposure**: `COINGECKO_PRO_API_KEY` is read exclusively in server-side modules; `.env*` files (except `.env.example`) are git-ignored.
- **4-Tier Anti-429 US Equity Benchmark Cascade**: Public equity benchmarks resolve via batch extended-hours US tape (`PRE_MKT` / `REG` / `POST_MKT` with exact quote age disclosure) $\rightarrow$ intraday chart fallback $\rightarrow$ 24/7 RWA index oracle fallback, shielded by server-side caching and Stale-While-Revalidate degradation.
- **Multi-RPC Failover**: Solana RPC requests automatically fail over across primary and backup Mainnet endpoints on HTTP 429 or timeout.
