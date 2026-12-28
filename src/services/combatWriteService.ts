/**
 * Combat Write Service — Logic ghi dữ liệu trận đối kháng
 *
 * Tách nguyên văn từ giamSatDoiKhang.container.tsx (replaceFighter,
 * makeScoreTimer, saveMatch, restoreMatch, redWin/blueWin guard) để test có
 * thể gọi ĐÚNG code mà app đang chạy, thay vì test một bản copy.
 *
 * QUY TẮC: đây là chỗ DUY NHẤT ghi dữ liệu trận đối kháng. Màn Giám Sát và bộ
 * test e2e đều gọi vào đây, nên đừng dựng bản chép tay thứ hai ở nơi khác.
 *
 * Nguyên tắc ghi (rút ra sau đợt sửa các bug chạy song song):
 *   · Ghi HẸP NHẤT có thể — đúng ô mình đổi, không bao giờ `set` cả node
 *     `fighters`. Hai sân chạy song song luôn có máy cầm mirror cũ; ghi rộng
 *     là xoá mất việc sân kia vừa làm.
 *   · Cộng dồn (điểm) phải đi qua `runTransaction`, không đọc-sửa-ghi.
 *   · Nhận dữ liệu về thì CHỈ VẼ, không ghi ngược lại. Bản vừa nhận có thể đã
 *     cũ: màn Giám Sát từng ghi lại cả trận mỗi lần nhận, và sân B chỉ cần mở
 *     màn là xoá mất điểm sân A vừa cộng ở trận 1.
 */

import { Database, ref, runTransaction } from '../firebaseDb';
import { isOnline, smartSet, smartUpdate } from './offlineService';
import { logEvent } from './logService';
import type { ScoreStep } from './combatScoreSession';
import { TIME_SCORE } from '../constants/rounds';
import { Caution, CombatMatch, Fighter, RefereeScore, ScoreHit, TournamentId } from '../types';

// ==================== Context ====================

export interface CombatWriteContext {
  db: Database;
  /** Khoá giải (tournament/{tournamentIndex}) — chuỗi mờ, xem `TournamentId` */
  tournamentIndex: TournamentId;
  /** Index sân: 0 = Sân A, 1 = Sân B */
  arenaIndex: number;
  /** Tên riêng của lần mở màn này, xem `newScreenId` */
  screenId: string;
  /** Giờ máy chủ trừ giờ máy này (ms) — từ `.info/serverTimeOffset` */
  clockOffset: number;
}

/** Mã ngắn ngẫu nhiên, đủ để không trùng trong một trận */
export const newScreenId = (): string => Math.random().toString(36).slice(2, 8);

// ==================== Đường dẫn Firebase ====================

export const combatPath = (t: TournamentId, i: number) => `tournament/${t}/combat/${i}`;
export const fightersPath = (t: TournamentId, i: number) => `tournament/${t}/combat/${i}/fighters`;
/** Đường tới ĐÚNG một góc VĐV — dùng để ghi hẹp, không đụng góc còn lại */
export const fighterSidePath = (t: TournamentId, i: number, side: FighterSide) =>
  `${fightersPath(t, i)}/${side}`;
export const matchWinPath = (t: TournamentId, i: number) => `tournament/${t}/combat/${i}/match/win`;
export const refereePath = (t: TournamentId, a: number) => `tournament/${t}/combatArena/${a}/referee`;
export const lastMatchPath = (t: TournamentId, a: number) => `tournament/${t}/combatArena/${a}/lastMatch/no`;

export type FighterSide = 'redFighter' | 'blueFighter';

// ==================== Hàm thuần (không đụng Firebase) ====================

/**
 * Bảng giám định rỗng ĐÚNG số ô của giải.
 *
 * ⚠️ Đừng dùng `DEFAULT_COMBAT_CONST.referee` để reset: hằng số đó LUÔN có 5 ô
 * nên giải 3 giám định bị nhảy 3 ↔ 5 ô suốt trận (bug referee-array-length-oscillates).
 */
