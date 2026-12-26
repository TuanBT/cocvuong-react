import React from 'react';
import { ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';

interface ToastProps {
  /** Trang cham diem dat o giua tren de khong che noi dung hai ben */
  position?: 'top-center' | 'top-right';
  autoClose?: number;
  /**
   * Cham xuyen qua thong bao xuong nut ben duoi — cho cac man cham diem.
   *
   * Bam lien tay thi thong bao xep chong, che phan tren cua nut diem; de no an
   * cu cham thi diem mat ma khong ai biet. Bo luon dau x: cham x luc nay la
   * cham trung nut diem nam duoi.
   */
  passThrough?: boolean;
}

/**
 * Cau hinh thong bao dung chung. Truoc day moi trang mot kieu:
 * cho hien 800ms, cho 5s, cho co thanh tien trinh, cho khong.
 */
const Toast: React.FC<ToastProps> = ({ position = 'top-center', autoClose = 2200, passThrough = false }) => (
  <ToastContainer
    position={position}
    autoClose={autoClose}
    hideProgressBar
    newestOnTop
    closeOnClick
    pauseOnFocusLoss={false}
    draggable={false}
    theme="colored"
    {...(passThrough ? { className: 'pointer-events-none', closeButton: false } : {})}
  />
);

export default Toast;
