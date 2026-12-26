import React from 'react';

interface RefereeStatusBarProps {
  /** So hien thi cua giam dinh, dem tu 1 */
  no: number;
  isOnline: boolean;
  /**
   * - `stacked`: ten o tren, "Chưa kết nối" o duoi
   * - `icon`:    mot dong, chua noi thi chi co hinh — doi khang 5 giam dinh, o thap
   */
  layout: 'stacked' | 'icon';
  className?: string;
}

/**
 * O ten giam dinh tren man giam sat, doi mau theo ket noi cua may cham.
 *
 * Ca o doi mau chu khong chi mot cham: nguoi truc phai liec tu xa la biet.
 * Vang chu khong do/xanh duong — hai mau do la mau goc. Chua noi thi kem hinh
 * va chu de khong phai doan theo mau; noi roi thi thoi, binh thuong khong can doc.
 *
 * Co chu chan theo ca vw: man 4:3 cot giam dinh hep, chi theo vh thi so giam
 * dinh bi cat mat.
 */
const RefereeStatusBar: React.FC<RefereeStatusBarProps> = ({ no, isOnline, layout, className = '' }) => {
  const warning = !isOnline && <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />;

  return (
    <div
      role="status"
      id={`referee-online-${no}`}
      data-online={isOnline}
      aria-label={isOnline ? `Giám định ${no} đã kết nối` : `Giám định ${no} chưa kết nối`}
      title={isOnline ? 'Đã kết nối' : 'Chưa kết nối — máy giám định chưa vào hoặc rớt mạng'}
      className={`flex-shrink-0 px-[0.3vh] py-[0.4vh] text-center font-bold leading-tight
        whitespace-nowrap transition-colors ${className}
        ${isOnline ? 'bg-emerald-600 text-white' : 'bg-amber-300 text-amber-950'}`}
    >
      {layout === 'stacked' && (
        // Giu cho san cho hai dong: noi roi thi chi con ten, khong de o diem
        // nhay len xuong moi lan may vao / rot mang
        <div className="flex flex-col justify-center"
          style={{ minHeight: 'calc((min(2.2vh, 1.35vw) + min(1.7vh, 1vw)) * 1.25)' }}>
          <div className="text-[min(2.2vh,1.35vw)]">Giám định {no}</div>
          {!isOnline && (
            <div className="text-[min(1.7vh,1vw)] font-semibold flex items-center justify-center gap-[0.4vh]">
              {warning} Chưa kết nối
            </div>
          )}
        </div>
      )}

      {layout === 'icon' && (
        <div className="text-[min(1.9vh,1.15vw)] flex items-center justify-center gap-[0.4vh]">
          {warning} Giám định {no}
        </div>
      )}
    </div>
  );
};

export default React.memo(RefereeStatusBar);
