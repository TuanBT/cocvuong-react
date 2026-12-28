/**
 * Notify Service — viec dang cho chu giai, gop tu MOI giai minh lam chu: don xin
 * quyen, va san nao dang co man giam sat thu hai.
 *
 * Vi sao phai co: bang duyet don nam trong trang Thiet dat, ma chu giai thi
 * hau het thoi gian dang o man giam sat hoac trang chu. Don ve luc do khong ai
 * thay, va nguoi xin quyen thi ngoi cho — dung luc sap vao tran. Cai chuong o
 * thanh tieu de la de don den DUNG cho nguoi duyet no dang nhin.
 *
 * Bao bang HINH, khong co tieng. Man giam sat da co tieng rieng cho luot thi
 * va cho hiep dau — them mot tieng nua thi giua giai khong ai biet tieng vua
 * roi nghia la gi. Cham do va con so tren chuong la du.
 *
 * Khong co server nen khong co push notification: khong mo app thi khong thay
 * don. Do la gioi han that, khong code vong qua duoc.
 */
import { AccessRequest, ArenaAssignmentKey, getStaff, subscribeRequests } from './staffService';
import { ArenaScreen, subscribeArenaScreens } from './mainScreenService';
import {
  TournamentId, TournamentSummary, subscribeOwnedTournaments,
} from './tournamentService';

export interface PendingRequest {
  tournamentId: TournamentId;
  tournamentName: string;
  request: AccessRequest;
}

/** Mot san dang co tu hai man giam sat tro len — chu giai chon man nao cham */
export interface ScreenConflict {
  tournamentId: TournamentId;
  tournamentName: string;
  arena: ArenaAssignmentKey;
  mainScreen: string | null;
  screens: (ArenaScreen & { name: string })[];
}

/** Moi nhat len truoc — don vua ve la thu chu giai can nhin ngay */
function newestFirst(a: PendingRequest, b: PendingRequest): number {
  return (b.request.createdAt || 0) - (a.request.createdAt || 0);
}

/**
 * Nghe mot thu tren MOI giai cua `uid`, gom lam mot danh sach.
 *
 * Danh sach giai duoc nghe song (`subscribeOwnedTournaments`) chu khong doc
 * mot lan: tao giai moi giua phien la don cua no phai vao chuong ngay, khong
 * bat chu giai tai lai trang.
 */
function watchOwned<T>(
  uid: string,
  watchOne: (t: TournamentSummary, cb: (items: T[]) => void) => () => void,
  cb: (all: T[]) => void
): () => void {
  /** Cua tung giai, giu rieng de mot giai doi thi khong phai dung lai ca lu */
  const byTournament = new Map<TournamentId, T[]>();
  /** Huy dang ky theo tung giai — giai bi dong / doi chu thi go dung cai do */
  const perTournament = new Map<TournamentId, () => void>();
  let stopped = false;

  const emit = () => {
    if (!stopped) cb(Array.from(byTournament.values()).flat());
  };

  const unwatch = (id: TournamentId) => {
    perTournament.get(id)?.();
    perTournament.delete(id);
    byTournament.delete(id);
  };

  const stopIndex = subscribeOwnedTournaments(uid, (owned) => {
    if (stopped) return;
    const live = new Set(owned.map((t) => t.id));
    for (const id of [...perTournament.keys()]) {
      if (!live.has(id)) unwatch(id);
    }
    for (const t of owned) {
      if (perTournament.has(t.id)) continue;
      perTournament.set(t.id, watchOne(t, (items) => {
        byTournament.set(t.id, items);
        emit();
      }));
    }
    emit();
  });

  return () => {
    stopped = true;
    stopIndex();
    for (const id of [...perTournament.keys()]) unwatch(id);
  };
}

/**
 * Moi don dang cho tren MOI giai cua `uid`.
 *
 * Don da bi tu choi khong tinh — no nam lai trong DB chi de rules chan nguoi
 * kia nop lai, chu khong con viec gi cho chu giai lam.
 */
export function subscribePendingRequests(
  uid: string,
  cb: (list: PendingRequest[]) => void
): () => void {
  return watchOwned<PendingRequest>(
    uid,
    (t, update) => subscribeRequests(
      t.id,
      (requests) => update(
        requests
          .filter((r) => !r.rejectedAt)
          .map((request) => ({ tournamentId: t.id, tournamentName: t.name, request }))
      ),
      // Doc khong duoc (vua mat quyen chu giai) thi coi nhu khong co don —
      // im lang con hon mot cham do bao vi loi
      () => update([])
    ),
    (all) => cb(all.sort(newestFirst))
  );
}

/** Moi san dang co man thu hai, tren MOI giai cua `uid` */
export function subscribeScreenConflicts(
  uid: string,
  cb: (list: ScreenConflict[]) => void
): () => void {
  const names = new Map<string, string>([[uid, 'Bạn']]);

  return watchOwned<ScreenConflict>(uid, (t, update) => {
    let latest: ScreenConflict[] = [];
    let stopped = false;
    const emit = () => {
      if (stopped) return;
      update(latest.map((c) => ({
        ...c, screens: c.screens.map((s) => ({ ...s, name: names.get(s.uid) || '' })),
      })));
    };

    const stop = subscribeArenaScreens(t.id, (arenas) => {
      latest = arenas.filter((a) => a.screens.length > 1).map((a) => ({
        tournamentId: t.id,
        tournamentName: t.name,
        arena: a.arena,
        mainScreen: a.main?.screen ?? null,
        screens: a.screens.map((s) => ({ ...s, name: '' })),
      }));
      emit();
      // Nhanh presence khong ghi ten nguoi (ai cung doc duoc) — tra trong danh sach giam sat
      for (const s of latest.flatMap((c) => c.screens)) {
        if (names.has(s.uid)) continue;
        names.set(s.uid, '');
        getStaff(t.id, s.uid).then((m) => { names.set(s.uid, m?.name || ''); emit(); }, () => undefined);
      }
    });
    return () => { stopped = true; stop(); };
  }, cb);
}
