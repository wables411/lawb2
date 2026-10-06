import React, { useCallback, useMemo, useState } from 'react';
import { getDefaultPieceSet } from '../config/chessPieceSets';
import { OcModule, ocBtnPrimary, ocBtnSecondary, ocBtnGhost, solid, FONT, LCD, LCD_WELL, LCD_MID, LCD_DARK, LCD_ACCENT } from './onchain/onchainUi';
import './ChessTutorial.css';

/*
 * Lawbster Chess School — a view on the handheld's LCD, not a modal.
 * Real 8×8 board, flat LCD squares, the real piece set. Every prompt that names a piece
 * shows that piece's picture, so the lesson never describes art it does not have.
 * Self-contained: no chess.js, no backend, progress in localStorage.
 *
 * Class names must never contain "piece", "square", "chessboard" or "board-row"
 * (ChessGame.css catch-alls hijack those substrings). Fills are inline (solid()) like
 * the rest of the LCD UI.
 */

const SIZE = 8;
const STORAGE_KEY = 'lawb_chess_school_v2';

// "c,r": c = file a..h (0..7), r = row from the top (0 = rank 8 … 7 = rank 1).
// Blue (the player) sits at the bottom and moves up; Red (Clawb) sits at the top.
type Board = Record<string, string>; // lowercase = blue, UPPERCASE = red
interface Cell { c: number; r: number }

const ck = (c: number, r: number) => `${c},${r}`;
const cellOf = (k: string): Cell => {
  const [c, r] = k.split(',').map(Number);
  return { c, r };
};
const inBoard = (c: number, r: number) => c >= 0 && c < SIZE && r >= 0 && r < SIZE;
const isRed = (p: string | undefined) => !!p && p >= 'A' && p <= 'Z';
const isBlue = (p: string | undefined) => !!p && p >= 'a' && p <= 'z';

/** The real starting position. */
const START: Board = (() => {
  const b: Board = {};
  const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
  back.forEach((p, c) => {
    b[ck(c, 0)] = p.toUpperCase();
    b[ck(c, 1)] = 'P';
    b[ck(c, 6)] = 'p';
    b[ck(c, 7)] = p;
  });
  return b;
})();

type Goal =
  | { type: 'find'; target: Cell }
  | { type: 'reach'; star: Cell }
  | { type: 'capture'; count: number }
  | { type: 'promote' }
  | { type: 'escape' }
  | { type: 'mate' };

interface TutorialTask {
  prompt: string;
  /** piece code whose picture is shown with the prompt */
  show?: string;
  board: Board;
  hero?: Cell; // the one blue piece the learner moves (absent for 'find' tasks)
  goal: Goal;
  success: string;
  wrongHint: string;
  moveLimit?: number;
}

interface TutorialLesson {
  id: string;
  title: string;
  icon: string;
  tasks: TutorialTask[];
}

