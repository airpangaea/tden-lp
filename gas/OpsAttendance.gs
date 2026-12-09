/***** TD留学 海外生の出席の見張り（OpsAttendance.gs） *****
 *
 * Ops.gs と同じプロジェクトに、別のファイルとして置く（関数・定数は ops／OPS で始める）。
 *
 * 毎晩23時（Ops.gs の opsDaily から）と、メニュー「海外生の声かけを作り直す」で動く。
 *  1. クラス一覧の active なクラスごとに、「Class Student Info」のリンクの CSI を開き、いちばん左の（見えている）タブを読む
 *  2. 在籍中の海外生（受講の席番号 ID-xx）の行で、今日より前の週を数える
 *       「Absent…」で始まる＝欠席／ほかの文字＝出席／グレーのセル（休みの週・在籍前）＝数えない／空＝未記入（数えない）
 *       受講の開始日より前の週も数えない
 *  3. 次のどれかに当たった生徒の、受講のそのクラスの行の「声かけ」列に、英語の文面入りで WhatsApp を開くリンクを出す
 *       ・直近の授業2回を続けて欠席
 *       ・このタームの出席率が50%未満（数えた週が3回以上。50%未満は認定証が出ない）
 *       ・ちょうど50%で、次に休むと50%未満になる（あと1回）
 *       ・前回の授業で、そのクラスの海外生の出席が半分以下で、その回を休んだ
 *     新しい声かけが出たら前のものと入れ替わり、当たらなくなったら消える。1人が2クラスにいれば、それぞれのクラスの行に出る
 *  4. 送ったら人が「送った」にチェック → 5分おきの作り直し（opsRefresh）で「声かけ」のセルのメモに「12/8 送った：あと1回」を足し、
 *     リンクを消して「送信N」にし、チェックを外す。同じ声かけ（次の授業が来るまで）はもう出さない
 *  5. 見張りメール（月曜）にも同じものを出す
 * 送るのはいつも人。CSI には書き込まない。日本生は見ない。
 */

