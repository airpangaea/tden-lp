/***** TD留学 海外生の出席の見張り（OpsAttendance.gs） *****
 *
 * Ops.gs と同じプロジェクトに、別のファイルとして置く（関数・定数は ops／OPS で始める）。
 *
 * 毎晩23時（Ops.gs の opsDaily から）と、メニュー「海外生の声かけを作り直す」で動く。
 *  1. クラス一覧の active なクラスごとに、「Class Student Info」のリンクの CSI を開き、いちばん左の（見えている）タブを読む
 *  2. 在籍中の海外生（受講の席番号 ID-xx）の行で、今日より前の週を数える
 *       「Absent…」で始まる＝欠席／ほかの文字＝出席／グレーのセル（休みの週・在籍前）＝数えない／空＝未記入（数えない）
 *  3. 次のどれかに当たった生徒の「生徒_海外」の「声かけ」列に、英語の文面入りで WhatsApp を開くボタンを作る（当たらなくなったら消す）
 *       ・直近の授業2回を続けて欠席
 *       ・このタームの出席率が50%未満（数えた週が3回以上。50%未満は認定証が出ない）
 *       ・ちょうど50%で、次に休むと50%未満になる（あと1回）
 *       ・前回の授業で、そのクラスの海外生の出席が半分以下で、その回を休んだ
 *  4. 見張りメール（月曜）にも同じものを出す
 * 送るのはいつも人（ボタンを押すと WhatsApp が開き、送信を押す）。CSI には書き込まない。日本生は見ない。
 */

const OPS_ATT = {
  HEAD: '声かけ',          // 生徒_海外の列（無ければ右端に作る）
  MIN_WEEKS: 3,            // 出席率を見るのは、数えた週がこれ以上ある時
  PROP: 'OPS_ATT_LAST',    // 最後に作った声かけの一覧（見張りメール用）
  // 文面。{name} 呼び名、{dates} 休んだ日、{att}/{total} 出席の数、{next} 次の授業の文（無ければ空）
  MSG: {
    under: "Hi {name}! This is Go from TOMODACHI English. You've joined {att} of {total} classes so far this term. To get the progress certificate at the end of the term, students need to join at least half of the classes.{next} If something has come up, just let me know.",
    two: "Hi {name}! This is Go from TOMODACHI English. We missed you in the last two classes ({dates}). Is everything okay?{next} If something has come up, just let me know.",
    onemore: "Hi {name}! This is Go from TOMODACHI English. You've joined {att} of {total} classes so far this term. To get the progress certificate at the end of the term, students need to join at least half of the classes, so please try not to miss the next one.{next}",
    last: "Hi {name}! This is Go from TOMODACHI English. We missed you in class on {dates}. Hope everything is okay!{next}",
  },
  NEXT: " We'd love to see you in the next class on {date}.",
  LABEL: { under: '50%未満', two: '2回続けて欠席', onemore: 'あと1回で50%未満', last: '前回欠席（クラスの半分以上が欠席）' },
};

/** メニューから */
function opsAttendNow() {
  opsRun_(() => {
    const res = opsAttendDaily_();
    SpreadsheetApp.getActiveSpreadsheet().toast(
      res.found.length ? res.found.map(f => f.cls + ' ' + f.seat + ' ' + f.name + '：' + f.label).join(' ／ ').slice(0, 300) : '声かけが要る海外生はいません',
      '海外生の声かけ（' + res.classes + 'クラスを見た' + (res.errors.length ? '・読めなかった ' + res.errors.join('、') : '') + '）', 20);
  });
}

