/***** 日本生の受付メールの下書き（Claude API が書く）  ※未導入（2026-12-08 見送り） *****
 *
 * 申込がまだ少なく、API の前払いをしてまで自動にするほどではないので見送った。今はユーザーが通知を見て
 * チャットで「J0039 の受付メールを書いて」と頼み、Claude が gas/受付メールの型.md で下書きする。
 * 申込が増えたら入れる：このファイルを本番に足し、Code.gs の doPost・handleAirtableMail_・handleActivoMail_ で
 * addApplicant_ の戻り値の id を acceptQueue_(id) に渡し、processInbox の最後で acceptProcessQueue_() を呼ぶ
 * （2026-12-08 のコミット a6e9eb1 の形）。手順は gas/README.md の最後の章。
 *
 * 流れ
 *  1. 申込（LP の doPost／activo／LP の予備経路）が「生徒_JP」に入ると、生徒IDを順番待ち（スクリプトプロパティ ACCEPT_QUEUE）に入れる
 *  2. 5分おきの processInbox の最後で acceptProcessQueue_ が動き、1人ずつ
 *     - 明らかに日本の生徒でない申込（学年が空・海外の電話番号・コメントに日本語が無い など）は Claude を呼ばずに終わる
 *     - それ以外は、申込の中身・クラス一覧・希望クラスの CSI（今のターム）・授業の日・料金を Claude に渡して文を書いてもらい、
 *       宛先入り（Email＋別のメアド）の Gmail の下書きにする
 *  3. 【TD受付通知】のメールに返信の形で「下書きを作りました／作りませんでした」と確かめる所を送る
 *
 * Claude に渡さないもの：名前（本文では {name} と書かせて、下書きにする時に入れる）・メール・電話・学校名・他の生徒の名前
 * 型（書き方のルールと例）は下の ACCEPT_GUIDE。リポジトリの gas/受付メールの型.md と同じ内容にしておく
 *
 * 初回だけ
 *  - スクリプトプロパティ ANTHROPIC_API_KEY に Anthropic の API キーを入れる
 *  - 試すときは acceptTest() を実行（ACCEPT.TEST_ID の生徒で下書きを作る。順番待ちは使わない）
 *  - acceptCompare() は同じ生徒で Sonnet と Haiku の下書きを1通ずつ作る（件名の頭に [Sonnet]／[Haiku]。出来と費用を比べる用）
 *
 * Code.gs・Ops.gs と同じプロジェクトに置く（opsTable_・opsClass_・opsTermAt_ などを使う）。関数・定数は accept／ACCEPT で始める
 */

const ACCEPT = {
  MODEL: 'claude-sonnet-5-5', // 変動費を抑えるため Sonnet（12/8 ユーザーと相談）。Haiku で足りれば 'claude-haiku-5-5'
  EFFORT: 'medium',
  // 1M トークンあたりのドル（入力・出力）。通知に1通の費用を出すため
  PRICES: { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] },
  YEN_PER_USD: 150,
  QUEUE_PROP: 'ACCEPT_QUEUE',
  KEY_PROP: 'ANTHROPIC_API_KEY',
  MAX_TRIES: 3,
  TEST_ID: 'J0039',
  FROM: 'support@airpangaea.com', // Gmail の「送信元」に入っていれば使う
  WEEKS_AHEAD: 10,                // 授業の日を何週先まで渡すか
  HOLIDAY: { from: 1224, to: 106 }, // 年末年始の休み 12/24〜1/6（月日）
  FEES: [
    'スタンダードコース：月額 税込9,680円（4回分。1回＝2,420円）',
    'GAPコース：月額 税込12,980円（4回分）',
    'アシストコース：月額 税込15,180円（4回分）',
  ],
  SIGNATURE: [
    '■□■────────────────────────■□■',
    '株式会社AirPangaea (日本ESD学会 団体会員)',
    '〒150-0001 東京都渋谷区神宮前6-23-4 桑野ビル2F',
    'TEL：080-2697-6964',
    'Email：support@airpangaea.com',
    'URL: https://ja.airpangaea.com/',
    '■□■────────────────────────■□■',
  ].join('\n'),
};

/* ======================= 順番待ち ======================= */

/** 申込が入った時に Code.gs から呼ぶ（ここでは Claude を呼ばない。doPost をすぐ返すため） */
function acceptQueue_(id) {
  if (!id) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const q = acceptReadQueue_();
    if (!q.some(x => x.id === id)) q.push({ id, tries: 0 });
    PropertiesService.getScriptProperties().setProperty(ACCEPT.QUEUE_PROP, JSON.stringify(q));
  } finally {
    lock.releaseLock();
  }
}

