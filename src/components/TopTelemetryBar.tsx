'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useWallet } from '@solana/wallet-adapter-react';
import {
  ArrowSquareOut,
  ArrowsClockwise,
  Broadcast,
  ShieldCheck,
  Wallet,
} from '@phosphor-icons/react';
import { classifyUsEquitySession } from '@/lib/math/parityEngine';
import { MarketSessionType, RadarApiResponse } from '@/lib/types';

const WalletMultiButtonDynamic = dynamic(
  async () =>
    (await import('@solana/wallet-adapter-react-ui')).WalletMultiButton,
  { ssr: false }
);

function formatSessionLabel(session: MarketSessionType): {
  text: string;
  dotClass: string;
} {
  switch (session) {
    case 'REGULAR_HOURS':
      return { text: 'US EQUITY · REGULAR SESSION', dotClass: 'bg-desk-up' };
    case 'PRE_MARKET':
      return { text: 'US EQUITY · PRE-MARKET EXT', dotClass: 'bg-desk-accent' };
    case 'AFTER_HOURS':
      return { text: 'US EQUITY · AFTER-HOURS EXT', dotClass: 'bg-desk-warn' };
    case 'WEEKEND_CLOSED':
      return { text: 'US EQUITY · WEEKEND CLOSED (24/7 DEX)', dotClass: 'bg-desk-warn' };
    default:
      return { text: '24/7 CONTINUOUS MARKET', dotClass: 'bg-desk-up' };
  }
}

interface TopTelemetryBarProps {
  radar: RadarApiResponse | null;
  loading: boolean;
  onRefresh: () => void;
  onToggleWalletInspector: () => void;
  walletInspectorOpen: boolean;
}

export function TopTelemetryBar({
  radar,
  loading,
  onRefresh,
  onToggleWalletInspector,
  walletInspectorOpen,
}: TopTelemetryBarProps) {
  const { connected, publicKey } = useWallet();
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  const sessionInfo = radar?.usMarketSession
    ? formatSessionLabel(radar.usMarketSession)
    : loading || !hydrated
    ? {
        text: 'SYNCING SESSION...',
        dotClass: 'bg-desk-accent animate-pulse',
      }
    : formatSessionLabel(classifyUsEquitySession());

  return (
    <header className="w-full min-w-0 border-b border-desk-border bg-desk-panel">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        {/* Brand & Core Value */}
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex min-w-0 items-start gap-2 sm:items-center">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center border border-desk-accent/60 bg-desk-accent/10 font-mono text-xs font-bold text-desk-accent">
              PX
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="font-mono text-sm font-semibold tracking-tight text-desk-text">
                  PARITYX
                </span>
                <span className="border border-desk-borderStrong bg-desk-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium text-desk-muted">
                  SOLANA RWA EXECUTION DESK
                </span>
              </div>
              <p className="text-[11px] text-desk-muted">
                Token-2022 Split-Adjusted Parity · Perp Basis Hedge · Prop-AMM Slippage &amp; Almgren-Chriss Split
              </p>
            </div>
          </div>
        </div>

        {/* Live Telemetry Readouts */}
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px]">
          {/* US Session */}
          <div className="flex max-w-full items-center gap-1.5 border border-desk-border bg-desk-bg px-2.5 py-1 font-mono text-desk-text">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${sessionInfo.dotClass}`} />
            <span className="truncate">{sessionInfo.text}</span>
          </div>

          {/* Solana Mainnet Slot & Fee */}
          <div className="hidden items-center gap-2 border border-desk-border bg-desk-bg px-2.5 py-1 font-mono tabular-nums text-desk-muted xl:flex">
            <Broadcast size={13} className="text-desk-accent" />
            <span>
              SLOT{' '}
              <strong className="text-desk-text">
                {radar ? radar.network.slot.toLocaleString() : '---'}
              </strong>
            </span>
            <span className="text-desk-dim">|</span>
            <span>
              GAS{' '}
              <strong className="text-desk-text">
                {radar ? `$${radar.network.estimatedTxFeeUsd.toFixed(4)}` : '---'}
              </strong>
            </span>
          </div>

          {/* Cache & Quota Shield */}
          <div
            className="hidden items-center gap-1.5 border border-desk-border bg-desk-bg px-2.5 py-1 font-mono text-desk-muted lg:flex"
            title="All CoinGecko Pro and external US equity feeds are proxied server-side with a 30s TTL + Stale-While-Revalidate shield."
          >
            <ShieldCheck
              size={13}
              className={
                !radar
                  ? loading
                    ? 'text-desk-accent'
                    : 'text-desk-warn'
                  : radar.cacheMeta.staleFallback
                  ? 'text-desk-warn'
                  : 'text-desk-up'
              }
            />
            <span>
              {!radar
                ? loading
                  ? '30s CACHE (SYNCING)'
                  : '30s CACHE (OFFLINE)'
                : radar.cacheMeta.staleFallback
                ? 'SWR FALLBACK'
                : `30s CACHE ${radar.cacheMeta.fromCache ? '(HIT)' : '(LIVE)'}`}
            </span>
          </div>

          {/* Official CoinGecko Attribution Link */}
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 border border-desk-borderStrong bg-desk-elevated px-2.5 py-1 font-mono text-[11px] font-medium text-desk-text transition-colors hover:border-desk-accent hover:text-desk-accent"
          >
            <span>Data by CoinGecko API</span>
            <ArrowSquareOut size={12} />
          </a>

          {/* Refresh */}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1 border border-desk-border bg-desk-elevated px-2.5 py-1 font-mono text-[11px] text-desk-text transition-colors hover:border-desk-borderStrong hover:bg-desk-hover active:translate-y-[1px] disabled:opacity-50"
          >
            <ArrowsClockwise
              size={13}
              className={loading ? 'animate-spin text-desk-accent' : ''}
            />
            <span>Refresh</span>
          </button>

          {/* Wallet Holdings Audit Toggle */}
          <button
            type="button"
            onClick={onToggleWalletInspector}
            className={`flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[11px] transition-colors active:translate-y-[1px] ${
              walletInspectorOpen
                ? 'border-desk-accent bg-desk-accent/15 text-desk-accent'
                : 'border-desk-border bg-desk-elevated text-desk-text hover:border-desk-borderStrong'
            }`}
          >
            <Wallet size={13} />
            <span>
              {connected && publicKey
                ? `Audit ${publicKey.toBase58().slice(0, 4)}..${publicKey
                    .toBase58()
                    .slice(-4)}`
                : 'Sandbox EOA / Wallet Audit'}
            </span>
          </button>

          {/* Standard Solana Wallet Adapter Connect Button */}
          <div className="parityx-wallet-btn max-w-full">
            <WalletMultiButtonDynamic />
          </div>
        </div>
      </div>
    </header>
  );
}