export function zeroRefereeScores(numReferee: number): RefereeScore[] {
  return Array.from({ length: numReferee }, () => ({ redScore: 0, blueScore: 0 }));
}

/** Reset trạng thái thi đấu của VĐV khi chuyển sang trận mới */
export function resetFighterState(fighter: Fighter): void {
  fighter.score = 0;
  fighter.legStrike = false;
  fighter.caution = { bound: 0, fall: 0, medical: 0, remind: 0, warning: 0 };
  delete fighter.hit;
  delete fighter.edits;
}

/**
 * Trả một trận về như lúc chưa đấu ("Cài lại trận đấu").
 *
 * `result` = "W.x" là dấu `replaceFighter` dựa vào để đưa người thắng lên, nên
 * phải GIỮ; chỉ gỡ người thắng lần trước ra, trả ô về chỗ trống. Bản cũ xoá luôn
 * dấu này: cài lại xong không ai lên được trận sau. Giải đã lỡ cài lại bằng bản
 * cũ thì ô nào chưa ai điền vẫn còn chữ "W.x" ở tên — lấy lại dấu từ đó.
 */
export function resetMatch(match: CombatMatch): void {
  match.match.win = '';
  for (const side of ['redFighter', 'blueFighter'] as FighterSide[]) {
    const f = match.fighters[side];
    if (!f) continue;
    resetFighterState(f);
    if (!f.result && /^W\.\d+$/.test(f.name)) f.result = f.name;
    if (f.result) Object.assign(f, { name: f.result, code: '', country: '' });
  }
}

/**
 * Guard "Bạn không thể chấm lại trận đấu này!" trong redWin/blueWin.
 *
 * Chặn khi kết quả của trận này ĐÃ ĐƯỢC DÙNG: có ô W.x/L.x ở trận sau đã được
 * `replaceFighter` điền VĐV thật vào (tên không còn là chỗ trống "W.x"/"L.x").
 * Chấm lại lúc đó sẽ để lại một VĐV sai nằm trong nhánh sau mà không ai gỡ.
 *
 * Bản cũ so `"W." + j` với j là INDEX mảng, trong khi số trận = index + 1, nên
 * gần như không bao giờ khớp và guard chưa từng chặn được lần nào
 * (bug rescore-guard-off-by-one).
 */
export function canRescoreMatch(combatObj: CombatMatch[], matchNoCurrent: number): boolean {
  const fedBy = ["W." + matchNoCurrent, "L." + matchNoCurrent];

  // Ô của trận sau mang result = W.x/L.x của trận này; matchNoCurrent là số
  // trận nên combatObj[matchNoCurrent] đã là TRẬN KẾ TIẾP.
  for (let i = matchNoCurrent; i < combatObj.length; i++) {
    const fighters = combatObj[i]?.fighters;
    if (!fighters) continue;

    for (const side of ['redFighter', 'blueFighter'] as FighterSide[]) {
      const slot = fighters[side];
      if (!slot || !fedBy.includes(slot.result)) continue;
      // Còn mang đúng chỗ trống ⇒ chưa ai điền vào ⇒ vẫn được chấm lại
      if (slot.name !== slot.result) return false;
    }
  }

  return true;
}

// ==================== Ghi Firebase ====================

/**
 * Điền VĐV thắng/thua vào ô W.x / L.x của trận kế tiếp.
 *
 * Chỉ ghi ĐÚNG góc vừa điền (`fighters/redFighter` hoặc `fighters/blueFighter`).
 * Bản cũ ghi cả node `fighters` lấy từ mirror của client: hai bán kết chạy ở
 * hai sân cùng nuôi một chung kết thì sân xác nhận sau xoá mất VĐV sân trước
 * vừa điền (bug replace-fighter-lost-update).
 *
 * @returns index trận đã ghi, hoặc -1 nếu không tìm thấy ô nào để điền
 */