function acceptReadQueue_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(ACCEPT.QUEUE_PROP) || '[]'); }
  catch (err) { return []; }
}

/** processInbox の最後に呼ぶ。失敗したものは次の回にやり直し、3回失敗したら知らせて諦める */
function acceptProcessQueue_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  let q;
  try {
    q = acceptReadQueue_();
    if (!q.length) return;
    PropertiesService.getScriptProperties().setProperty(ACCEPT.QUEUE_PROP, '[]');
  } finally {
    lock.releaseLock();
  }
  const again = [];
  q.forEach(item => {
    try {
      acceptDraftFor_(item.id);
    } catch (err) {
      console.error('accept ' + item.id + ': ' + err);
      item.tries = (item.tries || 0) + 1;
      if (item.tries < ACCEPT.MAX_TRIES) again.push(item);
      else acceptNotify_(item.id, '', '受付メールの下書きを作れませんでした（' + ACCEPT.MAX_TRIES + '回失敗）。手で書いてください。\n\n' + err);
    }
  });
  if (!again.length) return;
  lock.waitLock(30000);
  try {
    const now = acceptReadQueue_(); // 処理中に新しく入った申込も残す
    again.forEach(x => { if (!now.some(y => y.id === x.id)) now.push(x); });
    PropertiesService.getScriptProperties().setProperty(ACCEPT.QUEUE_PROP, JSON.stringify(now));
  } finally {
    lock.releaseLock();
  }
}

/** 試す用（スクリプトエディタから実行）。ACCEPT.TEST_ID の生徒で下書きを作る */
function acceptTest() {
  acceptDraftFor_(ACCEPT.TEST_ID);
}

/** 試す用：同じ生徒で Sonnet と Haiku の下書きを1通ずつ作り、出来と費用を比べる */
function acceptCompare() {
  acceptDraftFor_(ACCEPT.TEST_ID, 'claude-sonnet-5-5', '[Sonnet] ');
  acceptDraftFor_(ACCEPT.TEST_ID, 'claude-haiku-5-5', '[Haiku] ');
}

/* ======================= 1人分 ======================= */