/** 毎晩（opsDaily）とメニューから。生徒_海外の「声かけ」列を作り直す */
function opsAttendDaily_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const data = opsData_();
  const today = data.today;
  const classT = opsTable_(ss.getSheetByName(OPS.SHEET_CLASSES));
  const csiOf = {};
  classT.rows.forEach(r => {
    const id = opsStr_(r['Class ID'] !== undefined ? r['Class ID'] : r['Group ID']);
    const url = opsStr_(r['Class Student Info']);
    if (id && /^https:\/\/docs\.google\.com\/spreadsheets\//.test(url)) csiOf[id] = url;
  });

  const found = [], errors = [];
  let classes = 0;
  // 次の授業：20時より前に動かした時は今日の授業も「次」に入れる（毎晩23時の回は明日から）
  const nextFrom = Number(Utilities.formatDate(new Date(), OPS.TZ, 'H')) < 20 ? today : opsAddDays_(today, 1);
  data.classes.filter(c => c.active && csiOf[c.id]).forEach(c => {
    const members = data.enrolls.filter(e => e.cls === c.id && e.st && e.st.region === 'intl' && /^ID-/.test(e.seat) &&
      e.st.status !== '休会' && opsLiveEnroll_(e, today) && !(e.start && e.start > today));
    if (!members.length) return;
    let tab;
    try {
      tab = opsAttendRead_(csiOf[c.id]);
    } catch (err) {
      errors.push(c.id);
      console.error('CSI を読めない ' + c.id + ': ' + (err && err.message || err));
      return;
    }
    classes++;
    opsAttendClass_(tab, Object.assign({}, c, { nextFrom }), members.map(e => ({ sid: e.sid, seat: e.seat, name: e.name || e.st.display, start: e.start })), today)
      .forEach(f => found.push(Object.assign({ cls: c.id }, f)));
  });

  opsAttendWrite_(ss, found);
  PropertiesService.getScriptProperties().setProperty(OPS_ATT.PROP, JSON.stringify({
    day: today, items: found.map(f => f.cls + ' ' + f.seat + ' ' + f.name + '：' + f.label + '（' + f.marks + '）'), errors,
  }));
  return { found, errors, classes };
}

/** CSI のいちばん左の見えているタブを読む（上から60行） */
function opsAttendRead_(url) {
  const book = SpreadsheetApp.openByUrl(url);
  const sheet = book.getSheets().find(s => !s.isSheetHidden());
  if (!sheet) return null;
  const rows = Math.min(sheet.getLastRow(), 60), cols = sheet.getLastColumn();
  if (rows < 2 || cols < 2) return null;
  const range = sheet.getRange(1, 1, rows, cols);
  return { title: sheet.getName(), vals: range.getValues(), disp: range.getDisplayValues(), bgs: range.getBackgrounds() };
}

/**
 * 1クラス分を数えて、声かけが要る生徒を返す（GAS に頼らない。テストできるように）
 * tab: {vals, disp, bgs}、cls: {termStart, nextFrom}、members: [{sid, seat, name, start}]、today: 20261202
 */
function opsAttendClass_(tab, cls, members, today) {
  const g = opsAttendGrid_(tab, cls.termStart, today);
  if (!g) return [];
  const per = members.map(m => {
    const row = g.rows.find(r => r.seat === m.seat && opsAttendSameName_(r.name, m.name));
    if (!row) return null;
    const marks = g.weeks.map(w => {
      if (!w.key || w.key >= today || (m.start && w.key < m.start)) return null;
      if (opsAttendGrey_(tab.bgs[row.i][w.col])) return null;
      const t = String(tab.disp[row.i][w.col] || '').trim();
      return /^absent/i.test(t) ? 'x' : (t ? 'o' : '-');
    });
    const nextW = g.weeks.find(w => w.key >= (cls.nextFrom || today + 1) && !opsAttendGrey_(tab.bgs[row.i][w.col]));
    return { m, marks, next: nextW ? nextW.key : 0 };
  }).filter(Boolean);

  // 前回の授業（だれかの出欠が書いてある、いちばん新しい週）の海外生の出席
  let lastIdx = -1;
  g.weeks.forEach((w, i) => { if (per.some(p => p.marks[i] === 'o' || p.marks[i] === 'x')) lastIdx = i; });
  const lastMarks = lastIdx === -1 ? [] : per.map(p => p.marks[lastIdx]).filter(x => x === 'o' || x === 'x');
  const lastOk = lastMarks.filter(x => x === 'o').length;
  const classLow = lastMarks.length >= 2 && lastOk * 2 <= lastMarks.length;

  const out = [];
  per.forEach(p => {
    const seq = p.marks.map((x, i) => ({ x, key: g.weeks[i].key })).filter(o => o.x === 'o' || o.x === 'x');
    const att = seq.filter(o => o.x === 'o').length, total = seq.length;
    const lastTwo = seq.slice(-2);
    let kind = '';
    if (total >= OPS_ATT.MIN_WEEKS && att * 2 < total) kind = 'under';
    else if (lastTwo.length === 2 && lastTwo.every(o => o.x === 'x')) kind = 'two';
    else if (total >= OPS_ATT.MIN_WEEKS && att * 2 === total) kind = 'onemore';
    else if (classLow && p.marks[lastIdx] === 'x') kind = 'last';
    if (!kind) return;
    const missed = kind === 'two' ? lastTwo.map(o => o.key) : kind === 'last' ? [g.weeks[lastIdx].key] : [];
    out.push({
      sid: p.m.sid, seat: p.m.seat, name: p.m.name, kind,
      label: OPS_ATT.LABEL[kind] + (classLow ? '・前回の海外生 ' + lastOk + '/' + lastMarks.length : ''),
      marks: p.marks.filter(x => x).join('').replace(/o/g, '○').replace(/x/g, '×').replace(/-/g, '－') + ' ' + att + '/' + total,
      text: opsAttendText_(kind, p.m.name, missed, att, total, p.next),
    });
  });
  return out;
}