export function replaceFighter(
  ctx: CombatWriteContext,
  combatObj: CombatMatch[],
  matchNoCurrent: number,
  match: CombatMatch,
  winColor: string
): number {
  const matchWin = "W." + matchNoCurrent;
  const matchLose = "L." + matchNoCurrent;

  const winFighter = winColor === "red" ? match.fighters.redFighter : match.fighters.blueFighter;
  const loseFighter = winColor === "red" ? match.fighters.blueFighter : match.fighters.redFighter;

  for (let i = matchNoCurrent; i < combatObj.length; i++) {
    const fightersTemp = combatObj[i]?.fighters;
    if (!fightersTemp) continue;

    for (const side of ['redFighter', 'blueFighter'] as FighterSide[]) {
      const slotResult = fightersTemp[side]?.result;
      if (slotResult !== matchWin && slotResult !== matchLose) continue;

      const source = slotResult === matchWin ? winFighter : loseFighter;
      const filled: Fighter = JSON.parse(JSON.stringify(source));
      filled.result = slotResult;
      resetFighterState(filled);

      fightersTemp[side] = filled;
      smartSet(ctx.db, fighterSidePath(ctx.tournamentIndex, i, side), filled);
      return i;
    }
  }

  return -1;
}

/** Hai màn thấy cú bấm đầu lệch nhau chừng này trở lại thì vẫn là một chuỗi; hai chuỗi thật cách nhau ít nhất `TIME_SCORE` */
const SAME_CHAIN_MS = TIME_SCORE * 1000 * 0.75;
const MAX_TRIES = 5;

/**
 * Chuỗi `hit` đã được cộng rồi chưa.
 *
 * Màn này tự biết chuỗi của mình (CombatScoreSession), nên gặp dấu của chính
 * mình thì chỉ trùng khi đúng y một mốc — đồng hồ có nhảy cũng không chặn nhầm.
 * Gặp dấu của màn khác thì so mốc mở chuỗi. Lúc thử lại mà màn kia đã cộng
 * chuỗi SAU rồi thì chuỗi này nó cũng thấy và cộng rồi.
 */
function isCounted(last: ScoreHit | undefined, hit: ScoreHit, retrying: boolean): boolean {
  if (!last || last.arena !== hit.arena) return false;
  if (last.by === hit.by) return last.at === hit.at;
  const gap = last.at - hit.at;
  return retrying ? gap > -SAME_CHAIN_MS : Math.abs(gap) < SAME_CHAIN_MS;
}

/**
 * Sửa một góc VĐV bằng transaction: đọc số mới nhất trên máy chủ rồi mới đổi.
 *
 * `change` trả `undefined` là "việc này đã làm rồi, thôi". Rớt mạng giữa chừng
 * thì không biết máy chủ đã nhận chưa nên phải thử lại, vì thế `change` BẮT BUỘC
 * tự nhận ra việc của mình đã có trong dữ liệu.
 *
 * ⚠️ Mọi lệnh Giám Sát ghi vào góc của trận ĐANG ĐẤU phải đi qua đây. Trộn với
 * `update` nhiều ô (kiểu `fighters/redFighter/score`) lúc transaction còn đang
 * bay thì SDK giữ mãi số cũ trên màn đó, bấm tiếp là ghi số sai lên máy chủ.
 */
