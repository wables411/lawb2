import React, { useState, useEffect, lazy, Suspense } from 'react';
import { createUseStyles } from 'react-jss';
import { useNavigate, useLocation } from 'react-router-dom';
import { ThemeToggle } from './ThemeToggle';
import { useConnectionDisplay } from '../hooks/useConnectionDisplay';
import { IdentityStrip } from './IdentityStrip';

// Lazy: the chat (and its Firebase listeners) must cost nothing until the user
// actually opens it — see the hosting-cost guardrail. Same pattern as
// OnchainChessGame's chat.
const ChessChat = lazy(() => import('./ChessChat').then((m) => ({ default: m.ChessChat })));

interface LinuxNavBarStyleProps {
  isOpen: boolean;
  isMobile?: boolean;
}

const useStyles = createUseStyles({
  navbar: {
    position: 'fixed',
    left: 0,
    bottom: 0,
    width: '100%',
    height: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? 50 : 36,
    minHeight: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? 50 : 36,
    background: 'linear-gradient(to bottom, #4a5568, #2d3748)',
    borderTop: '1px solid #1a202c',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 999999, // Highest z-index to ensure navbar is always on top of everything
    paddingLeft: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '8px' : '12px',
    paddingRight: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '8px' : '12px',
    boxSizing: 'border-box',
    boxShadow: '0 -2px 8px rgba(0, 0, 0, 0.3)',
    fontFamily: 'DejaVu Sans, Liberation Sans, Arial, sans-serif',
    fontSize: '12px',
  },
  leftSection: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    // Left and right take equal space so the center section sits on the true center
    // (the wallet cluster is wider than the Applications button).
    // Phones keep the old auto/shrink split: a 1/3 share clips the wallet pill at 375px.
    flex: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '0 0 auto' : '1 1 0',
    minWidth: 0,
  },
  centerSection: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    flex: '1 1 0',
    justifyContent: 'center',
  },
  rightSection: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    // Phones: this section used to run 60px past the screen edge (wallet pill + clock
    // never shrank). Let it shrink and ellipsize instead.
    minWidth: 0,
    flex: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '0 1 auto' : '1 1 0',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  menuButton: {
    background: 'linear-gradient(to bottom, #5a6578, #4a5568)',
    border: '1px solid #2d3748',
    borderRadius: '4px',
    color: '#e2e8f0',
    padding: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '8px 12px' : '6px 10px',
    minWidth: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '44px' : 'auto',
    minHeight: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '44px' : 'auto',
    cursor: 'pointer',
    fontSize: '12px',
    fontFamily: 'DejaVu Sans, Liberation Sans, Arial, sans-serif',
    fontWeight: '500',
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    touchAction: 'manipulation',
    WebkitTapHighlightColor: 'transparent',
    boxSizing: 'border-box',
    '&:hover': {
      background: 'linear-gradient(to bottom, #6a7588, #5a6578)',
      borderColor: '#4a5568',
    },
    '&:active': {
      background: 'linear-gradient(to bottom, #4a5568, #3a4558)',
      borderColor: '#2d3748',
    },
  },
  navButton: {
    background: 'transparent',
    border: 'none',
    borderRadius: '4px',
    color: '#cbd5e0',
    padding: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '8px 12px' : '6px 10px',
    minWidth: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '44px' : 'auto',
    minHeight: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '44px' : 'auto',
    cursor: 'pointer',
    fontSize: '12px',
    fontFamily: 'DejaVu Sans, Liberation Sans, Arial, sans-serif',
    fontWeight: '500',
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    touchAction: 'manipulation',
    WebkitTapHighlightColor: 'transparent',
    boxSizing: 'border-box',
    '&:hover': {
      background: 'rgba(255, 255, 255, 0.1)',
      color: '#ffffff',
    },
    '&.active': {
      background: 'rgba(66, 153, 225, 0.3)',
      color: '#90cdf4',
      borderBottom: '2px solid #4299e1',
    },
  },
  menu: {
    // Fixed (viewport-anchored) so the menu always sits just above the navbar,
    // even when the page is scrolled — absolute positioning let it drift over
    // the bar and block the ☰ button that closes it.
    position: 'fixed',
    bottom: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '58px' : '44px',
    left: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '8px' : '12px',
    right: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '8px' : 'auto',
    background: '#2d3748',
    border: '1px solid #1a202c',
    borderRadius: '6px',
    padding: '4px',
    display: ({ isOpen }: LinuxNavBarStyleProps) => (isOpen ? 'block' : 'none'),
    zIndex: 999999, // Match navbar z-index to ensure menu is also on top
    maxHeight: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? 'calc(100vh - 130px)' : '500px',
    maxWidth: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? 'none' : '280px',
    overflowY: 'auto',
    minWidth: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '0' : '280px',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)',
  },
  menuBackdrop: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.35)',
    zIndex: 999998, // Just under the menu/navbar — tap anywhere outside to close
  },
  menuCloseRow: {
    display: 'flex',
    justifyContent: 'flex-end',
    borderBottom: '1px solid #4a5568',
    marginBottom: '4px',
  },
  menuCloseButton: {
    background: 'transparent',
    border: 'none',
    color: '#e2e8f0',
    fontSize: '16px',
    padding: '10px 16px',
    minHeight: '44px',
    minWidth: '44px',
    cursor: 'pointer',
    touchAction: 'manipulation',
    WebkitTapHighlightColor: 'transparent',
  },
  menuItem: {
    padding: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '12px 16px' : '10px 14px',
    minHeight: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '44px' : 'auto',
    color: '#e2e8f0',
    textDecoration: 'none',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    fontSize: '13px',
    fontFamily: 'DejaVu Sans, Liberation Sans, Arial, sans-serif',
    width: '100%',
    textAlign: 'left',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    borderRadius: '4px',
    touchAction: 'manipulation',
    WebkitTapHighlightColor: 'transparent',
    boxSizing: 'border-box',
    '&:hover': {
      background: 'rgba(255, 255, 255, 0.1)',
      color: '#ffffff',
    },
    '&:active': {
      background: 'rgba(255, 255, 255, 0.15)',
    },
  },
  menuSeparator: {
    height: '1px',
    background: '#4a5568',
    margin: '4px 0',
    border: 'none',
  },
  statusIndicator: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '6px 10px' : '4px 8px',
    borderRadius: '4px',
    background: 'rgba(0, 0, 0, 0.2)',
    fontSize: '11px',
    color: '#cbd5e0',
    minWidth: 0,
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
  },
  statusDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    border: '1px solid rgba(0, 0, 0, 0.3)',
  },
  clock: {
    padding: ({ isMobile }: LinuxNavBarStyleProps) => isMobile ? '6px 10px' : '4px 8px',
    background: 'rgba(0, 0, 0, 0.2)',
    borderRadius: '4px',
    fontSize: '11px',
    fontFamily: 'monospace',
    color: '#cbd5e0',
    display: 'flex',
    alignItems: 'center',
    minWidth: '60px',
    justifyContent: 'center',
  },
});