const LESSONS: TutorialLesson[] = [
  {
    id: 'army',
    title: 'Your army',
    icon: 'k',
    tasks: [
      {
        prompt: 'This is a real game, set up to start. You play Blue, at the bottom. This is your King. Tap him.',
        show: 'k',
        board: { ...START },
        goal: { type: 'find', target: { c: 4, r: 7 } },
        success: 'That is your King. If he gets trapped, you lose. Keep him safe.',
        wrongHint: 'Not that one. Your King is the one in the picture.',
      },
      {
        prompt: 'Clawb plays Red, at the top. You win by trapping his King. This is the Red King. Tap him.',
        show: 'K',
        board: { ...START },
        goal: { type: 'find', target: { c: 4, r: 0 } },
        success: 'Found him. Trap him with no way out and that is checkmate.',
        wrongHint: 'Not that one. The Red King is the one in the picture.',
      },
    ],
  },
  {
    id: 'pawn',
    title: 'The Pawn',
    icon: 'p',
    tasks: [
      {
        prompt: 'A Pawn walks 1 step forward, or 2 on its very first move. March to the star.',
        show: 'p',
        board: { '4,6': 'p' },
        hero: { c: 4, r: 6 },
        goal: { type: 'reach', star: { c: 4, r: 4 } },
        success: '2 steps only on the first move. After that, 1 at a time.',
        wrongHint: 'Tap a dot to move your Pawn.',
      },
      {
        prompt: 'Pawns cannot attack straight ahead. The red Pawn in front blocks you. Capture the other one, diagonally.',
        show: 'p',
        board: { '4,4': 'p', '4,3': 'P', '3,3': 'P' },
        hero: { c: 4, r: 4 },
        goal: { type: 'capture', count: 1 },
        success: 'Diagonal capture. That is the Pawn special move.',
        wrongHint: 'Tap the dot on the red Pawn, one step diagonal.',
      },
      {
        prompt: 'Reach the far side and a Pawn becomes a Queen. One more step.',
        show: 'p',
        board: { '3,1': 'p' },
        hero: { c: 3, r: 1 },
        goal: { type: 'promote' },
        success: 'Your Pawn is a Queen now. Never give up on your Pawns.',
        wrongHint: 'One more step forward.',
      },
    ],
  },
  {
    id: 'rook',
    title: 'The Rook',
    icon: 'r',
    tasks: [
      {
        prompt: 'The Rook slides in straight lines: up, down, left, right, as far as it likes. Slide to the star in one move.',
        show: 'r',
        board: { '0,7': 'r' },
        hero: { c: 0, r: 7 },
        goal: { type: 'reach', star: { c: 0, r: 0 } },
        success: 'One move, the whole board. Rooks love open lines.',
        wrongHint: 'Straight lines only. Tap a dot.',
      },
      {
        prompt: 'Pieces cannot jump over others (only the Knight can). Your own Pawn blocks the way up. Capture the red Pawn instead.',
        show: 'r',
        board: { '0,7': 'r', '0,5': 'p', '5,7': 'P' },
        hero: { c: 0, r: 7 },
        goal: { type: 'capture', count: 1 },
        success: 'Captured. Sliding pieces stop at the first thing in their path.',
        wrongHint: 'The way up is blocked. Slide sideways onto the red Pawn.',
      },
    ],
  },
  {
    id: 'bishop',
    title: 'The Bishop',
    icon: 'b',
    tasks: [
      {
        prompt: 'The Bishop slides diagonally, as far as it likes. Slide to the star.',
        show: 'b',
        board: { '2,7': 'b' },
        hero: { c: 2, r: 7 },
        goal: { type: 'reach', star: { c: 7, r: 2 } },
        success: 'Corner to corner in one move. A Bishop stays on its colour forever.',
        wrongHint: 'Diagonals only. Tap a dot.',
      },
      {
        prompt: 'Catch the red Pawn. Diagonals only.',
        show: 'b',
        board: { '2,7': 'b', '6,3': 'P' },
        hero: { c: 2, r: 7 },
        goal: { type: 'capture', count: 1 },
        success: 'Got it. Bishops strike from far away.',
        wrongHint: 'Follow the diagonal to the red Pawn.',
      },
    ],
  },
  {
    id: 'queen',
    title: 'The Queen',
    icon: 'q',
    tasks: [
      {
        prompt: 'The Queen is a Rook and a Bishop in one: any direction, any distance. Take her to the star.',
        show: 'q',
        board: { '3,7': 'q' },
        hero: { c: 3, r: 7 },
        goal: { type: 'reach', star: { c: 7, r: 3 } },
        success: 'The strongest piece on the board. Protect her.',
        wrongHint: 'Straight or diagonal. Tap a dot.',
      },
      {
        prompt: 'Capture both red Pawns in just two moves.',
        show: 'q',
        board: { '3,7': 'q', '3,0': 'P', '7,0': 'P' },
        hero: { c: 3, r: 7 },
        goal: { type: 'capture', count: 2 },
        moveLimit: 2,
        success: 'Two captures, two moves. That is Queen power.',
        wrongHint: 'Straight up to the first Pawn, then straight across.',
      },
    ],
  },
  {
    id: 'knight',
    title: 'The Knight',
    icon: 'n',
    tasks: [
      {
        prompt: 'The Knight jumps in an L: two steps one way, then one step sideways. Jump to the star.',
        show: 'n',
        board: { '1,7': 'n' },
        hero: { c: 1, r: 7 },
        goal: { type: 'reach', star: { c: 2, r: 5 } },
        success: 'That is the L jump. Tricky at first, soon your favourite.',
        wrongHint: 'Knights only land on the L spots. Tap a dot.',
      },
      {
        prompt: 'Boxed in by your own Pawns? Knights jump. Hop the wall and capture the red Pawn.',
        show: 'n',
        board: {
          '4,7': 'n',
          '3,6': 'p', '4,6': 'p', '5,6': 'p', '3,7': 'p', '5,7': 'p',
          '5,5': 'P',
        },
        hero: { c: 4, r: 7 },
        goal: { type: 'capture', count: 1 },
        success: 'No wall can stop a Knight.',
        wrongHint: 'Jump over the wall and land on the red Pawn.',
      },
    ],
  },
  {
    id: 'king',
    title: 'King, check, checkmate',
    icon: 'k',
    tasks: [
      {
        prompt: 'The King takes one step in any direction. Walk him to the star. It takes two moves.',
        show: 'k',
        board: { '4,7': 'k' },
        hero: { c: 4, r: 7 },
        goal: { type: 'reach', star: { c: 4, r: 5 } },
        success: 'Slow and steady. Kings never rush.',
        wrongHint: 'One step at a time. Tap a dot.',
      },
      {
        prompt: 'CHECK. The Red Rook attacks your King along the bottom row. You must move him somewhere safe.',
        show: 'R',
        board: { '4,7': 'k', '0,7': 'R' },
        hero: { c: 4, r: 7 },
        goal: { type: 'escape' },
        success: 'Safe. When you hear "check", saving the King comes first.',
        wrongHint: 'The Red Rook still sees that square. Pick another.',
      },
      {
        prompt: 'Now you win one. Checkmate is an attacked King with no escape. Your King already guards the corner. Slide your Rook to finish it.',
        show: 'r',
        board: { '7,7': 'r', '1,2': 'k', '0,0': 'K' },
        hero: { c: 7, r: 7 },
        goal: { type: 'mate' },
        success: 'CHECKMATE. That is how you win at Lawb Chess. School complete.',
        wrongHint: 'Close. The Red King can still escape. Try again.',
      },
    ],
  },
];

