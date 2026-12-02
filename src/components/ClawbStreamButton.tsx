import React, { forwardRef, useImperativeHandle, useState } from 'react';
import { CLAWB_STREAM_DANCE_GIF, CLAWB_STREAM_IDLE_GIF } from '../config/lawbIsolatedGifs';

export interface ClawbStreamButtonHandle {
  triggerDance: () => void;
}

const IDLE_GIF = CLAWB_STREAM_IDLE_GIF;
const DANCE_GIF = CLAWB_STREAM_DANCE_GIF;

const ClawbStreamButton = forwardRef<ClawbStreamButtonHandle>((_props, ref) => {
  const [isDanceMode, setIsDanceMode] = useState(false);

  useImperativeHandle(ref, () => ({
    triggerDance: () => setIsDanceMode(true),
  }));

  return (
    <div
      style={{
        position: 'fixed',
        right: 14,
        bottom: 48,
        width: 182,
        zIndex: 9998,
        userSelect: 'none',
      }}
    >
      <button
        type="button"
        onClick={() => setIsDanceMode(true)}
        onFocus={(event) => event.currentTarget.blur()}
        title="Clawb"
        style={{
          border: 'none',
          outline: 'none',
          background: 'transparent',
          padding: 0,
          margin: 0,
          cursor: 'pointer',
          width: '100%',
          WebkitTapHighlightColor: 'transparent',
        }}
      >
        <img
          src={isDanceMode ? DANCE_GIF : IDLE_GIF}
          alt="Clawb button"
          style={{
            width: '100%',
            display: 'block',
            filter: 'drop-shadow(0 8px 10px rgba(0, 0, 0, 0.35))',
          }}
        />
      </button>
    </div>
  );
});

ClawbStreamButton.displayName = 'ClawbStreamButton';

export default ClawbStreamButton;
