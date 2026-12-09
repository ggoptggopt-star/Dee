(() => {
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtDate = (d) => new Date(String(d).replace(' ', 'T')).toLocaleDateString('th-TH', {day:'numeric', month:'short', year:'numeric'});
const fullName = (p, n) => `${p || ''}${n || ''}`.trim();
const STATUS = {pending:'รอการตรวจสอบ', revision:'รอแก้ไข', approved:'อนุมัติแล้ว', rejected:'ไม่อนุมัติ'};
const PREFIXES = ['นาย', 'นางสาว', 'นาง'];
const LEVELS = ['ปวช.1', 'ปวช.2', 'ปวช.3', 'ปวส.1', 'ปวส.2'];
const REV_PRESETS = [
  'ภาพหลักฐานไม่ชัดเจน',
  'ภาพไม่ตรงกับหัวข้อที่เลือก',
  'รายละเอียดน้อยเกินไป กรุณาอธิบายเพิ่มเติม',
  'หัวข้อไม่ตรงกับกิจกรรมที่ทำ',
  'วันที่ดำเนินการไม่ถูกต้อง'
];

let me = null, cfg = {client_id:''};

const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  home:   svg('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>'),
  trophy: svg('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>'),
  pen:    svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>'),
  list:   svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  shield: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/>'),
  user:   svg('<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>'),
  cert:   svg('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h4"/><circle cx="15" cy="16" r="2"/>')
};

async function api(action, {method='GET', json, form, query=''} = {}) {
  const opt = {method, headers:{'X-Requested-With':'dss'}, credentials:'same-origin'};
  if (json) { opt.method = 'POST'; opt.body = JSON.stringify(json); opt.headers['Content-Type'] = 'application/json'; }
  if (form) { opt.method = 'POST'; opt.body = form; }
  const r = await fetch('api.php?action=' + action + query, opt);
  const data = await r.json().catch(() => ({error:'ไม่สามารถติดต่อเซิร์ฟเวอร์ได้'}));
  if (!r.ok) throw new Error(data.error || 'เกิดข้อผิดพลาดในการดำเนินการ');
  return data;
}

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

/* ---------- Auto-save Drafts (localStorage + IndexedDB for images) ---------- */
const draftJson = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
  del(k) { try { localStorage.removeItem(k); } catch (_) {} }
};
const draftBlob = (() => {
  const open = () => new Promise((res, rej) => {
    if (!window.indexedDB) return rej();
    const r = indexedDB.open('dss_drafts', 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('blobs')) r.result.createObjectStore('blobs'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const run = async (mode, fn) => {
    try {
      const db = await open();
      return await new Promise((res, rej) => {
        const tx = db.transaction('blobs', mode);
        const req = fn(tx.objectStore('blobs'));
        req.onsuccess = () => res(req.result ?? null);
        req.onerror = () => rej(req.error);
        tx.oncomplete = () => db.close();
      });
    } catch (_) { return null; }
  };
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    set: (k, v) => run('readwrite', (s) => s.put(v, k)),
    del: (k) => run('readwrite', (s) => s.delete(k))
  };
})();

/* ---------- Client-side image compression (sharp & readable) ---------- */
async function loadImg(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file); } catch (_) { /* fallback */ }
  }
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('ไม่สามารถอ่านไฟล์ภาพได้')); };
    img.src = url;
  });
}
async function compressImage(file, {maxSide = 1600, quality = 0.82, maxBytes = 1200000, square = false} = {}) {
  const src = await loadImg(file);
  const sw = src.width, sh = src.height;
  let sx = 0, sy = 0, cw = sw, ch = sh, tw = sw, th = sh;
  if (square) {
    const side = Math.min(sw, sh);
    sx = Math.floor((sw - side) / 2);
    sy = Math.floor((sh - side) / 2);
    cw = ch = side;
    tw = th = Math.min(side, maxSide);
  } else if (Math.max(sw, sh) > maxSide) {
    const ratio = maxSide / Math.max(sw, sh);
    tw = Math.round(sw * ratio);
    th = Math.round(sh * ratio);
  }
  const canvas = document.createElement('canvas');
  canvas.width = tw; canvas.height = th;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, tw, th);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, tw, th);
  if (src.close) src.close();

  const toBlob = (q) => new Promise((res) => canvas.toBlob(res, 'image/jpeg', q));
  let q = quality, blob = await toBlob(q);
  while (blob && blob.size > maxBytes && q > 0.58) {
    q = +(q - 0.07).toFixed(2);
    blob = await toBlob(q);
  }
  if (!blob) throw new Error('ไม่สามารถประมวลผลไฟล์ภาพได้');
  return new File([blob], 'photo.jpg', {type: 'image/jpeg'});
}