/* ---------- move + attack generation ---------- */

const DIAG: Cell[] = [{ c: 1, r: 1 }, { c: 1, r: -1 }, { c: -1, r: 1 }, { c: -1, r: -1 }];
const ORTHO: Cell[] = [{ c: 1, r: 0 }, { c: -1, r: 0 }, { c: 0, r: 1 }, { c: 0, r: -1 }];
const L_JUMPS: Cell[] = [
  { c: 1, r: 2 }, { c: 2, r: 1 }, { c: -1, r: 2 }, { c: -2, r: 1 },
  { c: 1, r: -2 }, { c: 2, r: -1 }, { c: -1, r: -2 }, { c: -2, r: -1 },
];

function slide(board: Board, from: Cell, dirs: Cell[], forBlue: boolean): Cell[] {
  const out: Cell[] = [];
  for (const d of dirs) {
    let c = from.c + d.c;
    let r = from.r + d.r;
    while (inBoard(c, r)) {
      const occ = board[ck(c, r)];
      if (!occ) {
        out.push({ c, r });
      } else {
        if (forBlue ? isRed(occ) : isBlue(occ)) out.push({ c, r });
        break;
      }
      c += d.c;
      r += d.r;
    }
  }
  return out;
}

/** Legal destinations for the blue hero piece (red never moves in lessons). */
function heroMoves(board: Board, from: Cell): Cell[] {
  const p = board[ck(from.c, from.r)];
  if (!isBlue(p)) return [];
  switch (p) {
    case 'p': {
      const out: Cell[] = [];
      if (inBoard(from.c, from.r - 1) && !board[ck(from.c, from.r - 1)]) {
        out.push({ c: from.c, r: from.r - 1 });
        if (from.r === SIZE - 2 && !board[ck(from.c, from.r - 2)]) out.push({ c: from.c, r: from.r - 2 });
      }
      for (const dc of [-1, 1]) {
        const c = from.c + dc;
        const r = from.r - 1;
        if (inBoard(c, r) && isRed(board[ck(c, r)])) out.push({ c, r });
      }
      return out;
    }
    case 'r': return slide(board, from, ORTHO, true);
    case 'b': return slide(board, from, DIAG, true);
    case 'q': return slide(board, from, [...ORTHO, ...DIAG], true);
    case 'n':
      return L_JUMPS
        .map((d) => ({ c: from.c + d.c, r: from.r + d.r }))
        .filter((t) => inBoard(t.c, t.r) && !isBlue(board[ck(t.c, t.r)]));
    case 'k':
      return [...ORTHO, ...DIAG]
        .map((d) => ({ c: from.c + d.c, r: from.r + d.r }))
        .filter((t) => inBoard(t.c, t.r) && !isBlue(board[ck(t.c, t.r)]));
    default:
      return [];
  }
}

