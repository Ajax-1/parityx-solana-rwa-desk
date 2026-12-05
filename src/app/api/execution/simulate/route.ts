import { PublicKey } from '@solana/web3.js';
import { NextRequest, NextResponse } from 'next/server';
import { getAssetBySymbol, XSTOCK_ASSETS } from '@/lib/assets';
import { checkIpRateLimit } from '@/lib/server/cache';
import { getSolanaOnchainMultiTokens } from '@/lib/server/coingecko';
import {
  buildAndSimulateMainnetSwap,
  getToken2022MintTelemetryMap,
} from '@/lib/server/solanaRpc';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rl = checkIpRateLimit(`sim:${ip}`, 40);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Simulation rate limit reached. Retry in ${rl.resetInSeconds}s.` },
      { status: 429 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400 }
    );
  }

  try {
    const symbol = String(body?.symbol || 'NVDAx');
    const side = body?.side === 'SELL' ? 'SELL' : 'BUY';
    const notionalUsd = Number(body?.notionalUsd);
    const tranchesRaw = Number(body?.tranchesCount ?? 1);
    const tranchesCount =
      Number.isFinite(tranchesRaw) && tranchesRaw >= 1
        ? Math.min(20, Math.floor(tranchesRaw))
        : 1;
    const connectedWallet =
      typeof body?.connectedWallet === 'string' && body.connectedWallet.trim()
        ? body.connectedWallet.trim()
        : null;

    if (connectedWallet) {
      try {
        new PublicKey(connectedWallet);
      } catch {
        return NextResponse.json(
          { error: 'Invalid Solana base58 connectedWallet address.' },
          { status: 400 }
        );
      }
    }

    if (!Number.isFinite(notionalUsd) || notionalUsd < 50 || notionalUsd > 250_000) {
      return NextResponse.json(
        { error: 'Order notional must be between $50 and $250,000 USD.' },
        { status: 400 }
      );
    }

    const asset = getAssetBySymbol(symbol);
    if (!asset) {
      return NextResponse.json(
        { error: `Unsupported xStock symbol: ${symbol}` },
        { status: 400 }
      );
    }

    const [t22Map, ocRes] = await Promise.all([
      getToken2022MintTelemetryMap(XSTOCK_ASSETS),
      getSolanaOnchainMultiTokens(XSTOCK_ASSETS.map((a) => a.solanaMint)),
    ]);

    const t22 = t22Map.get(asset.solanaMint)!;
    const ocEntry = (ocRes.data.data ?? []).find(
      (entry) => entry.attributes.address === asset.solanaMint
    );
    const rawPoolPrice = Number(ocEntry?.attributes?.price_usd ?? 0);
    const calibratedRefPriceUsd =
      rawPoolPrice > 0 && t22.activeMultiplier > 0
        ? rawPoolPrice / t22.activeMultiplier
        : 100;

    const receipt = await buildAndSimulateMainnetSwap({
      asset,
      side,
      notionalUsd,
      tranchesCount,
      activeMultiplier: t22.activeMultiplier,
      calibratedRefPriceUsd,
      connectedWallet,
    });

    return NextResponse.json(receipt);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Solana Mainnet simulation failed';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