const OPS_ATT = {
  HEAD: '声かけ',          // 受講の列（無ければ「最終日」の右に「送った」と一緒に作る）
  SENT: '送った',          // 受講の列（チェックボックス）
  MIN_WEEKS: 3,            // 出席率を見るのは、数えた週がこれ以上ある時
  PROP: 'OPS_ATT_LAST',    // 最後に作った声かけの一覧（見張りメール用）
  NOW: 'OPS_ATT_NOW',      // 今出している声かけ {生徒ID|クラス: 印}
  DONE: 'OPS_ATT_DONE',    // 送った声かけ {生徒ID|クラス: 印}（同じものを出し直さない）
  // 文面。{name} 呼び名、{dates} 休んだ日、{att}/{total} 出席の数、{next} 次の授業の文（無ければ空）
  MSG: {
    under: "Hi {name},\n\nYour attendance this term is low: you have joined only {att} of {total} classes so far, and this does not meet our expectations.\n\n{next}If this continues, it might affect your progress certificate.\n\n{help}",
    two: "Hi {name}! We missed you in the last two classes ({dates}). Is everything okay?{next} If something has come up, just let me know.",
    onemore: "Hi {name},\n\nYou have joined {att} of {total} classes so far this term, which is lower than we expect.\n\n{next}If you miss more classes, it might affect your progress certificate.\n\n{help}",
    last: "Hi {name}! We missed you in class on {dates}. Hope everything is okay!{next}",
  },
  // under・onemore の結び（時間が合わないならクラス移動も）
  HELP: "If something is making it difficult to join, please let me know. If it is hard for you to attend regularly at this time, please tell me, and we can consider moving you to another class.",
  NEXT: " We'd love to see you in the next class on {date}.",
  NEXT_STRICT: "From your next class on {date}, please attend regularly.\n\n",
  NEXT_NONE: "Please attend regularly from now on.\n\n",
  LABEL: { under: '50%未満', two: '2回続けて欠席', onemore: 'あと1回', last: '前回欠席' },          // セルに出す短い名前
  LONG: { under: '50%未満', two: '2回続けて欠席', onemore: 'あと1回で50%未満', last: '前回欠席（クラスの半分以上が欠席）' }, // メール用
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

/** 毎晩（opsDaily）とメニューから。受講の「声かけ」列を作り直す */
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
      .forEach(f => {
        const e = members.find(x => x.sid === f.sid && x.seat === f.seat) || {};
        found.push(Object.assign({ cls: c.id, row: e.row, phone: e.st && e.st.phone, country: e.st && e.st.country }, f));
      });
  });

  opsAttendWrite_(ss, found, today);
  PropertiesService.getScriptProperties().setProperty(OPS_ATT.PROP, JSON.stringify({
    day: today, items: found.map(f => f.cls + ' ' + f.seat + ' ' + f.name + '：' + f.long + '（' + f.marks + '）'), errors,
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
      label: OPS_ATT.LABEL[kind],
      long: OPS_ATT.LONG[kind] + (classLow ? '・前回の海外生 ' + lastOk + '/' + lastMarks.length : ''),
      key: kind + '@' + (lastIdx === -1 ? 0 : g.weeks[lastIdx].key), // 同じ声かけかどうか（次の授業の出欠が入ると変わる）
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
  const strict = kind === 'under' || kind === 'onemore';
  const nextText = next ? (strict ? OPS_ATT.NEXT_STRICT : OPS_ATT.NEXT).replace('{date}', md(next)) : (strict ? OPS_ATT.NEXT_NONE : '');
  return OPS_ATT.MSG[kind]
    .replace('{name}', opsAttendCall_(name))
    .replace('{dates}', missed.map(md).join(' and '))
    .replace('{att}', att).replace('{total}', total)
    .replace('{next}', nextText)
    .replace('{help}', OPS_ATT.HELP);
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

/* ---------- 受講の「声かけ」「送った」 ---------- */

const opsAttendProp_ = name => {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(name) || '{}'); } catch (e) { return {}; }
};
const opsAttendSaveProp_ = (name, obj) => PropertiesService.getScriptProperties().setProperty(name, JSON.stringify(obj));

/** セルのメモの「12/8 送った：…」の行の数 */
function opsAttendCount_(note) {
  return String(note || '').split('\n').filter(l => /^\d{1,2}\/\d{1,2} 送った/.test(l.trim())).length;
}

/** このファイルが書いたセルか（手で書いた文字は消さない） */
function opsAttendMine_(text) {
  return /^(声かけ：|電話なし：|送信\d+$)/.test(String(text || '').trim());
}

/** 声かけのセルの中身 {text, url, len}（url の付いた所は 0〜len 文字目） */
function opsAttendCell_(f, count) {
  const tail = count ? '・送信' + count : '';
  const digits = opsAttendDigits_(f.phone, f.country);
  if (!digits) return { text: '電話なし：' + f.label + tail };
  const label = '声かけ：' + f.label;
  return { text: label + tail, url: 'https://wa.me/' + digits + '?text=' + encodeURIComponent(f.text), len: label.length };
}

/** 「最終日」の右に「声かけ」「送った」の列を作る（無い時だけ）。{say, sent}（1始まりの列番号）。create=false で無ければ null */
function opsAttendCols_(sheet, create) {
  let head = opsHead_(sheet);
  const fmtHead = (col, name, note) => sheet.getRange(1, col).setValue(name).setFontWeight('bold').setBackground(OPS_COLOR.head).setNote(note);
  if (head.indexOf(OPS_ATT.HEAD) === -1) {
    if (!create) return null;
    const after = (head.indexOf('最終日') + 1) || head.length;
    sheet.insertColumnsAfter(after, 2);
    fmtHead(after + 1, OPS_ATT.HEAD, '海外生の出席の見張り（毎晩23時・OpsAttendance.gs）。押すと声かけの文面入りで WhatsApp が開く。当たらなくなったら自動で消える。送った記録はこのセルのメモ（マウスを乗せると出る）');
    fmtHead(after + 2, OPS_ATT.SENT, '声かけを送ったらチェック。5分以内に「声かけ」のメモに日付が残り、リンクが消えて、チェックは外れる');
    sheet.setColumnWidth(after + 1, 150);
    sheet.setColumnWidth(after + 2, 56);
    // 左の「最終日」の日付の書式を引き継がないように
    const rowsAll = Math.max(sheet.getMaxRows() - 1, 1);
    sheet.getRange(2, after + 1, rowsAll, 1).setNumberFormat('@');
    sheet.getRange(2, after + 2, rowsAll, 1).setNumberFormat('General');
    head = opsHead_(sheet);
  } else if (head.indexOf(OPS_ATT.SENT) === -1) {
    const after = head.indexOf(OPS_ATT.HEAD) + 1;
    sheet.insertColumnsAfter(after, 1);
    fmtHead(after + 1, OPS_ATT.SENT, '声かけを送ったらチェック。5分以内に「声かけ」のメモに日付が残り、リンクが消えて、チェックは外れる');
    head = opsHead_(sheet);
  }
  const say = head.indexOf(OPS_ATT.HEAD) + 1, sent = head.indexOf(OPS_ATT.SENT) + 1;
  // 声かけの列には入力の規則を付けない（列を足した時に左の「最終日」の日付の規則が写り、赤い三角「無効」が出たため）
  const sayRg = sheet.getRange(2, say, Math.max(sheet.getMaxRows() - 1, 1), 1);
  if (sayRg.getDataValidations().some(r => r[0])) sayRg.clearDataValidations();
  // チェックボックス（値は書かない。空＝チェックなし。FALSE を入れると最後の行が下に伸びるため）
  const rows = Math.max(sheet.getMaxRows() - 1, 1);
  const rg = sheet.getRange(2, sent, rows, 1);
  const dv = rg.getDataValidation();
  if (!dv || dv.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.CHECKBOX) {
    rg.setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build()).setHorizontalAlignment('center');
  }
  return { say, sent };
}