/** Every cell attacked by one side (occupied cells included, i.e. defended). */
function attackedCells(board: Board, byRed: boolean): Set<string> {
  const out = new Set<string>();
  for (const [k, p] of Object.entries(board)) {
    if (byRed !== isRed(p)) continue;
    const from = cellOf(k);
    const code = p.toLowerCase();
    if (code === 'p') {
      const dr = byRed ? 1 : -1; // red marches down the board, blue up
      for (const dc of [-1, 1]) {
        if (inBoard(from.c + dc, from.r + dr)) out.add(ck(from.c + dc, from.r + dr));
      }
    } else if (code === 'n') {
      for (const d of L_JUMPS) {
        if (inBoard(from.c + d.c, from.r + d.r)) out.add(ck(from.c + d.c, from.r + d.r));
      }
    } else if (code === 'k') {
      for (const d of [...ORTHO, ...DIAG]) {
        if (inBoard(from.c + d.c, from.r + d.r)) out.add(ck(from.c + d.c, from.r + d.r));
      }
    } else {
      const dirs = code === 'r' ? ORTHO : code === 'b' ? DIAG : [...ORTHO, ...DIAG];
      for (const d of dirs) {
        let c = from.c + d.c;
        let r = from.r + d.r;
        while (inBoard(c, r)) {
          out.add(ck(c, r));
          if (board[ck(c, r)]) break;
          c += d.c;
          r += d.r;
        }
      }
    }
  }
  return out;
}

function redKingMated(board: Board): boolean {
  const kingEntry = Object.entries(board).find(([, p]) => p === 'K');
  if (!kingEntry) return false;
  const king = cellOf(kingEntry[0]);
  const atk = attackedCells(board, false);
  if (!atk.has(ck(king.c, king.r))) return false;
  for (const d of [...ORTHO, ...DIAG]) {
    const c = king.c + d.c;
    const r = king.r + d.r;
    if (!inBoard(c, r)) continue;
    if (isRed(board[ck(c, r)])) continue;
    if (!atk.has(ck(c, r))) return false; // empty or capturable square that is safe
  }
  return true;
}

/* ---------- progress persistence ---------- */

function loadProgress(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch { /* first visit or blocked storage */ }
  return new Set();
}

function saveProgress(done: Set<string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...done]));
  } catch { /* storage blocked — progress just won't persist */ }
}

/* ---------- component ---------- */

interface ChessTutorialProps {
  onClose: () => void;
  onPlayClawb?: () => void;
}

type Feedback = { text: string; tone: 'info' | 'good' | 'bad' } | null;

const text: React.CSSProperties = { fontFamily: FONT, fontSize: 19, lineHeight: 1.15, color: LCD_DARK, backgroundImage: 'none' };

