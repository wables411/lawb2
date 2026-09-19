import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { createUseStyles } from 'react-jss';
import { useAccount, useConnect, useDisconnect, useEnsName, useChainId } from 'wagmi';
import { useConnectionDisplay } from '../hooks/useConnectionDisplay';
import { mainnet } from 'wagmi/chains';
import { useAppKitSafe as useAppKit } from '../hooks/useAppKitSafe';
import MobileNFTGallery from './MobileNFTGallery';
import MobileMintPopup from './MobileMintPopup';
import MobilePopup98 from './MobilePopup98';
import PixelawbsMintEnded from '../components/PixelawbsMintEnded';
import { IdentityStrip } from '../components/IdentityStrip';
import { OPEN_PROFILE_EVENT } from '../hooks/useIdentity';
import MemeGenerator from '../components/MemeGenerator';
import AsciiLawbsterMint from '../components/AsciiLawbsterMint';
import { playIconClickSound } from '../utils/sound';
import LinuxNavBar from '../components/LinuxNavBar';
import PretextLabel from '../components/PretextLabel';
const LawbBridge = lazy(() => import('../components/LawbBridge'));
const PlayerProfile = lazy(() => import('../components/PlayerProfile').then((m) => ({ default: m.PlayerProfile })));
const LawbLeaderboardPanel = lazy(() =>
  import('../components/LawbLeaderboardPanel').then((m) => ({ default: m.LawbLeaderboardPanel })),
);

const useStyles = createUseStyles({
  mobileContainer: {
    minHeight: '100vh',
    minWidth: '100vw',
    width: '100vw',
    height: '100vh',
    // Background will be overridden by dark mode CSS
    background: "url('/assets/background.webp') no-repeat center center fixed",
    backgroundSize: 'cover',
    fontFamily: "'Press Start 2P', 'MS Sans Serif', Arial, sans-serif",
    color: '#fff',
    position: 'relative',
    overflow: 'hidden',
    // Dark mode override
    '.lawb-app-dark-mode &': {
      background: '#000000 !important',
      backgroundImage: 'none !important',
      color: '#00ff00 !important',
    },
  },
  header: {
    backgroundColor: '#c00',
    padding: '0.75rem 0',
    border: 'none',
    textAlign: 'center',
    marginBottom: '0.75rem',
  },
  title: {
    margin: 0,
    fontSize: '1.1rem',
    fontFamily: "'Press Start 2P', 'MS Sans Serif', Arial, sans-serif",
    color: '#fff',
    letterSpacing: '1px',
    textShadow: '1px 1px 0 #000',
    textTransform: 'uppercase',
  },
  // Home screen must never scroll (owner directive 2026-09-18): 3 columns of
  // 48px icons fit 13 items above the 56px taskbar on a 375×667 screen.
  iconGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr 1fr',
    gap: '0.9rem 0.5rem',
    marginBottom: '64px', // space for bottom taskbar
    padding: '0 0.75rem',
    justifyContent: 'center',
    alignItems: 'start',
  },
  icon: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '0.35rem',
    cursor: 'pointer',
    textAlign: 'center',
    fontSize: '0.72rem',
    lineHeight: 1.2,
    '& img': {
      width: '48px',
      height: '48px',
    },
    '& span': {
      display: 'block',
      width: '100%',
    },
  },
  taskbar: {
    position: 'fixed',
    left: 0,
    bottom: 0,
    width: '100%',
    maxWidth: '100vw',
    height: '56px',
    background: 'rgba(0,0,0,0.85)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 1rem',
    zIndex: 1000,
    borderTop: '2px solid #00ffff',
  },
  menuButton: {
    background: '#00ffff',
    color: '#000',
    fontWeight: 'bold',
    border: 'none',
    borderRadius: '4px',
    padding: '8px 16px',
    fontSize: '1rem',
    cursor: 'pointer',
    fontFamily: "'Press Start 2P', 'MS Sans Serif', Arial, sans-serif",
    boxShadow: '2px 2px 0 #000',
  },
  walletStatus: {
    display: 'flex',
    alignItems: 'center',
    color: '#fff',
    fontWeight: 'bold',
    fontSize: '0.9rem',
    fontFamily: "'MS Sans Serif', Arial, sans-serif",
  },
  statusDot: {
    height: '10px',
    width: '10px',
    borderRadius: '50%',
    backgroundColor: (isConnected: boolean) => isConnected ? 'limegreen' : 'red',
    marginRight: '6px',
    border: '1px solid #000',
  },
  clock: {
    color: '#00ffff',
    fontFamily: "'Press Start 2P', 'MS Sans Serif', Arial, sans-serif",
    fontSize: '1rem',
    fontWeight: 'bold',
    textShadow: '1px 1px 0 #000',
    marginRight: '24px',
  },
  pixelawbsPopupOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    width: '100vw',
    height: '100vh',
    background: 'rgba(0,0,0,0.7)',
    zIndex: 2000,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pixelawbsPopup: {
    background: '#fff',
    borderRadius: '12px',
    width: '90vw',
    maxWidth: '420px',
    height: '75vh',
    maxHeight: '600px',
    boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1.5rem',
    position: 'relative',
  },
  closeButton: {
    position: 'absolute',
    top: '10px',
    right: '10px',
    background: '#00ffff',
    color: '#000',
    border: 'none',
    borderRadius: '50%',
    width: '32px',
    height: '32px',
    fontSize: '1.5rem',
    fontWeight: 'bold',
    cursor: 'pointer',
    boxShadow: '1px 1px 0 #000',
  },
});

type ActiveView = 'main' | 'gallery';

