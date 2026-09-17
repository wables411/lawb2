import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAccount, useBalance, useChainId, usePublicClient, useSwitchChain, useWalletClient } from 'wagmi';
import { mainnet } from 'wagmi/chains';
import { formatEther, parseEther } from 'viem';
import { classifyError, createNftxSdk, isUserRejection, type PlanState } from '@flayerlabs/nftx-v4-sdk';
import { useAppKitSafe } from '../hooks/useAppKitSafe';
import { IdentityStrip } from './IdentityStrip';
import { playIconClickSound } from '../utils/sound';
import { NFTX_LINKS, NFTX_PIXELAWBS_COLLECTION } from '../config/nftx';
import {
  getNftxCollectionStats,
  getNftxPools,
  getNftxTokensByOwner,
  getNftxVaultTokens,
  invalidateNftxTokenLists,
  type NftxCollectionStats,
  type NftxPoolsSnapshot,
  type NftxToken,
} from '../nftxApi';
import {
  linuxNotesButtonStyle,
  linuxNotesInputStyle,
  linuxNotesPillStyle,
  linuxNotesSectionStyle,
  linuxNotesSubtleTextStyle,
} from './linuxNotesTheme';

/**
 * Pixelawbsters floor market — buy a vaulted pixel with ETH, sell a pixel for
 * ETH, or swap ETH ⇄ PXLAWB, all against the NFTX v4 canonical pool without
 * leaving lawb.xyz. Quotes and transactions come from @flayerlabs/nftx-v4-sdk
 * (verified against the live Locker/Zap 2026-09-16); market stats come from
 * the public NFTX read API. The wallet signs every step — nothing is custodial.
 */

type Tab = 'buy' | 'sell' | 'swap';

const fmtEth = (v: number | bigint, digits = 4): string =>
  (typeof v === 'bigint' ? Number(formatEther(v)) : v).toFixed(digits);

const PLACEHOLDER = '/assets/pixelawb.png';

const StatusLine: React.FC<{ state: PlanState | null; error: string | null; isMobile: boolean }> = ({
  state,
  error,
  isMobile,
}) => {
  if (error) {
    return <div style={{ color: '#a33', fontSize: isMobile ? 12 : 11, marginTop: 6 }}>{error}</div>;
  }
  if (!state) return null;
  const step = state.steps[state.current] ?? state.steps[state.steps.length - 1];
  const label =
    state.status === 'success'
      ? 'Done'
      : state.status === 'switchingChain'
        ? 'Switching to Ethereum…'
        : step
          ? `${step.label} — ${step.status}`
          : state.status;
  const hash = state.txHash ?? state.steps.find((s) => s.txHash)?.txHash;
  return (
    <div style={{ fontSize: isMobile ? 12 : 11, marginTop: 6, color: state.status === 'success' ? '#1f6f3f' : '#444' }}>
      {label}
      {hash && (
        <>
          {' · '}
          <a href={`https://etherscan.io/tx/${hash}`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>
            tx
          </a>
        </>
      )}
    </div>
  );
};

const TokenGrid: React.FC<{
  tokens: NftxToken[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  single?: boolean;
  isMobile: boolean;
  empty: string;
}> = ({ tokens, selected, onToggle, isMobile, empty }) => {
  if (tokens.length === 0) return <div style={linuxNotesSubtleTextStyle(isMobile)}>{empty}</div>;
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(auto-fill, minmax(${isMobile ? 64 : 58}px, 1fr))`,
        gap: 6,
        maxHeight: 190,
        overflowY: 'auto',
      }}
    >
      {tokens.map((t) => {
        const on = selected.has(t.tokenId);
        return (
          <button
            key={t.tokenId}
            type="button"
            onClick={() => onToggle(t.tokenId)}
            title={`Pixelawbster #${t.tokenId}`}
            style={{
              padding: 3,
              border: on ? '2px solid #d6b04a' : '1px solid #d7d7d2',
              borderRadius: 8,
              background: on ? '#fff7dc' : '#fff',
              cursor: 'pointer',
              textAlign: 'center',
              fontSize: 10,
              color: '#1f1f1f',
            }}
          >
            <img
              src={t.image || PLACEHOLDER}
              alt={`#${t.tokenId}`}
              loading="lazy"
              style={{ width: '100%', aspectRatio: '1 / 1', objectFit: 'cover', imageRendering: 'pixelated', borderRadius: 5, display: 'block' }}
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = PLACEHOLDER;
              }}
            />
            #{t.tokenId}
          </button>
        );
      })}
    </div>
  );
};