export const ChessTutorial: React.FC<ChessTutorialProps> = ({ onClose, onPlayClawb }) => {
  const pieceImages = useMemo(() => getDefaultPieceSet().pieceImages, []);
  const [completed, setCompleted] = useState<Set<string>>(loadProgress);
  const [lessonIdx, setLessonIdx] = useState<number | null>(null); // null = lesson list
  const [taskIdx, setTaskIdx] = useState(0);
  const [board, setBoard] = useState<Board>({});
  const [hero, setHero] = useState<Cell | null>(null);
  const [movesUsed, setMovesUsed] = useState(0);
  const [captured, setCaptured] = useState(0);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [shake, setShake] = useState(false);
  const [locked, setLocked] = useState(false); // input freeze during success/reset pauses

  const lesson = lessonIdx === null ? null : LESSONS[lessonIdx];
  const task = lesson ? lesson.tasks[taskIdx] : null;

  const loadTask = useCallback((li: number, ti: number) => {
    const t = LESSONS[li].tasks[ti];
    setLessonIdx(li);
    setTaskIdx(ti);
    setBoard({ ...t.board });
    setHero(t.hero ? { ...t.hero } : null);
    setMovesUsed(0);
    setCaptured(0);
    setFeedback(null);
    setShake(false);
    setLocked(false);
  }, []);

  const nudge = useCallback((msg: string) => {
    setFeedback({ text: msg, tone: 'bad' });
    setShake(true);
    window.setTimeout(() => setShake(false), 450);
  }, []);

  const finishTask = useCallback((successMsg: string) => {
    if (lessonIdx === null) return;
    setLocked(true);
    setFeedback({ text: successMsg, tone: 'good' });
    const l = LESSONS[lessonIdx];
    const isLastTask = taskIdx >= l.tasks.length - 1;
    window.setTimeout(() => {
      if (!isLastTask) {
        loadTask(lessonIdx, taskIdx + 1);
      } else {
        setCompleted((prev) => {
          const next = new Set(prev);
          next.add(l.id);
          saveProgress(next);
          return next;
        });
        setLessonIdx(null);
      }
    }, 1600);
  }, [lessonIdx, taskIdx, loadTask]);

  const resetTask = useCallback((msg: string) => {
    if (lessonIdx === null) return;
    setLocked(true);
    setFeedback({ text: msg, tone: 'bad' });
    const li = lessonIdx;
    const ti = taskIdx;
    window.setTimeout(() => loadTask(li, ti), 1200);
  }, [lessonIdx, taskIdx, loadTask]);

  // Legal destinations for the current hero.
  const dots = useMemo(() => {
    if (!task || !hero || locked) return new Set<string>();
    return new Set(heroMoves(board, hero).map((m) => ck(m.c, m.r)));
  }, [task, hero, board, locked]);

  // For the escape lesson: squares the red army attacks (computed without the
  // hero on the board, so stepping backward along the attack line stays unsafe).
  const redAttacks = useMemo(() => {
    if (!task || task.goal.type !== 'escape' || !hero) return new Set<string>();
    const ghost = { ...board };
    delete ghost[ck(hero.c, hero.r)];
    return attackedCells(ghost, true);
  }, [task, board, hero]);

  const handleMove = useCallback((to: Cell) => {
    if (!task || !hero || lessonIdx === null) return;
    const goal = task.goal;

    if (goal.type === 'escape' && redAttacks.has(ck(to.c, to.r))) {
      nudge(task.wrongHint);
      return;
    }

    const next = { ...board };
    const heroCode = next[ck(hero.c, hero.r)];
    const target = next[ck(to.c, to.r)];
    const capturedNow = captured + (isRed(target) ? 1 : 0);
    delete next[ck(hero.c, hero.r)];
    const promoted = heroCode === 'p' && to.r === 0;
    next[ck(to.c, to.r)] = promoted ? 'q' : heroCode;
    const used = movesUsed + 1;

    setBoard(next);
    setHero({ ...to });
    setMovesUsed(used);
    setCaptured(capturedNow);

    switch (goal.type) {
      case 'reach':
        if (to.c === goal.star.c && to.r === goal.star.r) return finishTask(task.success);
        break;
      case 'capture':
        if (capturedNow >= goal.count) return finishTask(task.success);
        break;
      case 'promote':
        if (promoted) return finishTask(task.success);
        break;
      case 'escape':
        return finishTask(task.success); // unsafe taps were rejected above
      case 'mate':
        if (redKingMated(next)) return finishTask(task.success);
        return resetTask(task.wrongHint);
      default:
        break;
    }

    if (task.moveLimit && used >= task.moveLimit) {
      return resetTask('Out of moves. Try that one again.');
    }
    setFeedback({ text: goal.type === 'reach' ? 'Good. Keep going to the star.' : 'Good. Keep going.', tone: 'info' });
  }, [task, hero, lessonIdx, board, captured, movesUsed, redAttacks, nudge, finishTask, resetTask]);

  const handleCellTap = useCallback((cell: Cell) => {
    if (!task || locked) return;
    if (task.goal.type === 'find') {
      const { target } = task.goal;
      if (cell.c === target.c && cell.r === target.r) {
        finishTask(task.success);
      } else if (board[ck(cell.c, cell.r)]) {
        nudge(task.wrongHint);
      }
      return;
    }
    if (dots.has(ck(cell.c, cell.r))) {
      handleMove(cell);
    } else if (board[ck(cell.c, cell.r)] && !(hero && cell.c === hero.c && cell.r === hero.r)) {
      nudge('That one cannot move right now. Follow the dots.');
    }
  }, [task, locked, board, dots, hero, nudge, finishTask, handleMove]);

  const star = task && task.goal.type === 'reach' ? task.goal.star : null;
  const allDone = LESSONS.every((l) => completed.has(l.id));

  /* ---------- render ---------- */

  const pieceImg = (code: string, size: number) => (
    <img src={pieceImages[code]} alt="" className="cschool-fig-inline" style={{ width: size, height: size }} />
  );

  const renderBoard = () => (
    <div
      className={`cschool-grid ${shake ? 'cschool-shake' : ''}`}
      style={{ borderColor: LCD_DARK, backgroundImage: solid(LCD_WELL) }}
      role="group"
      aria-label="Lesson board"
    >
      {Array.from({ length: SIZE * SIZE }, (_, i) => {
        const c = i % SIZE;
        const r = Math.floor(i / SIZE);
        const k = ck(c, r);
        const code = board[k];
        const isHero = !!hero && hero.c === c && hero.r === r;
        const isStar = !!star && star.c === c && star.r === r && !code;
        const isDot = dots.has(k) && !isStar; // the star already marks that square
        const light = (r + c) % 2 === 0;
        return (
          <button
            key={k}
            type="button"
            className="cschool-cell"
            style={{
              backgroundImage: solid(light ? LCD : LCD_WELL),
              boxShadow: isHero ? `inset 0 0 0 3px ${LCD_DARK}` : undefined,
              cursor: isDot || task?.goal.type === 'find' ? 'pointer' : 'default',
            }}
            onClick={() => handleCellTap({ c, r })}
            aria-label={`${'abcdefgh'[c]}${SIZE - r}${code ? ', occupied' : ''}`}
          >
            {isStar && (
              <span className="cschool-star" style={{ color: LCD_DARK }} aria-hidden="true">★</span>
            )}
            {code && (
              <span className="cschool-fig" style={{ backgroundImage: `url(${pieceImages[code]})` }} />
            )}
            {isDot && (
              <span
                className={`cschool-dot ${isRed(code) ? 'cschool-dot-capture' : ''}`}
                style={isRed(code) ? { borderColor: LCD_ACCENT } : { backgroundImage: solid(LCD_DARK) }}
              />
            )}
          </button>
        );
      })}
    </div>
  );

  const renderLesson = () => {
    if (!lesson || !task) return null;
    const pips = (
      <span className="cschool-pips" aria-label={`Step ${taskIdx + 1} of ${lesson.tasks.length}`}>
        {lesson.tasks.map((_, i) => (
          <span
            key={i}
            className="cschool-pip"
            style={{ borderColor: LCD, backgroundImage: i <= taskIdx ? solid(LCD) : 'none' }}
          />
        ))}
      </span>
    );
    const fb = feedback;
    return (
      <OcModule title={`教室 Lesson ${lessonIdx! + 1} · ${lesson.title}`} right={pips}>
        <div className="cschool-prompt" style={text}>
          {task.show && pieceImg(task.show, 34)}
          <span>{task.prompt}</span>
        </div>
        {renderBoard()}
        <div
          className="cschool-feedback"
          style={{ ...text, color: fb?.tone === 'bad' ? LCD_ACCENT : LCD_DARK, minHeight: 22 }}
          aria-live="polite"
        >
          {fb ? (fb.tone === 'good' ? `✓ ${fb.text}` : fb.text) : ' '}
        </div>
        <div className="cschool-keys">
          <button type="button" style={ocBtnGhost} onClick={() => setLessonIdx(null)}>← Lessons</button>
        </div>
      </OcModule>
    );
  };

  const renderMap = () => (
    <OcModule title="教室 Chess School" right={<span>{completed.size}/{LESSONS.length}</span>}>
      <div style={{ ...text, color: LCD_MID, marginBottom: 8 }}>
        Seven short lessons. Learn each piece by moving it on the real board.
      </div>
      <div className="cschool-list" style={{ borderColor: LCD_MID }}>
        {LESSONS.map((l, i) => {
          const done = completed.has(l.id);
          return (
            <button
              key={l.id}
              type="button"
              className="cschool-row"
              style={{ ...text, borderColor: LCD_MID }}
              onClick={() => loadTask(i, 0)}
            >
              {pieceImg(l.icon, 30)}
              <span className="cschool-row-label">
                <span style={{ color: LCD_MID }}>Lesson {i + 1}</span> {l.title}
              </span>
              <span style={{ color: done ? LCD_DARK : LCD_MID }}>{done ? '✓' : '›'}</span>
            </button>
          );
        })}
      </div>
      <div className="cschool-grad" style={{ ...text, borderColor: LCD_MID }}>
        <span>
          <span style={{ color: LCD_MID }}>Graduation</span> Beat Clawb on easy.
          {allDone ? ' You are ready.' : ''}
        </span>
        {onPlayClawb && (
          <button type="button" style={allDone ? ocBtnPrimary : ocBtnSecondary} onClick={onPlayClawb}>
            Play Clawb · easy
          </button>
        )}
      </div>
      <div className="cschool-keys">
        <button type="button" style={ocBtnGhost} onClick={onClose}>← Chess home</button>
      </div>
    </OcModule>
  );

  return (
    <div className="cschool" aria-label="Lawbster Chess School">
      {lessonIdx === null ? renderMap() : renderLesson()}
    </div>
  );
};
