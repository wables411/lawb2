import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { ChessGame } from './ChessGame';
import LinuxNavBar from './LinuxNavBar';
import { useAccount, useDisconnect } from 'wagmi';
import { useConnectionDisplay } from '../hooks/useConnectionDisplay';
import { useAppKitSafe } from '../hooks/useAppKitSafe';
import { useMediaQuery, useMobileCapabilities } from '../hooks/useMediaQuery';
import Popup from './Popup';
import { ChessPieceSetProvider } from '../contexts/ChessPieceSetContext';
import { debugIngest } from '../utils/debugIngest';
import { ENABLE_ONCHAIN_CHESS } from '../config/lawbChessOnchain';
import './ChessPageSimple.css';
import './LawbChessConsole.css';
import HalftoneBackground from './HalftoneBackground';

const ChessPieceInfo = lazy(() => import('./ChessPieceInfo').then(m => ({ default: m.ChessPieceInfo })));
// Flag-gated on-chain path (lazy so it stays a separate chunk, never in the main bundle).
const OnchainChessEntry = lazy(() => import('./onchain/OnchainChessEntry').then(m => ({ default: m.OnchainChessEntry })));

/** Wallet-connected chess page — the normal player experience. */
const ChessPageConnected: React.FC = () => {
  const [showChessPieceInfo, setShowChessPieceInfo] = useState(false);
  // On-chain $DMT wager chess (Arbitrum) is the featured/default view; single-player VS AI
  // stays one click away via the tab. PvP is ON-CHAIN ONLY — the classic Base LAWBCHESS3000
  // lobby + Firebase move transport were removed 2026-07-23. When the flag is off, this state
  // is unused (the tabs don't render) and the VS AI view shows regardless.
  const [onchainMode, setOnchainMode] = useState(ENABLE_ONCHAIN_CHESS);

  // Scroll to top on mount and whenever component updates
  useEffect(() => {
    // IMPORTANT: Vite template sets `body { display:flex; place-items:center; }` in `index.css`,
    // which vertically centers the whole app and creates huge "empty space" above the chess home
    // buttons on mobile. Scope the override to the /chess route only.
    document.body.classList.add('chess-route');

    // #region agent log (hypothesis H1: body/#root centering is causing vertical offset)
    debugIngest({sessionId:'debug-session',runId:'mobile-topspace-pre',hypothesisId:'H1',location:'ChessPage.tsx:useEffect(mount)',message:'ChessPage mounted: body class + computed layout',data:(()=>{const cs=window.getComputedStyle(document.body);const root=document.getElementById('root');const rcs=root?window.getComputedStyle(root):null;return{bodyClass:document.body.className,bodyDisplay:cs.display,bodyAlignItems:(cs as any).alignItems,bodyJustifyContent:(cs as any).justifyContent,bodyPlaceItems:(cs as any).placeItems,rootDisplay:rcs?.display,rootAlignSelf:rcs?((rcs as any).alignSelf):undefined,inner:{w:window.innerWidth,h:window.innerHeight},vv:(window as any).visualViewport?{w:(window as any).visualViewport.width,h:(window as any).visualViewport.height,offsetTop:(window as any).visualViewport.offsetTop}:null,scroll:{y:window.scrollY,docEl:(document.documentElement&&{scrollTop:document.documentElement.scrollTop,clientH:document.documentElement.clientHeight,scrollH:document.documentElement.scrollHeight})}}})(),timestamp:Date.now()});
    // #endregion agent log

    const scrollToTop = () => {
      try {
        // Try multiple methods to ensure scrolling works in all contexts
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
        window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
        if (document.documentElement) {
          document.documentElement.style.overflowX = 'hidden';
          document.documentElement.style.overflowY = 'auto';
        }
        document.body.style.overflowX = 'hidden';
        document.body.style.overflowY = 'auto';
        
        // Also try scrolling the root element
        const root = document.getElementById('root');
        if (root) {
          root.scrollTop = 0;
          root.scrollIntoView({ behavior: 'instant', block: 'start' });
        }
        
        // Try scrolling the chess-page element
        const chessPage = document.querySelector('.chess-page');
        if (chessPage) {
          (chessPage as HTMLElement).scrollTop = 0;
          chessPage.scrollIntoView({ behavior: 'instant', block: 'start' });
        }
        
        // Try scrolling chess-content element
        const chessContent = document.querySelector('.chess-content');
        if (chessContent) {
          (chessContent as HTMLElement).scrollTop = 0;
          chessContent.scrollIntoView({ behavior: 'instant', block: 'start' });
        }
      } catch (error) {
        // Silently handle any errors
      }
    };
    
    // Immediate scroll
    scrollToTop();

    // #region agent log (hypothesis H2: chess containers are centered within viewport)
    requestAnimationFrame(() => {
      debugIngest({sessionId:'debug-session',runId:'mobile-topspace-pre',hypothesisId:'H2',location:'ChessPage.tsx:rAF(after scrollToTop)',message:'Post-layout rects (page + home-view + first button)',data:(()=>{const page=document.querySelector('.chess-page-simple') as HTMLElement|null;const home=document.querySelector('.game-stable-layout.home-view') as HTMLElement|null;const panel=document.querySelector('.game-mode-panel-streamlined') as HTMLElement|null;const btn=document.querySelector('.mode-selection-compact button') as HTMLElement|null;const rect=(el:HTMLElement|null)=>el?{top:Math.round(el.getBoundingClientRect().top),left:Math.round(el.getBoundingClientRect().left),w:Math.round(el.getBoundingClientRect().width),h:Math.round(el.getBoundingClientRect().height)}:null;return{page:rect(page),home:rect(home),panel:rect(panel),firstBtn:rect(btn),scrollY:window.scrollY}})(),timestamp:Date.now()});
    });
    // #endregion agent log

    // Also scroll after multiple delays to ensure DOM is ready
    const timeout1 = setTimeout(scrollToTop, 50);
    const timeout2 = setTimeout(scrollToTop, 100);
    const timeout3 = setTimeout(scrollToTop, 300);
    const timeout4 = setTimeout(scrollToTop, 500);
    const timeout5 = setTimeout(scrollToTop, 1000);
    return () => {
      document.body.classList.remove('chess-route');
      clearTimeout(timeout1);
      clearTimeout(timeout2);
      clearTimeout(timeout3);
      clearTimeout(timeout4);
      clearTimeout(timeout5);
    };
  }, []);
  const mediaQueryMatch = useMediaQuery('(max-width: 768px)');
  const capabilities = useMobileCapabilities();

  const isMobile = useMemo(() => {
    if (typeof navigator === 'undefined') {
      return mediaQueryMatch;
    }

    const ua = navigator.userAgent || '';
    const uaMobile =
      /Android|iPhone|iPad|iPod|Windows Phone|Mobile|BlackBerry/i.test(ua) ||
      ((navigator as any).userAgentData?.mobile ?? false);

    const detected =
      uaMobile ||
      (capabilities.isTouchDevice && (mediaQueryMatch || capabilities.screenWidth <= 1024));

    return detected;
  }, [mediaQueryMatch, capabilities]);
  const { address, isConnected } = useAccount();
  const connectionDisplay = useConnectionDisplay();
  const { open } = useAppKitSafe();
  const { disconnect } = useDisconnect();
  // Remount key for practice mode. ChessGame's in-game screen has no exit of its own on
  // desktop (its Leaderboard/How To/Profile/Chess Home menu is gated to isMobile), so the
  // device carries the exit: CHESS HOME remounts the game back to its mode screen.
  const [practiceNonce, setPracticeNonce] = useState(0);
  // CHESS HOME mid-game must ask first, so it is a request the game handles, not a remount.
  const [homeRequest, setHomeRequest] = useState(0);

  const handleClose = () => {
    window.location.href = '/';
  };
  const pvp = ENABLE_ONCHAIN_CHESS && onchainMode;

  // Nothing on the LCD may scroll. Views size themselves to the screen with container units;
  // this is the backstop: if a view is still taller than the screen, zoom it down to fit.
  // offsetHeight is in the element's own (unzoomed) px, so the measurement is stable.
  const lcdRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const lcd = lcdRef.current;
    const fit = fitRef.current;
    if (!lcd || !fit) return;
    // a short interval, not requestAnimationFrame: rAF is paused in hidden tabs/panes and a
    // view can change while hidden; two layout reads every 200ms cost nothing
    const tick = () => {
      const cs = getComputedStyle(lcd);
      const avail = lcd.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 2;
      // Lock the layout width to the screen's unzoomed width. With width:100%, zooming out
      // widened the layout in CSS px, text wrapped less, the view got shorter, the zoom
      // relaxed, the text wrapped more again: iPhone Safari flickered between two scales
      // forever (reproduced in Playwright WebKit, 2026-10-07). A fixed layout width makes
      // the view scale uniformly, so the measurement converges in every engine.
      const innerW = lcd.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const w = `${Math.round(innerW)}px`;
      if (fit.style.width !== w) { fit.style.width = w; fit.style.alignSelf = 'center'; }
      // Dead band: Chromium snaps zoomed font sizes to whole px, so a view's height jumps a
      // few px across a tiny zoom change and a plain "fit exactly" rule flip-flops around
      // the limit. Shrink when overflowing; relax only when there is clear room; else hold.
      const applied = parseFloat(fit.style.zoom || '1') || 1;
      const visual = fit.getBoundingClientRect().height;
      let z = applied;
      if (visual > avail + 1) z = applied * (avail / visual);
      else if (applied < 1 && visual < avail * 0.95) z = Math.min(1, applied * (avail / visual));
      z = Math.max(0.5, z);
      const next = z >= 0.995 ? '' : z.toFixed(3);
      if (next !== (fit.style.zoom || '')) fit.style.zoom = next;
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [pvp]);

  const walletButton = (
    <div style={{ position: 'relative' }}>
      <div 
        onClick={() => {
          if (!connectionDisplay.connected) {
            void open({ view: 'Connect' });
          } else {
            void open({ view: 'Account' });
          }
        }} 
        style={{ 
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          color: connectionDisplay.connected ? 'limegreen' : 'red',
          fontWeight: 'bold'
        }}
      >
        <span style={{
          height: '10px',
          width: '10px',
          borderRadius: '50%',
          backgroundColor: connectionDisplay.connected ? 'limegreen' : 'red',
          marginRight: '8px',
          border: '1px solid black'
        }}></span>
        {connectionDisplay.connected ? `${connectionDisplay.address?.slice(0, 6)}...${connectionDisplay.address?.slice(-4)}` : 'Disconnected'}
      </div>
    </div>
  );

  return (
    <ChessPieceSetProvider>
      <div className={`chess-page-simple ${isMobile ? 'mobile' : 'desktop'}`}>
        {/* moss/remilia background config: halftone shader over one photo + drifting plus texture */}
        <HalftoneBackground src="/assets/background.webp" />
        <div className="lc-pluses" aria-hidden="true" />
        <LinuxNavBar
          walletButton={walletButton}
          connectionStatus={{
            connected: connectionDisplay.connected,
            address: connectionDisplay.address,
            ens: connectionDisplay.ens
          }}
        />
        {/* One device: plastic shell > bezel > LCD screen (everything scrolls inside it) > key deck.
            Grammar measured from mossmossmoss.quest + remilia.net — see LawbChessConsole.css. */}
        <div className="chess-content-simple lc-page">
          <div className="lc-device">
            <div className="lc-bezel">
              <div className="lc-bezel-label">
                <span><i className="lc-led" />Lawb Chess</span>
                <span>{pvp ? 'PvP · on-chain' : 'Practice · vs Clawb'}</span>
              </div>
              <div className="lc-screen">
                <div className="lc-lcd" ref={lcdRef}>
                  <div className="lc-fit" ref={fitRef}>
                  {pvp ? (
                    <Suspense fallback={<div style={{ padding: 20 }}>Loading on-chain chess…</div>}>
                      <OnchainChessEntry />
                    </Suspense>
                  ) : (
                    <ChessGame
                      key={practiceNonce}
                      onClose={handleClose}
                      isMobile={isMobile}
                      onBackToModeSelect={() => setPracticeNonce((n) => n + 1)}
                      homeRequest={homeRequest}
                      onOpenPvp={ENABLE_ONCHAIN_CHESS ? () => setOnchainMode(true) : undefined}
                    />
                  )}
                  </div>
                </div>
                <div className="lc-status">
                  {pvp
                    ? (connectionDisplay.connected
                      ? 'PvP: create a wager or open a code · winner takes the pot'
                      : 'CONNECT: wallet · then create a wager or open a code')
                    : 'PRACTICE: vs Clawb · no wallet needed · PvP: on-chain wagers'}
                </div>
              </div>
            </div>
            <div className="lc-deck">
              {ENABLE_ONCHAIN_CHESS && (
                <div className="lc-key">
                  <button type="button" className={`lc-pill ${pvp ? 'on' : ''}`} onClick={() => setOnchainMode(true)}>PvP</button>
                  <span className="lc-pill-label">wagers</span>
                </div>
              )}
              <div className="lc-key">
                <button type="button" className={`lc-pill ${!pvp ? 'on' : ''}`} onClick={() => setOnchainMode(false)}>Practice</button>
                <span className="lc-pill-label">vs Clawb</span>
              </div>
              {!pvp && (
                <div className="lc-key">
                  <button type="button" className="lc-pill" onClick={() => setHomeRequest((n) => n + 1)}>
                    Chess Home
                  </button>
                  <span className="lc-pill-label">leave game</span>
                </div>
              )}
              {/* the key says what pressing it DOES: Connect when out, Disconnect when in.
                  Wallet details are on the navbar wallet button, which opens the account view. */}
              <div className="lc-key">
                <button
                  type="button"
                  className={`lc-pill ${connectionDisplay.connected ? 'on' : ''}`}
                  onClick={() => {
                    if (connectionDisplay.connected) disconnect();
                    else void open({ view: 'Connect' });
                  }}
                >{connectionDisplay.connected ? 'Disconnect' : 'Connect'}</button>
                <span className="lc-pill-label">
                  {connectionDisplay.connected
                    ? `${connectionDisplay.address?.slice(0, 6)}…${connectionDisplay.address?.slice(-4)}`
                    : 'wallet'}
                </span>
              </div>
            </div>
            <div className="lc-brand">Lawb Chess · LC-01</div>
          </div>
        </div>
        
        {showChessPieceInfo && (
          <Popup 
            id="chess-piece-info-popup" 
            isOpen={true} 
            onClose={() => {
              console.log('[CHESSPAGE] Closing Chess Piece Info popup');
              setShowChessPieceInfo(false);
            }} 
            onMinimize={() => {
              console.log('[CHESSPAGE] Minimizing Chess Piece Info popup');
              setShowChessPieceInfo(false);
            }} 
            title="Chess Piece Info" 
            initialPosition={isMobile ? { x: 16, y: 16 } : { x: 100, y: 100 }} 
            initialSize={isMobile ? { width: 'calc(100vw - 32px)', height: 'calc(100vh - 100px)' } : { width: 400, height: 500 }} 
            zIndex={999998}
          >
            <Suspense fallback={<div>Loading...</div>}>
              <ChessPieceInfo isMobile={isMobile} />
            </Suspense>
          </Popup>
        )}
      </div>
    </ChessPieceSetProvider>
  );
};

/** Top-level route component. (Spectator mode removed with the classic Firebase PvP path —
 *  on-chain games are publicly readable from the contract; a contract spectator can be built
 *  against OnchainChessGame's read path if ever wanted.) */
const ChessPage: React.FC = () => {
  return <ChessPageConnected />;
};

export default ChessPage;