/** 見出しの行（Week 1…）・週の列と日付・生徒の行（Overall の上まで）を探す */
function opsAttendGrid_(tab, termStart, today) {
  const disp = tab.disp, vals = tab.vals;
  const hr = disp.findIndex((row, i) => i < 10 && row.some(c => /^Week\s*1$/i.test(String(c).trim())));
  if (hr === -1) return null;
  const head = disp[hr].map(c => String(c).trim());
  const idCol = head.findIndex(c => /^Student ID$/i.test(c));
  const nameCol = head.findIndex(c => /^Display name$/i.test(c));
  if (idCol === -1 || nameCol === -1) return null;
  const weeks = [];
  head.forEach((c, col) => {
    if (!/^Week\s*\d+$/i.test(c)) return;
    let key = 0;
    for (let r = 0; r < hr && !key; r++) key = opsAttendDateKey_(vals[r][col], disp[r][col], termStart, today);
    weeks.push({ col, key });
  });
  const rows = [];
  for (let i = hr + 1; i < disp.length; i++) {
    const first = String(disp[i][0]).trim() + ' ' + String(disp[i][1] || '').trim();
    if (/^(Overall|Pairs?)\b/i.test(first.trim())) break;
    const seat = String(disp[i][idCol]).trim();
    if (seat) rows.push({ i, seat, name: String(disp[i][nameCol]).split('\n')[0].trim() });
  }
  return { weeks, rows };
}