function acceptDraftFor_(id, model, tag) {
  model = model || ACCEPT.MODEL;
  tag = tag || '';
  const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const row = opsTable_(ss.getSheetByName(CONFIG.SHEET_JP)).rows.find(r => opsStr_(r['生徒ID']) === id);
  if (!row) throw new Error('生徒_JP に ' + id + ' がありません');
  const st = acceptStudent_(row);

  const notJp = acceptNotJapanese_(st);
  if (notJp.length) {
    acceptNotify_(id, st.name, '日本の生徒からの申込ではなさそうなので、受付メールの下書きは作っていません（Claude も呼んでいません）。\n理由：' + notJp.join('・'));
    return;
  }

  const today = opsTodayKey_();
  const classes = opsTable_(ss.getSheetByName(CONFIG.SHEET_CLASSES)).rows
    .map(r => Object.assign(opsClass_(r), { csiUrl: opsStr_(r['Class Student Info']) }))
    .filter(c => c.id);
  const facts = acceptFacts_(st, classes, today);
  const out = acceptAskClaude_(facts, model);

  const body = out.body.replace(/\{name\}/g, st.name).trim() + '\n' + ACCEPT.SIGNATURE;
  const to = [st.email].concat(st.email2.split(/[\s,;、，／\/]+/))
    .map(s => s.trim()).filter(s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
    .filter((s, i, a) => a.indexOf(s) === i).join(',');
  const opts = {};
  if (GmailApp.getAliases().indexOf(ACCEPT.FROM) !== -1) opts.from = ACCEPT.FROM;
  const draft = GmailApp.createDraft(to, tag + out.subject, body, opts);

  const link = 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(Session.getEffectiveUser().getEmail()) +
    '#drafts?compose=' + draft.getMessage().getId();
  const lines = [tag + '受付メールの下書きを作りました。確かめてから送ってください。', link, ''];
  if (!to) lines.push(/activo/i.test(st.source) ? '※activo 経由なので宛先は空です。activo のメッセージに写して送ってください。' : '※宛先が空です（メールが無い申込）。');
  if (st.existing) lines.push('※前にもいた生徒の可能性：' + st.existing);
  if (out.check.length) lines.push('確かめてほしい所：', ...out.check.map(c => '・' + c));
  lines.push('', '（' + model + '・約' + out.yen + '円）');
  acceptNotify_(id, st.name, lines.join('\n'));
}

function acceptStudent_(r) {
  const s = opsStr_;
  // activo の「伝達事項・質問」は、前は第3希望の欄に続けて入っていた（Code.gs を直す前の行）。切り分けてコメントに足す
  const notes = [];
  const prefs = [s(r['第1希望']), s(r['第2希望']), s(r['第3希望'])].map(p => {
    const i = p.indexOf('伝達事項');
    if (i === -1) return p;
    notes.push(p.slice(i).replace(/^伝達事項[・／\/]?質問[：:]?\s*/, '').trim());
    return p.slice(0, i).trim();
  });
  return {
    id: s(r['生徒ID']), name: s(r['名前']), source: s(r['経由']), country: s(r['国']),
    grade: s(r['学年']), sex: s(r['性別']), level: s(r['英語レベル']), course: s(r['希望コース']),
    prefs, applied: opsKey_(r['申込日時']),
    comment: [s(r['コメント'])].concat(notes).filter(Boolean).join('\n'),
    email: s(r['Email']), email2: s(r['別のメアド']),
    phone: s(r['電話']).replace(/^'/, ''), existing: s(r['既存照合']),
  };
}

/**
 * 申込の時点の学年 → 今の学年（学年は4月に上がる）。分からなければ空
 * 例：2026/2 に「中学1年生」→ 2026/12 は中学2年生
 */
function acceptGradeNow_(grade, applied, today) {
  const order = ['小学4年生', '小学5年生', '小学6年生', '中学1年生', '中学2年生', '中学3年生', '高校1年生', '高校2年生', '高校3年生'];
  const norm = String(grade || '').replace(/[１-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\s/g, '');
  const i = order.indexOf(norm);
  if (i === -1 || !applied) return '';
  const fy = k => { const y = Math.floor(k / 10000), m = Math.floor(k / 100) % 100; return m >= 4 ? y : y - 1; };
  const j = i + fy(today) - fy(applied);
  return j >= order.length ? '卒業している可能性（' + norm + 'で申込）' : order[j];
}

/** 明らかに日本の生徒でない申込の理由（空なら日本の生徒として扱う） */
function acceptNotJapanese_(st) {
  const why = [];
  if (st.country && !/^(Japan|日本)$/i.test(st.country)) why.push('国が ' + st.country);
  if (!st.grade) why.push('学年が空');
  const digits = st.phone.replace(/\D/g, '');
  if (/^\s*(\+|00)/.test(st.phone) && !/^(00)?81/.test(digits)) why.push('電話が海外の番号（' + st.phone + '）');
  if (st.comment && !/[぀-ヿ一-鿿]/.test(st.comment)) why.push('コメントに日本語が無い');
  return why;
}

/* ======================= Claude に渡す材料 ======================= */

function acceptFacts_(st, classes, today) {
  const wd = k => '日月火水木金土'.charAt(new Date(Date.UTC(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100)).getUTCDay());
  const md = k => opsMd_(k) + '(' + wd(k) + ')';
  const month = opsMonth_(today, 0);
  const dayJa = d => (OPS_DAYS.find(x => x[0] === d) || ['', d])[1];

  const lines = [];
  lines.push('今日：' + Math.floor(today / 10000) + '/' + md(today));
  lines.push('');
  lines.push('■ 申込');
  lines.push('生徒ID：' + st.id + '（本文では名前を {name} と書く）');
  lines.push('経由：' + (st.source || 'LP'));
  const now = acceptGradeNow_(st.grade, st.applied, today);
  const fyEnd = Math.floor(today / 10000) + (Math.floor(today / 100) % 100 >= 4 ? 1 : 0); // 次の4月の年
  lines.push('申込日：' + (st.applied ? Math.floor(st.applied / 10000) + '/' + opsMd_(st.applied) : '不明'));
  lines.push('学年：' + st.grade + '（申込時点）／今の学年：' + (now || '不明') + '（' + fyEnd + '年4月から1つ上がる）');
  lines.push('性別：' + (st.sex || '') + '／英語レベル：' + (st.level || ''));
  lines.push('希望コース：' + (st.course || ''));
  st.prefs.forEach((p, i) => lines.push('第' + (i + 1) + '希望：' + (p || '（空）')));
  lines.push('コメント（activo の「伝達事項・質問」もここ）：' + (st.comment || '（なし）'));
  if (st.existing) lines.push('メモ：前にもいた生徒の可能性（' + st.existing + '）');

  lines.push('');
  lines.push('■ クラス一覧（全クラス。空き_JP は LP の表示：受付中／途中参加／満席／非表示）');
  classes.forEach(c => {
    const at = c.active ? opsTermAt_(c, month) : { start: 0, no: 0 };
    lines.push([dayJa(c.day) + ' ' + c.time, c.teacher + '講師', c.type, c.active ? '開講中' : '未開講(non-active)',
      'LP表示：' + (c.lpJp || '（空）'),
      at.start ? '今のターム：Term ' + (at.no || '?') + '（' + md(at.start) + '〜）' : ''].filter(Boolean).join('／'));
  });

  const wanted = acceptMatchPrefs_(st.prefs, classes);
  wanted.forEach(c => {
    lines.push('');
    lines.push('■ 希望に当たるクラスの詳細：' + dayJa(c.day) + ' ' + c.time + ' ' + c.teacher + '講師（' + c.type + '・' + (c.lpJp || '') + '）');
    if (!c.active) { lines.push('未開講（LP では「' + (c.lpJp || '満席') + '」と表示。お客様には満席・ご用意できないと伝える）'); return; }
    lines.push('これからの授業の日（タームの区切りつき）：');
    acceptLessons_(c, today, ACCEPT.WEEKS_AHEAD).forEach(l => lines.push('  ' + md(l.key) + '　' + l.note));
    const csi = acceptCsi_(c.csiUrl);
    if (csi) lines.push(csi);
  });
  if (!wanted.length) lines.push('', '（希望の日時に当たるクラスが一覧にありません）');

  lines.push('');
  lines.push('■ 料金（税込）');
  ACCEPT.FEES.forEach(f => lines.push(f));
  lines.push('入会月の割引：タームの途中から入る＝その月の月額（4回分）から50%OFF／新しいタームの最初から入る＝25%OFF。割引は4回分の月額をもとにした金額で、授業が少ない月でも減らさない');
  lines.push('授業が少ない月はその月の回数分の料金（1回＝月額の1/4）から割引を引く。マイナスになる時は0円（無料）');
  lines.push('授業の日：各月の第1〜第4週。12/24〜1/6 は年末年始の休み。その月の第1週が休みなら第5週に授業がある');
  return lines.join('\n');
}

/** 「金曜 20:30-21:30 Nerissa講師」のような希望 → クラス一覧の行（曜日・時刻が合うもの。講師名があれば講師も） */
function acceptMatchPrefs_(prefs, classes) {
  const out = [];
  prefs.forEach(p => {
    const dm = String(p).match(/([月火水木金土日])/), tm = String(p).match(/(\d{1,2}):(\d{2})/);
    if (!dm || !tm) return;
    const day = (OPS_DAYS.find(x => x[1].charAt(0) === dm[1]) || [''])[0];
    const time = ('0' + tm[1]).slice(-2) + ':' + tm[2];
    let hit = classes.filter(c => c.day === day && c.time === time);
    const byTeacher = hit.filter(c => c.teacher && String(p).indexOf(c.teacher) !== -1);
    if (byTeacher.length) hit = byTeacher;
    hit.sort((a, b) => Number(b.active) - Number(a.active));
    hit.slice(0, 2).forEach(c => { if (out.indexOf(c) === -1) out.push(c); });
  });
  return out;
}

/** 年末年始の休みか（12/24〜1/6） */
function acceptHoliday_(k) {
  const md = k % 10000;
  return md >= ACCEPT.HOLIDAY.from || md <= ACCEPT.HOLIDAY.to;
}

/**
 * これからの授業の日。第1〜第4週は授業（休みの日は「休み」と書く）、第5週（29日以降）はその月の第1週が休みの時だけ授業。
 * タームの最初の授業には「新しいターム（Term N）の初回」と書く（ターム開始日が休みなら、その後の最初の授業が初回）
 */
function acceptLessons_(cls, today, weeks) {
  // 明日以降で最初のその曜日
  const dayNo = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(cls.day);
  let first = opsAddDays_(today, 1);
  while (new Date(Date.UTC(Math.floor(first / 10000), Math.floor(first / 100) % 100 - 1, first % 100)).getUTCDay() !== dayNo) {
    first = opsAddDays_(first, 1);
  }
  const end = opsAddDays_(first, 7 * (weeks - 1));
  // タームの区切り（ターム開始日から12回ごと。開始日はいつもその曜日）
  const at = opsTermAt_(cls, opsMonth_(today, 0));
  const starts = [];
  for (let s = at.start, no = at.no ? Number(at.no) : 0; s && s <= end; s = opsNextTermStart_(s), no = no ? opsNextTermNo_(no) : 0) {
    starts.push({ key: s, no });
  }
  // 今のタームの開始日から数え、まだ授業が1回も無いタームの最初の授業を「初回」にする（開始日が休みでも）
  const out = [];
  let pending = null;
  for (let d = at.start && at.start < first ? at.start : first; d <= end; d = opsAddDays_(d, 7)) {
    const t = starts.find(x => x.key === d);
    if (t) pending = t;
    let note;
    if (d % 100 >= 29 && !acceptHoliday_(opsAddDays_(d, -28))) note = '第5週のため授業なし';
    else if (acceptHoliday_(d)) note = '年末年始の休み';
    else {
      note = pending ? '授業（新しいターム' + (pending.no ? '・Term ' + pending.no : '') + 'の初回）' : '授業（タームの途中）';
      pending = null;
    }
    if (d >= first) out.push({ key: d, note });
  }
  return out;
}

/** 希望クラスの CSI（左端のタブ＝今のターム）から、日本生・海外生の学年と英語レベル、空いている席。名前は渡さない */
function acceptCsi_(url) {
  if (!url) return '';
  let tab;
  try { tab = opsAttendRead_(url); } catch (err) { return '（CSI を開けませんでした）'; }
  if (!tab) return '';
  const v = tab.disp;
  const h = v.findIndex(r => /student id/i.test(String(r[0])));
  if (h === -1) return '';
  const col = name => v[h].findIndex(c => new RegExp(name, 'i').test(String(c)));
  const cName = col('display'), cNotes = col('notes'), cGrade = col('grade'), cSex = col('gender');
  const jp = [], intl = [];
  let open = 0;
  for (let i = h + 1; i < v.length; i++) {
    const sid = String(v[i][0]).trim();
    if (/^overall/i.test(sid) || /^pair/i.test(sid)) break;
    if (!/^(JP|ID|[A-Z]{2})-\d+/i.test(sid)) continue;
    const name = cName === -1 ? '' : String(v[i][cName]).trim();
    if (!name || /recruit/i.test(name)) { if (/^JP-/i.test(sid)) open++; continue; }
    const who = [cGrade === -1 ? '' : v[i][cGrade], cSex === -1 ? '' : v[i][cSex], cNotes === -1 ? '' : String(v[i][cNotes]).replace(/\s+/g, ' ')]
      .map(x => String(x).trim()).filter(Boolean).join('・');
    (/^JP-/i.test(sid) ? jp : intl).push(who);
  }
  return [
    'このクラスの今の生徒（CSI・' + tab.title + '。名前は伏せる。grade 7＝中1）：',
    '  日本生 ' + jp.length + '人：' + (jp.join(' ／ ') || 'なし'),
    '  海外生 ' + intl.length + '人：' + (intl.join(' ／ ') || 'なし'),
    '  日本生の空き席：' + open,
  ].join('\n');
}

/* ======================= Claude ======================= */

function acceptAskClaude_(facts, model) {
  const key = PropertiesService.getScriptProperties().getProperty(ACCEPT.KEY_PROP);
  if (!key) throw new Error('スクリプトプロパティ ' + ACCEPT.KEY_PROP + ' がありません');
  const schema = {
    type: 'object',
    properties: {
      subject: { type: 'string', description: 'メールの件名' },
      body: { type: 'string', description: '本文（署名は付けない。1行目は「{name}さん」）' },
      check: { type: 'array', items: { type: 'string' }, description: '送る前に明石さんに確かめてほしい所（〔 〕で空けた所・自信のない所）。無ければ空' },
    },
    required: ['subject', 'body', 'check'],
    additionalProperties: false,
  };
  const req = {
    model,
    max_tokens: 16000,
    output_config: { effort: ACCEPT.EFFORT, format: { type: 'json_schema', schema } },
    system: ACCEPT_GUIDE,
    messages: [{ role: 'user', content: '次の申込への受付メールを、型に沿って書いてください。\n\n' + facts }],
  };
  const headers = { 'x-api-key': key, 'anthropic-version': '2026-10-21' };
  // 断られた時に別のモデルで続ける（Haiku には無い）
  if (!/haiku/.test(model)) { req.fallbacks = 'default'; headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers, payload: JSON.stringify(req),
  });
  const code = res.getResponseCode();
  const data = JSON.parse(res.getContentText() || '{}');
  if (code !== 200) throw new Error('Claude API ' + code + ': ' + (data.error ? data.error.message : res.getContentText().slice(0, 300)));
  if (data.stop_reason === 'refusal') throw new Error('Claude が断りました（refusal）');
  if (data.stop_reason === 'max_tokens') throw new Error('Claude の返事が途中で切れました');
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  const out = JSON.parse(text);
  if (!out.subject || !out.body) throw new Error('Claude の返事に件名か本文がありません');
  out.check = out.check || [];
  const u = data.usage || {}, price = ACCEPT.PRICES[model] || [0, 0];
  const usd = ((u.input_tokens || 0) * price[0] + (u.output_tokens || 0) * price[1]) / 1e6;
  out.yen = Math.round(usd * ACCEPT.YEN_PER_USD * 10) / 10;
  console.log(model + ' in=' + u.input_tokens + ' out=' + u.output_tokens + ' ≒ ' + out.yen + '円');
  return out;
}

/* ======================= 知らせる ======================= */

/** 【TD受付通知】のスレッドに返信の形で知らせる（無ければ新しいメール） */
function acceptNotify_(id, name, text) {
  const th = GmailApp.search('subject:"' + CONFIG.NOTIFY_SUBJECT_PREFIX + '" "生徒ID: ' + id + '"', 0, 1)[0];
  if (th) { th.reply(text); return; }
  MailApp.sendEmail(CONFIG.NOTIFY_TO, CONFIG.NOTIFY_SUBJECT_PREFIX + '受付メールの下書き：' + id + (name ? ' ' + name : ''), text);
}

/* ======================= 型（gas/受付メールの型.md と同じ内容） ======================= */

const ACCEPT_GUIDE = "あなたは株式会社AirPangaea（エアパンゲア）の明石として、TOMODACHI留学（中高生向けオンライン英語留学）に申し込んだ日本の生徒・保護者への、最初の返信メール（受付メール）の下書きを書きます。\n- 下の「型」と、明石が実際に送った例のトーン・言い回しに合わせる。機械的な文にしない\n- 事実（授業の日・ターム・料金・クラスの様子・空き）は、ユーザーメッセージの材料にあるものだけを使う。材料に無いこと・判断が要ることは〔 〕で空け、check に書く\n- 1行目の宛名は必ず「{name}さん」。本文で生徒の名前を書く時も {name}。他の生徒の名前は書かない\n- 署名は付けない（あとで足す）。「どうぞよろしくお願いいたします！」で終える\n- 日付は「12月11日(金)」の形。金額は税込\n- 学年は材料の「今の学年」で考える（申込時点の学年のままにしない）。activo の「伝達事項・質問」（コメント）は必ず読んで触れる\n- 材料の「授業の日」の印（タームの途中／新しいタームの初回／休み）で、途中参加（50%OFF）かタームの最初から（25%OFF）かを決める\n\n=== 型 ===\n\n# 日本生の受付メール（LP・activo からの新規申込への最初の返信）\n\n2026-12-08 ユーザーと決めた。申込ごとに Claude が台帳を見て書き、Gmail の下書きにする（送るのはユーザー）。\nふだんは GAS（`gas/AcceptMail.gs`）が Claude API を呼んで自動で作る。**このファイルを直したら AcceptMail.gs の `ACCEPT_GUIDE` も同じ内容に直す**（中身はこのファイルの写し）。\nGAS の固定文の下書き（ラベル `Template/TD-EN受付`）は使わない。\n\n## 材料（書く前に必ず見る）\n- 【TD受付通知】メール：学年・英語レベル・希望コース・第1〜3希望・コメント・生徒ID\n- `クラス一覧`：希望クラスの 状態・空き_JP（受付中／途中参加／満席）・ターム・ターム開始日\n- 希望クラスの CSI（今のタームのタブ）：日本生の学年と英語レベル（Notes）、空いている席（in Recruiting）\n  → 入る生徒の英語力がクラスの中でどこに来るかを確かめる。大きく離れていたら一言添える（例1）\n- 授業の日：各月の第1〜第4週、12/24〜1/6 は休み、その月の第1週が休みなら第5週に授業\n- 料金：`memory/tden-pricing-rules-individual.md`（月額＝4回分・入会月の割引はタームの最初から＝25%OFF、途中から＝50%OFF）\n\n## 宛先・件名\n- 宛先：通知メールの「メール」（台帳の「別のメアド」があれば両方）\n- 件名：`【受付完了 | ご返信依頼】TOMODACHI留学にお申し込みいただきありがとうございます（エアパンゲア）`\n  （返信を求めない時は `【受付完了】TOMODACHI留学へのお申し込み（エアパンゲア）`）\n- 送信元は support@（Gmail の署名を付ける）\n\n## 流れ（この順・必要なものだけ）\n1. 宛名「〇〇さん」→「こんにちは。エアパンゲアの明石です。」（夜に送る前提なら「こんばんは」）\n2. お礼と出だし（定番。LP 経由は必ず「お申し込みいただき」）\n   > この度はTOMODACHI留学にお申し込みいただき、誠にありがとうございます！\n   > 海外の同世代と友達になり、英語力を磨いていけるプログラムとなっていますので、ぜひご期待ください。\n3. 英語力にひとこと（高い時だけ。あからさまに持ち上げず、落ち着いて認める）\n   > 中学1年生で英検2級相当の英語力をお持ちとのこと、同世代の中でもかなり高いレベルにあるかと思います。\n   - 学年は**申込の時点**のもの。学年は4月に上がるので、申込日と今日（と参加を始める月）を比べて今の学年で考える。材料の「今の学年」を使い、迷う時は check に書く\n4. コースの相談があれば答える（1文で。「ご相談をいただいておりますが」などの前置きや、同じことのくり返しはしない）\n   > スタンダードコースで、海外の同世代との会話を十分に楽しんでいただけると思います。\n   - 英検準2級以上・高1までなら、よほどのことがない限りスタンダードを勧める（「問題なく楽しんでいただける」）\n   - 高2・高3で準2級は伸びにくいことがある（勧め方は慎重に・必要なら〔 〕でユーザーに）\n   - GAP は聞かれた時だけ。中3以上で英語力が高い時は、2つのコースの違いを1〜2行で添えてもよい（例2）\n5. クラスの案内\n   - 第1希望で入れる：「第一希望の〇曜〇:〇〇クラス（〇月〇日開始）でご準備させていただければと思います！」\n   - 第1希望に入れない：まずこちらが申し訳ないという姿勢で（「大変申し訳ないことに」）、入れるクラスを示す\n     - 「開いていない」「空いていない」とは書かない。**開講していない（non-active）クラスに「満席」とも書かない**（嘘になる）→「〇曜〇:〇〇のクラスは、直近ではお席をご用意するのが難しい状況です。」\n     - 開講中で本当に埋まっている時だけ「先着があり埋まってしまいました」（例3）\n     - 空き待ちは受けるが、基本は「まず別のクラスで始めて、空いたら移る」を勧める。「空きが出ましたらご連絡します」までは書かない（長くなる）\n     > 空きが出るまでお待ちいただくことも可能ですが、まずは別のクラスでご参加いただき、木曜に空きが出た際にお移りいただく形をおすすめしております。\n   - ターム初日が2〜3日後：今週からか来週からかを選んでもらう（例4）。翌日初日は案内しない（支払いが間に合わない）\n6. 質問が複数ある時は「いただいたご質問について、以下にお答えいたします。」で【見出し】ごとに答える\n   - **activo の「伝達事項・質問」**（材料では「コメント」に入る。前は第3希望の欄に入っていた）も必ず読んで答える。質問でなくても一言受け止める（例「準2級の1次に合格され、2次の結果待ちとのこと、おめでとうございます。」・「まず相談して決めます」→ コースや日時の相談に乗る書き方にし、電話も選べると添える）\n7. 料金\n   - 途中参加について聞かれた時、開始日を選んでもらう時は、割引を具体的に書く（金額は税込）\n   - 入会月の割引：タームの途中から＝50%OFF、新しいタームの最初から＝25%OFF（スタンダードなら税込9,680円→7,260円）\n   - 聞かれていなければ書かない（詳細メールで伝えるとプラスになる・例3）\n   - 12月のように残りの回数が少なく **入会月の割引で無料になる時**は、「翌月末まで参加する前提」と書き、翌月は通常の月額と添える（1回で退会届＝無料体験にならないように）\n8. 結び\n   - 返事が要る時：「〇〇か〇〇か、support@airpangaea.com宛にご返信いただけますと幸いです。」\n   - その後：「参加されるクラスと時期が決まりましたら、お支払いを含めた詳細を改めてご案内させていただきます。」（「〜をご案内いたします。」だけの機械的な締めにしない）\n   - 相談が多い時：「もし宜しければお電話でご説明させていただくことも可能です。その場合はご都合の良い日時と合わせてお知らせください。」\n   - 定番：「ご不明点やご質問がございましたら、いつでもお気軽にお問い合わせください。」「どうぞよろしくお願いいたします！」\n\n## 書き方\n- 簡潔に。1つの段落で言うことは1つ。同じ内容をくり返さない\n- 迷うところは〔 〕で残してよい（ユーザーが直して送る）\n- activo 経由は宛先なしの下書き（ユーザーが activo のメッセージに写して送る）\n- 他の生徒の名前は書かない\n- activo 経由なら公式ページ https://tomodachi-english.airpangaea.com/ を案内（LP 経由は不要）\n- 支払いの手順・リンクはこのメールに書かない（次の「①受講クラス ②お支払い ③詳細のご案内」で）\n\n## 例（ユーザーが実際に送ったもの・2026-10〜11）\n\n### 例1 第1希望でそのまま入れる・質問なし（高1・準2級。クラスの日本生の英語力が高め）\n```\nXXXXさん\n\nこんばんは。エアパンゲアの明石です。\nこの度はTOMODACHI留学にお申し込みいただき、誠にありがとうございます！\n海外の同世代と友達になり、英語力を磨いていけるプログラムとなっていますので、ぜひご期待ください。\n\n第一希望の火曜20:30-21:30 Nerissa講師のクラス（11月3日開始）でご準備させていただければと思います！\n\nなお、当該クラスの日本生は若干英語力が高い生徒が多い見込みですが、メインの1対1交流は〇〇さんへのサポートを集中できますので、海外生と楽しく英語力を磨いていっていただけるかと思いますので、ご安心ください😃\n\nまた、火曜Jomer講師クラスは未開講の見込み、金曜Nerissa講師クラスは英語力の高い中学生が中心となる見込みのため、第一希望がベストかと思います。\n\n本日中に、support@airpangaea.comからメールさせていただきますので、ご確認いただけますと幸いです。\n\n不明点やご質問がございましたら、いつでもお気軽にお問い合わせください。\n\nどうぞよろしくお願いいたします！\n```\n\n### 例2 コースを相談したい・第1希望だけ（中3・準1級以上・activo 経由）\n```\nXXXXさん\n\nこんにちは。エアパンゲアの明石です。\nこの度はTOMODACHI留学にご関心をいただき、誠にありがとうございます！\n海外の同世代と友達になり、英語力を磨いていけるプログラムとなっていますので、ぜひご期待ください。\n\n中学3年生で英検準1級以上の英語力をお持ちとのこと、素晴らしいですね。\n\nTOMODACHI留学には、海外の同世代との交流を楽しみながら英語力を維持・強化するスタンダードコースと、IELTSを参考に、英語で自分の考えを論理的に伝える力を伸ばすGAPコースがございます。\n\n（activo 経由なので公式ページを案内。LP 経由は不要）\n\n参加可能なクラスについては、第一希望に記載いただいた金曜20:30のスタンダードコースであれば、早ければ来週から参加可能です。\n\n一方、GAPコースは、現時点では火曜22:00のクラスのみご案内可能です。それ以外の日時をご希望の場合は、希望者が集まり次第、日程を調整する形となります。\n\nご本人様の目的やご希望の日時も踏まえ、support@airpangaea.com宛にご返信いただけますと幸いです。\n\nもし宜しければお電話させていただくことも可能です。その場合はご都合の良い日時と合わせてお知らせください。\n\nご不明点やご質問などございましたら、いつでもお気軽にお問い合わせください。\n\nどうぞよろしくお願いいたします。\n```\n（コメントで「相談して決めます」とあったので「ご関心をいただき」にした。LP 経由はふつう「お申し込みいただき」）\n\n### 例3 第1希望が先着で埋まった・質問なし（高2・準2級）\n```\nXXXXさん\n\nこんにちは。エアパンゲアの明石です。\nこの度はTOMODACHI留学にお申し込みいただき、誠にありがとうございます！\n海外の同世代と友達になり、英語力を磨いていけるプログラムとなっていますので、ぜひご期待ください。\n\n第一希望の月曜22:00クラスですが、大変申し訳ないことに先着があり埋まってしまいました。第二希望の水曜20:30クラスであればお席をご用意できますので、そちらでご案内させていただければと思います。\n\n本日午後に、support@airpangaea.comから別メールにて詳細をご案内差し上げますので、ご確認・ご対応いただけますと幸いです。\n\nご不明点やご質問がございましたら、いつでもお気軽にお問い合わせください。\n\nどうぞよろしくお願いいたします！\n```\n（第2希望は途中参加で50%OFFだったが、相談事がないので書かず、詳細メールで伝えた）\n\n### 例4 ターム初日が近い（高3・2級）\n初日の2〜3日前なら「初日からか、翌週からか」を選んでもらう。翌日が初日なら案内しない。支払いの期限はここに書かず、返事をもらってから。\n```\n第一希望でいただきました月曜20:30クラスでご案内可能です。\nただターム初日が〇日に迫っているため、〇日から参加されるか、余裕を持って翌週月曜から参加されるか、support@airpangaea.comまでご返信いただけますでしょうか。\n\n初日からご参加いただく場合は、タームの最初から参加できるため、よりスムーズです。\n翌週から参加される場合でも、事前にレッスン内容や流れなどをご確認いただけるため、大きな問題はないと思います。\n```\n";
