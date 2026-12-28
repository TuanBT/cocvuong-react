import React, { Component } from 'react';
import Button from '../ui/Button';
import ConfirmModal from '../ui/ConfirmModal';
import { database } from '../../firebase';
import { ArenaStatus, joinArena } from '../../services/mainScreenService';
import { ArenaAssignmentKey, arenaKeyLabel } from '../../services/staffService';
import { logEvent, logOnce } from '../../services/logService';
import type { TournamentSummary } from '../../services/tournamentService';

interface MainScreenGateProps {
  uid: string;
  tournament: TournamentSummary;
  arenaKey: ArenaAssignmentKey;
  /** Chủ giải, admin, hoặc giải chưa có chủ */
  canDecide: boolean;
  onChangeArena: () => void;
  /** Khung trang của cổng vào, có thanh tiêu đề và chuông */
  shell: (title: string, subtitle: string, body: React.ReactNode) => React.ReactNode;
  children: () => React.ReactNode;
}

interface MainScreenGateState extends ArenaStatus {
  /** Từng chấm rồi mới bị chặn — chủ giải vừa chuyển sân đi */
  replaced: boolean;
  confirming: boolean;
  busy: boolean;
  error: string;
}

/**
 * Mỗi sân chỉ một màn giám sát được chấm — luật ở `mainScreenService`.
 *
 * Màn bị chặn thì màn chấm KHÔNG được dựng lên, chứ không phải che đi: nó không
 * nghe phiếu, không bắt phím, không chạy đồng hồ.
 */
class MainScreenGate extends Component<MainScreenGateProps, MainScreenGateState> {
  arena: ReturnType<typeof joinArena> | null = null;

  state: MainScreenGateState = {
    role: 'checking', main: null, holder: null, replaced: false, confirming: false, busy: false, error: '',
  };

  componentDidMount() {
    const { uid, tournament, arenaKey } = this.props;
    this.arena = joinArena(tournament.id, arenaKey, uid, (status) => {
      this.setState((prev) => ({
        ...status,
        replaced: status.role !== 'main' && (prev.replaced || prev.role === 'main'),
        confirming: prev.confirming && status.role === 'blocked',
      }));
    });
  }

  componentDidUpdate(_: MainScreenGateProps, prev: MainScreenGateState) {
    const { role, main, replaced } = this.state;
    const { uid, tournament, arenaKey } = this.props;
    if (role === prev.role || tournament.demo) return;
    if (role === 'main' && (prev.role === 'blocked' || prev.role === 'free')) logEvent('nhan-san', { boi: main?.by });
    if (role === 'blocked' && prev.role !== 'free') {
      logOnce(database, tournament.id, { vai: 'Màn giám sát thứ hai', san: Number(arenaKey.slice(-1)), uid },
        'man-bi-chan', { mon: arenaKey.slice(0, -1), chinh: main?.screen, boi: main?.by, dangCham: replaced });
    }
  }

  componentWillUnmount() {
    this.arena?.leave();
    this.arena = null;
  }

  takeOver = async () => {
    this.setState({ confirming: false, busy: true, error: '' });
    try {
      await this.arena?.takeOver();
      if (this.arena) this.setState({ busy: false });
    } catch {
      if (this.arena) this.setState({ busy: false, error: 'Chưa nhận được sân. Màn kia vừa quay lại, hoặc mạng đang yếu — thử lại giúp.' });
    }
  };

  render() {
    const { role, main, holder, replaced, confirming, busy, error } = this.state;
    const { uid, tournament, arenaKey, canDecide, onChangeArena, shell, children } = this.props;

    if (role === 'main') return children();

    if (role === 'checking') {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50 text-slate-500">
          <i className="fa-solid fa-circle-notch fa-spin text-2xl text-accent-600" aria-hidden="true" />
          <p className="m-0 text-sm">Đang vào sân…</p>
        </div>
      );
    }

    const free = role === 'free';
    const where = holder && [holder.device, main?.uid === uid ? 'cùng tài khoản này' : ''].filter(Boolean).join(', ');
    const title = free ? 'Màn đang chấm đã đóng hoặc mất mạng'
      : replaced ? 'Sân này đã chuyển sang màn khác' : 'Sân này đang chấm ở màn khác';

    return shell(title, `${arenaKeyLabel(arenaKey)} — ${tournament.name.replace(/\n/g, ' ')}`, (
      <div data-man={role}>
        <p className="m-0 mb-4 text-sm text-slate-600 leading-relaxed">
          {free ? 'Bấm nút dưới đây nếu muốn chấm tiếp ở màn này. Nếu màn kia sắp quay lại thì cứ để yên.' : (
            <>
              Mỗi sân chỉ một màn giám sát được chấm{where ? <> — hiện là <b>{where}</b></> : ''}.
              Màn này không nhận phiếu và không sửa được điểm.
              {!canDecide && (
                <> Muốn chấm ở đây thì đóng màn kia, hoặc nhờ chủ giải bấm <b>chuông</b> trên thanh tiêu đề rồi chọn màn này.</>
              )}
            </>
          )}
        </p>

        {error && (
          <p role="alert" className="m-0 mb-4 text-sm text-red-700 bg-red-50 border border-red-200
            rounded-control px-3 py-2.5">{error}</p>
        )}

        <div className="space-y-2">
          {(free || canDecide) && (
            <Button variant="primary" size="lg" block icon="fa-solid fa-display" disabled={busy}
              onClick={free ? this.takeOver : () => this.setState({ confirming: true })}>
              Chấm ở màn này
            </Button>
          )}
          <Button variant="secondary" block icon="fa-solid fa-right-left" onClick={onChangeArena}>Đổi sân</Button>
        </div>

        <ConfirmModal
          isOpen={confirming}
          title="Chuyển sân sang màn này?"
          message="Màn đang chấm sẽ bị chặn ngay và đồng hồ hiệp bên đó mất. Điểm đã lên vẫn còn nguyên. Nên chuyển lúc nghỉ giữa trận."
          confirmLabel="Chuyển"
          onConfirm={this.takeOver}
          onCancel={() => this.setState({ confirming: false })}
        />
      </div>
    ));
  }
}

export default MainScreenGate;