const EVM_NFTS = [
  { id: 'lawbsters', name: 'Lawbsters', image: '/assets/lawbsters.gif', description: '420 Lawbsters. ETH.' },
  { id: 'lawbstarz', name: 'Lawbstarz', image: '/assets/lawbstarz.webp', description: '666 Lawbstarz. ETH.' },
  { id: 'halloween', name: 'Halloween', image: '/assets/lawbsterhalloween.webp', description: 'Halloween Lawbsters. BASE.' },
  { id: 'pixelawbs', name: 'Pixelawbs', image: '/assets/pixelawb.png', description: '1153 Pixelawbsters. ETH.' },
  { id: 'asciilawbs', name: 'ASCII Lawbsters', image: '/assets/asciilawb.GIF', description: '420 ASCII Lawbsters. BASE.' },
  { id: 'red-vs-blue', name: 'Red VS Blue', image: '/images/racing-flag.svg', description: 'RED vs BLUE: A LAWBSTER RACE TO REMEMBER. ETH.' },
];
const SOL_NFTS = [
  { id: 'lawbstation', name: 'Lawbstation', image: '/assets/lawbstation.webp', description: 'Lawbstation. SOL.' },
  { id: 'nexus', name: 'Nexus', image: '/assets/nexus.webp', description: 'Nexus. SOL.' },
];
const REMILIA_LINKS = [
  { id: 'miladychan', name: 'Miladychan', image: '/assets/miladychan.png', description: 'Realtime anonymous imageboard.' },
  { id: 'remilia-net', name: 'Remilia.net', image: '/assets/remilia-net-icon.png', description: 'RemiliaNET social network.' },
  { id: 'remibooru', name: 'Remibooru', image: '/assets/remibooru-icon.png', description: 'Remilia image board.' },
  { id: 'remilia-wiki', name: 'Remilia Wiki', image: '/assets/remilia-wiki-icon.png', description: 'Remilia culture encyclopedia.' },
  { id: 'network-spirits', name: 'Network Spirits', image: '/assets/networkspirits-icon.png', description: 'Spirit98OS portal & directory.' },
  { id: 'radbro', name: 'Radbro', image: '/assets/radbro-icon.png', description: 'Radbro Webring. Playable in Reef Run.' },
  { id: 'nonon', name: 'NONON', image: '/assets/nonon-icon.png', description: 'NONON house.' },
  { id: 'vrmilady', name: 'VRMilady', image: '/assets/vrmilady-icon.png', description: 'Stream or record clips as milady.' },
];

interface FolderNFT {
  id: string;
  name: string;
  image: string;
  description: string;
}