export const NftxPixelMarket: React.FC<{ isMobile?: boolean; initialTab?: Tab }> = ({
  isMobile = false,
  initialTab = 'buy',
}) => {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [stats, setStats] = useState<NftxCollectionStats | null>(null);
  const [pools, setPools] = useState<NftxPoolsSnapshot | null>(null);
  const [statsError, setStatsError] = useState(false);

  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChain, isPending: switching } = useSwitchChain();
  const { data: walletClient } = useWalletClient({ chainId: mainnet.id });
  const publicClient = usePublicClient({ chainId: mainnet.id });
  const { open } = useAppKitSafe();
  const { data: ethBalance } = useBalance({ address, chainId: mainnet.id, query: { enabled: !!address } });

  const readSdk = useMemo(() => (publicClient ? createNftxSdk({ publicClient }) : null), [publicClient]);
  const writeSdk = useMemo(
    () => (publicClient && walletClient ? createNftxSdk({ publicClient, walletClient }) : null),
    [publicClient, walletClient],
  );
  const onMainnet = chainId === mainnet.id;

  // Market stats: one memoized fetch each, refreshed after a trade.
  const loadStats = useCallback(() => {
    setStatsError(false);
    void Promise.all([getNftxCollectionStats(), getNftxPools()])
      .then(([s, p]) => {
        setStats(s);
        setPools(p);
      })
      .catch(() => setStatsError(true));
  }, []);
  useEffect(loadStats, [loadStats]);

  // Buy tab — vault inventory
  const [vault, setVault] = useState<NftxToken[]>([]);
  const [buyPick, setBuyPick] = useState<Set<string>>(new Set());
  const [buyQuote, setBuyQuote] = useState<{ amountIn: bigint; maxSpend: bigint } | null>(null);
  // Sell tab — wallet inventory
  const [mine, setMine] = useState<NftxToken[]>([]);
  const [sellPick, setSellPick] = useState<Set<string>>(new Set());
  const [sellQuote, setSellQuote] = useState<{ amountOut: bigint; minOut: bigint } | null>(null);
  // Swap tab
  const [swapSide, setSwapSide] = useState<'buy' | 'sell'>('buy');
  const [swapAmount, setSwapAmount] = useState('0.01');
  const [swapQuote, setSwapQuote] = useState<{ amountOut: bigint; minOut: bigint } | null>(null);

  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<PlanState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getNftxVaultTokens(48).then(setVault).catch(() => setVault([]));
  }, []);
  useEffect(() => {
    if (!address) {
      setMine([]);
      return;
    }
    void getNftxTokensByOwner(address, 48).then(setMine).catch(() => setMine([]));
  }, [address]);

  // Quotes re-run on every selection/amount change against the live pool.
  useEffect(() => {
    if (!readSdk || tab !== 'buy' || buyPick.size === 0) {
      setBuyQuote(null);
      return;
    }
    let cancelled = false;
    setQuoting(true);
    readSdk
      .quoteFloorBuyWithSlippage(NFTX_PIXELAWBS_COLLECTION, BigInt(buyPick.size))
      .then((q) => !cancelled && setBuyQuote(q))
      .catch(() => !cancelled && setBuyQuote(null))
      .finally(() => !cancelled && setQuoting(false));
    return () => {
      cancelled = true;
    };
  }, [readSdk, tab, buyPick]);

  useEffect(() => {
    if (!readSdk || tab !== 'sell' || sellPick.size === 0) {
      setSellQuote(null);
      return;
    }
    let cancelled = false;
    setQuoting(true);
    readSdk
      .quoteSellNftsWithSlippage(NFTX_PIXELAWBS_COLLECTION, BigInt(sellPick.size))
      .then((q) => !cancelled && setSellQuote(q))
      .catch(() => !cancelled && setSellQuote(null))
      .finally(() => !cancelled && setQuoting(false));
    return () => {
      cancelled = true;
    };
  }, [readSdk, tab, sellPick]);

  const swapAmountWei = useMemo(() => {
    try {
      const v = parseEther(swapAmount.trim() || '0');
      return v > 0n ? v : null;
    } catch {
      return null;
    }
  }, [swapAmount]);

  useEffect(() => {
    if (!readSdk || tab !== 'swap' || !swapAmountWei) {
      setSwapQuote(null);
      return;
    }
    let cancelled = false;
    setQuoting(true);
    readSdk
      .quoteTokenSwapWithSlippage(swapSide, NFTX_PIXELAWBS_COLLECTION, swapAmountWei)
      .then((q) => !cancelled && setSwapQuote(q))
      .catch(() => !cancelled && setSwapQuote(null))
      .finally(() => !cancelled && setQuoting(false));
    return () => {
      cancelled = true;
    };
  }, [readSdk, tab, swapSide, swapAmountWei]);

  const toggle = (set: Set<string>, id: string, single: boolean): Set<string> => {
    const next = new Set(single ? [] : set);
    if (set.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const afterTrade = useCallback(() => {
    invalidateNftxTokenLists();
    loadStats();
    void getNftxVaultTokens(48).then(setVault).catch(() => undefined);
    if (address) void getNftxTokensByOwner(address, 48).then(setMine).catch(() => undefined);
    setBuyPick(new Set());
    setSellPick(new Set());
  }, [address, loadStats]);

  const run = async (action: () => Promise<{ mode: 'submit'; state: PlanState } | { mode: 'calldata' }>) => {
    if (!writeSdk) return;
    setBusy(true);
    setError(null);
    setPlan(null);
    try {
      const res = await action();
      if (res.mode === 'submit') {
        setPlan(res.state);
        if (res.state.status === 'success') afterTrade();
        else if (res.state.status === 'error') {
          const err = classifyError(res.state.error);
          setError(isUserRejection(res.state.error) ? 'Cancelled in wallet.' : err.shortMessage);
        }
      }
    } catch (e) {
      setError(isUserRejection(e) ? 'Cancelled in wallet.' : classifyError(e).shortMessage);
    } finally {
      setBusy(false);
    }
  };

  const doBuy = () =>
    run(() =>
      writeSdk!.buyNfts({
        collection: NFTX_PIXELAWBS_COLLECTION,
        tokenIds: [...buyPick].map((id) => BigInt(id)),
        ...(buyQuote ? { maxSpend: buyQuote.maxSpend } : {}),
      }),
    );
  const doSell = () =>
    run(() =>
      writeSdk!.sellNfts({
        collection: NFTX_PIXELAWBS_COLLECTION,
        tokenIds: [...sellPick].map((id) => BigInt(id)),
        ...(sellQuote ? { minOut: sellQuote.minOut } : {}),
      }),
    );
  const doSwap = () =>
    run(() =>
      swapSide === 'buy'
        ? writeSdk!.buyTokens({
            collection: NFTX_PIXELAWBS_COLLECTION,
            amountInWei: swapAmountWei!,
            ...(swapQuote ? { minOut: swapQuote.minOut } : {}),
          })
        : writeSdk!.sellTokens({
            collection: NFTX_PIXELAWBS_COLLECTION,
            amountInWei: swapAmountWei!,
            ...(swapQuote ? { minOut: swapQuote.minOut } : {}),
          }),
    );

  // Site-wide click SFX on tab changes (RemiliaNET design notes: sound per UX type).
  const pick = (t: Tab) => {
    playIconClickSound();
    setTab(t);
  };

  const button = linuxNotesButtonStyle(isMobile);
  const pill: React.CSSProperties = { ...linuxNotesPillStyle(isMobile), fontFamily: '"DejaVu Sans Mono","Liberation Mono",Menlo,monospace' };
  const subtle = linuxNotesSubtleTextStyle(isMobile);
  const tabStyle = (t: Tab): React.CSSProperties => ({
    ...button,
    background: tab === t ? 'linear-gradient(180deg, #fae8a9 0%, #f5db84 100%)' : '#f7f7f3',
    border: tab === t ? '1px solid #d6b04a' : '1px solid #d7d7d2',
    fontWeight: tab === t ? 700 : 500,
    flex: 1,
  });

  const cult = pools?.pools.find((p) => !p.canonical && p.pairSymbol === 'CULT');
  const usd = (eth: number) => (pools?.ethUsd ? ` ($${(eth * pools.ethUsd).toFixed(2)})` : '');

  /** Wallet gate rendered in place of the action button. */
  const gate = (): React.ReactNode => {
    if (!isConnected) {
      // Same dot/button as everywhere else on the site.
      return <IdentityStrip variant="inline" upTo="wallet" isMobile={isMobile} />;
    }
    if (!onMainnet) {
      return (
        <button type="button" style={button} disabled={switching} onClick={() => switchChain({ chainId: mainnet.id })}>
          {switching ? 'Switching…' : 'Switch to Ethereum'}
        </button>
      );
    }
    if (!writeSdk) return <span style={subtle}>Wallet client loading…</span>;
    return null;
  };

  return (
    <div style={{ ...linuxNotesSectionStyle(isMobile), fontFamily: '"Cantarell","DejaVu Sans","Liberation Sans",Arial,sans-serif', color: '#1f1f1f' }}>
      {/* Header stats */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontWeight: 700, fontSize: isMobile ? 14 : 13 }}>
          <span style={{ color: '#6f6f6a', fontWeight: 500, marginRight: 6 }}>市場</span>Pixelawbsters floor
        </span>
        {stats ? (
          <>
            <span style={pill}>
              {fmtEth(stats.floorEth)} ETH{stats.floorUsd != null ? ` · $${stats.floorUsd.toFixed(2)}` : ''}
            </span>
            <span style={pill}>{stats.vaultSize} in vault</span>
            <span style={pill}>{stats.instantSells} sold · {stats.buys} bought</span>
            {cult && pools?.cultDiscountPct != null && Math.abs(pools.cultDiscountPct) >= 1 && (
              <a href={NFTX_LINKS.pools} target="_blank" rel="noopener noreferrer" style={{ ...pill, textDecoration: 'none', color: pools.cultDiscountPct > 0 ? '#1f6f3f' : '#6a5a24' }}
                 title={`PXLAWB/CULT flex pool: ${Math.round(cult.pricePair).toLocaleString()} CULT per pixel`}>
                CULT pool {pools.cultDiscountPct > 0 ? `${pools.cultDiscountPct.toFixed(0)}% cheaper` : `${Math.abs(pools.cultDiscountPct).toFixed(0)}% dearer`}
              </a>
            )}
          </>
        ) : (
          <span style={subtle}>{statsError ? 'NFTX stats unavailable' : 'loading…'}</span>
        )}
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <button type="button" style={tabStyle('buy')} onClick={() => pick('buy')}>Buy pixel</button>
        <button type="button" style={tabStyle('sell')} onClick={() => pick('sell')}>Sell pixel</button>
        <button type="button" style={tabStyle('swap')} onClick={() => pick('swap')}>ETH ⇄ PXLAWB</button>
      </div>

      {tab === 'buy' && (
        <>
          <p style={{ ...subtle, marginBottom: 6 }}>Pick pixels from the vault. Paid in ETH, redeemed straight to your wallet.</p>
          <TokenGrid tokens={vault} selected={buyPick} onToggle={(id) => setBuyPick((s) => toggle(s, id, false))} isMobile={isMobile} empty="Vault is empty right now." />
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
            {gate() ??
              (buyQuote && ethBalance && ethBalance.value < buyQuote.maxSpend ? (
                <button type="button" style={button} onClick={() => void open({ view: 'OnRampProviders' })} title="Opens a place to buy ETH into this wallet">
                  You need {fmtEth(buyQuote.maxSpend)} ETH (have {fmtEth(ethBalance.value)}) · get ETH
                </button>
              ) : (
                <button type="button" style={button} disabled={busy || buyPick.size === 0 || !buyQuote} onClick={() => void doBuy()}>
                  {busy ? 'Confirm in wallet…' : buyPick.size === 0 ? 'Select a pixel' : `Buy ${buyPick.size} for ${buyQuote ? fmtEth(buyQuote.amountIn) : '…'} ETH · confirm in wallet`}
                </button>
              ))}
            <span style={subtle}>
              {quoting ? 'quoting…' : buyQuote ? `max ${fmtEth(buyQuote.maxSpend)} ETH${usd(Number(formatEther(buyQuote.maxSpend)))} incl. slippage` : ''}
            </span>
          </div>
        </>
      )}

      {tab === 'sell' && (
        <>
          <p style={{ ...subtle, marginBottom: 6 }}>Your pixels. Instant sale into the pool at the live floor — no listing, no waiting.</p>
          {isConnected ? (
            <TokenGrid tokens={mine} selected={sellPick} onToggle={(id) => setSellPick((s) => toggle(s, id, false))} isMobile={isMobile} empty="No Pixelawbsters in this wallet." />
          ) : (
            <div style={subtle}>Connect a wallet to see your pixels.</div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
            {gate() ?? (
              <button type="button" style={button} disabled={busy || sellPick.size === 0 || !sellQuote} onClick={() => void doSell()}>
                {busy ? 'Confirm in wallet…' : sellPick.size === 0 ? 'Select a pixel' : `Sell ${sellPick.size} for ${sellQuote ? fmtEth(sellQuote.amountOut) : '…'} ETH`}
              </button>
            )}
            <span style={subtle}>{quoting ? 'quoting…' : sellQuote ? `min ${fmtEth(sellQuote.minOut)} ETH${usd(Number(formatEther(sellQuote.minOut)))}` : ''}</span>
          </div>
        </>
      )}

      {tab === 'swap' && (
        <>
          <p style={{ ...subtle, marginBottom: 6 }}>PXLAWB is the floor token — 1.0 redeems one pixel. Swap against the canonical pool.</p>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" style={{ ...button, background: swapSide === 'buy' ? undefined : '#f7f7f3' }} onClick={() => setSwapSide('buy')}>ETH → PXLAWB</button>
            <button type="button" style={{ ...button, background: swapSide === 'sell' ? undefined : '#f7f7f3' }} onClick={() => setSwapSide('sell')}>PXLAWB → ETH</button>
            <input
              value={swapAmount}
              onChange={(e) => setSwapAmount(e.target.value)}
              inputMode="decimal"
              style={{ ...linuxNotesInputStyle(isMobile), width: 110 }}
              aria-label={swapSide === 'buy' ? 'ETH amount' : 'PXLAWB amount'}
            />
            <span style={subtle}>{swapSide === 'buy' ? 'ETH' : 'PXLAWB'}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
            {gate() ?? (
              <button type="button" style={button} disabled={busy || !swapAmountWei || !swapQuote} onClick={() => void doSwap()}>
                {busy ? 'Confirm in wallet…' : swapQuote ? `Swap → ${fmtEth(swapQuote.amountOut, swapSide === 'buy' ? 3 : 4)} ${swapSide === 'buy' ? 'PXLAWB' : 'ETH'}` : 'Enter an amount'}
              </button>
            )}
            <span style={subtle}>{quoting ? 'quoting…' : swapQuote ? `min ${fmtEth(swapQuote.minOut, swapSide === 'buy' ? 3 : 4)}` : ''}</span>
          </div>
        </>
      )}

      <StatusLine state={plan} error={error} isMobile={isMobile} />

      <div style={{ ...subtle, marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <a href={NFTX_LINKS.collection} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>NFTX page</a>
        <a href={NFTX_LINKS.pools} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>Pools &amp; LP</a>
        <a href={NFTX_LINKS.activity} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'underline' }}>Activity</a>
        <span>0.9% pool fee · mint/redeem free</span>
      </div>
    </div>
  );
};

export default NftxPixelMarket;
