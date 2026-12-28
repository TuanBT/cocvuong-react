/**
 * Martial Write Service — Logic ghi dữ liệu Thi Quyền
 *
 * Tách nguyên văn từ giamDinhThiQuyen.container.tsx (submitInput) và
 * giamSatThiQuyen.container.tsx (confirmSubmit, restoreMatch, computeRanking)
 * để bộ test gọi ĐÚNG code app đang chạy.
 *
 * QUY TẮC: đây là chỗ DUY NHẤT ghi điểm thi quyền. Hai màn thi quyền và bộ
 * test e2e đều gọi vào đây.
 *
 * Ba luật giữ cho điểm không bị nuốt:
 *   · Điểm tổng luôn đi chung một lệnh với điểm vừa bấm, và máy chủ chỉ nhận khi
 *     nó được tính từ bảng điểm MỚI NHẤT (`rev`, rules canh).
 *   · Điểm tổng Giám Sát ghi đè bằng tay là QUYẾT ĐỊNH CUỐI của lượt đó —
 *     giám định bấm sau không được tính lại đè lên (`finalScoreOverride`).
 *   · Một lượt thi chỉ thuộc về MỘT sân tại một thời điểm (`martialTurnLock`).
 */

import { Database, ref, get, update, runTransaction } from '../firebaseDb';
import { smartUpdate, smartSet } from './offlineService';
import { emptyRefereeMartial, type MartialContent, type MartialRev, type MartialTeamEntry } from '../utils/martialBuilder';
import { shortId } from '../utils/helpers';
import type { TournamentId } from '../types';

// ==================== Context ====================

export interface MartialWriteContext {
  db: Database;
  tournamentIndex: TournamentId;
  /** 0 = Sân A, 1 = Sân B */
  arenaIndex: number;
}

// ==================== Đường dẫn Firebase ====================

export const martialTeamPath = (t: TournamentId, matchIdx: number, teamIdx: number) =>
  `tournament/${t}/martial/${matchIdx}/team/${teamIdx}`;
export const martialRefereePath = (t: TournamentId, matchIdx: number, teamIdx: number, refIdx: number) =>
  `${martialTeamPath(t, matchIdx, teamIdx)}/refereeMartial/${refIdx}`;
export const lastMatchMartialPath = (t: TournamentId, a: number) =>
  `tournament/${t}/martialArena/${a}/lastMatchMartial`;
/**
 * Khoá lượt thi — sân nào đang chấm lượt này.
 *
 * Phải là node RIÊNG chứ không suy ra từ `lastMatchMartial`: cả hai sân đều
 * khởi tạo `lastMatchMartial = {1,1}` nên nhìn vào đó thì lượt đầu tiên lúc
 * nào cũng có vẻ đang bị sân kia giữ.
 */
export const martialTurnLockPath = (t: TournamentId, matchIdx: number, teamIdx: number) =>
  `tournament/${t}/martialTurnLock/${matchIdx}_${teamIdx}`;

/**
 * Khoá cũ hơn ngần này thì sân khác được giành lại.
 *
 * Máy Giám Sát sập nguồn / mất mạng / đóng tab cứng thì `releaseMartialTurn`
 * không kịp chạy, khoá nằm lại vĩnh viễn và lượt thi đó KHÔNG SÂN NÀO chấm
 * được nữa — giữa buổi thi thì đó là hỏng nặng hơn cả bug đang sửa. 15 phút đủ
 * dài để không cướp khoá của người đang chấm thật (một lượt thi tính bằng phút)
 * và đủ ngắn để không kẹt hết buổi. Mốc thời gian do máy giành khoá ghi nên
 * lệch giờ giữa các máy vẫn nằm gọn trong khoảng này.
 */
export const MARTIAL_TURN_LOCK_TTL_MS = 15 * 60 * 1000;

// ==================== Hàm thuần ====================

/**
 * Tính điểm tổng của một đội từ bảng điểm giám định.
 *
 * 3 giám định: cộng cả 3.
 * 5 giám định: bỏ điểm thấp nhất và cao nhất, cộng 3 điểm giữa.
 *
 * Nguyên văn phần tính trong giamDinhThiQuyen.submitInput().
 */
export function computeFinalScore(
  refereeMartial: { score: number }[],
  numReferee: number
): number {
  let totalRefereeScore = 0;
  let minScore = refereeMartial[0].score;
  let maxScore = refereeMartial[0].score;

  for (let i = 0; i < numReferee; i++) {
    const score = refereeMartial[i].score;
    totalRefereeScore += score;
    minScore = Math.min(minScore, score);
    maxScore = Math.max(maxScore, score);
  }

  if (numReferee === 5) {
    return totalRefereeScore - (minScore + maxScore);
  }
  return totalRefereeScore;
}