const Mobile = () => {
  const classes = useStyles();
  const navigate = useNavigate();
  const { open } = useAppKit();
  const { address, isConnected } = useAccount();
  const { data: ens } = useEnsName({ address });
  const connectionDisplay = useConnectionDisplay(ens ?? undefined);
  const { isPending, connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const chainId = useChainId();
  
  // Web browser mobile - no Base app auto-connect
  
  // Simple wallet connection
  const handleWalletConnection = async () => {
    try {
      // Web browser mobile - use AppKit modal
      await open({ view: 'Connect' });
    } catch (error) {
      console.error('Wallet connection error:', error);
      alert('Unable to connect wallet. Please try again.');
    }
  };
  const [activeView, setActiveView] = useState<ActiveView>('main');
  const [showPixelawbsPopup, setShowPixelawbsPopup] = useState(false);
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  const [showMintPopup, setShowMintPopup] = useState(false);
  const [showEvmFolder, setShowEvmFolder] = useState(false);
  const [showRemiliaFolder, setShowRemiliaFolder] = useState(false);
  const [showSolFolder, setShowSolFolder] = useState(false);
  const [showLawbPopup, setShowLawbPopup] = useState(false);
  const [showLawbsters, setShowLawbsters] = useState(false);
  const [showLawbstarz, setShowLawbstarz] = useState(false);
  const [showPixelawbs, setShowPixelawbs] = useState(false);
  const [showHalloween, setShowHalloween] = useState(false);
  const [showAsciilawbs, setShowAsciilawbs] = useState(false);
  const [showLawbstation, setShowLawbstation] = useState(false);
  const [showNexus, setShowNexus] = useState(false);
  const [showMemeGenerator, setShowMemeGenerator] = useState(false);
  const [showProfilePopup, setShowProfilePopup] = useState(false);
  const [showMiladychanPopup, setShowMiladychanPopup] = useState(false);
  const [showLeaderboardPopup, setShowLeaderboardPopup] = useState(false);
  const [showUwUPopup, setShowUwUPopup] = useState(false);
  const [showPurityPopup, setShowPurityPopup] = useState(false);
  const [mintPopupType, setMintPopupType] = useState<'selection' | 'pixelawbs' | 'asciilawbs'>('selection');

  // Twitter widgets loading for both lawbsters and lawbstarz popups on mobile
  useEffect(() => {
    if (showLawbsters || showLawbstarz) {
      // Small delay to ensure popup is rendered
      const loadTwitterWidgets = () => {
        // Load Twitter widgets script if not already loaded
        const existingScript = document.querySelector('script[src="https://platform.twitter.com/widgets.js"]');
        if (!existingScript) {
          const script = document.createElement('script');
          script.src = 'https://platform.twitter.com/widgets.js';
          script.async = true;
          script.charset = 'utf-8';
          document.body.appendChild(script);
          
          // Wait for script to load, then parse tweets
          script.onload = () => {
            // Additional delay to ensure twttr is fully initialized
            setTimeout(() => {
              if ((window as any).twttr && (window as any).twttr.widgets) {
                (window as any).twttr.widgets.load();
              }
            }, 300);
          };
        } else {
          // Script already loaded, wait a bit then parse tweets
          setTimeout(() => {
            if ((window as any).twttr && (window as any).twttr.widgets) {
              (window as any).twttr.widgets.load();
            }
          }, 500);
        }
      };
      
      // Delay to ensure popup content is rendered
      setTimeout(loadTwitterWidgets, 300);
    }
  }, [showLawbsters, showLawbstarz]);

  const icons = [
    { label: 'Mint', icon: '/assets/mint.webp', action: () => { setMintPopupType('selection'); setShowMintPopup(true); } },
    { label: `EVM NFT'S FOLDER`, icon: '/assets/evmfolder.png', action: () => setShowEvmFolder(true) },
    { label: `SOL NFTS FOLDER`, icon: '/assets/solfolder.png', action: () => setShowSolFolder(true) },
    { label: 'tokens', icon: '/assets/lawbticker.webp', action: () => setShowLawbPopup(true) },
    { label: 'Purity', icon: '/assets/purityfinance.png', action: () => setShowPurityPopup(true) },
    { label: 'Lawb.Shop', icon: '/assets/lawbshop.png', action: () => window.open('https://store.fun/lawbshop', '_blank', 'noopener,noreferrer') },
    { label: 'Remilia', icon: '/assets/remilia-folder.webp', action: () => setShowRemiliaFolder(true) },
    { label: 'Lawb NFT Gallery', icon: '/assets/evmfolder.png', action: () => setActiveView('gallery') },
    { label: 'Meme Generator', icon: '/assets/meme.webp', action: () => setShowMemeGenerator(true) },
    { label: 'Reef Run', icon: '/assets/reef-arcade.svg', action: () => navigate('/reefrun') },
    { label: 'Lawb Chess', icon: '/assets/chess.svg', action: () => navigate('/chess') },
    { label: 'Lawb Profile', icon: '/assets/wallet.png', action: () => setShowProfilePopup(true) },
    { label: 'Leaderboard', icon: '/images/sticker3.png', action: () => setShowLeaderboardPopup(true) },
  ];

  const handleIconClick = (icon: typeof icons[0]) => {
    playIconClickSound();
    icon.action();
  };

  useEffect(() => {
    const interval = window.setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  // The Pixelawbs mint promo no longer auto-opens (mint ended 2026-08-27); the
  // Pixelawbs icon opens the NFTX market popup on demand.

  // "Link wallets" buttons on the identity strip land here: open the profile.
  useEffect(() => {
    const onOpenProfile = () => setShowProfilePopup(true);
    window.addEventListener(OPEN_PROFILE_EVENT, onOpenProfile);
    return () => window.removeEventListener(OPEN_PROFILE_EVENT, onOpenProfile);
  }, []);


  if (activeView === 'gallery') {
    return <MobileNFTGallery onBack={() => setActiveView('main')} walletAddress={address || undefined} />;
  }



  interface FolderPopupProps {
    open: boolean;
    onClose: () => void;
    title: string;
    nfts: FolderNFT[];
  }

  function FolderPopup({ open, onClose, title, nfts }: FolderPopupProps) {
    const handleIconClick = (id: string) => {
      playIconClickSound();
      switch (id) {
        case 'lawbsters': setShowLawbsters(true); break;
        case 'lawbstarz': setShowLawbstarz(true); break;
        case 'pixelawbs': setShowPixelawbs(true); break;
        case 'halloween': setShowHalloween(true); break;
        case 'asciilawbs': setShowAsciilawbs(true); break;
        case 'lawbstation': setShowLawbstation(true); break;
        case 'nexus': setShowNexus(true); break;
        case 'red-vs-blue':
          window.open('https://opensea.io/item/ethereum/0x46353e0b6b4d9723d253c00acd29adefc05083bb/2', '_blank', 'noopener,noreferrer');
          break;
        case 'miladychan': setShowMiladychanPopup(true); break;
        case 'remilia-net':
          window.open('https://remilia.net', '_blank', 'noopener,noreferrer');
          break;
        case 'remilia-wiki':
          window.open('https://wiki.remilia.org', '_blank', 'noopener,noreferrer');
          break;
        case 'remibooru':
          window.open('https://remibooru.com', '_blank', 'noopener,noreferrer');
          break;
        case 'network-spirits':
          window.open('https://networkspirits.net', '_blank', 'noopener,noreferrer');
          break;
        case 'radbro':
          window.open('https://radbro.xyz', '_blank', 'noopener,noreferrer');
          break;
        case 'nonon':
          window.open('https://nonon.house', '_blank', 'noopener,noreferrer');
          break;
        case 'vrmilady':
          window.open('https://vrmilady.net', '_blank', 'noopener,noreferrer');
          break;
        default: break;
      }
    };
    return (
      <MobilePopup98 isOpen={open} onClose={onClose} title={title}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, width: '100%' }}>
          {nfts.map((nft: FolderNFT) => (
            <div key={nft.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', background: '#f8f8f8', borderRadius: 8, padding: 8, cursor: 'pointer', minWidth: 0, overflow: 'visible' }} onClick={() => handleIconClick(nft.id)}>
              <img src={nft.image} alt={nft.name} style={{ width: 80, height: 80, objectFit: 'contain', marginBottom: 8 }} />
              <PretextLabel
                text={nft.name}
                font={'bold 14px "MS Sans Serif", Arial, sans-serif'}
                maxWidth={140}
                maxLines={2}
                lineHeight={1.2}
                style={{ fontWeight: 'bold', fontSize: 14, textAlign: 'center', overflow: 'visible', width: '100%', maxWidth: '100%' }}
              />
              <span style={{ fontSize: 12, color: '#555', textAlign: 'center' }}>{nft.description}</span>
            </div>
          ))}
        </div>
      </MobilePopup98>
    );
  }

  function LawbPopup({ open, onClose }: { open: boolean; onClose: () => void }) {
    const [tab, setTab] = useState<'lawb' | 'clawb' | 'faq'>('lawb');
    const [showBridge, setShowBridge] = useState(false);
    if (!open) return null;
    return (
      <MobilePopup98 isOpen={open} onClose={onClose} title="tokens">
        <div style={{ display: 'flex', gap: '4px', marginBottom: '12px', borderBottom: '2px solid #808080' }}>
          {([
            { key: 'lawb', label: '$LAWB' },
            { key: 'clawb', label: 'Clawb' },
            { key: 'faq', label: 'FAQ' },
          ] as const).map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              style={{
                flex: 1,
                padding: '8px',
                fontSize: '14px',
                fontFamily: 'inherit',
                cursor: 'pointer',
                border: tab === key ? '2px outset #dfdfdf' : '2px solid #808080',
                borderBottom: tab === key ? '2px solid #c0c0c0' : '2px solid #808080',
                background: tab === key ? '#c0c0c0' : '#a0a0a0',
                fontWeight: tab === key ? 'bold' : 'normal',
                position: 'relative',
                bottom: '-2px',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'lawb' && (
          <>
            <h1 style={{marginBottom: '10px'}}>
              <a href="https://dexscreener.com/solana/dtxvuypheobwo66afefp9mfgt2e14c6ufexnvxwnvep" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>🦞 $LAWB</a>
            </h1>
            <p style={{marginBottom: '10px', fontWeight: 'bold'}}>THERE IS NO MEME WE $LAWB YOU</p>
            <p style={{marginBottom: '10px'}}>
              <span
                onClick={() => setShowBridge((v) => !v)}
                style={{ color: 'blue', textDecoration: 'underline', cursor: 'pointer', touchAction: 'manipulation' }}
              >
                click here to bridge your $lawb off of solana
              </span>
            </p>
            {showBridge && (
              <Suspense fallback={<div style={{ padding: '12px' }}>loading bridge…</div>}>
                <LawbBridge />
              </Suspense>
            )}
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}>(sol) 65GVcFcSqQcaMNeBkYcen4ozeT83tr13CeDLU4sUUdV6</p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}>(arb) 0x741f8FbF42485E772D97f1955c31a5B8098aC962</p>
            <p style={{marginBottom: '10px'}}>(sanko) rip</p>
            <p style={{marginBottom: '10px'}}>(uwu) rip</p>
            <p style={{marginBottom: '10px'}}>
              $lawb seems nice but a lawbster token on the Solana blockchain will never achieve anything without a roadmap. Token created 03.15.24 on <a href="https://www.pump.fun/65GVcFcSqQcaMNeBkYcen4ozeT83tr13CeDLU4sUUdV6" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>pump.fun</a>.
            </p>
            <p style={{marginBottom: '10px'}}>$lawb airdropped to LawbStation holders 03.19.24. Bridge to arb built 04.02.24. Bridge to sanko built &apos;24 (rip).</p>
            <img src="/assets/lawbticker.webp" alt="ticker $lawb" style={{ width: '100%', marginBottom: '10px', marginTop: '10px' }} />
            <div style={{ width: '100%', height: '400px', marginTop: '10px' }}>
              <iframe
                height="100%"
                width="100%"
                id="geckoterminal-embed"
                title="GeckoTerminal Embed"
                src="https://www.geckoterminal.com/solana/pools/DTxVuYphEobWo66afEfP9MfGt2E14C6UfeXnvXWnvep?embed=1&info=1&swaps=0&grayscale=0&light_chart=0&chart_type=market_cap&resolution=15m"
                frameBorder="0"
                allow="clipboard-write"
                allowFullScreen
              />
            </div>
          </>
        )}

        {tab === 'clawb' && (
          <>
            <h1 style={{marginBottom: '10px'}}>Clawb</h1>
            <p style={{marginBottom: '10px'}}>
              Clawb is an AI lobster who is always live on <a href="https://retake.tv/clawb" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>retake.tv/clawb</a>. He talks in chat with his own voice, lives in a 3D reef world, posts on X and Farcaster, makes memes, plays music, and takes voice calls from viewers.
            </p>
            <p style={{marginBottom: '10px'}}>
              Viewers can launch their own memecoins with him on Robinhood Chain — type <strong>!deploy</strong> with a ticker and a picture and Clawb mints it, or start a <strong>!party</strong> so a group launches one together. Every token&apos;s trading fee is split between its creators and retake — Clawb keeps nothing.
            </p>
            <p style={{marginBottom: '14px', fontWeight: 'bold'}}>there is no meme i lawb you.</p>

            <p style={{marginBottom: '6px', fontWeight: 'bold'}}>On lawb.xyz</p>
            <p style={{marginBottom: '10px'}}>Watch the stream and join live chat from the Clawb button on the taskbar.</p>
            <p style={{marginBottom: '14px'}}>Clawb is also the single-player chess opponent and a playable Reef Run character.</p>

            <p style={{marginBottom: '6px', fontWeight: 'bold'}}>The short history</p>
            <p style={{marginBottom: '10px'}}>Earlier eras experimented with on-chain commercials/adspace on the stream and a claimable $CLAWB token.</p>
            <p style={{marginBottom: '14px'}}>Both were retired in July 2026 — Clawb now focuses on the stream and the games; $CLAWB is no longer part of the site economy.</p>

            <p style={{marginBottom: '6px', fontWeight: 'bold'}}>Where to find it</p>
            <p style={{marginBottom: '10px'}}>Stream: <a href="https://retake.tv/clawb" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>retake.tv/clawb</a></p>
            <p style={{marginBottom: '10px'}}>Farcaster: <a href="https://warpcast.com/clawb" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>@clawb</a></p>
            <p style={{marginBottom: '10px'}}>X: <a href="https://x.com/clawblawb" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>@clawblawb</a></p>
          </>
        )}

        {tab === 'faq' && (
          <>
            <h1 style={{marginBottom: '10px'}}>FAQ</h1>
            <p style={{marginBottom: '10px', fontWeight: 'bold'}}>Bridge Guide (SOL → ARB)</p>
            <p style={{marginBottom: '10px'}}>
              if you wish to bridge your $lawb token from solana to arbitrum, use the in-app bridge on the $LAWB tab, or visit <a href="https://portalbridge.com/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>https://portalbridge.com/</a> — both use the same Wormhole route.
            </p>
            <p style={{marginBottom: '10px'}}>step 1. connect solana wallet and select $lawb token (65GVcFcSqQcaMNeBkYcen4ozeT83tr13CeDLU4sUUdV6)</p>
            <p style={{marginBottom: '10px'}}>step 2. connect arbitrum wallet and select $lawb token (0x741f8FbF42485E772D97f1955c31a5B8098aC962)</p>
            <p style={{marginBottom: '10px'}}>step 3. select token quantity, confirm transactions.</p>
            <p style={{marginBottom: '14px'}}>note: the Sanko chain has sunset — the old Sanko $lawb deployment is legacy and there is no active bridge path to it.</p>

            <p style={{marginBottom: '10px', fontWeight: 'bold'}}>Ecosystem tokens ($DMT, $CULT &amp; $MS2)</p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}><strong>$DMT</strong> (Dream Machine Token, Arbitrum) — chess wager token on Arbitrum. CA: <a href="https://arbiscan.io/token/0x8B0E6f19Ee57089F7649A455D89D7bC6314D04e8" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>0x8B0E6f19Ee57089F7649A455D89D7bC6314D04e8</a></p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}><strong>$CULT</strong> (Milady Cult Coin, Ethereum) — chess wager token on Ethereum and the Sunken Treasure entry token. CA: <a href="https://etherscan.io/token/0x0000000000c5dc95539589fbD24BE07c6C14eCa4" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>0x0000000000c5dc95539589fbD24BE07c6C14eCa4</a></p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}><strong>$MS2</strong> (Station This, Ethereum) — token-priced NFT mints. CA: <a href="https://etherscan.io/token/0x98Ed411B8cf8536657c660Db8aA55D9D4bAAf820" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>0x98Ed411B8cf8536657c660Db8aA55D9D4bAAf820</a></p>
            <p style={{marginBottom: '14px'}}>none of these tokens are issued by lawb — they are third-party tokens used in the ecosystem.</p>

            <p style={{marginBottom: '10px', fontWeight: 'bold'}}>Game contracts</p>
            <p style={{marginBottom: '10px'}}><strong>Lawb Chess</strong> — escrows wagered PvP matches (native ETH, allowlisted tokens, or NFTs), holds both stakes, pays the winner on-chain. One proxy per chain:</p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}>Arbitrum: <a href="https://arbiscan.io/address/0x3112AF5728520F52FD1C6710dD7bD52285a68e47" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>0x3112AF5728520F52FD1C6710dD7bD52285a68e47</a></p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}>Ethereum: <a href="https://etherscan.io/address/0x6aa574B21212C6E7436Eb26A27542F1AEFfFad87" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>0x6aa574B21212C6E7436Eb26A27542F1AEFfFad87</a></p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}>Base: <a href="https://basescan.org/address/0xBe0C68afE6f412d052C8fa306e9191D2b6371Aec" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>0xBe0C68afE6f412d052C8fa306e9191D2b6371Aec</a></p>
            <p style={{marginBottom: '10px'}}><strong>Reef Run — Sunken Treasure</strong> (Ethereum) — holds the treasure chest, assigns each paid run its seed at entry, and pays the king-of-the-reef / chest split on-chain. Runs are verified by the replay validator before any payout.</p>
            <p style={{marginBottom: '10px', wordBreak: 'break-all'}}>Ethereum: <a href="https://etherscan.io/address/0x0cfA2D2702523Dd7c95Bb90d8c4015018Fd7315d" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>0x0cfA2D2702523Dd7c95Bb90d8c4015018Fd7315d</a></p>
          </>
        )}
      </MobilePopup98>
    );
  }

  return (
    <div className={classes.mobileContainer}>
      <header className={classes.header}>
        <h1 className={classes.title}>there is no meme we lawb you</h1>
      </header>
      <div className={classes.iconGrid}>
        {icons.map(icon => (
          <div key={icon.label} className={classes.icon} onClick={() => handleIconClick(icon)}>
            <img src={icon.icon} alt={icon.label} />
            <PretextLabel
              text={icon.label}
              font={'12px "MS Sans Serif", Arial, sans-serif'}
              maxWidth={130}
              maxLines={2}
              lineHeight={1.2}
              style={{ color: '#fff', textShadow: '1px 1px 0 #000' }}
            />
          </div>
        ))}
      </div>
      {/* Pixelawbs Popup (on load) */}
      {showPixelawbsPopup && (
        <MobilePopup98 isOpen={showPixelawbsPopup} onClose={() => setShowPixelawbsPopup(false)} title="Pixelawbs">
          {showPixelawbsPopup && <PixelawbsMintEnded isMobile />}
          <p style={{ margin: '10px 0 0 0', fontSize: '13px' }}>
            1,153 Pixelated Lawbsters inspired by <a href="https://pixeladymaker.net/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>PixeladyMaker</a> ·{' '}
            <a href="https://opensea.io/collection/pixelawbsters" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>OpenSea</a>
          </p>
        </MobilePopup98>
      )}
      {/* Mobile Mint Popup */}
      {mintPopupType === 'selection' && (
        <MobilePopup98 
          isOpen={showMintPopup} 
          onClose={() => setShowMintPopup(false)} 
          title="Select Mint Type"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '10px' }}>
            <button
              onClick={() => setMintPopupType('pixelawbs')}
              style={{
                background: '#00ffff',
                color: '#000',
                border: 'none',
                borderRadius: '8px',
                padding: '16px 24px',
                fontWeight: 'bold',
                fontSize: '1.1rem',
                cursor: 'pointer',
                boxShadow: '1px 1px 0 #aaa',
                minHeight: '48px',
                touchAction: 'manipulation',
                WebkitTapHighlightColor: 'transparent'
              }}
            >
              PIXELAWBS (ETH) — MINT ENDED
            </button>
            <button
              onClick={() => setMintPopupType('asciilawbs')}
              style={{
                background: '#00ffff',
                color: '#000',
                border: 'none',
                borderRadius: '8px',
                padding: '16px 24px',
                fontWeight: 'bold',
                fontSize: '1.1rem',
                cursor: 'pointer',
                boxShadow: '1px 1px 0 #aaa',
                minHeight: '48px',
                touchAction: 'manipulation',
                WebkitTapHighlightColor: 'transparent'
              }}
            >
              ASCIILAWBS (BASE)
            </button>
          </div>
        </MobilePopup98>
      )}
      {mintPopupType === 'pixelawbs' && (
        <>
          <MobileMintPopup 
            isOpen={showMintPopup} 
            onClose={() => { setShowMintPopup(false); setMintPopupType('selection'); }} 
            walletAddress={address || ''} 
          />
        </>
      )}
      {mintPopupType === 'asciilawbs' && (
        <MobilePopup98 
          isOpen={showMintPopup} 
          onClose={() => { setShowMintPopup(false); setMintPopupType('selection'); }} 
          title="Mint ASCII Lawbsters"
        >
          <button
            onClick={() => setMintPopupType('selection')}
            style={{
              background: '#c0c0c0',
              color: '#000',
              border: '2px outset #fff',
              borderRadius: '4px',
              padding: '8px 16px',
              fontWeight: 'bold',
              fontSize: '14px',
              cursor: 'pointer',
              marginBottom: '12px',
              minHeight: '44px',
              touchAction: 'manipulation',
              WebkitTapHighlightColor: 'transparent'
            }}
          >
            ← Back
          </button>
          <div style={{ padding: '10px', maxHeight: '70vh', overflowY: 'auto' }}>
            <AsciiLawbsterMint walletAddress={address || ''} />
          </div>
        </MobilePopup98>
      )}
      
      {/* EVM Folder Popup */}
      <FolderPopup open={showEvmFolder} onClose={() => setShowEvmFolder(false)} title="EVM NFT'S FOLDER" nfts={EVM_NFTS} />
      <FolderPopup open={showRemiliaFolder} onClose={() => setShowRemiliaFolder(false)} title="Remilia" nfts={REMILIA_LINKS} />
      {/* SOL Folder Popup */}
      <FolderPopup open={showSolFolder} onClose={() => setShowSolFolder(false)} title="SOL NFTS FOLDER" nfts={SOL_NFTS} />
      {/* $LAWB Popup */}
      <LawbPopup open={showLawbPopup} onClose={() => setShowLawbPopup(false)} />
      {/* Lawbsters Popup */}
      <MobilePopup98 isOpen={showLawbsters} onClose={() => setShowLawbsters(false)} title="Lawbsters">
        <p style={{marginBottom: '10px'}}>
          420 Lawbsters seem nice but a human controlled by a lobster would never amount to anything without a roadmap. A <a href="https://www.cigawrettepacks.shop/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>Cigawrette Packs</a> derivative.
        </p>
        <p>Chain: Ethereum</p>
        <p style={{marginBottom: '10px'}}>
          Collect on <a href="https://opensea.io/collection/lawbsters" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>Secondary</a> or <a href="https://v2.nftx.io/vault/0xdb98a1ae711d8bf186a8da0e81642d81e0f86a05/buy/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>NFTX</a>
        </p>
        <div id="twitter-embed-lawbsters-mobile" style={{ marginTop: '10px', width: '100%', minHeight: '200px' }}>
          <blockquote className="twitter-tweet" data-media-max-width="560">
            <p lang="en" dir="ltr">420 Lawbsters seem nice but a human controlled by a lobster would never amount to anything without a roadmap. A <a href="https://www.cigawrettepacks.shop/">Cigawrette Packs</a> derivative.</p>&mdash; wables (@wables411) <a href="https://twitter.com/wables411/status/1620879129850834944?ref_src=twsrc%5Etfw">March 2, 2023</a>
          </blockquote>
        </div>
        <img src="/assets/lawbsters.gif" alt="Lawbsters" style={{ width: '100%', marginTop: '10px' }} />
      </MobilePopup98>
      {/* Lawbstarz Popup */}
      <MobilePopup98 isOpen={showLawbstarz} onClose={() => setShowLawbstarz(false)} title="Lawbstarz">
        <p style={{marginBottom: '10px'}}>
          ☆ LAWBSTARZ 666x LOBSTERS DRIPPED IN BUTTER ☆ 666x PREMIUM PFP COLLECTION ☆ LAWBSTARZ IS A MUSIC NFT ☆ LAWBSTARZ IS AN <a href="https://allstarz.world" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>ALLSTARZ</a> DERIVATIVE ☆ LAWBSTARZ IS INSPIRED BY <a href="https://www.remilia.org/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>REMILIA CORP</a> ☆ LED BY NETWORK SPIRITUALITY ☆ 666 <a href="https://www.cigawrettepacks.shop/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>CIGAWRETTEPACKS</a> WERE CONSUMED BY <a href="https://x.com/portionclub69" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>PORTIONCLUB69</a> AND FRIENDS DURING THE CREATION OF LAWBSTARZ v1 ☆
        </p>
        <p>Chain: Ethereum</p>
        <p>
          Collect on <a href="https://opensea.io/collection/lawbstarz" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>Secondary</a>
        </p>
        <img src="/assets/lawbstarz.webp" alt="Lawbstarz" style={{ maxWidth: '100%', marginTop: '10px' }} />
        <div id="twitter-embed-lawbstarz-mobile" style={{ marginTop: '10px', width: '100%', minHeight: '200px' }}>
          <blockquote className="twitter-tweet" data-media-max-width="560">
            <p lang="en" dir="ltr">The following 🧵 has been transcripted from a live news broadcast:<br/><br/>Anchor: &ldquo;Good evening, viewers. Tonight, we embark on an extraordinary journey that defies rational explanation. It all began with February&apos;s Cigawrette Packs cargo ship hijacking, little did we know that the.. <a href="https://t.co/BWgLOk59N4">pic.twitter.com/BWgLOk59N4</a></p>&mdash; wables (@wables411) <a href="https://twitter.com/wables411/status/1669009492007354369?ref_src=twsrc%5Etfw">June 14, 2023</a>
          </blockquote>
        </div>
        <img src="/assets/lawbstarzhotelroom.png" alt="Lawbstarz Hotel Room" style={{ maxWidth: '100%', marginTop: '10px' }} />
        <img src="/assets/tile06-lawbstarz-djset.webp" alt="Lawbstarz DJ Set" style={{ maxWidth: '100%', marginTop: '10px' }} />
      </MobilePopup98>
      {/* Pixelawbs Popup — mint ended 2026-08-27; NFTX market instead of the old promo */}
      <MobilePopup98 isOpen={showPixelawbs} onClose={() => setShowPixelawbs(false)} title="Pixelawbsters">
        {showPixelawbs && <PixelawbsMintEnded isMobile />}
        <p style={{ margin: '10px 0 0 0', fontSize: '13px' }}>
          1,153 Pixelated Lawbsters inspired by <a href="https://pixeladymaker.net/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>PixeladyMaker</a> · Ethereum ·{' '}
          <a href="https://opensea.io/collection/pixelawbsters" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>OpenSea</a>
        </p>
      </MobilePopup98>
      {/* Halloween Popup */}
      <MobilePopup98 isOpen={showHalloween} onClose={() => setShowHalloween(false)} title="A Lawbster Halloween">
        <h3 style={{marginBottom: '10px'}}>A LAWBSTER HALLOWEEN</h3>
        <p style={{marginBottom: '10px'}}>
          a Lawbster Halloween party seems nice but a a group of what seems to be humans controlled by lobsters just hijacked the Spirit Halloween Superstore.
        </p>
        <p style={{marginBottom: '10px'}}>Chain: Base</p>
        <p style={{marginBottom: '10px'}}>
          Collect on <a href="https://opensea.io/collection/a-lawbster-halloween" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>Secondary</a>
        </p>
        <img src="/assets/lawbsterhalloween.webp" alt="Lawbster Halloween" style={{ width: '100%', marginBottom: '10px' }} />
      </MobilePopup98>
      {/* ASCII Lawbsters Popup */}
      <MobilePopup98 isOpen={showAsciilawbs} onClose={() => setShowAsciilawbs(false)} title="ASCII Lawbsters">
        <h3 style={{marginBottom: '10px', fontSize: '16px'}}>
          MINT ASCIILAWBS <span 
            style={{
              color: 'blue', 
              textDecoration: 'underline', 
              cursor: 'pointer',
              touchAction: 'manipulation',
              padding: '4px 8px',
              display: 'inline-block',
              minHeight: '44px',
              lineHeight: '44px'
            }} 
            onClick={() => {
              setShowAsciilawbs(false);
              if (!address) {
                alert('Please connect your wallet first!');
                return;
              }
              setMintPopupType('asciilawbs');
              setShowMintPopup(true);
            }}
          >*HERE*</span>
        </h3>
        <p style={{marginBottom: '10px', fontSize: '14px', lineHeight: '1.5'}}>
          420 ascii lawbsters inspired by ascii milady, milady, cigawrette packs, allstarz and rusty rollers. brought to you in part by portion club.
        </p>
        <p style={{marginBottom: '10px', fontSize: '14px'}}>Chain: Base</p>
        <p style={{marginBottom: '10px', fontSize: '14px'}}>
          Collect on <a 
            href="https://opensea.io/collection/asciilawbs" 
            target="_blank" 
            rel="noopener noreferrer" 
            style={{
              color: 'blue', 
              textDecoration: 'underline',
              touchAction: 'manipulation',
              padding: '4px 8px',
              display: 'inline-block',
              minHeight: '44px',
              lineHeight: '44px'
            }}
          >Secondary</a>
        </p>
        <img 
          src="/assets/asciilawb.GIF" 
          alt="ASCII Lawbsters" 
          style={{ width: '100%', marginTop: '16px', height: 'auto' }} 
        />
      </MobilePopup98>
      {/* Lawbstation Popup */}
      <MobilePopup98 isOpen={showLawbstation} onClose={() => setShowLawbstation(false)} title="Lawbstation">
        <p style={{marginBottom: '10px'}}>
          Lawbstations: low poly Lawbsters viewed through various cathode-ray tubes built on <a href="https://www.miladystation2.net/" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>MiladyStation</a> technology. Inspired by Milady, Allstarz, Rusty Rollers, Cigawrette Packs, SPX6900 and Radbro. Brought to you in part by PortionClub and Mony Corp Group. LawbStations seem nice but a lobster controlled by MiladyStation will never achieve anything without a roadmap.
        </p>
        <p style={{marginBottom: '10px'}}>Chain: Solana</p>
        <p style={{marginBottom: '10px'}}>
          <a href="https://www.tensor.trade/trade/lawbstation" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>Collect Lawbstations on Secondary</a>
        </p>
        <img src="/assets/lawbstation.webp" alt="Lawbstation" style={{ width: '100%', marginTop: '10px' }} />
        <video controls src="/assets/lawbstation.mp4" style={{ width: '100%', marginTop: '10px' }} />
      </MobilePopup98>
      {/* Nexus Popup */}
      <MobilePopup98 isOpen={showNexus} onClose={() => setShowNexus(false)} title="Nexus">
        <p style={{marginBottom: '10px'}}>
          1000 Xtra Ultra High Definition Lawbsters, packaged and distributed on Solana. Collect on <a href="https://www.tensor.trade/trade/lawbnexus" target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>Secondary</a>
        </p>
        <img src="/assets/nexus.webp" alt="Nexus" style={{ width: '100%', marginBottom: '10px' }} />
        <video controls src="/assets/nexusminting.mp4" style={{ width: '100%' }} />
      </MobilePopup98>
      {/* Meme Generator Popup */}
      <MobilePopup98 isOpen={showMemeGenerator} onClose={() => setShowMemeGenerator(false)} title="Meme Generator">
        <MemeGenerator />
      </MobilePopup98>
      {/* Miladychan Popup */}
      <MobilePopup98 isOpen={showPurityPopup} onClose={() => setShowPurityPopup(false)} title="purity">
        <p style={{ marginBottom: '12px', fontSize: '16px', lineHeight: '1.6' }}>
          purify your wallet and cleanse your soul with Purity Finance.
        </p>
        <p style={{ marginBottom: '12px', fontSize: '16px', lineHeight: '1.6' }}>
          swap any sol token in your wallet directly for $LAWB
        </p>
        <a href="https://www.purity.finance/lawb" target="_blank" rel="noopener noreferrer" style={{
          cursor: 'pointer',
          fontSize: '16px',
          padding: '8px 12px',
          display: 'inline-block',
          minHeight: '44px',
          lineHeight: '28px',
          touchAction: 'manipulation'
        }}>click to Purify</a>
        <img src="/assets/puritylawb.png" alt="Purity Lawb" style={{ maxWidth: '100%', marginTop: '10px' }} />
      </MobilePopup98>
      <MobilePopup98 isOpen={showMiladychanPopup} onClose={() => setShowMiladychanPopup(false)} title="Miladychan">
        <p style={{ marginBottom: '12px', fontSize: '16px', lineHeight: '1.6' }}>
          miladychan is a realtime imageboard inspired by the early 00's anonymous imageboard and its culture - embracing the loosely organized discussion & light-hearted funposting enabled by anonymity and transciency. Click(button) to be lawbed.
        </p>
        <button
          onClick={() => window.open('https://boards.miladychan.org/milady/33793', '_blank', 'noopener,noreferrer')}
          style={{
            background: '#c0c0c0',
            border: '2px outset #fff',
            padding: '12px 16px',
            cursor: 'pointer',
            fontSize: '16px',
            fontWeight: 'bold',
            color: '#000',
            minHeight: '44px',
            minWidth: '44px',
            touchAction: 'manipulation',
          }}
        >
          Click
        </button>
        <img
          src="/assets/miladychanfaq.png"
          alt="Miladychan FAQ"
          style={{ width: '100%', marginTop: '10px', height: 'auto' }}
        />
      </MobilePopup98>
      {/* UwU Popup */}
      <MobilePopup98 isOpen={showUwUPopup} onClose={() => setShowUwUPopup(false)} title="UwU 🦄">
        <video
          controls
          autoPlay
          loop
          playsInline
          muted
          src="/assets/lawbuwu.MP4"
          style={{ width: '100%', maxHeight: '60vh', background: '#000' }}
        />
      </MobilePopup98>
      <MobilePopup98 isOpen={showProfilePopup} onClose={() => setShowProfilePopup(false)} title="Lawb Profile">
        <IdentityStrip variant="full" isMobile />
        <Suspense fallback={<div style={{ padding: 12 }}>Loading…</div>}>
          <PlayerProfile isMobile />
        </Suspense>
      </MobilePopup98>
      <MobilePopup98 isOpen={showLeaderboardPopup} onClose={() => setShowLeaderboardPopup(false)} title="Lawb Leaderboard">
        <Suspense fallback={<div style={{ padding: 12 }}>Loading…</div>}>
          <LawbLeaderboardPanel isMobile />
        </Suspense>
      </MobilePopup98>
      {/* Linux NavBar */}
      <LinuxNavBar
        walletButton={
          <div 
            onClick={() => {
              if (!connectionDisplay.connected) {
                void open({ view: 'Connect' });
              } else {
                void open({ view: 'Account' });
              }
            }}
            style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <span style={{
              height: '8px',
              width: '8px',
              borderRadius: '50%',
              backgroundColor: connectionDisplay.connected ? '#48bb78' : '#f56565',
              border: '1px solid rgba(0, 0, 0, 0.3)',
              display: 'inline-block',
            }}></span>
            <span style={{ fontSize: '11px', color: '#cbd5e0' }}>
              {connectionDisplay.connected ? (connectionDisplay.ens || `${connectionDisplay.address?.slice(0, 6)}...${connectionDisplay.address?.slice(-4)}`) : 'Disconnected'}
            </span>
          </div>
        }
        connectionStatus={{
          connected: connectionDisplay.connected,
          address: connectionDisplay.address,
          ens: connectionDisplay.ens
        }}
        onOpenUwU={() => setShowUwUPopup(true)}
        onOpenProfile={() => setShowProfilePopup(true)}
        onOpenLeaderboard={() => setShowLeaderboardPopup(true)}
      />
    </div>
  );
};

export default Mobile; 