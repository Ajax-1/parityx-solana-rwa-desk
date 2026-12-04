'use client';

import React, { useEffect, useState } from 'react';
import { useWallet } from '@solana/wallet-adapter-react';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import {
  VERIFIED_MAINNET_SANDBOX_EOAS,
  VERIFIED_XSTOCK_PORTFOLIO_EOA,
} from '@/lib/assets';
import { formatUnsignedUsd } from '@/lib/math/parityEngine';
import { WalletAuditResponse } from '@/lib/types';

const SAMPLE_WALLET_PRESETS = [
  {
    label: 'RWA Portfolio EOA (10 xStocks)',
    address: VERIFIED_XSTOCK_PORTFOLIO_EOA,
  },
  {
    label: 'USDC Sandbox EOA #1',
    address: VERIFIED_MAINNET_SANDBOX_EOAS[1],
  },
  {
    label: 'USDC Sandbox EOA #2',
    address: VERIFIED_MAINNET_SANDBOX_EOAS[2],
  },
];

interface WalletInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function WalletInspectorDrawer({
  open,
  onClose,
}: WalletInspectorDrawerProps) {
  const { publicKey } = useWallet();
  const [addressInput, setAddressInput] = useState<string>(
    VERIFIED_XSTOCK_PORTFOLIO_EOA
  );
  const [audit, setAudit] = useState<WalletAuditResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (publicKey) {
      setAddressInput(publicKey.toBase58());
    }
  }, [publicKey]);

  const runAudit = async (targetAddr: string) => {
    const clean = targetAddr.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/wallet?address=${encodeURIComponent(clean)}`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setAudit(data as WalletAuditResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wallet scan failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && addressInput) {
      runAudit(addressInput);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, publicKey]);

  if (!open) return null;

  return (
    <section className="w-full min-w-0 border-b border-desk-border bg-desk-elevated">
      <div className="mx-auto max-w-[1600px] px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-xs font-semibold text-desk-text">
              Solana Mainnet Wallet &amp; Sandbox EOA Token-2022 Inspector
            </h3>
            <p className="mt-0.5 text-[11px] text-desk-muted">
              Reads live SOL, canonical USDC, and Token-2022 <code className="font-mono text-desk-text">scaledUiAmount</code> calibrated xStock balances for your connected Phantom/Solflare wallet or any Solana address.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 border border-desk-border bg-desk-panel p-1.5 text-desk-muted transition-colors hover:border-desk-borderStrong hover:text-desk-text"
            aria-label="Close wallet inspector"
          >
            <X size={14} />
          </button>
        </div>

        <div className="mt-2.5 flex min-w-0 flex-wrap items-end gap-2">
          <div className="w-full min-w-0 sm:min-w-[260px] sm:flex-1">
            <label
              htmlFor="solana-wallet-audit-input"
              className="block font-mono text-[10px] text-desk-muted mb-1"
            >
              Solana Base58 Wallet Address
            </label>
            <input
              id="solana-wallet-audit-input"
              type="text"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              className="w-full border border-desk-borderStrong bg-desk-bg px-2.5 py-1.5 font-mono text-xs text-desk-text focus:border-desk-accent focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => runAudit(addressInput)}
            disabled={loading}
            className="flex items-center gap-1.5 border border-desk-accent bg-desk-accent/15 px-3 py-1.5 font-mono text-xs font-medium text-desk-accent hover:bg-desk-accent/25 disabled:opacity-50"
          >
            <MagnifyingGlass size={13} />
            <span>{loading ? 'Scanning RPC...' : 'Scan On-Chain'}</span>
          </button>
          {SAMPLE_WALLET_PRESETS.map((preset) => (
            <button
              key={preset.address}
              type="button"
              onClick={() => {
                setAddressInput(preset.address);
                runAudit(preset.address);
              }}
              className="border border-desk-border bg-desk-panel px-2.5 py-1.5 font-mono text-[11px] text-desk-muted hover:text-desk-text"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-2 break-words border border-desk-down/50 bg-desk-down/10 px-3 py-1.5 font-mono text-xs text-desk-down">
            {error}
          </div>
        )}

        {audit && (
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4 font-mono text-xs tabular-nums">
            <div className="border border-desk-border bg-desk-bg px-3 py-2">
              <div className="text-[10px] text-desk-muted">NATIVE SOL</div>
              <div className="mt-0.5 text-sm font-semibold text-desk-text">
                {audit.solBalance.toFixed(4)} SOL
              </div>
            </div>
            <div className="border border-desk-border bg-desk-bg px-3 py-2">
              <div className="text-[10px] text-desk-muted">CANONICAL USDC</div>
              <div className="mt-0.5 text-sm font-semibold text-desk-up">
                {formatUnsignedUsd(audit.usdcBalance)}
              </div>
            </div>
            <div className="border border-desk-border bg-desk-bg px-3 py-2">
              <div className="text-[10px] text-desk-muted">
                TRACKED XSTOCK POSITIONS
              </div>
              <div className="mt-0.5 text-sm font-semibold text-desk-text">
                {audit.xStockHoldings.length} Asset(s)
              </div>
            </div>
            <div className="border border-desk-border bg-desk-bg px-3 py-2">
              <div className="text-[10px] text-desk-muted">
                TOTAL SCANNED LIQUIDITY
              </div>
              <div className="mt-0.5 text-sm font-semibold text-desk-accent">
                {formatUnsignedUsd(audit.totalPortfolioScanUsd)}
              </div>
            </div>
          </div>
        )}

        {audit && audit.xStockHoldings.length > 0 && (
          <div className="mt-2 w-full max-w-full overflow-x-auto border border-desk-border bg-desk-bg">
            <table className="w-full min-w-[560px] border-collapse text-[11px] font-mono tabular-nums">
              <thead>
                <tr className="border-b border-desk-border text-[10px] text-desk-muted">
                  <th className="px-2.5 py-1 text-left">xStock</th>
                  <th className="px-2.5 py-1 text-right">Raw Mint Balance</th>
                  <th className="px-2.5 py-1 text-right">Token-2022 Mult</th>
                  <th className="px-2.5 py-1 text-right">True UI Shares</th>
                  <th className="px-2.5 py-1 text-right">Uncalib Raw Value</th>
                  <th className="px-2.5 py-1 text-right">Calibrated Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-desk-border">
                {audit.xStockHoldings.map((h) => (
                  <tr key={h.mint}>
                    <td className="px-2.5 py-1.5 text-desk-text font-semibold">
                      {h.symbol}
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-desk-muted">
                      {h.rawBalance.toLocaleString('en-US', {
                        minimumFractionDigits: 4,
                        maximumFractionDigits: 4,
                      })}
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-desk-accent">
                      {h.activeMultiplier.toFixed(4)}x
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-desk-text">
                      {h.calibratedShares.toLocaleString('en-US', {
                        minimumFractionDigits: 4,
                        maximumFractionDigits: 4,
                      })}
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-desk-dim">
                      {formatUnsignedUsd(h.uncalibratedIllusionUsd)}
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-desk-up">
                      {formatUnsignedUsd(h.calibratedValueUsd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
