import React, { useEffect, useState } from 'react';
import { NFTX_LINKS } from '../config/nftx';
import {
  getNftxCollectionStats,
  getNftxUserPositions,
  getNftxUserPxlawbBalance,
  type NftxCollectionStats,
  type NftxLpPosition,
} from '../nftxApi';
import NftxPixelMarket from './NftxPixelMarket';
import {
  linuxNotesButtonStyle,
  linuxNotesHeaderStyle,
  linuxNotesPillStyle,
  linuxNotesSectionStyle,
  linuxNotesSubtleTextStyle,
} from './linuxNotesTheme';

/**
 * Profile card: the wallet group's stake in the Pixelawbsters NFTX market —
 * PXLAWB held, LP positions (with unclaimed fees), the live floor — and the
 * in-page market to act on it. Reads the public NFTX API only; the holdings
 * points that these positions earn are computed in the inventory refresh
 * (fetchNftxHoldingsSummary), not here.
 */
const NftxSection: React.FC<{
  isMobile: boolean;
  isOwnProfile: boolean;
  evmWallets: readonly string[];
}> = ({ isMobile, isOwnProfile, evmWallets }) => {
  const [stats, setStats] = useState<NftxCollectionStats | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [positions, setPositions] = useState<NftxLpPosition[]>([]);
  const [showMarket, setShowMarket] = useState(false);

  const walletsKey = evmWallets.map((w) => w.toLowerCase()).sort().join('|');

  useEffect(() => {
    let cancelled = false;
    void getNftxCollectionStats().then((s) => !cancelled && setStats(s)).catch(() => undefined);
    const wallets = walletsKey ? walletsKey.split('|') : [];
    if (wallets.length === 0) {
      setBalance(null);
      setPositions([]);
      return () => {
        cancelled = true;
      };
    }
    void Promise.all([
      Promise.all(wallets.map((w) => getNftxUserPxlawbBalance(w).catch(() => 0))),
      Promise.all(wallets.map((w) => getNftxUserPositions(w).catch(() => [] as NftxLpPosition[]))),
    ]).then(([bals, pos]) => {
      if (cancelled) return;
      setBalance(bals.reduce((s, b) => s + b, 0));
      setPositions(pos.flat());
    });
    return () => {
      cancelled = true;
    };
  }, [walletsKey]);

  const pill = linuxNotesPillStyle(isMobile);
  const subtle = linuxNotesSubtleTextStyle(isMobile);
  const lpPixels = positions.reduce((s, p) => s + Math.floor(p.tokenAmount), 0);
  const lpValue = positions.reduce((s, p) => s + p.valueEth, 0);
  const lpFees = positions.reduce((s, p) => s + p.feeValueEth, 0);

  return (
    <div style={{ ...linuxNotesSectionStyle(isMobile), marginBottom: 20, width: '100%', maxWidth: 600 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 }}>
        <h4 style={{ ...linuxNotesHeaderStyle(isMobile), margin: 0 }}>Pixelawbsters market</h4>
        {stats && (
          <span style={pill}>
            floor {stats.floorEth.toFixed(4)} ETH · {stats.vaultSize} in vault
          </span>
        )}
      </div>

      <div style={{ fontSize: isMobile ? 11 : 12, lineHeight: 1.6 }}>
        <div>
          PXLAWB held: <strong>{balance == null ? '—' : balance.toFixed(2)}</strong>
          {balance != null && balance >= 1 && (
            <span style={subtle}> · redeems {Math.floor(balance)} pixelawb{Math.floor(balance) === 1 ? '' : 's'}</span>
          )}
        </div>
        <div>
          LP positions: <strong>{positions.length}</strong>
          {positions.length > 0 && (
            <span style={subtle}>
              {' '}· {lpPixels} pixelawb{lpPixels === 1 ? '' : 's'} in pool · {lpValue.toFixed(4)} ETH · fees {lpFees.toFixed(4)} ETH
            </span>
          )}
        </div>
        {positions.map((p) => (
          <div key={p.positionId} style={subtle}>
            #{p.positionId} PXLAWB/{p.pairSymbol}
            {p.canonical ? ' (canonical)' : ' (flex)'} · {p.tokenAmount.toFixed(2)} PXLAWB + {p.ethAmount.toFixed(4)} ETH
            {p.inRange ? '' : ' · out of range'}
          </div>
        ))}
        <p style={{ ...subtle, marginTop: 6 }}>
          PXLAWB and pooled pixelawbs count toward your Lawb holdings points the same as pixelawbs in your wallet.
        </p>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {isOwnProfile && (
          <button type="button" style={linuxNotesButtonStyle(isMobile)} onClick={() => setShowMarket((v) => !v)}>
            {showMarket ? 'Hide market' : 'Buy / sell pixelawbs'}
          </button>
        )}
        <a href={NFTX_LINKS.pools} target="_blank" rel="noopener noreferrer" style={{ ...linuxNotesButtonStyle(isMobile), textDecoration: 'none', display: 'inline-block' }}>
          Add liquidity on NFTX
        </a>
      </div>

      {showMarket && isOwnProfile && (
        <div style={{ marginTop: 10 }}>
          <NftxPixelMarket isMobile={isMobile} />
        </div>
      )}
    </div>
  );
};

export default NftxSection;