function editFighter(
  ctx: CombatWriteContext,
  matchIndex: number,
  side: FighterSide,
  change: (f: Fighter, retrying: boolean) => Fighter | undefined,
  note: Record<string, unknown>,
  tries = 1
): void {
  const row = { tran: matchIndex + 1, goc: side === 'redFighter' ? 'do' : 'xanh', ...note };
  runTransaction(ref(ctx.db, fighterSidePath(ctx.tournamentIndex, matchIndex, side)), (f: Fighter | null) =>
    // null: máy này chưa có dữ liệu góc này — trả nguyên để SDK hỏi máy chủ rồi gọi lại
    f ? change(f, tries > 1) : f
  ).then(
    ({ committed }) => {
      if (!committed) logEvent('da-cong', row);
    },
    (err) => {
      if (err?.message !== 'permission_denied' && tries < MAX_TRIES) {
        editFighter(ctx, matchIndex, side, change, note, tries + 1);
        return;
      }
      console.warn('[combat] không ghi được điểm:', err);
      logEvent('cong-hong', { ...row, loi: String(err?.message) });
    }
  );
}

/**
 * Cộng điểm MỘT chuỗi đòn vào một góc, đúng một lần.
 *
 * Mấy màn cùng mở một sân thì màn nào cũng thấy đủ phiếu và cùng gọi vào đây.
 * Điểm và dấu của chuỗi (`hit`) nằm chung một transaction: màn tới sau đọc thấy
 * dấu thì thôi.
 */
function addChainPoint(ctx: CombatWriteContext, matchIndex: number, side: FighterSide, points: number, hit: ScoreHit): void {
  editFighter(ctx, matchIndex, side, (f, retrying) =>
    isCounted(f.hit, hit, retrying) ? undefined : { ...f, score: (f.score || 0) + points, hit },
  { cong: points });
}

/**
 * Ghi kết quả một nhịp của CombatScoreSession: cộng điểm vào trận, xoá các
 * phiếu đã xử lý.
 *
 * Không cộng trước vào bản `match` đang cầm: transaction bắn `onValue` ngay tại
 * chỗ nên màn hình vẫn nhảy liền, còn cộng tay thì lúc màn khác đã cộng chuỗi
 * này rồi, màn hình sẽ thừa một điểm mà không ai sửa lại.
 */
export function commitScoreStep(
  ctx: CombatWriteContext,
  matchIndex: number,
  { tally, openedAt, done }: ScoreStep
): void {
  const add = (side: FighterSide, points: number, since: number) => {
    if (!points) return;
    const hit = { at: Math.round(since + ctx.clockOffset), by: ctx.screenId, arena: ctx.arenaIndex };
    addChainPoint(ctx, matchIndex, side, points, hit);
  };
  add('redFighter', tally.red, openedAt.red);
  add('blueFighter', tally.blue, openedAt.blue);

  clearRefereeVotes(ctx, done);
}

/**
 * Xoá ĐÚNG những phiếu đã xử lý, không `set` lại cả bảng.
 *
 * Giám định thứ ba bấm trùng khít thì phiếu của họ lên server ngay trước lệnh
 * xoá này; ghi đè cả bảng là nuốt luôn phiếu đó mà Giám Sát chưa từng thấy.
 */
function clearRefereeVotes(ctx: CombatWriteContext, votes: RefereeScore[]): Promise<void> {
  const patch: Record<string, number> = {};
  votes.forEach((r, i) => {
    if (r.redScore !== 0) patch[`${i}/redScore`] = 0;
    if (r.blueScore !== 0) patch[`${i}/blueScore`] = 0;
  });
  if (!Object.keys(patch).length) return Promise.resolve();
  return smartUpdate(ctx.db, refereePath(ctx.tournamentIndex, ctx.arenaIndex), patch);
}

/** Nhớ chừng này lần sửa tay gần nhất của một góc, để thử lại mà không cộng đôi */
const KEEP_EDITS = 12;

