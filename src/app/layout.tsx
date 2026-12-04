import type { Metadata } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { SolanaWalletProvider } from '@/components/SolanaWalletProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'ParityX | Solana 24/7 Tokenized Equity Parity, Basis Hedge & Execution Desk',
  description:
    'Institutional Solana RWA execution desk: SPL Token-2022 corporate-action parity calibration, 24/7 Perp Cash-and-Carry sizing, Prop-AMM slippage cliff detection, Almgren-Chriss TWAP splitting, and zero-fund Mainnet BPF simulation.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} dark`}
    >
      <body className="font-sans antialiased">
        <SolanaWalletProvider>{children}</SolanaWalletProvider>
      </body>
    </html>
  );
}
