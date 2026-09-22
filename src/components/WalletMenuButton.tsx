// The taskbar wallet control: shows the connected address, opens the connect modal when
// signed out, and drops a Disconnect menu when signed in.
//
// ONE component for both shells. The desktop and phone taskbars each grew their own copy of
// this indicator; the phone's never got a click handler at all (its `disconnect` was declared
// and unused), so there was no way to disconnect on a phone, and the desktop's menu was
// invisible because the taskbar clips overflow. Both are fixed here, once.
//
// The menu is rendered in a PORTAL, not as an absolutely-positioned child: the taskbar's
// right section and its status pill are both `overflow: hidden` (they stop the wallet pill
// pushing a 375px taskbar off-screen), which clipped the menu to nothing.

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDisconnect as useAppKitDisconnect } from '@reown/appkit/react';
import { useDisconnect as useWagmiDisconnect } from 'wagmi';
import { useAppKitSafe } from '../hooks/useAppKitSafe';
import { useConnectionDisplay } from '../hooks/useConnectionDisplay';

const MENU_CSS = `
.lawb-wm-menu {
  position: fixed;
  min-width: 168px;
  padding: 4px;
  background: linear-gradient(to bottom, #4a5568, #2d3748);
  border: 1px solid #1a202c;
  border-radius: 4px;
  box-shadow: 0 -4px 14px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  font-family: 'DejaVu Sans', 'Liberation Sans', Arial, sans-serif;
  font-size: 12px;
  z-index: 2147483000;
}
.lawb-wm-addr {
  display: block;
  padding: 5px 9px 6px;
  color: #a0aec0;
  font-size: 11px;
  letter-spacing: 0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lawb-wm-rule { height: 1px; margin: 2px 5px; background: rgba(255, 255, 255, 0.1); }
.lawb-wm-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  box-sizing: border-box;
  padding: 7px 9px;
  background: transparent;
  border: 0;
  border-radius: 3px;
  color: #cbd5e0;
  font: inherit;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.lawb-wm-item:hover { background: rgba(255, 255, 255, 0.1); color: #ffffff; }
.lawb-wm-item:active { background: rgba(255, 255, 255, 0.06); }
.lawb-wm-item.is-danger { color: #feb2b2; }
.lawb-wm-item.is-danger:hover { background: rgba(245, 101, 101, 0.18); color: #fff5f5; }
.lawb-wm-dot { width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto; background: currentColor; }
@media (max-width: 768px) {
  .lawb-wm-menu { min-width: 190px; }
  .lawb-wm-item { padding: 12px 10px; min-height: 44px; font-size: 13px; }
}
`;

export interface WalletMenuButtonProps {
  /** desktop taskbar = bold green/red address; phone taskbar = dot + muted label */
  variant?: 'desktop' | 'mobile';
}

export const WalletMenuButton: React.FC<WalletMenuButtonProps> = ({ variant = 'desktop' }) => {
  const connectionDisplay = useConnectionDisplay();
  const { open } = useAppKitSafe();
  const { disconnect: disconnectAppKit } = useAppKitDisconnect();
  const { disconnect: disconnectEvm } = useWagmiDisconnect();
  const [showMenu, setShowMenu] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  // never let the menu get stuck open
  useEffect(() => {
    if (!showMenu) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('[data-wallet-menu="1"]') || anchorRef.current?.contains(t as Node)) return;
      setShowMenu(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowMenu(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showMenu]);

  const isMobile = variant === 'mobile';
  const label = connectionDisplay.connected
    ? (isMobile
      ? (connectionDisplay.ens || `${connectionDisplay.address?.slice(0, 6)}...${connectionDisplay.address?.slice(-4)}`)
      : `${connectionDisplay.namespace === 'solana' ? 'SOL ' : ''}${connectionDisplay.address?.slice(0, 6)}...${connectionDisplay.address?.slice(-4)}`)
    : 'Disconnected';

  const doDisconnect = () => {
    if (connectionDisplay.namespace === 'solana') void disconnectAppKit({ namespace: 'solana' });
    else if (connectionDisplay.namespace === 'eip155') disconnectEvm();
    else void disconnectAppKit();
    setShowMenu(false);
  };

  const rect = showMenu ? anchorRef.current?.getBoundingClientRect() : undefined;

  return (
    <div style={{ position: 'relative' }}>
      <div
        ref={anchorRef}
        role="button"
        tabIndex={0}
        title={connectionDisplay.connected ? 'Wallet — click to disconnect' : 'Connect a wallet'}
        onClick={() => {
          if (!connectionDisplay.connected) void open({ view: 'Connect' });
          else setShowMenu((v) => !v);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          if (!connectionDisplay.connected) void open({ view: 'Connect' });
          else setShowMenu((v) => !v);
        }}
        style={{
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          fontWeight: isMobile ? 400 : 'bold',
          fontSize: isMobile ? '11px' : undefined,
          color: isMobile ? '#cbd5e0' : (connectionDisplay.connected ? 'limegreen' : 'red'),
        }}
      >
        <span style={{
          height: '10px',
          width: '10px',
          borderRadius: '50%',
          backgroundColor: connectionDisplay.connected ? (isMobile ? '#48bb78' : 'limegreen') : (isMobile ? '#f56565' : 'red'),
          marginRight: '8px',
          border: '1px solid black',
          display: 'inline-block',
          flex: '0 0 auto',
        }} />
        {label}
      </div>

      {connectionDisplay.connected && showMenu && createPortal(
        <>
          <style>{MENU_CSS}</style>
          <div
            data-wallet-menu="1"
            className="lawb-wm-menu"
            role="menu"
            style={{
              bottom: `${Math.max(4, window.innerHeight - (rect?.top ?? 0) + 6)}px`,
              right: `${Math.max(6, window.innerWidth - (rect?.right ?? window.innerWidth))}px`,
            }}
          >
            <span className="lawb-wm-addr">{connectionDisplay.address}</span>
            <div className="lawb-wm-rule" />
            <button
              type="button"
              role="menuitem"
              className="lawb-wm-item"
              onClick={() => {
                if (connectionDisplay.address) void navigator.clipboard?.writeText(connectionDisplay.address).catch(() => undefined);
                setShowMenu(false);
              }}
            >
              <span className="lawb-wm-dot" style={{ background: '#90cdf4' }} />
              Copy address
            </button>
            <button
              type="button"
              role="menuitem"
              className="lawb-wm-item is-danger"
              onClick={doDisconnect}
            >
              <span className="lawb-wm-dot" style={{ background: '#f56565' }} />
              Disconnect
            </button>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
};

export default WalletMenuButton;
