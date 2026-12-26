import React from 'react';
import { createPortal } from 'react-dom';
import ConfirmModal from './ConfirmModal';

type MenuConfirmProps = Omit<React.ComponentProps<typeof ConfirmModal>, 'isOpen'>;

/**
 * Hop hoi lai mo ra tu mot MENU tren thanh tieu de (Dang xuat, Thoat).
 *
 * Khac `ConfirmModal` o hai cho, deu vi cho no dung:
 *
 *   · **Ve thang vao `body`.** Thanh tieu de co `backdrop-blur`, de nam trong do
 *     thi `fixed` bi bo theo thanh chu khong phu het man hinh.
 *   · **Giu het phim lai.** Cac man cham nghe phim o `document`: phim cach la
 *     chay dong ho, mui ten la cong diem, Enter la gui diem, Esc la xoa so dang
 *     go. Bam phim tren hop hoi ma lot xuong do la sai diem that.
 *
 * Chi dung khi can hoi — khong co `isOpen`, mo/dong bang cach ve hay khong ve.
 */
const MenuConfirm: React.FC<MenuConfirmProps> = (props) =>
  createPortal(
    <div
      role="presentation"
      onKeyDown={(e) => {
        e.stopPropagation();
        // Modal nghe Esc o `document`, ma phim vua bi giu lai o day
        if (e.key === 'Escape') props.onCancel();
      }}
    >
      <ConfirmModal {...props} isOpen />
    </div>,
    document.body
  );

export default MenuConfirm;
