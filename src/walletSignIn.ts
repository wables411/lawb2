/**
 * One place that knows how to get a login signature out of whichever wallet is
 * connected — EVM through wagmi's signMessage, Solana through the AppKit
 * provider — and hand it to ensureWalletDbAuth. Shared by the connect-time sync
 * (WalletConnectLeaderboardSync) and the identity strip's "Tap to sign" retry,
 * so both paths behave identically.
 */
import { appKit } from './appkit';
import { base58Encode, ensureWalletDbAuth } from './firebaseWalletAuth';

/** Minimal slice of the AppKit Solana wallet provider we need. */
type SolanaSigner = { signMessage?: (message: Uint8Array) => Promise<Uint8Array> };

export type EvmMessageSigner = (args: { message: string }) => Promise<string>;

export async function signInConnectedWallet(
  address: string,
  evmSign?: EvmMessageSigner,
): Promise<boolean> {
  if (address.startsWith('0x')) {
    if (!evmSign) return false;
    return ensureWalletDbAuth(address, 'evm', (message) => evmSign({ message }));
  }
  return ensureWalletDbAuth(address, 'solana', async (message) => {
    const provider = appKit?.getProvider('solana') as SolanaSigner | undefined;
    if (!provider?.signMessage) throw new Error('Solana wallet cannot sign messages');
    const sig = await provider.signMessage(new TextEncoder().encode(message));
    return base58Encode(sig);
  });
}