/* ---------- Downloadable A4 Certificate PNG ---------- */
const THAI_MONTHS = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
function loadUrlImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
async function downloadCertificate(user, approvedCount) {
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  const logo = await loadUrlImage('img/logo.png');

  const W = 1240, H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const FONT = '"Noto Sans Thai","Sarabun",sans-serif';

  // White paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Subtle double official border (college maroon + gold)
  ctx.strokeStyle = '#7c1d23';
  ctx.lineWidth = 3;
  ctx.strokeRect(42, 42, W - 84, H - 84);
  ctx.strokeStyle = '#c59b27';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(54, 54, W - 108, H - 108);

  // Faint centered college logo watermark
  if (logo) {
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.drawImage(logo, (W - 600) / 2, 540, 600, 600);
    ctx.restore();
  }

  // Top center college logo
  if (logo) {
    ctx.drawImage(logo, (W - 220) / 2, 110, 220, 220);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Title
  ctx.fillStyle = '#111827';
  ctx.font = `700 48px ${FONT}`;
  ctx.fillText('หนังสือรับรองดาวความดี', W / 2, 395);

  ctx.fillStyle = '#374151';
  ctx.font = `400 30px ${FONT}`;
  ctx.fillText('หนังสือสำคัญฉบับนี้ให้ไว้เพื่อแสดงการรับรองว่า', W / 2, 470);

  // Student Full Name (auto-fit if long)
  const nameTxt = fullName(user.prefix, user.name);
  let nameSize = 54;
  ctx.font = `700 ${nameSize}px ${FONT}`;
  while (ctx.measureText(nameTxt).width > W - 200 && nameSize > 34) {
    nameSize -= 2;
    ctx.font = `700 ${nameSize}px ${FONT}`;
  }
  ctx.fillStyle = '#111827';
  ctx.fillText(nameTxt, W / 2, 575);

  // Student details
  ctx.fillStyle = '#1f2937';
  ctx.font = `600 30px ${FONT}`;
  if (user.student_id) ctx.fillText(`(รหัสนักศึกษา ${user.student_id})`, W / 2, 655);

  ctx.fillStyle = '#374151';
  ctx.font = `400 28px ${FONT}`;
  const classDept = [
    user.class_level ? `ระดับชั้น ${user.class_level}` : '',
    user.department ? `สาขาวิชา${user.department}` : ''
  ].filter(Boolean).join('  ');
  if (classDept) ctx.fillText(classDept, W / 2, 712);
  ctx.fillText('วิทยาลัยการอาชีพองครักษ์', W / 2, 766);
  ctx.fillText('สังกัดสำนักงานคณะกรรมการการอาชีวศึกษา', W / 2, 818);

  // Ornamental divider helper
  const drawDivider = (y) => {
    ctx.strokeStyle = '#c59b27';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(290, y); ctx.lineTo(W / 2 - 34, y);
    ctx.moveTo(W / 2 + 34, y); ctx.lineTo(W - 290, y);
    ctx.stroke();
    ctx.fillStyle = '#c59b27';
    ctx.font = `700 28px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('★', W / 2, y + 1);
  };

  drawDivider(895);

  // Summary rows
  const totalStars = Number(user.total_score || 0);
  const drawStatRow = (y, label, val, unit, valColor) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1f2937';
    ctx.font = `600 34px ${FONT}`;
    ctx.fillText(label, 340, y);

    ctx.textAlign = 'center';
    ctx.fillStyle = valColor;
    ctx.font = `700 44px ${FONT}`;
    ctx.fillText(String(val), 735, y - 2);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#1f2937';
    ctx.font = `600 34px ${FONT}`;
    ctx.fillText(unit, 835, y);
  };
  drawStatRow(978, 'ได้รับดาวความดี', totalStars, 'ดวง', '#b45309');
  drawStatRow(1058, 'ได้บันทึกความดี', approvedCount, 'ครั้ง', '#111827');

  drawDivider(1135);

  // System & Thai date
  const now = new Date();
  const thaiDate = `ออกให้ ณ วันที่ ${now.getDate()} ${THAI_MONTHS[now.getMonth()]} พ.ศ. ${now.getFullYear() + 543}`;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');

  ctx.textAlign = 'center';
  ctx.fillStyle = '#374151';
  ctx.font = `600 28px ${FONT}`;
  ctx.fillText('จากระบบบันทึกความดี OKRC D-ZONE', W / 2, 1235);
  ctx.font = `400 28px ${FONT}`;
  ctx.fillText(thaiDate, W / 2, 1295);

  // Footer section
  ctx.textAlign = 'left';
  ctx.fillStyle = '#4b5563';
  ctx.font = `400 20px ${FONT}`;
  ctx.fillText('คำแนะนำ : ผู้ใช้สามารถตรวจสอบความถูกต้องของหนังสือรับรองฉบับนี้จากคิวอาร์โค้ด', 92, 1468);

  ctx.textAlign = 'right';
  ctx.fillText(`พิมพ์ เวลา ${hh}:${mm} น.`, W - 92, 1468);

  ctx.strokeStyle = '#c59b27';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(92, 1494); ctx.lineTo(W - 92, 1494);
  ctx.stroke();

  if (logo) ctx.drawImage(logo, 92, 1522, 114, 114);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#7c1d23';
  ctx.font = `700 26px ${FONT}`;
  ctx.fillText('วิทยาลัยการอาชีพองครักษ์', 224, 1550);
  ctx.fillStyle = '#374151';
  ctx.font = `400 22px ${FONT}`;
  ctx.fillText('สังกัดสำนักงานคณะกรรมการการอาชีวศึกษา', 224, 1586);
  ctx.fillStyle = '#6b7280';
  ctx.font = `400 20px ${FONT}`;
  ctx.fillText('https://dee.ongkharak.ac.th', 224, 1618);

  // Verification QR Code (bottom-right)
  const vCode = user.verify_code || '';
  if (window.qrcode && vCode) {
    const verifyUrl = `${location.origin}${location.pathname}#/verify?u=${encodeURIComponent(user.id)}&c=${encodeURIComponent(vCode)}`;
    const qr = window.qrcode(0, 'M');
    qr.addData(verifyUrl);
    qr.make();
    const count = qr.getModuleCount();
    const qrSize = 148;
    const qrX = W - 92 - qrSize;
    const qrY = 1510;
    const cell = qrSize / count;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(qrX - 6, qrY - 6, qrSize + 12, qrSize + 12);
    ctx.fillStyle = '#111827';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(qrX + c * cell, qrY + r * cell, Math.ceil(cell), Math.ceil(cell));
        }
      }
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#4b5563';
    ctx.font = `400 17px monospace`;
    ctx.fillText(vCode, qrX + qrSize / 2, qrY + qrSize + 20);
  }

  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('ไม่สามารถสร้างไฟล์ภาพได้');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `OKRC-D-ZONE-หนังสือรับรอง-${user.student_id || user.id}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ---------- Auth ---------- */
function mountGoogleButton(el) {
  if (!el) return;
  const draw = () => {
    google.accounts.id.initialize({client_id: cfg.client_id, callback: onCredential});
    google.accounts.id.renderButton(el, {theme:'outline', size:'large', text:'signin_with', shape:'pill', locale:'th'});
  };
  if (window.google && google.accounts) draw();
  else { const w = setInterval(() => { if (window.google && google.accounts) { clearInterval(w); draw(); } }, 150); }
}
async function onCredential(resp) {
  try {
    const d = await api('login', {json:{credential: resp.credential}});
    me = d.user;
    if (needsProfile()) {
      toast('กรุณากรอกข้อมูลส่วนตัวให้ครบถ้วน');
    } else {
      toast('ยินดีต้อนรับ ' + fullName(me.prefix, me.name));
    }
    afterLogin();
  } catch (e) { toast(e.message); }
}
function hasCustomPhoto(u = me) {
  return Boolean(u && typeof u.photo === 'string' && u.photo.startsWith('uploads/av_'));
}
function needsProfile() {
  return me && me.role !== 'admin' && (!Number(me.profile_completed) || !hasCustomPhoto(me));
}
function afterLogin() {
  renderChrome();
  const t = me.role === 'admin' ? '#/admin' : (needsProfile() ? '#/profile' : '#/');
  if (location.hash === t || (t === '#/' && !location.hash)) route();
  else location.hash = t;
}
async function logout() {
  await api('logout', {json:{}});
  me = null; renderChrome();
  if (location.hash === '#/' || !location.hash) route();
  else location.hash = '#/';
}

/* ---------- Chrome (nav + user box) ---------- */
function renderChrome() {
  const nav = $('#nav'), box = $('#userbox');
  if (!me) {
    nav.innerHTML = '';
    nav.hidden = true;
    box.innerHTML = '';
    return;
  }
  nav.hidden = false;
  let links;
  if (needsProfile()) {
    links = [['#/profile', 'user', 'โปรไฟล์']];
  } else if (me.role === 'admin') {
    links = [['#/', 'home', 'หน้าหลัก'], ['#/board', 'trophy', 'อันดับ'], ['#/admin', 'shield', 'ผู้ดูแลระบบ'], ['#/profile', 'user', 'โปรไฟล์']];
  } else {
    links = [['#/', 'home', 'หน้าหลัก'], ['#/board', 'trophy', 'อันดับ'], ['#/submit', 'pen', 'บันทึกความดี'], ['#/mine', 'list', 'ประวัติของฉัน'], ['#/profile', 'user', 'โปรไฟล์']];
  }
  nav.innerHTML = links.map(([h, i, t]) => `<a href="${h}" data-h="${h}">${ICON[i]}<span>${t}</span></a>`).join('');
  const label = me.role === 'admin' ? 'ผู้ดูแลระบบ' : fullName(me.prefix, me.name);
  box.innerHTML = `<a class="profile-chip" href="#/profile" title="โปรไฟล์">
    ${me.photo ? `<img class="avatar" src="${esc(me.photo)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar-ph">${ICON.user}</span>`}
    <span>${esc(label)}</span></a>`;
}
function markActive() {
  const cur = location.hash || '#/';
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.h === cur));
  const chip = $('#userbox .profile-chip');
  if (chip) chip.classList.toggle('active', cur === '#/profile');
}

/* ---------- Views ---------- */
const view = (html) => { $('#view').innerHTML = html; window.scrollTo(0, 0); };
const loading = () => view('<div class="spinner"></div>');

/* หน้าเข้าสู่ระบบ */
function vLogin(tab = 'user') {
  if (me) { afterLogin(); return; }
  view(`<div class="login">
    <div class="login-head"><div class="logo-mark">${ICON.trophy}</div>
      <h1>OKRC D-ZONE</h1><p class="muted">ระบบบันทึกและสะสมดาวความดี</p></div>
    <div class="card">
      <div class="tabs seg">
        <button type="button" data-t="user" class="${tab === 'user' ? 'on' : ''}">ผู้ใช้งาน</button>
        <button type="button" data-t="admin" class="${tab === 'admin' ? 'on' : ''}">ผู้ดูแลระบบ</button>
      </div>
      ${tab === 'user' ? `
        <div id="gbtn" style="display:flex;justify-content:center;padding:12px 0;min-height:68px"></div>`
      : `
        <form id="af">
          <label for="au">ชื่อผู้ใช้</label>
          <input id="au" name="username" autocomplete="username" required>
          <label for="ap">รหัสผ่าน</label>
          <input id="ap" name="password" type="password" autocomplete="current-password" required>
          <p style="margin-top:18px"><button class="btn" id="ago" style="width:100%">เข้าสู่ระบบ</button></p>
        </form>`}
    </div>
  </div>`);
  document.querySelectorAll('.login .tabs button').forEach((b) => b.onclick = () => vLogin(b.dataset.t));
  if (tab === 'user') mountGoogleButton($('#gbtn'));
  else {
    $('#au').focus();
    $('#af').onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('#ago'); btn.disabled = true;
      try {
        const d = await api('admin_login', {json:{username: $('#au').value.trim(), password: $('#ap').value}});
        me = d.user; toast('เข้าสู่ระบบผู้ดูแลระบบเรียบร้อยแล้ว'); afterLogin();
      } catch (err) { toast(err.message); btn.disabled = false; }
    };
  }
}

function boardHtml(rows) {
  if (!rows.length) return '<div class="empty">ยังไม่มีข้อมูลดาวสะสม</div>';
  return rows.map((r, i) => {
    const sub = [r.class_level, r.department].filter(Boolean).join(' · ');
    return `<div class="rank"><div class="no">${i + 1}</div>
      ${r.photo ? `<img class="avatar" src="${esc(r.photo)}" alt="" referrerpolicy="no-referrer">` : ''}
      <div class="name">${esc(fullName(r.prefix, r.name))}${sub ? `<span class="rank-meta">${esc(sub)}</span>` : ''}</div>
      <div class="score">★ ${esc(r.total_score)} ดาว</div></div>`;
  }).join('');
}

async function vHome() {
  loading();
  const [d, td] = await Promise.all([api('board'), api('topics')]);
  const specials = (td.topics || []).filter((t) => Number(t.is_special) === 1);
  const isAdmin = me.role === 'admin';
  const my = d.my || {rank: null, approved: 0, stars: 0};
  const dispName = isAdmin ? 'ผู้ดูแลระบบ' : fullName(me.prefix, me.name);
  const sub1 = isAdmin
    ? 'ผู้ดูแลระบบ OKRC D-ZONE'
    : `(${[me.class_level, me.department].filter(Boolean).join(' · ') || 'นักศึกษา'})`;

  const spHtml = specials.length
    ? specials.map((s) => `<div class="sp-banner">
        <div class="sp-banner-text">
          <div class="sp-tag">★ กิจกรรมพิเศษ · รับ ${esc(s.stars)} ดาว</div>
          <h3>${esc(s.title)}</h3>
          <p>${isAdmin ? 'เปิดใช้งานอยู่ขณะนี้' : 'กดเข้าร่วมเพื่อบันทึกกิจกรรมพิเศษนี้'}</p>
          ${!isAdmin ? `<p style="margin-top:10px"><button type="button" class="btn light small" data-sp-id="${s.id}">เข้าร่วมกิจกรรม →</button></p>` : ''}
        </div>
        <img class="sp-logo" src="img/logo.png" alt="OKRC">
      </div>`).join('')
    : `<div class="sp-banner">
        <div class="sp-banner-text">
          <div class="sp-tag">OKRC D-ZONE</div>
          <h3>ยินดีต้อนรับสู่ระบบบันทึกความดี</h3>
          <p style="color:#fde68a;letter-spacing:3px;font-size:1rem;margin:4px 0">★★★★★</p>
          <p>เตรียมพบกับกิจกรรมพิเศษเร็ว ๆ นี้</p>
        </div>
        <img class="sp-logo" src="img/logo.png" alt="OKRC">
      </div>`;

  view(`<section class="home-banner">
      <div class="home-user">
        ${me.photo
          ? `<img class="home-avatar" src="${esc(me.photo)}" alt="" referrerpolicy="no-referrer">`
          : `<div class="home-avatar-ph"><img src="img/logo.png" alt="OKRC"></div>`}
        <div>
          <div class="home-user-name">${esc(dispName)}</div>
          <div class="home-user-sub">${esc(sub1)}</div>
          <div class="home-user-sub">วิทยาลัยการอาชีพองครักษ์ จังหวัดนครนายก</div>
        </div>
      </div>
    </section>

    <section class="home-float">
      <div class="home-summary">
        <div class="home-rank-box">
          <div class="home-trophy">${ICON.trophy}</div>
          <div>
            ${isAdmin
              ? `<div class="home-rank-lbl">อนุมัติแล้วทั้งหมด</div><div class="home-rank-val">${esc(d.stats.deeds)} รายการ</div>`
              : `<div class="home-rank-lbl">อันดับวิทยาลัย</div><div class="home-rank-val">${my.rank ? 'อันดับ ' + my.rank : 'ยังไม่มีอันดับ'}</div><div class="home-rank-lbl">อนุมัติแล้ว ${my.approved} ครั้ง</div>`}
          </div>
        </div>
        <div class="home-star-box">
          ${isAdmin
            ? `<div class="home-star-lbl">ผู้ใช้งานทั้งหมด</div><div class="home-star-num">${esc(d.stats.users)}</div><div class="home-star-unit">คน</div>`
            : `<div class="home-star-lbl">ดาวความดี</div><div class="home-star-num">★ ${esc(my.stars)}</div><div class="home-star-unit">ดวง</div>`}
        </div>
      </div>
      <div class="home-actions">
        ${isAdmin ? `
          <a class="qa-btn" href="#/admin"><span class="qa-ico c1">${ICON.shield}</span>ตรวจรายการ</a>
          <a class="qa-btn" href="#/board"><span class="qa-ico c3">${ICON.trophy}</span>อันดับ</a>
          <a class="qa-btn" href="#/profile"><span class="qa-ico c4">${ICON.user}</span>โปรไฟล์</a>
          <button type="button" class="qa-btn" id="home-sp-mgr"><span class="qa-ico c2">${ICON.pen}</span>กิจกรรมพิเศษ</button>
        ` : `
          <a class="qa-btn" href="#/submit"><span class="qa-ico c1">${ICON.pen}</span>บันทึกความดี</a>
          <a class="qa-btn" href="#/mine"><span class="qa-ico c2">${ICON.list}</span>ประวัติ</a>
          <button type="button" class="qa-btn" id="home-cert"><span class="qa-ico c3">${ICON.cert}</span>ใบรับรอง</button>
          <a class="qa-btn" href="#/board"><span class="qa-ico c4">${ICON.trophy}</span>อันดับ</a>
        `}
      </div>
    </section>

    <div class="sec-head"><h2>กิจกรรมพิเศษ</h2></div>
    ${spHtml}

    <div style="margin-top:20px">
      <div class="pill-title">อันดับประจำวิทยาลัย</div>
      <div class="card">${boardHtml(d.board.slice(0, 10))}
        <p style="margin-top:12px"><a href="#/board">ดูอันดับทั้งหมด →</a></p></div>
    </div>`);

  const hc = $('#home-cert');
  if (hc) hc.onclick = async () => {
    hc.disabled = true;
    try {
      await downloadCertificate({...me, total_score: my.stars}, my.approved);
      toast('ดาวน์โหลดหนังสือรับรองเรียบร้อยแล้ว');
    } catch (e) { toast(e.message); }
    hc.disabled = false;
  };
  const spMgr = $('#home-sp-mgr');
  if (spMgr) spMgr.onclick = () => vAdmin('topics');
  document.querySelectorAll('[data-sp-id]').forEach((b) => b.onclick = () => {
    const dKey = 'dss_draft_submit_' + me.id;
    const saved = draftJson.get(dKey) || {};
    draftJson.set(dKey, {...saved, topic_id: b.dataset.spId});
    location.hash = '#/submit';
  });
}

async function vBoard() {
  loading();
  const draw = async (period) => {
    const d = await api('board', {query: '&period=' + period});
    view(`<h2>อันดับดาวความดี</h2>
      <div class="tabs"><button data-p="all" class="${period === 'all' ? 'on' : ''}">รวมทั้งหมด</button>
      <button data-p="month" class="${period === 'month' ? 'on' : ''}">ประจำเดือนนี้</button></div>
      <div class="card">${boardHtml(d.board)}</div>`);
    document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => draw(b.dataset.p));
  };
  draw('all');
}

async function vSubmit() {
  if (me.role === 'admin') { location.hash = '#/admin'; return; }
  loading();
  const td = await api('topics');
  const topics = td.topics || [];
  const specials = topics.filter((t) => Number(t.is_special) === 1);
  const regulars = topics.filter((t) => Number(t.is_special) === 0);

  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const dKey = 'dss_draft_submit_' + me.id;
  const bKey = 'submit_' + me.id;
  const saved = draftJson.get(dKey) || {};
  const initTopicId = String(saved.topic_id || '');
  const initDate = (saved.done_date && saved.done_date <= today) ? saved.done_date : today;
  let compressedImg = null;

  const optHtml = (list) => list.map((t) =>
    `<option value="${t.id}" data-stars="${t.stars}" data-special="${t.is_special}"${String(t.id) === initTopicId ? ' selected' : ''}>${esc(t.title)} (★ ${t.stars} ดาว)</option>`
  ).join('');

  view(`<h2>บันทึกความดี</h2>
    <form class="card" id="f">
      <label for="topic">หัวข้อการทำความดี</label>
      <select id="topic" name="topic_id" required>
        <option value="">-- เลือกหัวข้อการทำความดี --</option>
        ${specials.length ? `<optgroup label="★ กิจกรรมพิเศษ">${optHtml(specials)}</optgroup>` : ''}
        ${regulars.length ? `<optgroup label="หัวข้อการทำความดีทั่วไป">${optHtml(regulars)}</optgroup>` : ''}
      </select>
      <div id="star-info"></div>
      <label for="detail">รายละเอียด</label>
      <textarea id="detail" name="detail" maxlength="2000" required>${esc(saved.detail || '')}</textarea>
      <label for="d">วันที่ดำเนินการ</label>
      <input type="date" id="d" name="done_date" max="${today}" value="${esc(initDate)}" required>
      <label for="img">ภาพหลักฐาน *</label>
      <input type="file" id="img" name="image" accept="image/*">
      <img id="pv" class="preview" alt="" hidden>
      <p id="rmimg-wrap" style="margin-top:8px" hidden><button type="button" class="btn ghost small" id="rmimg">ลบภาพที่เลือก</button></p>
      <p style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" id="go">ส่งบันทึกความดี</button>
        <button type="button" class="btn ghost" id="clr" hidden>ล้างข้อมูลที่พิมพ์ไว้</button>
      </p>
    </form>`);

  const updateStarInfo = () => {
    const sel = $('#topic'), opt = sel.options[sel.selectedIndex];
    const info = $('#star-info');
    if (opt && opt.value) {
      const sp = Number(opt.dataset.special) === 1;
      info.innerHTML = `<span class="star-pill">★ ${sp ? 'กิจกรรมพิเศษ · ' : ''}รับ ${esc(opt.dataset.stars)} ดาวเมื่ออนุมัติ</span>`;
    } else {
      info.innerHTML = '';
    }
  };
  const updateClr = () => {
    const has = Boolean($('#topic').value || $('#detail').value || compressedImg);
    const clr = $('#clr'); if (clr) clr.hidden = !has;
  };
  const saveFields = () => {
    draftJson.set(dKey, {topic_id: $('#topic').value, detail: $('#detail').value, done_date: $('#d').value});
    updateStarInfo();
    updateClr();
  };
  $('#topic').addEventListener('change', saveFields);
  $('#detail').addEventListener('input', saveFields);
  $('#d').addEventListener('change', saveFields);
  updateStarInfo();
  updateClr();

  draftBlob.get(bKey).then((blob) => {
    const pv = $('#pv');
    if (!blob || !pv) return;
    compressedImg = new File([blob], 'photo.jpg', {type: blob.type || 'image/jpeg'});
    pv.src = URL.createObjectURL(compressedImg);
    pv.hidden = false;
    $('#rmimg-wrap').hidden = false;
    updateClr();
  });

  $('#rmimg').onclick = () => {
    compressedImg = null;
    $('#img').value = '';
    $('#pv').hidden = true;
    $('#rmimg-wrap').hidden = true;
    draftBlob.del(bKey);
    updateClr();
  };
  $('#clr').onclick = () => {
    $('#topic').value = '';
    $('#detail').value = '';
    $('#d').value = today;
    $('#img').value = '';
    compressedImg = null;
    $('#pv').hidden = true;
    $('#rmimg-wrap').hidden = true;
    draftJson.del(dKey);
    draftBlob.del(bKey);
    updateStarInfo();
    updateClr();
  };
  $('#img').onchange = async (e) => {
    const f = e.target.files[0], pv = $('#pv');
    compressedImg = null;
    if (!f) { pv.hidden = true; $('#rmimg-wrap').hidden = true; draftBlob.del(bKey); updateClr(); return; }
    try {
      compressedImg = await compressImage(f, {maxSide: 1600, quality: 0.82, maxBytes: 1200000});
      pv.src = URL.createObjectURL(compressedImg);
      pv.hidden = false;
      $('#rmimg-wrap').hidden = false;
      draftBlob.set(bKey, compressedImg);
      updateClr();
    } catch (err) {
      toast(err.message);
      e.target.value = '';
      pv.hidden = true;
      $('#rmimg-wrap').hidden = true;
    }
  };
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    if (!compressedImg) {
      toast('กรุณาแนบภาพหลักฐานการทำความดี');
      $('#img').focus();
      return;
    }
    const btn = $('#go'); btn.disabled = true;
    try {
      const fd = new FormData();
      fd.append('topic_id', $('#topic').value);
      fd.append('detail', $('#detail').value);
      fd.append('done_date', $('#d').value);
      fd.append('image', compressedImg, 'photo.jpg');
      await api('submit', {form: fd});
      draftJson.del(dKey);
      draftBlob.del(bKey);
      toast('บันทึกข้อมูลเรียบร้อยแล้ว อยู่ระหว่างรอการตรวจสอบ'); location.hash = '#/mine';
    } catch (err) { toast(err.message); btn.disabled = false; }
  };
}

function deedCard(d, admin) {
  const stars = Math.max(1, Number(d.expected_stars || d.score || 1));
  const isSpecial = Number(d.is_special) === 1 || stars > 1;
  const reporter = admin ? [
    fullName(d.user_prefix, d.user_name),
    d.student_id ? `รหัส ${d.student_id}` : '',
    [d.class_level, d.department].filter(Boolean).join(' '),
    d.phone ? `โทร ${d.phone}` : ''
  ].filter(Boolean).join(' · ') : '';
  return `<div class="card deed" data-id="${d.id}">
    <div class="deed-head">
      <h3>${esc(d.title)}${isSpecial ? ' <span class="badge special">★ กิจกรรมพิเศษ</span>' : ''}</h3>
      <span class="badge ${d.status}">${STATUS[d.status]}</span>
    </div>
    <div class="muted">${reporter ? esc(reporter) + ' · ' : ''}วันที่ ${fmtDate(d.done_date)}</div>
    <p style="white-space:pre-wrap">${esc(d.detail)}</p>
    ${d.image ? `<a href="uploads/${esc(d.image)}" target="_blank" rel="noopener"><img class="pic" loading="lazy" src="uploads/${esc(d.image)}" alt="ภาพหลักฐาน"></a>` : ''}
    ${d.status === 'approved' ? `<div class="score">★ ได้รับ ${d.score} ดาว</div>` : (d.status === 'pending' ? `<div class="muted">★ ${stars} ดาวเมื่ออนุมัติ</div>` : '')}
    ${d.admin_comment ? `<div class="comment">หมายเหตุ: ${esc(d.admin_comment)}</div>` : ''}
    ${admin ? `<div class="review">
        <button class="btn small" data-act="approved">อนุมัติ (★ +${stars})</button>
        <button class="btn small warn" data-open-rev>ส่งกลับแก้ไข</button>
        <button class="btn small bad" data-act="rejected">ไม่อนุมัติ</button>
        <div class="rev-box" hidden>
          <div class="rev-chips">${REV_PRESETS.map((p) => `<button type="button" class="rev-chip">${esc(p)}</button>`).join('')}</div>
          <input type="text" class="rev-input" maxlength="300" value="${esc(d.admin_comment)}" placeholder="เลือกเหตุผลด้านบน หรือพิมพ์หมายเหตุเอง...">
          <div class="rev-box-acts">
            <button type="button" class="btn small warn" data-act="revision">ยืนยันส่งกลับแก้ไข</button>
            <button type="button" class="btn ghost small" data-close-rev>ยกเลิก</button>
          </div>
        </div></div>`
      : (d.status === 'revision'
        ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small" data-edit-deed>แก้ไขและส่งใหม่</button><button class="btn ghost small" data-del>ลบรายการ</button></div>'
        : (d.status === 'pending' ? '<div><button class="btn ghost small" data-del>ลบรายการ</button></div>' : ''))}
  </div>`;
}

async function vEditDeed(deed) {
  loading();
  const td = await api('topics');
  const topics = td.topics || [];
  const specials = topics.filter((t) => Number(t.is_special) === 1);
  const regulars = topics.filter((t) => Number(t.is_special) === 0);
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const initTopicId = String(deed.topic_id || '');
  let compressedImg = null;

  const optHtml = (list) => list.map((t) =>
    `<option value="${t.id}" data-stars="${t.stars}" data-special="${t.is_special}"${String(t.id) === initTopicId ? ' selected' : ''}>${esc(t.title)} (★ ${t.stars} ดาว)</option>`
  ).join('');

  view(`<h2>แก้ไขบันทึกความดี</h2>
    ${deed.admin_comment ? `<div class="notice">หมายเหตุจากผู้ดูแลระบบ: ${esc(deed.admin_comment)}</div>` : ''}
    <form class="card" id="ef">
      <label for="etopic">หัวข้อการทำความดี</label>
      <select id="etopic" name="topic_id" required>
        <option value="">-- เลือกหัวข้อการทำความดี --</option>
        ${specials.length ? `<optgroup label="★ กิจกรรมพิเศษ">${optHtml(specials)}</optgroup>` : ''}
        ${regulars.length ? `<optgroup label="หัวข้อการทำความดีทั่วไป">${optHtml(regulars)}</optgroup>` : ''}
      </select>
      <div id="estar-info"></div>
      <label for="edetail">รายละเอียด</label>
      <textarea id="edetail" name="detail" maxlength="2000" required>${esc(deed.detail)}</textarea>
      <label for="ed">วันที่ดำเนินการ</label>
      <input type="date" id="ed" name="done_date" max="${today}" value="${esc(deed.done_date)}" required>
      <label for="eimg">ภาพหลักฐาน (เลือกใหม่หากต้องการเปลี่ยนรูป)</label>
      <input type="file" id="eimg" name="image" accept="image/*">
      ${deed.image ? `<img id="epv" class="preview" src="uploads/${esc(deed.image)}" alt="ภาพหลักฐาน">` : '<img id="epv" class="preview" alt="" hidden>'}
      <p style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" id="ego">บันทึกและส่งตรวจใหม่</button>
        <button type="button" class="btn ghost" id="ecancel">ยกเลิก</button>
      </p>
    </form>`);

  const updateStar = () => {
    const sel = $('#etopic'), opt = sel.options[sel.selectedIndex], info = $('#estar-info');
    if (opt && opt.value) {
      const sp = Number(opt.dataset.special) === 1;
      info.innerHTML = `<span class="star-pill">★ ${sp ? 'กิจกรรมพิเศษ · ' : ''}รับ ${esc(opt.dataset.stars)} ดาวเมื่ออนุมัติ</span>`;
    } else info.innerHTML = '';
  };
  $('#etopic').addEventListener('change', updateStar);
  updateStar();

  $('#ecancel').onclick = () => vMine();
  $('#eimg').onchange = async (e) => {
    const f = e.target.files[0], pv = $('#epv');
    compressedImg = null;
    if (!f) return;
    try {
      compressedImg = await compressImage(f, {maxSide: 1600, quality: 0.82, maxBytes: 1200000});
      pv.src = URL.createObjectURL(compressedImg);
      pv.hidden = false;
    } catch (err) { toast(err.message); e.target.value = ''; }
  };
  $('#ef').onsubmit = async (e) => {
    e.preventDefault();
    if (!deed.image && !compressedImg) { toast('กรุณาแนบภาพหลักฐานการทำความดี'); return; }
    const btn = $('#ego'); btn.disabled = true;
    try {
      const fd = new FormData();
      fd.append('id', String(deed.id));
      fd.append('topic_id', $('#etopic').value);
      fd.append('detail', $('#edetail').value);
      fd.append('done_date', $('#ed').value);
      if (compressedImg) fd.append('image', compressedImg, 'photo.jpg');
      await api('resubmit', {form: fd});
      toast('ส่งข้อมูลที่แก้ไขเรียบร้อยแล้ว อยู่ระหว่างรอการตรวจสอบ');
      vMine();
    } catch (err) { toast(err.message); btn.disabled = false; }
  };
}

function mineRow(d) {
  const stars = Math.max(1, Number(d.expected_stars || d.score || 1));
  const isSpecial = Number(d.is_special) === 1 || stars > 1;
  return `<div class="card deed-row" data-id="${d.id}">
    <div class="deed-row-body">
      <div class="deed-row-head">
        <h3>${esc(d.title)}</h3>
        ${isSpecial ? '<span class="badge special">★ พิเศษ</span>' : ''}
        <span class="badge ${d.status}">${STATUS[d.status]}</span>
      </div>
      <div class="deed-row-desc">${esc(d.detail)}</div>
      <div class="deed-row-meta">
        <span>วันที่ ${fmtDate(d.done_date)}</span>
        ${d.status === 'approved' ? `<span class="score">★ +${d.score} ดาว</span>` : (d.status === 'pending' || d.status === 'revision' ? `<span>★ ${stars} ดาว</span>` : '')}
      </div>
      ${d.admin_comment ? `<div class="comment" style="padding:5px 10px;font-size:.85rem">หมายเหตุ: ${esc(d.admin_comment)}</div>` : ''}
      ${d.status === 'revision'
        ? '<div class="deed-row-acts"><button class="btn small" data-edit-deed>แก้ไขและส่งใหม่</button><button class="btn ghost small" data-del>ลบ</button></div>'
        : (d.status === 'pending' ? '<div class="deed-row-acts"><button class="btn ghost small" data-del>ลบรายการ</button></div>' : '')}
    </div>
    ${d.image ? `<a class="deed-row-thumb" href="uploads/${esc(d.image)}" target="_blank" rel="noopener" title="ดูภาพขนาดเต็ม"><img loading="lazy" src="uploads/${esc(d.image)}" alt="ภาพหลักฐาน"></a>` : ''}
  </div>`;
}

async function vMine() {
  if (me.role === 'admin') { location.hash = '#/admin'; return; }
  loading();
  const d = await api('mine');
  const approvedCount = d.deeds.filter((x) => x.status === 'approved').length;
  view(`<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px">
      <h2 style="margin:0">ประวัติการบันทึกความดี</h2>
      <button type="button" class="btn small" id="dl-cert">ดาวน์โหลดหนังสือรับรอง</button>
    </div>
    <div class="stats"><div class="stat"><b>★ ${esc(d.user.total_score)}</b>ดาวสะสมทั้งหมด</div>
    <div class="stat"><b>${approvedCount}</b>รายการที่อนุมัติแล้ว</div></div>
    ${d.deeds.length ? d.deeds.map(mineRow).join('') : '<div class="card empty">ยังไม่มีรายการบันทึกความดี <a href="#/submit">บันทึกความดี</a></div>'}`);
  $('#dl-cert').onclick = async () => {
    const btn = $('#dl-cert'); btn.disabled = true;
    try {
      await downloadCertificate(d.user, approvedCount);
      toast('ดาวน์โหลดหนังสือรับรองเรียบร้อยแล้ว');
    } catch (e) { toast(e.message); }
    btn.disabled = false;
  };
  document.querySelectorAll('[data-edit-deed]').forEach((b) => b.onclick = () => {
    const id = Number(b.closest('.deed-row').dataset.id);
    const deed = d.deeds.find((x) => Number(x.id) === id);
    if (deed) vEditDeed(deed);
  });
  document.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('ยืนยันการลบรายการนี้หรือไม่')) return;
    await api('delete', {json:{id: b.closest('.deed-row').dataset.id}}); vMine();
  });
}

function vProfile() {
  if (me.role === 'admin') {
    view(`<h2>โปรไฟล์ผู้ดูแลระบบ</h2>
      <div class="card" style="max-width:480px;margin:0 auto">
        <div class="profile-head">
          <div class="avatar-lg-ph">${ICON.shield}</div>
          <div><h3>${esc(me.name)}</h3><div class="muted">สิทธิ์: ผู้ดูแลระบบ</div></div>
        </div>
        <button class="btn bad ghost" id="logout" style="width:100%">ออกจากระบบ</button>
      </div>`);
    $('#logout').onclick = logout;
    return;
  }

  let compressedAvatar = null;
  const firstTime = needsProfile();
  const uploadedPhoto = hasCustomPhoto(me);
  const completedBefore = Number(me.profile_completed) === 1;
  const nameLocked = completedBefore && Number(me.name_changed) === 1;
  const pKey = 'dss_draft_profile_' + me.id;
  const avKey = 'avatar_' + me.id;
  const pSaved = draftJson.get(pKey) || {};
  const val = (k) => (pSaved[k] !== undefined ? pSaved[k] : (me[k] || ''));
  const initPrefix = nameLocked ? me.prefix : val('prefix');
  const initName = nameLocked ? me.name : val('name');
  const optList = (items, cur) => [
    `<option value="">-- เลือก --</option>`,
    ...items.map((v) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(v)}</option>`)
  ].join('');

  view(`<h2>โปรไฟล์ส่วนตัว</h2>
    ${firstTime ? '<div class="notice">กรุณากรอกข้อมูลส่วนตัวและอัปโหลดรูปโปรไฟล์ให้ครบถ้วนก่อนเริ่มใช้งานระบบ</div>' : ''}
    <form class="card" id="pf" style="max-width:560px;margin:0 auto 16px">
      <div class="profile-head">
        ${uploadedPhoto
          ? `<img class="avatar-lg" id="avpv" src="${esc(me.photo)}" alt="">`
          : `<div class="avatar-lg-ph" id="avph">${ICON.user}</div><img class="avatar-lg" id="avpv" alt="" hidden>`}
        <div>
          <input type="file" id="avf" accept="image/*" hidden>
          <button type="button" class="btn ${uploadedPhoto ? 'ghost' : ''} small" id="avbtn">${uploadedPhoto ? 'เปลี่ยนรูปโปรไฟล์' : 'อัปโหลดรูปโปรไฟล์ *'}</button>
          <div class="muted" style="margin-top:6px">${esc(me.email)}</div>
        </div>
      </div>
      <div class="form-row">
        <div>
          <label for="pf-prefix">คำนำหน้า</label>
          <select id="pf-prefix" name="prefix" required${nameLocked ? ' disabled' : ''}>${optList(PREFIXES, initPrefix)}</select>
        </div>
        <div>
          <label for="pf-name">ชื่อ-นามสกุล</label>
          <input id="pf-name" name="name" maxlength="150" value="${esc(initName)}" required${nameLocked ? ' disabled' : ''}>
        </div>
      </div>
      ${nameLocked
        ? '<div class="muted" style="margin-top:4px;font-size:.82rem">คำนำหน้าและชื่อ-นามสกุลถูกล็อกแล้ว ไม่สามารถแก้ไขได้อีก</div>'
        : (completedBefore ? '<div class="muted" style="margin-top:4px;font-size:.82rem">แก้ไขคำนำหน้าและชื่อ-นามสกุลได้อีก 1 ครั้ง</div>' : '')}
      <div class="form-row eq">
        <div>
          <label for="pf-sid">รหัสนักศึกษา</label>
          <input id="pf-sid" name="student_id" maxlength="30" value="${esc(val('student_id'))}" required>
        </div>
        <div>
          <label for="pf-level">ระดับชั้น</label>
          <select id="pf-level" name="class_level" required>${optList(LEVELS, val('class_level'))}</select>
        </div>
      </div>
      <div class="form-row eq">
        <div>
          <label for="pf-dept">สาขาวิชา / แผนก</label>
          <input id="pf-dept" name="department" maxlength="100" value="${esc(val('department'))}" required>
        </div>
        <div>
          <label for="pf-phone">เบอร์โทรศัพท์</label>
          <input id="pf-phone" name="phone" type="tel" maxlength="20" value="${esc(val('phone'))}" required>
        </div>
      </div>
      <p style="margin-top:20px"><button class="btn" id="pgo" style="width:100%">บันทึกข้อมูล</button></p>
    </form>
    ${!firstTime ? `<div class="card" style="max-width:560px;margin:0 auto 16px">
      <button type="button" class="btn accent" id="pf-cert" style="width:100%">ดาวน์โหลดหนังสือรับรองดาวความดี (PNG)</button>
    </div>` : ''}
    <div class="card" style="max-width:560px;margin:0 auto">
      <button class="btn bad ghost" id="logout" style="width:100%">ออกจากระบบ</button>
    </div>`);

  const pfCert = $('#pf-cert');
  if (pfCert) pfCert.onclick = async () => {
    pfCert.disabled = true;
    try {
      const d = await api('mine');
      const approvedCount = d.deeds.filter((x) => x.status === 'approved').length;
      await downloadCertificate(d.user, approvedCount);
      toast('ดาวน์โหลดหนังสือรับรองเรียบร้อยแล้ว');
    } catch (e) { toast(e.message); }
    pfCert.disabled = false;
  };

  const saveProfileDraft = () => {
    draftJson.set(pKey, {
      prefix: $('#pf-prefix').value,
      name: $('#pf-name').value,
      student_id: $('#pf-sid').value,
      class_level: $('#pf-level').value,
      department: $('#pf-dept').value,
      phone: $('#pf-phone').value
    });
  };
  ['#pf-prefix', '#pf-name', '#pf-sid', '#pf-level', '#pf-dept', '#pf-phone'].forEach((s) => {
    $(s).addEventListener('input', saveProfileDraft);
    $(s).addEventListener('change', saveProfileDraft);
  });

  draftBlob.get(avKey).then((blob) => {
    const pv = $('#avpv'), ph = $('#avph');
    if (!blob || !pv) return;
    compressedAvatar = new File([blob], 'avatar.jpg', {type: blob.type || 'image/jpeg'});
    pv.src = URL.createObjectURL(compressedAvatar);
    pv.hidden = false;
    if (ph) ph.hidden = true;
    $('#avbtn').textContent = 'เปลี่ยนรูปโปรไฟล์';
    $('#avbtn').classList.add('ghost');
  });

  $('#avbtn').onclick = () => $('#avf').click();
  $('#avf').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      compressedAvatar = await compressImage(f, {maxSide: 512, quality: 0.85, maxBytes: 250000, square: true});
      const pv = $('#avpv'), ph = $('#avph');
      pv.src = URL.createObjectURL(compressedAvatar);
      pv.hidden = false;
      if (ph) ph.hidden = true;
      $('#avbtn').textContent = 'เปลี่ยนรูปโปรไฟล์';
      $('#avbtn').classList.add('ghost');
      draftBlob.set(avKey, compressedAvatar);
    } catch (err) {
      toast(err.message);
      e.target.value = '';
    }
  };
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    if (!uploadedPhoto && !compressedAvatar) {
      toast('กรุณาอัปโหลดรูปโปรไฟล์');
      $('#avbtn').focus();
      return;
    }
    const newPrefix = $('#pf-prefix').value;
    const newName = $('#pf-name').value.trim();
    if (completedBefore && !nameLocked && (newPrefix !== me.prefix || newName !== me.name)) {
      if (!confirm('ยืนยันการแก้ไขคำนำหน้าหรือชื่อ-นามสกุลหรือไม่ (แก้ไขได้เพียง 1 ครั้งเท่านั้น)')) return;
    }
    const btn = $('#pgo'); btn.disabled = true;
    try {
      const fd = new FormData();
      fd.append('prefix', newPrefix);
      fd.append('name', newName);
      fd.append('student_id', $('#pf-sid').value.trim());
      fd.append('class_level', $('#pf-level').value);
      fd.append('department', $('#pf-dept').value.trim());
      fd.append('phone', $('#pf-phone').value.trim());
      if (compressedAvatar) fd.append('photo', compressedAvatar, 'avatar.jpg');
      const d = await api('profile_save', {form: fd});
      draftJson.del(pKey);
      draftBlob.del(avKey);
      me = d.user;
      renderChrome();
      toast('บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว');
      if (firstTime) location.hash = '#/';
      else vProfile();
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
    }
  };
  $('#logout').onclick = logout;
}

