import { useEffect } from 'react';
import { useSignMessage } from 'wagmi';
import { database } from '../firebaseApp';
import { claimWalletConnectLeaderboardBonus } from '../firebaseLeaderboard';
import { useConnectionDisplay } from '../hooks/useConnectionDisplay';
import { signInConnectedWallet } from '../walletSignIn';

/**
 * Mounted once under `WagmiProvider` (desktop, mobile, /arcade).
 * On wallet connect:
 *  1. Signs the wallet into Firebase Auth (one signature; session persists) so
 *     database rules accept writes to this wallet's leaderboard/profile entries.
 *     The signing itself lives in walletSignIn.ts, shared with the identity
 *     strip's "Tap to sign" retry.
 *  2. Awards the one-time `wallet_connect` leaderboard bonus.
 */
export function WalletConnectLeaderboardSync() {
  const { evmAddress, solanaAddress } = useConnectionDisplay();
  const { signMessageAsync } = useSignMessage();

  useEffect(() => {
    if (!database || !evmAddress?.startsWith('0x')) return;
    void (async () => {
      const authed = await signInConnectedWallet(evmAddress, signMessageAsync);
      if (!authed) return;
      const r = await claimWalletConnectLeaderboardBonus(evmAddress);
      if (r.claimed) console.log('[LEADERBOARD] Wallet connect bonus applied (EVM)');
    })();
  }, [evmAddress, signMessageAsync]);

  useEffect(() => {
    if (!database || !solanaAddress || solanaAddress.startsWith('0x')) return;
    void (async () => {
      const authed = await signInConnectedWallet(solanaAddress);
      if (!authed) return;
      const r = await claimWalletConnectLeaderboardBonus(solanaAddress);
      if (r.claimed) console.log('[LEADERBOARD] Wallet connect bonus applied (Solana)');
    })();
  }, [solanaAddress]);

  return null;
}