/** Giám Sát vừa đổi gì ở một góc, tính bằng CHÊNH LỆCH; `null` là không đổi gì */
function diffFighter(before: Fighter, after: Fighter): ((f: Fighter) => Fighter) | null {
  const score = after.score - before.score;
  const legStrike = !!after.legStrike !== !!before.legStrike;
  const caution = (Object.keys(after.caution || {}) as (keyof Caution)[])
    .map((k) => [k, after.caution[k] - (before.caution?.[k] || 0)] as const)
    .filter(([, d]) => d);
  if (!score && !legStrike && !caution.length) return null;

  return (f) => {
    const next = { ...f, score: (f.score || 0) + score, caution: { ...f.caution } };
    for (const [k, d] of caution) next.caution[k] = Math.max(0, (f.caution?.[k] || 0) + d);
    if (legStrike) next.legStrike = after.legStrike;
    return next;
  };
}

/**
 * Ghi việc Giám Sát sửa tay ở trận hiện tại: điểm cộng/trừ, caution, đòn chân.
 *
 * Gửi phần CHÊNH LỆCH so với `before` (bản máy chủ gửi về, chưa sửa), không gửi
 * số tuyệt đối: chuỗi đòn hay máy khác vừa cộng điểm đúng lúc đó thì cả hai đều
 * còn. Chỉ đụng ô vừa đổi — tên / mã / result là việc của replaceFighter.
 *
 * Mất mạng thì không có transaction, phải xếp hàng số tuyệt đối như trước.
 */
export function saveMatch(
  ctx: CombatWriteContext,
  matchIndex: number,
  before: CombatMatch['fighters'] | null | undefined,
  match: CombatMatch
): void {
  const sides: FighterSide[] = ['redFighter', 'blueFighter'];

  if (!isOnline() || !before) {
    const patch: Record<string, any> = {};
    for (const side of sides) {
      const f = match.fighters[side];
      if (!f) continue;
      patch[`fighters/${side}/score`] = f.score;
      patch[`fighters/${side}/caution`] = f.caution;
      patch[`fighters/${side}/legStrike`] = f.legStrike;
    }
    smartUpdate(ctx.db, combatPath(ctx.tournamentIndex, matchIndex), patch);
    return;
  }

  // Tính xong cả hai góc rồi mới ghi: ghi góc đầu là `onValue` thay ngay `match`
  const edits = sides.map((side) =>
    before[side] && match.fighters[side] ? diffFighter(before[side], match.fighters[side]) : null);
  const id = newScreenId();
  edits.forEach((apply, i) => {
    if (!apply) return;
    editFighter(ctx, matchIndex, sides[i], (f) =>
      f.edits?.includes(id) ? undefined : { ...apply(f), edits: [...(f.edits || []), id].slice(-KEEP_EDITS) },
    { tay: 1 });
  });
}

/** Ghi kết quả thắng của trận */
export function saveMatchWin(ctx: CombatWriteContext, matchIndex: number, winColor: string): void {
  smartSet(ctx.db, matchWinPath(ctx.tournamentIndex, matchIndex), winColor);
}

/**
 * Đặt trận đang thi đấu của sân.
 *
 * Trả về promise để nơi gọi CHỜ ĐƯỢC nếu cần thứ tự chắc chắn; màn Giám Sát
 * gọi bỏ promise như cũ.
 */
export function setLastMatch(ctx: CombatWriteContext, matchNo: number): Promise<void> {
  return smartSet(ctx.db, lastMatchPath(ctx.tournamentIndex, ctx.arenaIndex), matchNo);
}

/**
 * Reset bảng điểm giám định của sân về 0.
 *
 * ⚠️ Máy Giám Sát và máy giám định là HAI kết nối Firebase khác nhau, không có
 * bảo đảm thứ tự giữa chúng. Lệnh xoá bảng này mà còn đang bay thì cú bấm của
 * giám định ngay sau đó sẽ bị nó ghi đè về 0 — điểm mất mà không ai thấy.
 * Chuyển trận xong PHẢI chờ lệnh này xong rồi mới mở cho tổ giám định bấm.
 */
export function resetRefereeScores(ctx: CombatWriteContext, referees: RefereeScore[]): Promise<void> {
  return smartSet(ctx.db, refereePath(ctx.tournamentIndex, ctx.arenaIndex), referees);
}
