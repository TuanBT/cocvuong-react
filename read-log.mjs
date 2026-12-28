#!/usr/bin/env node
/**
 * Đọc nhật ký một giải (ghi bởi src/services/logService.ts), ghép mọi máy lại
 * theo giờ. Cần đã `firebase login`.
 *
 *   node read-log.mjs                 các giải đang có nhật ký
 *   node read-log.mjs <khoá giải>     tóm tắt từng máy, rồi toàn bộ diễn biến
 *     --tran=12                       chỉ các dòng của trận 12
 *     --loai=mat-mang,bo-chuoi        chỉ vài loại việc
 *     --tom-tat                       chỉ phần tóm tắt
 *     --lan=1                         giải trước, nếu khoá này đã nạp Excel làm giải mới
 *     --dev                           đọc nhánh dev/
 *     --tep=log.json                  đọc từ file thay vì Firebase
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const tournament = args.find((a) => !a.startsWith('--'));
const root = args.includes('--dev') ? '/dev' : '';

const load = (path, ...flags) => JSON.parse(execFileSync(
  'firebase', ['database:get', root + path, '--project', 'prod', ...flags],
  { maxBuffer: 1 << 28, encoding: 'utf8' }
));

const file = option('tep');
if (!tournament && !file) {
  const names = load('/tournamentIndex') || {};
  for (const id of Object.keys(load('/tournamentLog', '--shallow') || {})) {
    console.log(`${id}\t${(names[id]?.tournamentName || '(không có trong chỉ mục)').replace(/\s*\n\s*/g, ' / ')}`);
  }
  process.exit(0);
}

const sessions = (file ? JSON.parse(fs.readFileSync(file, 'utf8')) : load(`/tournamentLog/${tournament}`)) || {};

const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium',
});
const time = (at) => `${clock.format(at)}.${String(at % 1000).padStart(3, '0')}`;
const nameOf = (who = {}) => [
  who.vai || 'không rõ',
  who.san === undefined ? '' : `Sân ${who.san === 0 ? 'A' : 'B'}`,
  who.ghe ? `GĐ${who.ghe}` : '',
].filter(Boolean).join(' ');

const all = Object.entries(sessions).map(([id, { may, ...batches }]) => ({
  id, may, own: Object.keys(batches).sort().flatMap((key) => JSON.parse(batches[key])),
}));

// Nạp Excel vào giải đã đóng là bắt đầu giải mới trên cùng khoá: cắt tại đó
const starts = all.flatMap((s) => s.own).filter((r) => r[1] === 'giai-moi').map((r) => r[0]).sort((a, b) => a - b);
const times = all.flatMap((s) => s.own.map((r) => r[0]));
const bounds = [...(times.some((at) => at < (starts[0] ?? Infinity)) ? [-Infinity] : []), ...starts, Infinity];
const runs = bounds.length - 1;
const run = Number(option('lan') || runs);
if (runs > 1) {
  console.log(`Khoá này có ${runs} giải nối nhau, đang xem giải thứ ${run} (đổi bằng --lan=1..${runs}):`);
  for (let i = 0; i < runs; i++) {
    const own = times.filter((at) => at >= bounds[i] && at < bounds[i + 1]).sort((a, b) => a - b);
    console.log(`  ${i + 1}. ${time(own[0]).slice(0, 16)} → ${time(own[own.length - 1]).slice(0, 16)}`);
  }
}

const rows = [];
const machines = [];
for (const { id, may, own: every } of all) {
  const own = every.filter(([at]) => at >= bounds[run - 1] && at < bounds[run]);
  if (!own.length) continue;
  const name = `${nameOf(may)} #${id.slice(-4)}`;
  const count = (type) => own.filter((r) => r[1] === type).length;
  const waits = own.map((r) => r[2]?.ms).filter((ms) => ms !== undefined).sort((a, b) => a - b);
  machines.push({
    'máy': name,
    'từ': own.length ? time(own[0][0]).slice(5, 19) : '',
    'đến': own.length ? time(own[own.length - 1][0]).slice(5, 19) : '',
    'dòng': own.length,
    'rớt mạng': count('mat-mang'),
    'lỗi': own.filter((r) => r[1] === 'loi' || r[2]?.loi).length,
    'gửi giữa/lâu nhất (ms)': waits.length ? `${waits[waits.length >> 1]}/${waits[waits.length - 1]}` : '',
    'bản web': may?.ban || '',
    'thiết bị': (may?.may || '').replace(/^Mozilla\/5\.0 \(([^)]*)\).*/, '$1').slice(0, 40),
  });
  for (const [at, type, data] of own) rows.push({ at, name, type, data });
}

machines.sort((a, b) => a['từ'].localeCompare(b['từ']));
console.table(machines);

if (!args.includes('--tom-tat')) {
  const match = option('tran');
  const types = option('loai')?.split(',');
  rows
    .filter((r) => (!match || String(r.data?.tran) === match) && (!types || types.includes(r.type)))
    .sort((a, b) => a.at - b.at)
    .forEach((r) => console.log(`${time(r.at)}  ${r.name}  ${r.type}  ${r.data ? JSON.stringify(r.data) : ''}`));
}
