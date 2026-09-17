import React from 'react';
import { NFTX_LINKS, PIXELAWBS_FINAL_SUPPLY, PIXELAWBS_MINT_ENDED_AT } from '../config/nftx';
import NftxPixelMarket from './NftxPixelMarket';

/**
 * Replaces the Pixelawbsters mint surfaces (homepage promo, Mint tab, mobile
 * mint). The public mint window closed on-chain on 2026-08-27 at 1,153 minted;
 * the collection now trades on its NFTX v4 floor market instead.
 */
const PixelawbsMintEnded: React.FC<{ isMobile?: boolean; showMarket?: boolean }> = ({
  isMobile = false,
  showMarket = true,
}) => (
  <div>
    <p style={{ marginBottom: 8, fontWeight: 700 }}>
      PIXELAWBSTERS MINT HAS ENDED — {PIXELAWBS_FINAL_SUPPLY.toLocaleString()} minted, supply fixed.
    </p>
    <p style={{ marginBottom: 10, fontSize: isMobile ? 13 : 12 }}>
      The public mint closed on {PIXELAWBS_MINT_ENDED_AT}. Pixelawbsters now trade on an NFTX v4 floor
      market: buy a pixelawb from the vault with ETH, sell one instantly at floor, or hold PXLAWB — the
      floor token that redeems 1:1 for a pixelawb.{' '}
      <a href={NFTX_LINKS.collection} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>
        nftx.io
      </a>
    </p>
    {showMarket && <NftxPixelMarket isMobile={isMobile} />}
  </div>
);

export default PixelawbsMintEnded;
