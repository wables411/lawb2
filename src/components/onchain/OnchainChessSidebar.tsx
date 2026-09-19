// Sidebar for the on-chain game: move history, players + on-chain ELO, and piece-set picker.
// Presentational (data via props); the piece picker uses the shared ChessPieceSetContext so
// the choice applies to the board immediately. Styled with the shared deep-sea tokens.

import React, { useState } from 'react';
import { CHESS_PIECE_SETS } from '../../config/chessPieceSets';
import { useChessPieceSet } from '../../contexts/ChessPieceSetContext';
import type { OnchainMove } from '../../hooks/useOnchainChessMoves';
import { oc, solid, ocBtnSecondary, FONT, LCD, LCD_DARK } from './onchainUi';

type Tab = 'moves' | 'players' | 'pieces';

export interface OnchainChessSidebarProps {
  moves: OnchainMove[];
  /** when omitted (e.g. local sandbox), the Players tab is hidden */
  players?: {
    white: `0x${string}`;
    black: `0x${string}`;
    eloWhite?: number;
    eloBlack?: number;
    wagerLabel: string;
    statusText: string;
    /** lowercased connected address, to mark "you" */
    me?: string;
  };
  /** open a player's Lawb ID / profile */
  onViewProfile?: (address: `0x${string}`) => void;
}

const ZERO = '0x0000000000000000000000000000000000000000';
const short = (a: string) => (a && a !== ZERO ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');

export const OnchainChessSidebar: React.FC<OnchainChessSidebarProps> = ({ moves, players, onViewProfile }) => {
  const [tab, setTab] = useState<Tab>('moves');
  const { currentPieceSet, setCurrentPieceSet } = useChessPieceSet();
  const tabs: Tab[] = players ? ['moves', 'players', 'pieces'] : ['moves', 'pieces'];

  const rows: { n: number; w?: string; b?: string }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({ n: i / 2 + 1, w: moves[i]?.san, b: moves[i + 1]?.san });
  }
  const youTag = (addr: string) => (players?.me && addr.toLowerCase() === players.me ? ' · you' : '');

  return (
    <div style={{
      width: 'min(92vw, 280px)', display: 'flex', flexDirection: 'column', gap: 8,
      fontFamily: FONT, color: oc.ink,
    }}>
      {/* tab strip */}
      <div style={{ display: 'flex', gap: 0, backgroundImage: 'none', border: `2px solid ${oc.line2}`, padding: 0 }}>
        {tabs.map((t) => {
          const on = tab === t;
          return (
            <button key={t} onClick={() => setTab(t)} style={{
              flex: 1, border: 0, cursor: 'pointer', borderRadius: 0, padding: '5px 4px', fontFamily: FONT,
              fontSize: 17, letterSpacing: '.08em', textTransform: 'uppercase',
              color: on ? LCD : oc.ink, backgroundImage: on ? solid(LCD_DARK) : 'none',
            }}>
              {t === 'moves' ? 'Moves' : t === 'players' ? 'Players' : 'Pieces'}
            </button>
          );
        })}
      </div>

      <div style={{
        backgroundImage: 'none', border: `2px solid ${oc.line2}`, borderTop: 0, padding: 8,
        minHeight: 120, maxHeight: 'min(420px, 36vh)', overflowY: 'auto',
      }}>
        {tab === 'moves' && (
          rows.length === 0
            ? <div style={{ color: oc.muted2, fontSize: 18, padding: 6 }}>No moves yet.</div>
            : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {rows.map((r) => (
                  <div key={r.n} style={{
                    display: 'grid', gridTemplateColumns: '26px 1fr 1fr', gap: 4, padding: '5px 8px', borderRadius: 0,
                    fontFamily: FONT, fontSize: 19,
                    backgroundImage: r.n % 2 ? solid('rgba(27,51,32,.08)') : 'none',
                  }}>
                    <span style={{ color: oc.muted2 }}>{r.n}.</span>
                    <span style={{ color: oc.ink }}>{r.w ?? ''}</span>
                    <span style={{ color: oc.muted }}>{r.b ?? ''}</span>
                  </div>
                ))}
              </div>
            )
        )}

        {tab === 'players' && players && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 19 }}>
            {([['White', players.white, players.eloWhite, oc.blue], ['Black', players.black, players.eloBlack, oc.red]] as const).map(
              ([label, addr, elo, accent]) => (
                <div key={label} style={{
                  backgroundImage: 'none', border: `2px solid ${oc.line2}`, borderLeft: `6px solid ${accent}`,
                  padding: '6px 10px',
                }}>
                  <div style={{ color: oc.ink }}>{label}<span style={{ color: oc.muted2 }}>{youTag(addr)}</span></div>
                  <div style={{ fontFamily: FONT, fontSize: 16, color: oc.muted, marginTop: 2 }}>
                    {short(addr)} · ELO {elo ?? '—'}
                  </div>
                  {onViewProfile && addr !== ZERO && (
                    <button onClick={() => onViewProfile(addr)} style={{ ...ocBtnSecondary, marginTop: 6, padding: '2px 8px', fontSize: 16 }}>
                      View Lawb ID
                    </button>
                  )}
                </div>
              ),
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: FONT, fontSize: 17, color: oc.muted }}>
              <span style={{ color: oc.muted2 }}>WAGER</span><span style={{ color: oc.gold }}>{players.wagerLabel}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: FONT, fontSize: 17, color: oc.muted }}>
              <span style={{ color: oc.muted2 }}>STATUS</span><span>{players.statusText}</span>
            </div>
          </div>
        )}

        {tab === 'pieces' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {CHESS_PIECE_SETS.map((s) => {
              const on = currentPieceSet.id === s.id;
              return (
                <button key={s.id} onClick={() => setCurrentPieceSet(s)} style={{
                  border: `2px solid ${oc.line2}`, cursor: 'pointer', borderRadius: 0, padding: '5px 10px', fontFamily: FONT,
                  textAlign: 'left', fontSize: 18, letterSpacing: '.04em',
                  color: on ? LCD : oc.ink,
                  backgroundImage: on ? solid(LCD_DARK) : 'none',
                }}>{s.name}</button>
              );
            })}
            <div style={{ color: oc.muted2, fontSize: 16 }}>More sets unlock with NFT holdings (coming).</div>
          </div>
        )}
      </div>
    </div>
  );
};