interface LinuxNavBarProps {
  walletButton?: React.ReactNode;
  /** Optional override - when not provided, uses useConnectionDisplay (single source of truth) */
  connectionStatus?: {
    connected: boolean;
    address?: string;
    ens?: string;
  };
  onClawbClick?: () => void;
  /** Legacy optional callbacks kept for compatibility with existing callers. */
  onOpenProfile?: () => void;
  onOpenLeaderboard?: () => void;
  /** Open UwU popup */
  onOpenUwU?: () => void;
}

const LinuxNavBar: React.FC<LinuxNavBarProps> = ({
  walletButton,
  connectionStatus: connectionStatusProp,
  onClawbClick,
  onOpenUwU,
}) => {
  // Single source of truth: useConnectionDisplay handles reconnecting state to avoid navbar/Reown modal mismatch
  const connectionDisplay = useConnectionDisplay(connectionStatusProp?.ens);
  const connectionStatus = connectionDisplay;
  
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
  const classes = useStyles({ isOpen: isMenuOpen, isMobile });

  useEffect(() => {
    const interval = window.setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => window.clearInterval(interval);
  }, []);

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  };

  const handleMenuClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsMenuOpen(!isMenuOpen);
  };

  const handleMenuLinkClick = (path?: string, action?: () => void) => {
    setIsMenuOpen(false);
    if (action) {
      action();
    } else if (path) {
      navigate(path);
    }
  };

  const isActive = (path: string) => {
    return location.pathname === path || location.pathname.startsWith(path + '/');
  };

  return (
    <>
      <div className={classes.navbar}>
        <div className={classes.leftSection}>
          <button className={classes.menuButton} onClick={handleMenuClick} type="button">
            <span>☰</span>
            <span>Applications</span>
          </button>
        </div>
        
        <div className={classes.centerSection}>
          <button
            className={`${classes.navButton} ${isActive('/') ? 'active' : ''}`}
            onClick={() => navigate('/')}
            type="button"
          >
            Home
          </button>
          <button
            className={classes.navButton}
            onClick={() => setIsChatOpen((open) => !open)}
            type="button"
            aria-label="Toggle chat"
          >
            Chat
          </button>
          {onClawbClick && (
            <button
              className={classes.navButton}
              onClick={onClawbClick}
              type="button"
              aria-label="Clawb - click to change animation"
            >
              Clawb
            </button>
          )}
        </div>
        
        <div className={classes.rightSection}>
          <div className={classes.statusIndicator}>
            <div
              className={classes.statusDot}
              style={{
                backgroundColor: connectionStatus.connected ? '#48bb78' : '#f56565',
              }}
            />
            {walletButton || (
              <span style={{ fontSize: '11px' }}>
                {connectionStatus.connected ? 'Connected' : 'Disconnected'}
              </span>
            )}
            {/* ● wallet → ● signed in → ● RemiliaNET, with the next step as a button.
                Desktop only: the 375px taskbar has no room beside the wallet pill, and
                mobile gets the same strip on the setup card and the profile popup. */}
            {!isMobile && <IdentityStrip variant="compact" />}
          </div>
          {!isMobile && (
            <div className={classes.clock}>
              {formatTime(currentTime)}
            </div>
          )}
        </div>
      </div>
      
      {isChatOpen && (
        <Suspense fallback={null}>
          <ChessChat isOpen onMinimize={() => setIsChatOpen(false)} isMobile={isMobile} />
        </Suspense>
      )}

      {isMenuOpen && (
        <div className={classes.menuBackdrop} onClick={() => setIsMenuOpen(false)} />
      )}
      {isMenuOpen && (
        <div className={classes.menu} onClick={(e) => e.stopPropagation()}>
          {isMobile && (
            <div className={classes.menuCloseRow}>
              <button
                type="button"
                className={classes.menuCloseButton}
                onClick={() => setIsMenuOpen(false)}
                aria-label="Close menu"
              >
                ✕
              </button>
            </div>
          )}
          <button
            className={classes.menuItem}
            onClick={() => handleMenuLinkClick('/')}
          >
            <span>🏠</span>
            <span>Home</span>
          </button>
          {onOpenUwU && (
            <button
              type="button"
              className={classes.menuItem}
              onClick={() => handleMenuLinkClick(undefined, onOpenUwU)}
            >
              <span>🦄</span>
              <span>UwU 🦄</span>
            </button>
          )}
          <hr className={classes.menuSeparator} />
          <a
            href="https://t.me/tickerlawb"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>📱</span>
            <span>Telegram</span>
          </a>
          <a
            href="https://x.com/lawbstation"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>🐦</span>
            <span>LawbStation Twitter</span>
          </a>
          <a
            href="https://x.com/lawbnexus"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>🐦</span>
            <span>LawbNexus Twitter</span>
          </a>
          <a
            href="https://opensea.io/collection/lawb-lore"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span><img src="/images/lawblore.gif" alt="Lawb Lore" style={{ width: '16px', height: '16px', objectFit: 'contain' }} /></span>
            <span>Lawb Lore</span>
          </a>
          <a
            href="https://discord.gg/JdkzUHYmMy"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>💬</span>
            <span>Discord</span>
          </a>
          <a
            href="https://www.geckoterminal.com/solana/pools/DTxVuYphEobWo66afEfP9MfGt2E14C6UfeXnvXWnvep?embed=1&info=1&swaps=0&grayscale=0&light_chart=0&chart_type=market_cap&resolution=15m"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>📈</span>
            <span>GeckoTerminal</span>
          </a>
          <a
            href="https://v2.nftx.io/vault/0xdb98a1ae711d8bf186a8da0e81642d81e0f86a05/info/"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>🦞</span>
            <span>NFTX - Lawbsters</span>
          </a>
          <a
            href="https://purity.finance/lawb"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>💧</span>
            <span>Purity</span>
          </a>
          <a
            href="https://uwu.pro/memoji/ulawb"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>🦄</span>
            <span>UwU LAWB</span>
          </a>
          <a
            href="https://store.fun/lawbshop"
            target="_blank"
            rel="noopener noreferrer"
            className={classes.menuItem}
            onClick={() => setIsMenuOpen(false)}
          >
            <span>🛍️</span>
            <span>Lawb.Shop</span>
          </a>
          <hr className={classes.menuSeparator} />
          <div style={{ padding: '8px 14px' }}>
            <ThemeToggle />
          </div>
        </div>
      )}
    </>
  );
};

export default LinuxNavBar;