async function vAdmin(mode = 'review') {
  if (me.role !== 'admin') return view('<div class="card empty">ไม่มีสิทธิ์เข้าถึงหน้านี้</div>');
  loading();

  const headerHtml = (m) => `<h2>จัดการระบบผู้ดูแล</h2>
    <div class="tabs seg" style="max-width:460px">
      <button type="button" data-m="review" class="${m === 'review' ? 'on' : ''}">ตรวจสอบรายการ</button>
      <button type="button" data-m="topics" class="${m === 'topics' ? 'on' : ''}">หัวข้อและกิจกรรมพิเศษ</button>
    </div>`;
  const bindMode = () => document.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => vAdmin(b.dataset.m));

  if (mode === 'topics') {
    const td = await api('admin_topics');
    const topics = td.topics || [];
    const specials = topics.filter((t) => Number(t.is_special) === 1);
    const regulars = topics.filter((t) => Number(t.is_special) === 0);
    let editId = 0;

    const rowHtml = (t) => `<div class="topic-item" data-id="${t.id}">
      <div class="topic-info">
        <div class="topic-title">
          <span>${esc(t.title)}</span>
          ${Number(t.is_special) === 1 ? '<span class="badge special">กิจกรรมพิเศษ</span>' : ''}
          <span class="badge approved">★ ${t.stars} ดาว</span>
          ${Number(t.is_active) === 0 ? '<span class="badge off">ปิดใช้งาน</span>' : ''}
        </div>
      </div>
      <div class="topic-acts">
        <button type="button" class="btn ghost small" data-toggle="${Number(t.is_active) === 1 ? 0 : 1}">${Number(t.is_active) === 1 ? 'ปิด' : 'เปิด'}</button>
        <button type="button" class="btn ghost small" data-edit>แก้ไข</button>
        <button type="button" class="btn bad ghost small" data-del-topic>ลบ</button>
      </div>
    </div>`;

    view(`${headerHtml('topics')}
      <form class="card" id="tf">
        <h3 id="tf-head" style="margin-bottom:8px">เพิ่มกิจกรรมพิเศษ / หัวข้อความดี</h3>
        <div class="form-row">
          <div>
            <label for="t-type">ประเภท</label>
            <select id="t-type">
              <option value="1">★ กิจกรรมพิเศษ</option>
              <option value="0">หัวข้อทั่วไป</option>
            </select>
          </div>
          <div>
            <label for="t-title">ชื่อหัวข้อ / กิจกรรม</label>
            <input id="t-title" maxlength="150" required placeholder="เช่น กิจกรรมจิตอาสาวันสำคัญ">
          </div>
        </div>
        <div class="form-row eq">
          <div>
            <label for="t-stars">จำนวนดาวที่ได้รับ</label>
            <input id="t-stars" type="number" min="1" max="100" value="2" required>
          </div>
          <div style="display:flex;align-items:flex-end;gap:8px;padding-top:14px">
            <button class="btn" id="t-go" style="flex:1">เพิ่มรายการ</button>
            <button type="button" class="btn ghost" id="t-cancel" hidden>ยกเลิก</button>
          </div>
        </div>
      </form>
      <div class="card">
        <h2>★ กิจกรรมพิเศษ (${specials.length})</h2>
        ${specials.length ? specials.map(rowHtml).join('') : '<div class="empty">ยังไม่มีกิจกรรมพิเศษ</div>'}
      </div>
      <div class="card">
        <h2>หัวข้อการทำความดีทั่วไป (${regulars.length})</h2>
        ${regulars.length ? regulars.map(rowHtml).join('') : '<div class="empty">ยังไม่มีหัวข้อ</div>'}
      </div>`);
    bindMode();

    $('#t-type').onchange = () => {
      if (!editId) $('#t-stars').value = $('#t-type').value === '1' ? '2' : '1';
    };
    const resetForm = () => {
      editId = 0;
      $('#tf-head').textContent = 'เพิ่มกิจกรรมพิเศษ / หัวข้อความดี';
      $('#t-type').value = '1';
      $('#t-title').value = '';
      $('#t-stars').value = '2';
      $('#t-go').textContent = 'เพิ่มรายการ';
      $('#t-cancel').hidden = true;
    };
    $('#t-cancel').onclick = resetForm;
    $('#tf').onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('#t-go'); btn.disabled = true;
      try {
        await api('admin_topic_save', {json:{
          id: editId,
          title: $('#t-title').value.trim(),
          stars: Number($('#t-stars').value),
          is_special: Number($('#t-type').value)
        }});
        toast(editId ? 'บันทึกการแก้ไขเรียบร้อยแล้ว' : 'เพิ่มรายการเรียบร้อยแล้ว');
        vAdmin('topics');
      } catch (err) { toast(err.message); btn.disabled = false; }
    };
    document.querySelectorAll('[data-toggle]').forEach((b) => b.onclick = async () => {
      const id = Number(b.closest('.topic-item').dataset.id);
      await api('admin_topic_toggle', {json:{id, is_active: Number(b.dataset.toggle)}});
      toast('อัปเดตสถานะแล้ว'); vAdmin('topics');
    });
    document.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
      const id = Number(b.closest('.topic-item').dataset.id);
      const t = topics.find((x) => Number(x.id) === id);
      if (!t) return;
      editId = id;
      $('#tf-head').textContent = 'แก้ไขหัวข้อ / กิจกรรม';
      $('#t-type').value = String(t.is_special);
      $('#t-title').value = t.title;
      $('#t-stars').value = String(t.stars);
      $('#t-go').textContent = 'บันทึกการแก้ไข';
      $('#t-cancel').hidden = false;
      window.scrollTo(0, 0);
      $('#t-title').focus();
    });
    document.querySelectorAll('[data-del-topic]').forEach((b) => b.onclick = async () => {
      if (!confirm('ยืนยันการลบหัวข้อนี้หรือไม่')) return;
      const id = Number(b.closest('.topic-item').dataset.id);
      await api('admin_topic_delete', {json:{id}});
      toast('ลบรายการเรียบร้อยแล้ว'); vAdmin('topics');
    });
    return;
  }

  const d = await api('admin_list');
  let tab = 'pending';
  const draw = () => {
    const list = d.deeds.filter((x) => tab === 'all' || x.status === tab);
    const n = d.deeds.filter((x) => x.status === 'pending').length;
    const rev = d.deeds.filter((x) => x.status === 'revision').length;
    view(`${headerHtml('review')}
      <div class="tabs">${[['pending', `รอการตรวจสอบ (${n})`], ['revision', `รอแก้ไข (${rev})`], ['approved', 'อนุมัติแล้ว'], ['rejected', 'ไม่อนุมัติ'], ['all', 'ทั้งหมด']]
        .map(([k, t]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <div class="grid two">${list.length ? list.map((x) => deedCard(x, true)).join('') : '<div class="empty">ไม่มีรายการ</div>'}</div>`);
    bindMode();
    document.querySelectorAll('.tabs button[data-t]').forEach((b) => b.onclick = () => { tab = b.dataset.t; draw(); });
    document.querySelectorAll('[data-open-rev]').forEach((b) => b.onclick = () => {
      const box = b.closest('.review').querySelector('.rev-box');
      box.hidden = !box.hidden;
      if (!box.hidden) box.querySelector('.rev-input').focus();
    });
    document.querySelectorAll('[data-close-rev]').forEach((b) => b.onclick = () => {
      b.closest('.rev-box').hidden = true;
    });
    document.querySelectorAll('.rev-chip').forEach((chip) => chip.onclick = () => {
      const box = chip.closest('.rev-box'), inp = box.querySelector('.rev-input');
      const txt = chip.textContent.trim();
      const parts = inp.value.split(' / ').map((s) => s.trim()).filter(Boolean);
      const idx = parts.indexOf(txt);
      if (idx >= 0) { parts.splice(idx, 1); chip.classList.remove('on'); }
      else { parts.push(txt); chip.classList.add('on'); }
      inp.value = parts.join(' / ').slice(0, 300);
      inp.focus();
    });
    document.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
      const card = b.closest('.deed'), inp = card.querySelector('.rev-input');
      const comment = b.dataset.act === 'revision' ? inp.value.trim() : '';
      if (b.dataset.act === 'revision' && !comment) {
        toast('กรุณาเลือกหรือพิมพ์หมายเหตุสิ่งที่ต้องแก้ไข');
        inp.focus();
        return;
      }
      try {
        const res = await api('review', {json:{id: card.dataset.id, status: b.dataset.act, comment}});
        const msg = b.dataset.act === 'approved' ? `อนุมัติแล้ว (+${res.stars} ดาว)` : (b.dataset.act === 'revision' ? 'ส่งกลับให้นักเรียนแก้ไขแล้ว' : 'บันทึกผลการประเมินเรียบร้อยแล้ว');
        toast(msg);
        vAdmin('review');
      } catch (e) { toast(e.message); }
    });
  };
  draw();
}

