// Lawb Chess handheld — shared LCD tokens + primitives for the on-chain chess UI.
// One source of truth for the lobby, board, sidebar, game screen, and result overlay.
//
// Grammar (measured 2026-09-18 from mossmossmoss.quest styles.css + remilia.net index css):
//   LCD screen  #c6d19c, ink #1b3320, mid #587f3e, one accent #7b2a4d (moss --btn)
//   font        'Jersey 10' pixel face everywhere (moss), Courier fallback
//   modules     2px solid ink border, inverted header strip (moss .menu-item.on / remilia
//               module header), 0 radius, no drop shadows on the LCD
//   selection   inverted (bg ink, text lcd) — never glows
// Fills are still applied as inline `backgroundImage` (solid()) so the site's dark-mode
// universal rule (ThemeToggle.css) can never black them out.

import React from 'react';

export const LCD = '#c6d19c';
export const LCD_DARK = '#1b3320';
export const LCD_MID = '#587f3e';
export const LCD_WELL = '#b9c58f';
export const LCD_ACCENT = '#7b2a4d';
export const FONT = "'Jersey 10', 'Courier New', Courier, monospace";
export const MONO = FONT;

export const oc = {
  panel: 'none',
  card: 'none',
  inset: `linear-gradient(${LCD_WELL}, ${LCD_WELL})`,
  chipOff: 'none',
  cyan: LCD_DARK, gold: LCD_ACCENT, ink: LCD_DARK, muted: LCD_MID, muted2: LCD_MID,
  blue: LCD_DARK, red: LCD_ACCENT,
  line: LCD_MID, line2: LCD_DARK,
  goldline: LCD_ACCENT, redline: LCD_ACCENT,
} as const;

/** A flat fill that still counts as an inline background-image (theme-nuke exempt). */
export const solid = (c: string): string => `linear-gradient(${c}, ${c})`;

const keyFont: React.CSSProperties = {
  fontFamily: FONT, fontWeight: 400, fontSize: 19, lineHeight: 1.05, letterSpacing: '.08em', textTransform: 'uppercase',
};

/* ---- buttons: LCD menu rows. Primary = inverted (selected row), secondary = outlined,
        ghost = underlined link, danger = outlined in the one accent. ---- */
export const ocBtnPrimary: React.CSSProperties = {
  ...keyFont, border: `2px solid ${LCD_DARK}`, cursor: 'pointer', borderRadius: 0, padding: '6px 14px',
  color: LCD, backgroundImage: solid(LCD_DARK), boxShadow: 'none',
};
export const ocBtnSecondary: React.CSSProperties = {
  ...keyFont, border: `2px solid ${LCD_DARK}`, cursor: 'pointer', borderRadius: 0, padding: '6px 14px',
  color: LCD_DARK, backgroundImage: solid(LCD),
};
export const ocBtnGhost: React.CSSProperties = {
  ...keyFont, border: 0, cursor: 'pointer', borderRadius: 0, padding: '6px 8px', letterSpacing: '.04em',
  color: LCD_MID, backgroundImage: 'none', backgroundColor: 'transparent', textDecoration: 'underline', textUnderlineOffset: '.12em',
};
export const ocBtnDanger: React.CSSProperties = {
  ...keyFont, border: `2px solid ${LCD_ACCENT}`, cursor: 'pointer', borderRadius: 0, padding: '6px 14px',
  color: LCD_ACCENT, backgroundImage: solid(LCD),
};

export const ocInput = (): React.CSSProperties => ({
  flex: 1, minWidth: 0, backgroundImage: oc.inset, border: `2px solid ${LCD_DARK}`, borderRadius: 0,
  color: LCD_DARK, fontFamily: FONT, fontSize: 19, padding: '6px 9px', outline: 'none',
});

export const ocChip = (on: boolean, accent: string = LCD_DARK): React.CSSProperties => ({
  ...keyFont, display: 'inline-flex', alignItems: 'center', gap: 7, padding: '4px 10px', borderRadius: 0,
  cursor: 'pointer', fontSize: 18,
  color: on ? LCD : LCD_DARK,
  backgroundImage: on ? solid(accent) : solid(LCD),
  border: `2px solid ${accent}`,
  boxShadow: 'none',
});

/* ---- small components ---- */
export const FieldLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div style={{ fontFamily: FONT, fontSize: 15, letterSpacing: '.12em',
    textTransform: 'uppercase', color: LCD_MID, marginBottom: 5 }}>{children}</div>
);

export const TokenGlyph: React.FC<{ on: boolean; char: string }> = ({ on, char }) => (
  <span style={{ width: 16, height: 16, display: 'grid', placeItems: 'center', fontSize: 12, fontFamily: FONT,
    color: on ? LCD_DARK : LCD,
    backgroundImage: on ? solid(LCD) : solid(LCD_DARK) }}>{char}</span>
);

/** LCD module: 2px ink border with an inverted title strip (remilia module header / moss selected row). */
export const OcModule: React.FC<{ title: React.ReactNode; right?: React.ReactNode; style?: React.CSSProperties; children: React.ReactNode }> =
  ({ title, right, style, children }) => (
    <div style={{ border: `2px solid ${LCD_DARK}`, backgroundImage: 'none', ...style }}>
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        backgroundImage: solid(LCD_DARK), color: LCD, padding: '3px 10px',
        fontFamily: FONT, fontSize: 18, letterSpacing: '.1em', textTransform: 'uppercase', lineHeight: 1.1,
      }}>
        <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
        {right}
      </div>
      <div style={{ padding: 12 }}>{children}</div>
    </div>
  );

/** LCD screen header: view title + right-side readouts, ruled off like moss .lcd-status. */
export const OcArenaHeader: React.FC<{ title?: React.ReactNode; right?: React.ReactNode }> = ({ title = 'Lobby', right }) => (
  <div style={{
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap',
    borderBottom: `2px solid ${LCD_DARK}`, paddingBottom: 6, width: '100%', boxSizing: 'border-box',
  }}>
    <div style={{ fontFamily: FONT, fontSize: 28, letterSpacing: '.1em', textTransform: 'uppercase', color: LCD_DARK, lineHeight: 1 }}>
      ▶ {title}
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>{right}</div>
  </div>
);

/** Bracketed LCD readout. `tone` gold = attention (accent), cyan/muted = ink. */
export const OcPill: React.FC<{ tone?: 'cyan' | 'gold' | 'muted'; children: React.ReactNode }> = ({ tone = 'muted', children }) => {
  const c = tone === 'gold' ? LCD_ACCENT : LCD_DARK;
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: FONT, fontSize: 16, letterSpacing: '.08em',
      textTransform: 'uppercase', padding: '1px 8px', color: c, backgroundImage: solid(LCD), border: `2px solid ${c}`,
    }}>
      <span style={{ width: 6, height: 6, backgroundImage: solid(c) }} />
      {children}
    </span>
  );
};
