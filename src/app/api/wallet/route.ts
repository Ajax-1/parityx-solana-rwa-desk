import { PublicKey } from '@solana/web3.js';
import { NextRequest, NextResponse } from 'next/server';
import { XSTOCK_ASSETS } from '@/lib/assets';
import { checkIpRateLimit, fetchWithCache } from '@/lib/server/cache';
import {
  getSolanaOnchainMultiTokens,
  getSolSpotPriceUsd,
} from '@/lib/server/coingecko';
import {
  auditSolanaWalletHoldings,
  getToken2022MintTelemetryMap,
} from '@/lib/server/solanaRpc';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const rl = checkIpRateLimit(`wallet:${ip}`, 45);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${rl.resetInSeconds}s.` },
      { status: 429 }
    );
  }

  const address = req.nextUrl.searchParams.get('address')?.trim() || '';
  try {
    new PublicKey(address);
  } catch {
    return NextResponse.json(
      { error: 'Invalid Solana base58 wallet address.' },
      { status: 400 }
    );
  }

  try {
    const cached = await fetchWithCache(
      `api:wallet:${address}`,
      20_000,
      async () => {
        const [ocRes, t22Map, solPrice] = await Promise.all([
          getSolanaOnchainMultiTokens(XSTOCK_ASSETS.map((a) => a.solanaMint)),
          getToken2022MintTelemetryMap(XSTOCK_ASSETS),
          getSolSpotPriceUsd(),
        ]);

        const priceBySymbol = new Map<string, number>();
        for (const asset of XSTOCK_ASSETS) {
          const entry = (ocRes.data.data ?? []).find(
            (d) => d.attributes.address === asset.solanaMint
          );
          const raw = Number(entry?.attributes?.price_usd ?? 0);
          const mult = t22Map.get(asset.solanaMint)?.activeMultiplier ?? 1;
          priceBySymbol.set(asset.symbol, raw > 0 && mult > 0 ? raw / mult : 0);
        }

        return auditSolanaWalletHoldings(address, priceBySymbol, solPrice);
      }
    );

    return NextResponse.json(cached.data);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to inspect Solana wallet';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