/** 毎晩とメニューから。受講の「声かけ」のセルを書き直す（このファイルが書いたセルだけ） */
function opsAttendWrite_(ss, found, today) {
  const sheet = ss.getSheetByName(OPS.SHEET_ENROLL);
  if (!sheet || sheet.getLastRow() < 2) return;
  const done = opsAttendProp_(OPS_ATT.DONE), now = {};
  const want = {};
  found.forEach(f => {
    if (!f.row || want[f.row]) return;
    const k = f.sid + '|' + f.cls;
    if (done[k] === f.key) return; // 送った声かけ（次の授業の出欠が入るまで出し直さない）
    now[k] = f.key;
    want[f.row] = f;
  });
  // 送った記録の残っている声かけは、もう当たらなければ忘れる
  Object.keys(done).forEach(k => { if (!found.some(f => f.sid + '|' + f.cls === k)) delete done[k]; });
  opsAttendSaveProp_(OPS_ATT.DONE, done);
  opsAttendSaveProp_(OPS_ATT.NOW, now);
  const cols = opsAttendCols_(sheet, Object.keys(want).length > 0);
  if (!cols) return;
  const n = sheet.getLastRow() - 1;
  const range = sheet.getRange(2, cols.say, n, 1);
  const rich = range.getRichTextValues(), notes = range.getNotes();
  for (let i = 0; i < n; i++) {
    const rt = rich[i][0], text = rt ? rt.getText() : '';
    const count = opsAttendCount_(notes[i][0]);
    const f = want[i + 2];
    let cell;
    if (f) cell = opsAttendCell_(f, count);
    else if (count) cell = { text: '送信' + count };
    else if (opsAttendMine_(text)) cell = { text: '' };
    else continue;
    const curUrl = rt ? (rt.getRuns().map(r => r.getLinkUrl()).find(Boolean) || '') : '';
    if (text === cell.text && curUrl === (cell.url || '')) continue;
    const b = SpreadsheetApp.newRichTextValue().setText(cell.text);
    if (cell.url) b.setLinkUrl(0, cell.len, cell.url);
    range.getCell(i + 1, 1).setRichTextValue(b.build());
  }
}

/** 5分おき（opsRefresh）。「送った」にチェックのある行を、声かけのメモに記録してチェックを外す */
function opsAttendCheckSent_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), sheet = ss.getSheetByName(OPS.SHEET_ENROLL);
  if (!sheet || sheet.getLastRow() < 2) return;
  const head = opsHead_(sheet);
  const say = head.indexOf(OPS_ATT.HEAD) + 1, sent = head.indexOf(OPS_ATT.SENT) + 1;
  if (!say || !sent) return;
  const n = sheet.getLastRow() - 1;
  const checks = sheet.getRange(2, sent, n, 1).getValues();
  if (!checks.some(r => r[0] === true)) return;
  const sid = sheet.getRange(2, head.indexOf('生徒ID') + 1, n, 1).getDisplayValues();
  const cls = sheet.getRange(2, head.indexOf('クラス') + 1, n, 1).getDisplayValues();
  const range = sheet.getRange(2, say, n, 1);
  const texts = range.getDisplayValues(), notes = range.getNotes();
  const now = opsAttendProp_(OPS_ATT.NOW), done = opsAttendProp_(OPS_ATT.DONE);
  const day = Utilities.formatDate(new Date(), OPS.TZ, 'M/d');
  checks.forEach((c, i) => {
    if (c[0] !== true) return;
    const text = String(texts[i][0] || '').trim();
    const m = text.match(/^(?:声かけ|電話なし)：(.+?)(?:・送信\d+)?$/);
    const note = (String(notes[i][0] || '').trim() ? String(notes[i][0]).trim() + '\n' : '') + day + ' 送った' + (m ? '：' + m[1] : '');
    const k = opsStr_(sid[i][0]) + '|' + opsStr_(cls[i][0]);
    if (now[k]) { done[k] = now[k]; delete now[k]; }
    const cell = range.getCell(i + 1, 1);
    cell.setNote(note);
    // 手で書いた文字は残す（このファイルが書いたものだけ「送信N」に）
    if (!text || opsAttendMine_(text)) cell.setRichTextValue(SpreadsheetApp.newRichTextValue().setText('送信' + opsAttendCount_(note)).build());
    sheet.getRange(i + 2, sent).clearContent();
  });
  opsAttendSaveProp_(OPS_ATT.NOW, now);
  opsAttendSaveProp_(OPS_ATT.DONE, done);
}

/** 見張りメール（月曜）に出す。最後に作った声かけ */
function opsAttendWatchItems_() {
  const raw = PropertiesService.getScriptProperties().getProperty(OPS_ATT.PROP);
  if (!raw) return [];
  const last = JSON.parse(raw);
  const items = [];
  if (last.items && last.items.length) items.push({ title: '海外生の出席（受講の「声かけ」を押すと WhatsApp が開く。送ったら「送った」にチェック・' + opsMd_(last.day) + '時点）', lines: last.items });
  if (last.errors && last.errors.length) items.push({ title: 'CSI を読めなかったクラス（クラス一覧の「Class Student Info」のリンクを確かめる）', lines: last.errors });
  return items;
}