export interface RankedTeam {
  no: number;
  finalScore: number;
  code: string;
  fighters: string[];
  rank: number;
}

/**
 * Xếp hạng các đội trong cùng một nội dung.
 * Chỉ xếp hạng đội đã thi (finalScore > 0); đồng điểm thì đồng hạng.
 *
 * Nguyên văn computeRanking() trong giamSatThiQuyen.container.tsx.
 */
export function rankTeams(content: MartialContent | null | undefined): {
  ranked: RankedTeam[];
  pending: RankedTeam[];
} {
  const allTeams: Omit<RankedTeam, 'rank'>[] = [];
  if (content?.team) {
    content.team.forEach((t: any) => {
      const fighters: string[] = [];
      if (t.fighters) {
        t.fighters.forEach((f: any) => {
          if (f.fighter?.name) fighters.push(f.fighter.name);
        });
      }
      allTeams.push({
        no: t.no,
        finalScore: t.finalScore || 0,
        code: t.code || (t.fighters?.[0]?.fighter?.code || ''),
        fighters,
      });
    });
  }

  const sorted = allTeams.filter((t) => t.finalScore > 0).sort((a, b) => b.finalScore - a.finalScore);

  const ranked: RankedTeam[] = [];
  for (let idx = 0; idx < sorted.length; idx++) {
    const team = sorted[idx];
    let rank = idx + 1;
    if (idx > 0 && team.finalScore === sorted[idx - 1].finalScore) {
      rank = ranked[idx - 1].rank;
    }
    ranked.push({ ...team, rank });
  }

  const pending: RankedTeam[] = allTeams
    .filter((t) => t.finalScore <= 0)
    .sort((a, b) => a.no - b.no)
    .map((t) => ({ ...t, rank: 0 }));

  return { ranked, pending };
}

// ==================== Ghi Firebase ====================

/** Cả tổ bấm một nhịp thì mỗi vòng có ít nhất một máy ghi xong, nên ngần này là dư */
const MAX_TRIES = 20;

const lastSubmit = new Map<string, Promise<unknown>>();

/** Cùng một ô thì cú bấm trước xong mới tới cú sau, kẻo cú trước thử lại rồi đè lên cú sau */
function inOrder<T>(key: string, job: () => Promise<T>): Promise<T> {
  const run = (lastSubmit.get(key) || Promise.resolve()).then(job, job);
  lastSubmit.set(key, run);
  const done = () => { if (lastSubmit.get(key) === run) lastSubmit.delete(key); };
  run.then(done, done);
  return run;
}

/**
 * Giám định gửi điểm cho một đội.
 *
 * Trả về điểm tổng sau khi chấm, hoặc `null` nếu cú chấm bị TỪ CHỐI.
 *
 * Điểm của ô và điểm tổng đi CHUNG một lệnh, kèm `rev.prev` = bản bảng điểm đã
 * đọc để tính ra tổng đó. Rules từ chối cả lệnh nếu bảng đã đổi từ lúc đọc
 * (người khác vừa bấm, Giám Sát vừa chốt tay); đọc lại rồi tính lại. Bản cũ ghi
 * điểm, đọc lại, rồi mới ghi tổng: điện thoại mạng chậm gửi tổng cũ lên sau cùng,
 * đè mất điểm người khác hoặc đè số Giám Sát đã chốt.
 *
 * Hai cửa kiểm, xét lại ở MỖI lần thử:
 *   1. Lượt thi này có đang thuộc sân của giám định không (khoá lượt thi).
 *   2. Giám Sát đã chốt điểm tổng bằng tay chưa (`finalScoreOverride`).
 * Bị từ chối thì KHÔNG ghi gì cả: bảng mang điểm sân này mà tổng của sân kia thì
 * nhìn vào không ai biết số nào đúng.
 *
 * Nơi gọi PHẢI báo cho giám định biết khi trả về `null` — bấm vào hư không mà
 * máy vẫn báo "chấm điểm thành công" là mất điểm không ai phát hiện.
 */