/** 日付のセル（日付型か「11/4」）→ 20261104。年はターム開始日から決める */
function opsAttendDateKey_(v, d, termStart, today) {
  if (v instanceof Date && !isNaN(v)) return opsKey_(v);
  const m = String(d || '').trim().match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!m) return 0;
  const base = termStart || today;
  let y = Math.floor(base / 10000);
  let key = y * 10000 + Number(m[1]) * 100 + Number(m[2]);
  if (key < opsAttendShift_(base, -40)) key += 10000; // 1月以降の週（ターム開始より前に見える時は翌年）
  return key;
}
function opsAttendShift_(k, days) {
  const d = new Date(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100 + days);
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/** グレーのセル（#cccccc・#d9d9d9 など。白・色付きは違う） */
function opsAttendGrey_(hex) {
  const m = String(hex || '').match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return false;
  const [r, g, b] = [m[1], m[2], m[3]].map(x => parseInt(x, 16));
  return r === g && g === b && r >= 0x60 && r <= 0xf0;
}

/** CSI の名前と台帳の Display name が同じ人か（呼び名が入っていれば同じとみなす） */
function opsAttendSameName_(csiName, ledgerName) {
  const key = opsAttendCall_(ledgerName).toLowerCase();
  return !!key && String(csiName || '').toLowerCase().indexOf(key) !== -1;
}

/** 呼び名：Display name から頭文字（M.・V. など）を除いた最初の語。「M. Alif R.」→ Alif、「A. Sora」→ Sora */
function opsAttendCall_(display) {
  const words = String(display || '').trim().split(/\s+/);
  return words.find(w => !/^[A-Za-z]\.?$/.test(w) && !/\.$/.test(w)) || words[0] || '';
}

function opsAttendText_(kind, name, missed, att, total, next) {
  const md = k => OPS_MONTHS[Math.floor(k / 100) % 100 - 1] + ' ' + (k % 100);
  return OPS_ATT.MSG[kind]
    .replace('{name}', opsAttendCall_(name))
    .replace('{dates}', missed.map(md).join(' and '))
    .replace('{att}', att).replace('{total}', total)
    .replace('{next}', next ? OPS_ATT.NEXT.replace('{date}', md(next)) : '');
}

/** WhatsApp の番号（国番号つきの数字だけ）。Code.gs の waLink_ と同じ考え方 */
function opsAttendDigits_(phone, country) {
  const raw = String(phone || '').trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  const codes = typeof COUNTRY_CODES === 'object' ? COUNTRY_CODES : { Indonesia: '62' };
  const cc = codes[country] || (/Indonesia/.test(String(country)) ? '62' : '');
  if (raw.charAt(0) === '+') return digits;
  if (digits.indexOf('00') === 0) return digits.slice(2);
  if (cc && digits.charAt(0) === '0') return cc + digits.slice(1);
  if (cc && digits.indexOf(cc) !== 0) return cc + digits;
  return digits;
}

/** 生徒_海外の「声かけ」列を書き直す（このファイルが作ったボタンだけを消す。手で書いたものは残す） */
function opsAttendWrite_(ss, found) {
  const sheet = ss.getSheetByName(OPS.SHEET_INTL);
  if (!sheet) return;
  let t = opsTable_(sheet);
  if (t.col[OPS_ATT.HEAD] === undefined) {
    if (!found.length) return;
    sheet.getRange(1, sheet.getLastColumn() + 1).setValue(OPS_ATT.HEAD)
      .setNote('海外生の出席の見張り（毎晩23時・OpsAttendance.gs）。押すと声かけの文面入りで WhatsApp が開く。当たらなくなったら自動で消える');
    t = opsTable_(sheet);
  }
  const c = t.col[OPS_ATT.HEAD] + 1;
  const byId = {};
  found.forEach(f => { (byId[f.sid] = byId[f.sid] || []).push(f); });
  const formulas = t.rows.length ? sheet.getRange(2, c, t.rows.length, 1).getFormulas() : [];
  t.rows.forEach((r, i) => {
    const sid = opsStr_(r['生徒ID']);
    const mine = /^=HYPERLINK\("https:\/\/wa\.me\//.test(formulas[i][0]) || /^電話なし：/.test(opsStr_(r[OPS_ATT.HEAD]));
    const hits = byId[sid];
    if (!hits) {
      if (mine) sheet.getRange(r._row, c).clearContent();
      return;
    }
    const f = hits[0];
    const label = '声かけ：' + f.label + (hits.length > 1 ? ' ほか' : '');
    const digits = opsAttendDigits_(r['電話'], r['国']);
    if (!digits) {
      sheet.getRange(r._row, c).setValue('電話なし：' + f.label);
      return;
    }
    const url = 'https://wa.me/' + digits + '?text=' + encodeURIComponent(f.text);
    const formula = '=HYPERLINK("' + url + '","' + label + '")';
    if (formulas[i][0] !== formula) sheet.getRange(r._row, c).setFormula(formula);
  });
}

/** 見張りメール（月曜）に出す。最後に作った声かけ */
function opsAttendWatchItems_() {
  const raw = PropertiesService.getScriptProperties().getProperty(OPS_ATT.PROP);
  if (!raw) return [];
  const last = JSON.parse(raw);
  const items = [];
  if (last.items && last.items.length) items.push({ title: '海外生の出席（生徒_海外の「声かけ」を押すと WhatsApp が開く・' + opsMd_(last.day) + '時点）', lines: last.items });
  if (last.errors && last.errors.length) items.push({ title: 'CSI を読めなかったクラス（クラス一覧の「Class Student Info」のリンクを確かめる）', lines: last.errors });
  return items;
}
