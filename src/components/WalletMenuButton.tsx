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
        <div
          data-wallet-menu="1"
          style={{
            position: 'fixed',
            bottom: `${Math.max(4, window.innerHeight - (rect?.top ?? 0) + 4)}px`,
            right: `${Math.max(4, window.innerWidth - (rect?.right ?? window.innerWidth))}px`,
            background: '#c0c0c0',
            border: '2px outset #fff',
            padding: '4px',
            zIndex: 2147483000,
            minWidth: '120px',
          }}
        >
          <button
            onClick={doDisconnect}
            style={{
              display: 'block',
              width: '100%',
              padding: isMobile ? '10px 8px' : '4px 8px',
              minHeight: isMobile ? 44 : undefined,
              background: '#c0c0c0',
              border: '2px outset #fff',
              cursor: 'pointer',
              fontSize: '12px',
              textAlign: 'left',
            }}
          >
            Disconnect
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
};

export default WalletMenuButton;