export function submitMartialRefereeScore(
  ctx: MartialWriteContext,
  matchIdx: number,
  teamIdx: number,
  refereeIndex: number,
  score: number,
  numReferee: number
): Promise<number | null> {
  const teamPath = martialTeamPath(ctx.tournamentIndex, matchIdx, teamIdx);
  const teamRef = ref(ctx.db, teamPath);

  return inOrder(`${teamPath}/${refereeIndex}`, async () => {
    let denied: { rev?: string; err: unknown } | null = null;

    for (let tries = 1; ; tries++) {
      const [holder, snap] = await Promise.all([martialTurnHolder(ctx, matchIdx, teamIdx), get(teamRef)]);

      // 1. Sân khác đang giữ lượt thi này
      if (holder !== -1 && holder !== ctx.arenaIndex) {
        console.warn(`[thi quyền] lượt ${matchIdx + 1}/${teamIdx + 1} đang do sân ${holder} chấm — từ chối`);
        return null;
      }

      const team = snap.val() as MartialTeamEntry | null;
      if (!team) return null;

      // 2. Giám Sát đã "Lấy điểm chính" -> giữ nguyên quyết định của Giám Sát.
      //    Muốn chấm lại thì Giám Sát ghi đè lần nữa bằng số đúng.
      if (team.finalScoreOverride === true) {
        console.warn('[thi quyền] điểm tổng lượt này đã do Giám Sát chốt tay — từ chối');
        return null;
      }

      // Bảng vẫn y nguyên mà bị từ chối: không phải do ai chen vào, mà là hết quyền (mã bị mở khoá)
      if (denied && (denied.rev === team.rev?.id || tries > MAX_TRIES)) throw denied.err;

      const referees = team.refereeMartial.map((r, i) => (i === refereeIndex ? { score } : r));
      const finalScore = parseInt(String(computeFinalScore(referees, numReferee)));
      const rev: MartialRev = { id: shortId(), prev: team.rev?.id ?? null };
      try {
        await update(teamRef, { [`refereeMartial/${refereeIndex}/score`]: score, finalScore, rev });
        return finalScore;
      } catch (err: any) {
        if (!/permission.denied/i.test(`${err?.code} ${err?.message}`)) throw err;
        denied = { rev: team.rev?.id, err };
      }
    }
  });
}

/**
 * Giám Sát ghi đè điểm tổng bằng tay ("Lấy điểm chính").
 *
 * Đặt cờ `finalScoreOverride` để giám định bấm muộn không tính lại đè lên.
 * Trước đây người bấm sau đọc bảng vừa bị reset về 0, tính ra một con số khác
 * rồi ghi đè, xoá mất quyết định của Giám Sát mà không cảnh báo gì
 * (bug martial-override-overwritten).
 *
 * Ghi tất cả trong một lệnh: hai lệnh `update` liên tiếp như bản cũ để hở một
 * khe cho cú chấm chen vào giữa. `rev` mới làm cú chấm nào đang trên đường gửi,
 * tính từ bảng trước lúc chốt, bị máy chủ từ chối.
 */
export function overrideMartialFinalScore(
  ctx: MartialWriteContext,
  matchIdx: number,
  teamIdx: number,
  finalScore: number
): void {
  smartUpdate(ctx.db, martialTeamPath(ctx.tournamentIndex, matchIdx, teamIdx), {
    finalScore: finalScore || 0,
    finalScoreOverride: true,
    refereeMartial: emptyRefereeMartial(),
    rev: { id: shortId(), tay: true } as MartialRev,
  });
}

/** Mở lại chấm tự động cho lượt thi (gỡ cờ ghi đè tay của Giám Sát) */
export function clearMartialFinalScoreOverride(
  ctx: MartialWriteContext,
  matchIdx: number,
  teamIdx: number
): void {
  smartUpdate(ctx.db, martialTeamPath(ctx.tournamentIndex, matchIdx, teamIdx), {
    finalScoreOverride: false,
  });
}

// ==================== Khoá lượt thi giữa 2 sân ====================

/**
 * Sân nào đang giữ lượt thi này. `-1` = chưa sân nào giữ.
 *
 * Giải cũ (chưa có node khoá) luôn trả `-1` nên chạy y như trước.
 */
export async function martialTurnHolder(
  ctx: MartialWriteContext,
  matchIdx: number,
  teamIdx: number
): Promise<number> {
  const snap = await get(ref(ctx.db, martialTurnLockPath(ctx.tournamentIndex, matchIdx, teamIdx)));
  const val = snap.val();
  return typeof val?.arenaIndex === 'number' ? val.arenaIndex : -1;
}

export interface MartialTurnClaim {
  ok: boolean;
  /** Sân đang giữ lượt (khi ok = false) */
  heldBy: number;
}

/**
 * Giám Sát mở một lượt thi — giành quyền chấm cho sân mình.
 *
 * Trả về `ok: false` nếu sân kia đang chấm chính lượt đó. Trước đây không có
 * khoá nào: hai sân cùng mở một lượt thì tổ chấm sau đè hẳn điểm tổ trước,
 * không cảnh báo gì (bug martial-no-turn-lock-across-arenas).
 */
