(() => {
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtDate = (d) => new Date(String(d).replace(' ', 'T')).toLocaleDateString('th-TH', {day:'numeric', month:'short', year:'numeric'});
const fullName = (p, n) => `${p || ''}${n || ''}`.trim();
const STATUS = {pending:'รอการตรวจสอบ', approved:'อนุมัติแล้ว', rejected:'ไม่อนุมัติ'};
const PREFIXES = ['นาย', 'นางสาว', 'นาง'];
const LEVELS = ['ปวช.1', 'ปวช.2', 'ปวช.3', 'ปวส.1', 'ปวส.2'];

let me = null, cfg = {client_id:'', max_score:10};

const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  home:   svg('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>'),
  trophy: svg('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>'),
  pen:    svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>'),
  list:   svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  shield: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/>'),
  user:   svg('<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>')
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
    if (me.role !== 'admin' && !Number(me.profile_completed)) {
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

/* หน้าเข้าสู่ระบบ (หน้าแรกเมื่อยังไม่ล็อกอิน) */
function vLogin(tab = 'user') {
  if (me) { afterLogin(); return; }
  view(`<div class="login">
    <div class="login-head"><div class="logo-mark">${ICON.trophy}</div>
      <h1>Deeองครักษ์</h1><p class="muted">ระบบบันทึกและสะสมคะแนนความดี</p></div>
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
  if (!rows.length) return '<div class="empty">ยังไม่มีข้อมูลคะแนน</div>';
  return rows.map((r, i) => {
    const sub = [r.class_level, r.department].filter(Boolean).join(' · ');
    return `<div class="rank"><div class="no">${i + 1}</div>
      ${r.photo ? `<img class="avatar" src="${esc(r.photo)}" alt="" referrerpolicy="no-referrer">` : ''}
      <div class="name">${esc(fullName(r.prefix, r.name))}${sub ? `<span class="rank-meta">${esc(sub)}</span>` : ''}</div>
      <div class="score">${esc(r.total_score)} คะแนน</div></div>`;
  }).join('');
}

async function vHome() {
  loading();
  const d = await api('board');
  const topName = d.board[0] ? fullName(d.board[0].prefix, d.board[0].name) : '-';
  view(`<section class="hero">
      <h1>Deeองครักษ์</h1>
      <p>ระบบบันทึกกิจกรรมความดีและสะสมคะแนน</p>
      ${me.role === 'admin'
        ? '<a class="btn accent" href="#/admin">ตรวจสอบรายการ</a>'
        : '<a class="btn accent" href="#/submit">บันทึกความดี</a>'}
    </section>
    <div class="stats">
      <div class="stat"><b>${esc(d.stats.users)}</b>ผู้ใช้งานทั้งหมด</div>
      <div class="stat"><b>${esc(d.stats.deeds)}</b>รายการที่อนุมัติแล้ว</div>
      <div class="stat stat-wide"><b>${esc(topName)}</b>คะแนนสูงสุด</div>
    </div>
    <div class="card"><h2>อันดับคะแนนสูงสุด 10 อันดับแรก</h2>${boardHtml(d.board.slice(0, 10))}
      <p style="margin-top:12px"><a href="#/board">ดูอันดับทั้งหมด →</a></p></div>`);
}

async function vBoard() {
  loading();
  const draw = async (period) => {
    const d = await api('board', {query: '&period=' + period});
    view(`<h2>อันดับคะแนนความดี</h2>
      <div class="tabs"><button data-p="all" class="${period === 'all' ? 'on' : ''}">รวมทั้งหมด</button>
      <button data-p="month" class="${period === 'month' ? 'on' : ''}">ประจำเดือนนี้</button></div>
      <div class="card">${boardHtml(d.board)}</div>`);
    document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => draw(b.dataset.p));
  };
  draw('all');
}

function vSubmit() {
  if (me.role === 'admin') { location.hash = '#/admin'; return; }
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const dKey = 'dss_draft_submit_' + me.id;
  const bKey = 'submit_' + me.id;
  const saved = draftJson.get(dKey) || {};
  const initDate = (saved.done_date && saved.done_date <= today) ? saved.done_date : today;
  let compressedImg = null;
  view(`<h2>บันทึกความดี</h2>
    <form class="card" id="f">
      <label for="title">หัวข้อกิจกรรม</label>
      <input id="title" name="title" maxlength="120" value="${esc(saved.title || '')}" required>
      <label for="detail">รายละเอียด</label>
      <textarea id="detail" name="detail" maxlength="2000" required>${esc(saved.detail || '')}</textarea>
      <label for="d">วันที่ดำเนินการ</label>
      <input type="date" id="d" name="done_date" max="${today}" value="${esc(initDate)}" required>
      <label for="img">ภาพหลักฐาน</label>
      <input type="file" id="img" name="image" accept="image/*">
      <img id="pv" class="preview" alt="" hidden>
      <p id="rmimg-wrap" style="margin-top:8px" hidden><button type="button" class="btn ghost small" id="rmimg">ลบภาพที่เลือก</button></p>
      <p style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" id="go">ส่งบันทึกความดี</button>
        <button type="button" class="btn ghost" id="clr" hidden>ล้างข้อมูลที่พิมพ์ไว้</button>
      </p>
    </form>`);

  const updateClr = () => {
    const has = Boolean($('#title').value || $('#detail').value || compressedImg);
    const clr = $('#clr'); if (clr) clr.hidden = !has;
  };
  const saveFields = () => {
    draftJson.set(dKey, {title: $('#title').value, detail: $('#detail').value, done_date: $('#d').value});
    updateClr();
  };
  ['#title', '#detail', '#d'].forEach((s) => $(s).addEventListener('input', saveFields));
  $('#d').addEventListener('change', saveFields);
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
    $('#title').value = '';
    $('#detail').value = '';
    $('#d').value = today;
    $('#img').value = '';
    compressedImg = null;
    $('#pv').hidden = true;
    $('#rmimg-wrap').hidden = true;
    draftJson.del(dKey);
    draftBlob.del(bKey);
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
    const btn = $('#go'); btn.disabled = true;
    try {
      const fd = new FormData();
      fd.append('title', $('#title').value);
      fd.append('detail', $('#detail').value);
      fd.append('done_date', $('#d').value);
      if (compressedImg) fd.append('image', compressedImg, 'photo.jpg');
      await api('submit', {form: fd});
      draftJson.del(dKey);
      draftBlob.del(bKey);
      toast('บันทึกข้อมูลเรียบร้อยแล้ว อยู่ระหว่างรอการตรวจสอบ'); location.hash = '#/mine';
    } catch (err) { toast(err.message); btn.disabled = false; }
  };
}

function deedCard(d, admin) {
  const reporter = admin ? [
    fullName(d.user_prefix, d.user_name),
    d.student_id ? `รหัส ${d.student_id}` : '',
    [d.class_level, d.department].filter(Boolean).join(' '),
    d.phone ? `โทร ${d.phone}` : ''
  ].filter(Boolean).join(' · ') : '';
  return `<div class="card deed" data-id="${d.id}">
    <div class="deed-head"><h3>${esc(d.title)}</h3><span class="badge ${d.status}">${STATUS[d.status]}</span></div>
    <div class="muted">${reporter ? esc(reporter) + ' · ' : ''}วันที่ ${fmtDate(d.done_date)}</div>
    <p style="white-space:pre-wrap">${esc(d.detail)}</p>
    ${d.image ? `<a href="uploads/${esc(d.image)}" target="_blank" rel="noopener"><img class="pic" loading="lazy" src="uploads/${esc(d.image)}" alt="ภาพหลักฐาน"></a>` : ''}
    ${d.status === 'approved' ? `<div class="score">${d.score} คะแนน</div>` : ''}
    ${d.admin_comment ? `<div class="comment">หมายเหตุ: ${esc(d.admin_comment)}</div>` : ''}
    ${admin ? `<div class="review">
        <input type="number" min="1" max="${cfg.max_score}" value="${d.score || ''}" placeholder="คะแนน" aria-label="คะแนน">
        <input type="text" maxlength="300" value="${esc(d.admin_comment)}" placeholder="หมายเหตุ">
        <button class="btn small" data-act="approved">อนุมัติ</button>
        <button class="btn small bad" data-act="rejected">ไม่อนุมัติ</button></div>`
      : (d.status === 'pending' ? '<div><button class="btn ghost small" data-del>ลบรายการ</button></div>' : '')}
  </div>`;
}

async function vMine() {
  if (me.role === 'admin') { location.hash = '#/admin'; return; }
  loading();
  const d = await api('mine');
  view(`<h2>ประวัติการบันทึกความดี</h2>
    <div class="stats"><div class="stat"><b>${esc(d.user.total_score)}</b>คะแนนสะสม</div>
    <div class="stat"><b>${d.deeds.filter((x) => x.status === 'approved').length}</b>รายการที่อนุมัติแล้ว</div></div>
    ${d.deeds.length ? d.deeds.map((x) => deedCard(x, false)).join('') : '<div class="card empty">ยังไม่มีรายการบันทึกความดี <a href="#/submit">บันทึกความดี</a></div>'}`);
  document.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('ยืนยันการลบรายการนี้หรือไม่')) return;
    await api('delete', {json:{id: b.closest('.deed').dataset.id}}); vMine();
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
    <div class="card" style="max-width:560px;margin:0 auto">
      <button class="btn bad ghost" id="logout" style="width:100%">ออกจากระบบ</button>
    </div>`);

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

async function vAdmin() {
  if (me.role !== 'admin') return view('<div class="card empty">ไม่มีสิทธิ์เข้าถึงหน้านี้</div>');
  loading();
  const d = await api('admin_list');
  let tab = 'pending';
  const draw = () => {
    const list = d.deeds.filter((x) => tab === 'all' || x.status === tab);
    const n = d.deeds.filter((x) => x.status === 'pending').length;
    view(`<h2>ตรวจสอบและประเมินผล</h2>
      <div class="tabs">${[['pending', `รอการตรวจสอบ (${n})`], ['approved', 'อนุมัติแล้ว'], ['rejected', 'ไม่อนุมัติ'], ['all', 'ทั้งหมด']]
        .map(([k, t]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <div class="grid two">${list.length ? list.map((x) => deedCard(x, true)).join('') : '<div class="empty">ไม่มีรายการ</div>'}</div>`);
    document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => { tab = b.dataset.t; draw(); });
    document.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
      const card = b.closest('.deed'), [sc, cm] = card.querySelectorAll('.review input');
      try {
        await api('review', {json:{id: card.dataset.id, status: b.dataset.act, score: sc.value, comment: cm.value}});
        toast('บันทึกผลการประเมินเรียบร้อยแล้ว'); vAdmin();
      } catch (e) { toast(e.message); }
    });
  };
  draw();
}

/* ---------- Router ---------- */
const routes = {'#/': vHome, '#/board': vBoard, '#/submit': vSubmit, '#/mine': vMine, '#/profile': vProfile, '#/admin': vAdmin, '#/login': () => vLogin('user')};
async function route() {
  markActive();
  if (!me) {
    vLogin(location.hash === '#/admin' ? 'admin' : 'user');
    return;
  }
  if (needsProfile() && location.hash !== '#/profile') {
    location.hash = '#/profile';
    return;
  }
  try { await (routes[location.hash || '#/'] || vHome)(); markActive(); }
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
