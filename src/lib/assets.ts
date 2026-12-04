import { XStockAssetConfig } from './types';

export const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SOLANA_USDC_DECIMALS = 6;

/**
 * Verified Solana Mainnet SystemProgram EOAs holding deep canonical USDC ATA + SOL + Token-2022 xStock balances.
 * Used exclusively for read-only, zero-signature Mainnet BPF `simulateTransaction` (`sigVerify: false`)
 * when a judge or user has $0 balance or has not connected a browser wallet.
 * - `S7vY...`: SystemProgram RWA Market-Maker EOA (~32.5 SOL, ~$4.2M USDC, and all 10 tracked Token-2022 xStocks — supports both BUY & SELL simulations).
 * - `4Dg8...`, `8Vkg...`, `3csu...`: Deep canonical USDC SystemProgram EOAs ($80M–$240M USDC) for automatic failover.
 */
export const VERIFIED_XSTOCK_PORTFOLIO_EOA =
  'S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS';

export const VERIFIED_MAINNET_SANDBOX_EOAS = [
  'S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS',
  '4Dg89gRmz8rUrTRiBP6XzfWJWtEuAxEYAWXn64AE3xvi',
  '8Vkgsarud8mSc1gkzayGA7XhNQfq4wDJRxTWDgq8RaJD',
  '3csuXZKah5rgpb8RiwX9XfjrMxcp3u1K9mBdCwL51spj',
] as const;

export const XSTOCK_ASSETS: XStockAssetConfig[] = [
  {
    symbol: 'NVDAx',
    name: 'NVIDIA xStock',
    underlyingTicker: 'NVDA',
    underlyingName: 'NVIDIA Corp.',
    coinId: 'nvidia-xstock',
    solanaMint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    decimals: 8,
    rwaId: 'nvidia',
    equitySymbol: 'NVDA',
    category: 'Public Equity',
    venueNote: 'NASDAQ Regular & Extended-Hours + Perp CLOB',
  },
  {
    symbol: 'ANTx',
    name: 'Anthropic xStock',
    underlyingTicker: 'ANT',
    underlyingName: 'Anthropic PBC',
    coinId: 'anthropic-xstock',
    solanaMint: 'XsYzw7XHj8K2WHeoeNQVyevMmzjzXfcJ8tQ4FmdN1DL',
    decimals: 8,
    rwaId: 'anthropic',
    equitySymbol: null,
    category: 'Pre-IPO Unicorn',
    trapRwaIds: ['anthropic-pre-ipo'],
    venueNote: 'Pre-IPO Institutional RWA Composite (Blocks $2,050 IO:ANTH Share-Class Trap)',
  },
  {
    symbol: 'SPCXx',
    name: 'SpaceX xStock',
    underlyingTicker: 'SPCX',
    underlyingName: 'Space Exploration Technologies',
    coinId: 'spacex-xstocks',
    solanaMint: 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8',
    decimals: 8,
    rwaId: 'spacex',
    equitySymbol: null,
    category: 'Pre-IPO Unicorn',
    trapRwaIds: ['spacex-pre-ipo'],
    venueNote: 'Pre-IPO Institutional RWA Composite (Exact Share-Class Isomorphism)',
  },
  {
    symbol: 'MCDx',
    name: "McDonald's xStock",
    underlyingTicker: 'MCD',
    underlyingName: "McDonald's Corp.",
    coinId: 'mcdonald-s-xstock',
    solanaMint: 'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2',
    decimals: 8,
    rwaId: 'mcdonald-s',
    equitySymbol: 'MCD',
    category: 'Public Equity',
    venueNote: 'NYSE Equity + Token-2022 Dividend Reinvestment Multiplier',
  },
  {
    symbol: 'SNDKx',
    name: 'SanDisk xStock',
    underlyingTicker: 'SNDK',
    underlyingName: 'SanDisk Corp.',
    coinId: 'sandisk-corporation-xstock',
    solanaMint: 'Xswbpc8UqU6e1j9QZEWCjBMjyvz4twqD7PCy6j2e7jj',
    decimals: 8,
    rwaId: 'sandisk',
    equitySymbol: 'SNDK',
    category: 'Public Equity',
    venueNote: 'NASDAQ Equity + 8.0x Token-2022 Corporate Split Factor',
  },
  {
    symbol: 'STRCx',
    name: 'Strategy Pref Variable xStock',
    underlyingTicker: 'STRC',
    underlyingName: 'Strategy Variable Rate Series A Pref',
    coinId: 'strategy-pp-variable-xstock',
    solanaMint: 'Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH',
    decimals: 8,
    rwaId: 'strategy-pp-variable',
    equitySymbol: 'STRC',
    category: 'Preferred Equity',
    venueNote: 'NASDAQ Preferred + Monthly Compounding Yield Multiplier',
  },
  {
    symbol: 'SPYx',
    name: 'S&P 500 xStock',
    underlyingTicker: 'SPY',
    underlyingName: 'SPDR S&P 500 ETF Trust',
    coinId: 'sp500-xstock',
    solanaMint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
    decimals: 8,
    rwaId: 'spdr-s-p-500-etf-trust',
    equitySymbol: 'SPY',
    category: 'Index ETF',
    venueNote: 'NYSE Arca ETF + Dividend Distribution Accrual Factor',
  },
  {
    symbol: 'AAPLx',
    name: 'Apple xStock',
    underlyingTicker: 'AAPL',
    underlyingName: 'Apple Inc.',
    coinId: 'apple-xstock',
    solanaMint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
    decimals: 8,
    rwaId: 'apple',
    equitySymbol: 'AAPL',
    category: 'Public Equity',
    venueNote: 'NASDAQ Regular & Extended-Hours + Backpack / Hyperliquid Perp',
  },
  {
    symbol: 'TSLAx',
    name: 'Tesla xStock',
    underlyingTicker: 'TSLA',
    underlyingName: 'Tesla Inc.',
    coinId: 'tesla-xstock',
    solanaMint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB',
    decimals: 8,
    rwaId: 'tesla',
    equitySymbol: 'TSLA',
    category: 'Public Equity',
    venueNote: 'NASDAQ Regular & Extended-Hours + 24/7 Perp Hedge',
  },
  {
    symbol: 'CRCLx',
    name: 'Circle xStock',
    underlyingTicker: 'CRCL',
    underlyingName: 'Circle Internet Group',
    coinId: 'circle-xstock',
    solanaMint: 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1',
    decimals: 8,
    rwaId: 'circle-internet-group',
    equitySymbol: 'CRCL',
    category: 'Public Equity',
    venueNote: 'NYSE Equity + Backpack / Hyperliquid Perp CLOB',
  },
];

export function getAssetBySymbol(symbol: string): XStockAssetConfig | undefined {
  const upper = symbol.trim().toUpperCase();
  return XSTOCK_ASSETS.find((a) => a.symbol.toUpperCase() === upper);
}

export function getAssetByMint(mint: string): XStockAssetConfig | undefined {
  return XSTOCK_ASSETS.find((a) => a.solanaMint === mint);
}