/* ---------- Public Certificate Verification (via QR Code) ---------- */
async function vVerify(qs) {
  loading();
  const p = new URLSearchParams(qs || '');
  const u = p.get('u') || '', c = p.get('c') || '';
  try {
    const d = await api('verify', {query: '&u=' + encodeURIComponent(u) + '&c=' + encodeURIComponent(c)});
    const usr = d.user;
    const sub = [usr.class_level ? `ระดับชั้น ${usr.class_level}` : '', usr.department ? `สาขาวิชา${usr.department}` : ''].filter(Boolean).join(' · ');
    view(`<div style="max-width:560px;margin:0 auto">
      <div class="card" style="text-align:center;border-top:4px solid var(--ok)">
        <div style="display:inline-flex;align-items:center;gap:6px;background:#dcfce7;color:#15803d;padding:5px 14px;border-radius:999px;font-weight:700;font-size:.9rem;margin-bottom:14px">
          ✓ หนังสือรับรองถูกต้อง (ยืนยันจากระบบจริง)
        </div>
        <div class="profile-head" style="margin-bottom:14px">
          ${usr.photo
            ? `<img class="avatar-lg" src="${esc(usr.photo)}" alt="" referrerpolicy="no-referrer">`
            : `<div class="avatar-lg-ph">${ICON.user}</div>`}
          <div>
            <h2 style="margin:0 0 4px">${esc(fullName(usr.prefix, usr.name))}</h2>
            ${usr.student_id ? `<div class="muted">รหัสนักศึกษา ${esc(usr.student_id)}</div>` : ''}
            ${sub ? `<div class="muted">${esc(sub)}</div>` : ''}
            <div class="muted">วิทยาลัยการอาชีพองครักษ์</div>
          </div>
        </div>
        <div class="stats" style="margin-bottom:14px">
          <div class="stat"><b>★ ${esc(usr.total_score)}</b>ดาวความดีสะสม (ดวง)</div>
          <div class="stat"><b>${esc(d.approved)}</b>ความดีที่อนุมัติแล้ว (ครั้ง)</div>
        </div>
        <div class="muted" style="font-size:.82rem">รหัสอ้างอิง: <code>${esc(d.code)}</code></div>
      </div>
      ${d.recent && d.recent.length ? `<div class="card">
        <h3 style="margin-bottom:10px">รายการความดีที่อนุมัติล่าสุด</h3>
        ${d.recent.map((r) => `<div class="rank">
          <div class="name">${esc(r.title)}<span class="rank-meta">วันที่ ${fmtDate(r.done_date)}</span></div>
          <div class="score">★ ${esc(r.score)} ดาว</div>
        </div>`).join('')}
      </div>` : ''}
      <p style="text-align:center"><a class="btn ghost small" href="#/">เข้าสู่ระบบ OKRC D-ZONE</a></p>
    </div>`);
  } catch (e) {
    view(`<div class="card empty" style="max-width:480px;margin:0 auto;border-top:4px solid var(--bad)">
      <h2 style="color:var(--bad)">ไม่พบข้อมูลหนังสือรับรอง</h2>
      <p style="margin-bottom:16px">${esc(e.message)}</p>
      <a class="btn small" href="#/">กลับหน้าหลัก</a>
    </div>`);
  }
}

/* ---------- Router ---------- */
const routes = {'#/': vHome, '#/board': vBoard, '#/submit': vSubmit, '#/mine': vMine, '#/profile': vProfile, '#/admin': () => vAdmin('review'), '#/login': () => vLogin('user')};
async function route() {
  markActive();
  const rawHash = location.hash || '#/';
  if (rawHash.startsWith('#/verify')) {
    const qs = rawHash.includes('?') ? rawHash.split('?')[1] : '';
    await vVerify(qs);
    return;
  }
  if (!me) {
    vLogin(rawHash === '#/admin' ? 'admin' : 'user');
    return;
  }
  if (needsProfile() && rawHash !== '#/profile') {
    location.hash = '#/profile';
    return;
  }
  try { await (routes[rawHash] || vHome)(); markActive(); }
  catch (e) { view(`<div class="card empty">${esc(e.message)}</div>`); }
}
window.addEventListener('hashchange', route);

(async () => {
  try {
    cfg = await api('config');
    me = (await api('me')).user;
  } catch (e) { /* แสดงข้อผิดพลาดใน route */ }
  renderChrome();
  route();
})();
})();