export async function claimMartialTurn(
  ctx: MartialWriteContext,
  matchIdx: number,
  teamIdx: number
): Promise<MartialTurnClaim> {
  const lockRef = ref(ctx.db, martialTurnLockPath(ctx.tournamentIndex, matchIdx, teamIdx));

  const now = Date.now();
  const res = await runTransaction(lockRef, (current) => {
    if (current == null) return { arenaIndex: ctx.arenaIndex, at: now };
    if (current.arenaIndex === ctx.arenaIndex) return { ...current, at: now };
    // Sân kia giữ khoá nhưng đã bỏ đó quá lâu (máy sập, mất mạng) -> giành lại
    const at = typeof current.at === 'number' ? current.at : 0;
    if (now - at > MARTIAL_TURN_LOCK_TTL_MS) return { arenaIndex: ctx.arenaIndex, at: now };
    return undefined; // sân khác đang chấm thật -> huỷ giao dịch
  });

  const heldBy = res.snapshot.val()?.arenaIndex;
  const owner = typeof heldBy === 'number' ? heldBy : -1;
  if (!res.committed || owner !== ctx.arenaIndex) return { ok: false, heldBy: owner };
  return { ok: true, heldBy: ctx.arenaIndex };
}

/** Giám Sát rời lượt thi — nhả khoá để sân kia dùng được */
export async function releaseMartialTurn(
  ctx: MartialWriteContext,
  matchIdx: number,
  teamIdx: number
): Promise<void> {
  const lockRef = ref(ctx.db, martialTurnLockPath(ctx.tournamentIndex, matchIdx, teamIdx));
  await runTransaction(lockRef, (current) => {
    if (current != null && current.arenaIndex !== ctx.arenaIndex) return undefined;
    return null;
  }).catch(() => { /* nhả khoá hỏng thì thôi, khoá sẽ bị sân sau ghi đè khi trống */ });
}

/** Đặt lượt thi hiện tại của sân */
export function setLastMatchMartial(
  ctx: MartialWriteContext,
  matchMartialNo: number,
  teamMartialNo: number
): void {
  smartSet(ctx.db, lastMatchMartialPath(ctx.tournamentIndex, ctx.arenaIndex), {
    matchMartialNo,
    teamMartialNo,
  });
}

// ==================== Điều hướng lượt thi ====================

export interface MartialPosition {
  matchMartialNo: number;
  teamMartialNo: number;
}

/** Kẹp vị trí về khoảng hợp lệ — nguyên văn initVariable() */
export function clampMartialPosition(
  martial: MartialContent[],
  pos: MartialPosition
): MartialPosition & { theFirstTeamOfMatch: boolean; theLastTeamOfMatch: boolean } {
  let { matchMartialNo, teamMartialNo } = pos;

  if (matchMartialNo > martial.length) matchMartialNo = martial.length;
  if (matchMartialNo < 1) matchMartialNo = 1;

  const matchIdx = matchMartialNo - 1;
  const teams = martial[matchIdx]?.team ?? [];

  let theLastTeamOfMatch = false;
  if (teamMartialNo > teams.length) teamMartialNo = teams.length;
  if (teamMartialNo === teams.length) theLastTeamOfMatch = true;

  let theFirstTeamOfMatch = false;
  if (teamMartialNo < 1) teamMartialNo = 1;
  if (teamMartialNo === 1) theFirstTeamOfMatch = true;

  return { matchMartialNo, teamMartialNo, theFirstTeamOfMatch, theLastTeamOfMatch };
}

/** Lượt thi kế tiếp — nguyên văn nextMatchMartial() */
export function nextMartialPosition(
  martial: MartialContent[],
  pos: MartialPosition
): MartialPosition {
  const cur = clampMartialPosition(martial, pos);
  const isVeryLast =
    cur.matchMartialNo === martial.length &&
    cur.teamMartialNo === martial[cur.matchMartialNo - 1].team.length;
  if (isVeryLast) return { matchMartialNo: cur.matchMartialNo, teamMartialNo: cur.teamMartialNo };

  let teamMartialNo = cur.teamMartialNo + 1;
  let matchMartialNo = cur.matchMartialNo;
  if (cur.theLastTeamOfMatch) {
    matchMartialNo++;
    teamMartialNo = 1;
  }
  return { matchMartialNo, teamMartialNo };
}

/** Lượt thi trước đó — nguyên văn prevMatchMartial() */
export function prevMartialPosition(
  martial: MartialContent[],
  pos: MartialPosition
): MartialPosition {
  const cur = clampMartialPosition(martial, pos);
  if (cur.matchMartialNo === 1 && cur.teamMartialNo === 1) {
    return { matchMartialNo: 1, teamMartialNo: 1 };
  }

  let teamMartialNo = cur.teamMartialNo - 1;
  let matchMartialNo = cur.matchMartialNo;
  if (cur.theFirstTeamOfMatch) {
    matchMartialNo--;
    teamMartialNo = martial[matchMartialNo - 1].team.length;
  }
  return { matchMartialNo, teamMartialNo };
}

/** Tổng số lượt thi của cả giải */
export function totalMartialTurns(martial: MartialContent[]): number {
  return martial.reduce((n, c) => n + (c.team?.length ?? 0), 0);
}

export type { MartialContent, MartialTeamEntry };
