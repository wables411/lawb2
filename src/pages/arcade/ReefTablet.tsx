import React from 'react';
import './reefTablet.css';

/**
 * Reef Run dive tablet: clear Y2K plastic housing (ice tint, the board and screw posts visible
 * through it), bolted corners, a lanyard lug, an LCD in the Lawb Chess handheld grammar, and
 * sealed push-button plungers. Owner-approved mock 2026-12-01. The menu and the game over screen
 * both render inside it; every view is a set of LCD modules (2px ink border, inverted title).
 */

export type TabletKey = {
  glyph: string;
  name: string;
  sub: string;
  on?: boolean;
  onPress: () => void;
  aria?: string;
};

export function ReefTablet({
  screenLabel,
  status,
  keys,
  children,
}: {
  screenLabel: string;
  status?: React.ReactNode;
  keys: TabletKey[];
  children: React.ReactNode;
}) {
  return (
    <div className="rt-device">
      <span className="rt-bolt rt-bolt-tl" aria-hidden />
      <span className="rt-bolt rt-bolt-tr" aria-hidden />
      <span className="rt-bolt rt-bolt-bl" aria-hidden />
      <span className="rt-bolt rt-bolt-br" aria-hidden />
      <span className="rt-lug" aria-hidden />
      <div className="rt-bezel">
        <div className="rt-bezel-label">
          <span><i className="rt-led" />Reef Run</span>
          <span>{screenLabel}</span>
        </div>
        <div className="rt-screen">
          <div className="rt-lcd">{children}</div>
          {status ? <div className="rt-status">{status}</div> : null}
        </div>
      </div>
      <div className="rt-deck">
        {keys.map((k) => (
          <div className="rt-key" key={k.name}>
            <button
              type="button"
              className={`rt-plunger${k.on ? ' on' : ''}`}
              onClick={k.onPress}
              aria-label={k.aria ?? k.name}
              aria-pressed={k.on}
            >
              {k.glyph}
            </button>
            <span className="rt-key-name">{k.name}</span>
            <span className="rt-key-sub">{k.sub}</span>
          </div>
        ))}
      </div>
      <div className="rt-brand">Reef Run · RR-2K5 · rated 200 m</div>
    </div>
  );
}

/** LCD module: 2px ink border, inverted bilingual title strip. */
export function RtModule({
  title,
  right,
  className,
  children,
}: {
  title: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`rt-mod${className ? ` ${className}` : ''}`}>
      <div className="rt-mod-t">
        <span>{title}</span>
        {right ? <span>{right}</span> : null}
      </div>
      <div className="rt-mod-b">{children}</div>
    </div>
  );
}
