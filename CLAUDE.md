# TDEN-LP プロジェクト

## プロジェクト概要
- **TOMODACHI留学**（中高生向けオンライン英語留学プログラム）のランディングページ
- 運営: AirPangaea
- Cloudflare Pages でホスティング（git push で自動デプロイ、1-2分）
- フォーム送信 → Cloudflare Pages Function → GAS → スプシ「TDEN 生徒管理」（GASが失敗した時だけ Airtable に書く）
- 空き状況 → スプシ「クラス一覧」→ GAS → `/api/slots`（Cloudflareで15分キャッシュ）

## 技術スタック
- HTML/CSS/JS（フレームワークなし、単一ページLP）
- Cloudflare Pages + Pages Functions（サーバーレス）
- Googleスプシ＋GAS（生徒管理）— 2026-10〜
- Airtable（アーカイブ・予備経路）— MCP接続あり。2026-10-10 Freeプランへ降格済み（API上限 月1,000回・自動化 月100回）

## 主要ファイル
- `index.html` — LP本体（フォーム含む）
- `functions/api/apply.js` — フォーム送信処理（GAS → 失敗時 Airtable）
- `functions/api/slots.js` — 空き状況の取得（GAS経由でスプシ「クラス一覧」を読む）
- `gas/Code.gs` — スプシにバインドするGAS（設置・更新手順は `gas/README.md`）。海外の申込には `生徒_海外` に「WhatsApp」（定型文入りで開く）と「Gmail」（WhatsApp の無い生徒向け。宛先・件名・本文入りで Gmail の新規作成が開く。文面は `CONFIG.MAIL_BODY`・英語のみ・金額なし・無料お試しの1文はインドネシア以外の国だけ）のボタンを作る。前からいる行の「Gmail」は Ops.gs が5分おきに付ける
- `gas/Ops.gs` — 台帳の自動化。台帳は 生徒_JP／生徒_海外（1人1行）・受講（1行＝1人×1クラス・席番号・開始日・最終日）・クラス一覧（Class ID・状態 active／non-active・種別・講師・アシスタント・ターム）・講師（名前・コード・カタカナ）。一覧表を3か所に作る：生徒管理の中のあなた用〔リンク付き〕／Class Structure〔スタッフ・講師用・リンク無し・生徒には見せない〕／スタッフ用の名簿〔クラス別シート・席番号順・(admin)・Instructor／Assistant〕。月の記録、週1の見張りメール、列の整理、旧名簿からの取り込み。席番号（JP-01・ID-01…）はスライドの交流テーブルのペアに使う。5分おきに席番号を詰め直し（最終日を過ぎた生徒が抜けたら次の日に繰り上げ）、受講の行を並べ替える（色・太字・メモも一緒に動く）。同じ生徒・同じクラスで期間の重なる行が2つあると、2つ目は席を取らず席番号が「JP-重複」「ID-重複」になり、人数にも数えない（その行を行ごと削除する。メニュー「選んだ生徒を受講に追加」も、もう受講にいる生徒は足す前に確かめる。2026-12-12〜）。クラス一覧の「ターム」「ターム開始日」も新しいタームの初日に自動で進める（1ターム＝12回・第5週は数えない・休みの週は数える。Term 6 の次は 1）。受講の「ダッシュボード」列（右端）のファイルの共有も5分おきに合わせる（支払待ち・在籍・休会＝リンクを知っている全員・閲覧、退会・見送り＝制限付き。`opsShareDashboards_`。前に合わせた状態を覚え、毎晩確かめ直す）。**CSI・クラススライドの席はいつも台帳の席番号に合わせる**（台帳がおかしい時は先に台帳・Ops.gs を直す）。Code.gs と同じプロジェクトに別ファイルで置く（関数・定数は ops／OPS で始める）。**2026-10-25 から本番で稼働**（手順は `gas/本番に入れる手順.md`）。テスト用スプシ「TDEN 生徒管理（テスト）」(`1VRgvLnGfRyIBZPiP4qBAYJ2wIPGI72JmTbFy7rW9qxU`・ダミーのみ・読んでよい) でも動く
  - リポジトリの Ops.gs は先頭の `BOARD_FILE_ID`／`STAFF_FILE_ID`／`OLD_FILE_ID` を空にしてある（空だとテスト用のファイルを作る）。**本番用に渡す時は3つのIDを入れてからクリップボードにコピーする**（コミットはしない）：Class Structure `1tK4hTrbKiqGTtL-2Efn6sqEOFxTpAKlB7cdhAOhqILU`／TD スタッフ用の名簿 `1OrnE2B-g5Fw_I0NNjkWQu7R87sGwMa33Hy32oHRXpAI`／旧名簿 `1AmV48Hi7OC-wZCY5_FpWjf1UEQt5mvEjDTyv6QqWNPk`（旧名簿・スタッフ用の名簿には個人情報が入るのでClaudeは開かない）
  - Class Structure は講師も見るので英語。講師の並びは `OPS.TEACHER_ORDER`（Marina・Nerissa・Jomer＝入社順）
- `gas/Pdca.gs` — 隔週PDCAの数字集め。第1・第3土曜7時に GA4（ストリーム「TOMODACHI留学LP」）のチャネル別セッション・generate_lead と「生徒_JP」のLP経由の申込件数を、シート「PDCA集計」に「比較」「今回」の2行で書く。さらに「PDCAファネル」に、広告以外／広告に分けた25%・50%・75%まで読んだ割合と申込を1期間1行で書き、折れ線グラフを作り直す（施策メモは手書き）。Dairin の広告記事から来た人（参照元が `PDCA_ARTICLE.SOURCES`＝waruagaki-eigo.com、または着いたURLに `_by=`）も、両シートの右端に「記事」として分けて書く（2026-11-26〜。記事のサイトが増えたら SOURCES に足す）。どちらも個人情報なし・**Claudeが読んでよい**。GA4のプロパティIDはスクリプトプロパティ `GA4_PROPERTY_ID`、Analytics Data API サービスが要る。広告費だけは手入力。定期タスク「TDEN隔週チェック」がこのシートを読む
- `gas/OpsMailchimp.gs` — Mailchimp のタグを台帳に合わせる（手順は `gas/Mailchimpのタグ合わせ.md`）。生徒_JP だけを見て（「Email」と「別のメアド」〔親と本人など・カンマ区切り。照合タブで生徒IDを書くと自動で入る〕の両方）、在籍＝`TDEN`（GAPなら＋`TDEN-GAP`）・休会＝`TDEN-Recess`・退会＝`Ex-TDEN`、新しく入会した人に学年タグ `gradeN-年度`（4月始まり・大学1年＝13）を1つ。Mailchimp に無い在籍生は連絡先（メールだけ）を足す。台帳にいない人と他のタグには触らない。書き込みはメニューで件数を見て「はい」の時だけ。週1の見張りメールにずれを出す。生徒管理の「Mailchimp照合」タブにはメールアドレスが入るので**Claudeは読まない**。Claude の Mailchimp MCP は分析（タグごとの人数）しかできず、連絡先・タグの読み書きは不可
- `gas/OpsKpi.gs` — KPI ダッシュボード v3.1（`1O1e8XH-UdafZ04W_beuMOaXJVuWp-cCA2dy3N3A529o`・タブ v3.1・**Claudeが読み書きしてよい**）の実績を毎月1日に書く（手順・数え方は `gas/KPIの自動化.md`）。台帳から申込数・新規・復帰・退会（最終日の翌月の欄）・GAP・コンボ・海外の人数×600円、書いたセルのメモに数えた人の名前。2026/12 から（申込数・OS は 11月から）。MRR(JP)＝Stripe・広告費＝マネーフォワード（TD分だけ）は Claude が毎月入れる。スクリプトプロパティ `KPI_FILE_ID`・`STRIPE_KEY`（制限付きキー）。毎晩23時に `受講` の右端「次の支払い日」へ日本生の Stripe の次の請求日を書く（変わった所だけ・月額は書かない。欠席のキャンセルをどの支払いから引くかに使う）。休会は最大1年で、Ops.gs は休会を退会に書き換えない
- `gas/OpsAttendance.gs` — 海外生の出席の見張り（2026-12-02〜・12/8 から受講シートに出す）。毎晩23時（opsDaily）とメニュー「海外生の声かけを作り直す」で、クラス一覧の「Class Student Info」の CSI（左端のタブ）から在籍中の海外生の欠席を数え（受講の開始日より前は数えない）、2回続けて欠席・タームの出席が半分以下（3回以上数えてから。2026-12-10〜「50%未満」と「あと1回」を1つに・前回クラスの半分が休んだだけでは出さない）のどちらかなら、**受講のそのクラスの行**の「声かけ」列（最終日とメモの間）に英語の文面入りの WhatsApp リンク（新しいものに入れ替わり、当たらなくなったら消える）。送ったらユーザーが隣の「送った」にチェック → 5分おきの opsRefresh がセルのメモに「12/8 送った：出席が半分以下」を足して「送信N」にし、チェックを外す（同じ声かけは次の授業の出欠が入るまで出さない）。月曜の見張りメールにも出す。CSI には書かない。日本生は見ない。送るのはユーザー
- `gas/AcceptMail.gs` — 日本生の受付メールの下書きを Claude API で作る（**未導入・2026-12-08 見送り**。申込が増えたら入れる。入れ方はファイルの先頭）
- `gas/OpsTestData.gs` — テスト用スプシにだけ置くダミーデータ作り（本番には入れない）。Mailchimp のダミーの連絡先（`opsTestMcMembers_`）も
- `thanks.html` — 送信完了ページ
- `en/index.html` — 海外生向けの英語LP（金額は載せない。フォームは `region=intl`＋国名を送り、GASが「生徒_海外」に入れる）。CSSは日本語LPと同じTailwindビルドをインライン化し、ビルドに無いクラスはページ内の `<style>` に足している
- `en/thanks.html` — 英語の送信完了ページ。GA4のイベントは `generate_lead_intl`（`generate_lead` はGoogle広告の日本向けコンバージョンなので使わない。英語ページにはGoogle広告タグ・Metaピクセルも入れない）
- `id/index.html`・`id/thanks.html` — `/en/` のインドネシア語版（フォームは `lang=id` も送り、送信完了ページ・エラー文がインドネシア語になる。授業時刻はWIB表示）。`/en/` を直したら `/id/` も合わせて直す
- `en/global-academic-pass/` — GAPの英語ページ。申込ボタンは `/en/?course=gap#apply`
- `js/local-time.js` — 授業時刻（日本時間）を閲覧者のタイムゾーンで表示する（`data-jst-range` 等。英語・インドネシア語LPとGAP英語ページで共用。表示言語は `<html lang>` で切り替え）
- `js/src-track.js` — 流入元の記録（2026-11-25〜）。sitemap.xml の公開ページ8つに入れてある。utm_*・Dairin の `_by`・広告クリックの印（値は残さない）・参照元のドメイン・着いたページを localStorage に覚え（最初＝90日／最後に外から来た時）、申込フォームの見えない項目 `src` に入れる → apply.js → GAS が生徒シートの「流入元」列（無ければ1行目の右端に作る）と通知メールに書く。先頭の言葉が経路（Dairin・広告・メール・activo・AI・SNS・検索・自社サイト・他サイト・直接）。公開ページを足したらこのスクリプトも入れる。個人情報は扱わない・SEOには影響しない
- `404.html` — 存在しないURL用（これが無いとPagesは全URLにトップページを200で返し、検索上は重複ページになる）
- `sitemap.xml` — 公開ページの一覧。ページを追加・削除したら更新する（URLは `.html` なしの形。Pagesは `.html` を付けたURLを308で転送する）
- `images/tden-og.jpg` — 日本語LPと体験記のSNS共有画像（1200×630）。英語LP `images/og-en.jpg`・インドネシア語LP `og-id.jpg`・GAP英語 `og-gap-en.jpg`・GAP日本語 `og-gap-ja.jpg`（いずれも1200×630。文言を変えたら作り直す）
- **Dairin（アフィリエイト計測）**（2026-11-18〜）— プロジェクトタグ（`init`＋`view`＋`dairin.js`）は次の4ページの `</head>` の直前にだけ入れる：`index.html`・`success-stories.html`・`global-academic-pass/index.html`・`global-academic-pass/public-curriculum-term1.html`。英語・インドネシア語ページ、GAPの授業ページ（term1/・term2/・shared/・trial/）には入れない。ページを足す・外す時はこの一覧と各ページを直し、`grep -rl dairin --include='*.html' .` で確かめる。最終CV `complete`（campaign_code `yuiAQOKxOi`）は `thanks.html` で `?ok=1`（本物の送信）の時だけ1回呼ぶ（`complete` は `init` が済むまで送られないので、サンクスページでも `init` と `dairin.js` をその時だけ読む）。中間CV `signup`・customer_uid・sales_amount・event_id は使わない。報酬はStripeのサブスク登録を見てDairinの管理画面で手動承認
- `_redirects` — 先頭で `CLAUDE.md`・`activo-update-guide.md`・`gas/*` をサイトから見えなくしている（Pagesはリポジトリ直下をそのまま配信するため）

---

## 生徒管理スプシ＋GAS（2026-10〜）
- **スプシ**: 「TDEN 生徒管理」(`14E9vIHQ46Uew7gFElSsimWIAUnnk8jhXcukGmOKO_eQ`)
  - `生徒_JP` / `生徒_海外` — 1人1行。生徒ID（J0001／G0001。10/24に申込順で振り直し。過去の生徒を入れる時は JX0001／GX0001）・ステータス（新規→提案中→支払待ち→在籍→休会／退会、見送り、空き待ち。**海外は支払待ちを使わず「支払い済みの最終日」で見る**）
  - `受講` — 1行＝1人×1クラス（生徒ID・クラス・席番号・開始日・最終日・右端に日本生の「ダッシュボード」のリンク。Claude がダッシュボードを作ったら入れる）。`講師` — 名前・コード（JR・NM・MY）・カタカナ・役割・Zoom URL
  - `クラス一覧` — 1クラス1行。Class ID（例 `Mon2030MY`＝曜日＋時刻＋講師コード JR／NM／MY。Phase 3 で Group ID から改名）。閉じたクラスも non-active として残す（LPで満席などに見せ、クラス数を少なく見せないため）。毎月更新するのは `空き_JP`・`空き_海外`（受付中／途中参加／満席／非表示）だけ。空き状況は講師のコマの埋め方などの思惑でユーザーが決める（人数から自動にしない）。右端に掲示板URL・Class Student Info・スライド・Slackチャンネル・フォルダのリンク（11/18 に Claude が埋めた。毎晩の確認はここから開く。新しいクラスは Claude が入れる。GAP は掲示板なし）
  - `使い方` — 運用メモ
- **生徒シートには個人情報が入るので、Claudeは中身を読まない**（構成はユーザーに聞く）。例外は、生徒IDで行を見つけて読む「メール」（Wix登録の確認）、「Email」「別のメアド」（ターム末のメールと、初回・クラス替わりのリマインドの下書きの宛先）と、`生徒_海外` の「電話」（CSIで海外生の名前の下に書く）、「性別」「学年」「英語レベル」（CSIの Gender・Grade・Notes に入れる）だけ。`クラス一覧`・`受講`・`講師`・`PDCA集計`・`PDCAファネル` は読んでよい
- **Cloudflare環境変数**: `GAS_URL`（ウェブアプリURL）, `GAS_KEY`(Secret, GASのスクリプトプロパティ `API_KEY` と同じ値)
- **GASの入口**: `doPost`（action=apply）／`doGet`（action=classes）／5分おきの `processInbox`（activo とAirtable通知メールの読み取り）
- 列は1行目の列名で読み書きしているので、**列名は変えない**（列の追加は右端に）。並べ替えは可（Phase 3 で Ops.gs の「列を整理する」で並べ替える予定。名前を変えるのは GAS が使っていない「提案クラス」→「希望クラス」・「開始日」→「希望開始日」、クラス一覧の「Group ID」→「Class ID」（Code.gs は両方読む。本番では Code.gs を先にデプロイ）、「ターム・開始日」→「ターム」（1〜6）・「ターム開始日」。LPはタームを使っていない）
- GASのコードを変えたら「デプロイを管理」→ 新バージョンで更新（新しいデプロイを作るとURLが変わる）
- 管理者への通知メールの件名は `【TD受付通知】…`。`processInbox` の検索条件（`【TOMODACHI留学・新規申込】` 等）に一致させないこと（ループ防止）

---

## 運用の資料・定期タスク
- 資料（Artifact・ユーザーだけが開ける）：運用マップ https://claude.ai/artifact/KPADeVTDnCDZbYUVptuYXb ／台帳の設計 https://claude.ai/artifact/4JYN1nKjN1moqNVrbvWXYq 。直す時は `url` を渡して同じリンクに出す（新しく作らない）。生徒の名前は架空のものだけ。マップの「今」は残し、変えたい所は「整理後（案）」に差分で書く
- 定期タスク `tden-class-day-check`（日〜木の19時）：明日のクラスの CSI・スライドを台帳と照らし、決まりどおりのずれは OK を待たずに直して（明後日に初回・クラス替わりの日本生がいればリマインドメールも下書き。送るのは前日17時ごろまでにユーザー）、何をどう変えたかをクラスごとのカードで見せる（待つのは台帳がおかしい時と初めての形だけ）。前の回が動いていなければ最初に知らせる。新しい日本生のダッシュボードと1週間以内のタームの準備も同じ回で
- 定期タスク `tden-kpi-monthly`（毎月2日9時）：KPI v3.1 に先月の MRR(JP)（Stripe）と広告費（マネーフォワードの広告宣伝費・税抜・請求の月。TD 以外の広告は候補として出し、抜くかはユーザー）を入れ、GAS が1日に書いた欄のメモを確かめる
- 定期タスク `tden-biweekly-check`（第1・第3土曜の8時）：「PDCA集計」「PDCAファネル」を読み、前回と比べて記録する
- 定期タスク `tden-term-end-growth-report`（月末の9日前の1時）・`tden-term-end-reminder`（同じ日の20時）・`tden-term-end-certificates`（毎月1日8時）：下の「ターム末」
- **日本生の受付メール**（2026-12-08〜）：【TD受付通知】JP（activo は応募メール）が来たら、ユーザーがチャットで「J0039 の受付メールを書いて」と頼む。Claude が通知・クラス一覧・希望クラスの CSI・授業の日を見て、型 `gas/受付メールの型.md` で Gmail の下書き（htmlBody・太字あり）を作る。**署名は付けない**（Gmail コネクタは web の URL を google.com/url の転送に書き換える。ユーザーが Gmail の「署名を挿入」で入れる）。activo の「伝達事項・質問」は必ず読む。学年は申込時点なので今の学年に直して考える。送るのはユーザー。API で自動にする `gas/AcceptMail.gs` は申込が増えるまで見送り（本番に入れていない）。GAS の固定文の下書きは廃止
- **日本生の欠席連絡**（2026-12-08〜）：support@ に欠席のメールが来たら、ユーザーがチャットで「〇〇さんの欠席連絡」と頼む。Claude が `gas/欠席連絡の型.md` で、タームに1回のキャンセルの判定・返信の Gmail 下書き・値引きの金額と支払い日（間に合えば一番早い支払いから）・CSI の Absent（赤字・理由は丁寧めの英文）とダッシュボードの日付までする。Slack は別に投稿せず、前の晩19時の `tden-class-day-check` が CSI を読んで案内の下書きにまとめる。送信・Stripe の値引きはユーザー
- 定期タスクはアプリで選んでいるモデルで動く。使えないモデル（クレジットが要るものなど）だと失敗し、次の回まで誰も気づかない

## ターム末（Growth Report・プログレス認定証）（2026-11-19〜 定期タスクで動かす）
- 定期タスク3つ（`~/.claude/scheduled-tasks/` の各 SKILL.md が手順の正本。直す時はタスクとメモリ `tden-term-end-automation.md` を一緒に）
  - `tden-term-end-growth-report`：**月末の9日前の1時**（11/21・12/22・1/22・2/19…）。今月でタームが終わるクラス（ターム開始日の月＋2＝今月。GAP も同じ）の CSI に Growth Report・日本語サマリを書き、カードを出して止まる。その時点で書いてある週を全部使う。ユーザーが朝〜夕方にカードと CSI を見て「下書きを作って」→ 日本生の Gmail 下書き（宛先＝生徒_JP の Email＋別のメアド。前回の Growth Summary メールに返信の形、初めての生徒は新規）と海外の WhatsApp 文。**この時に来月の分を予約し直す**（無人の回は予約を変えられない）。同じ回で、来月から新しいタームのクラスの授業の予定（Google カレンダー・3か月・前のタームの予定の Term を1つ上げて写す）を招待なしで作り、「下書きを作って」の時に宛先を見せてユーザーの「はい」で講師・アシスタントを招待する（2026-12〜）。授業の日は各月の第1〜第4週、年末年始 12/24〜1/6 は抜く、**その月の第1週が休みなら第5週に授業がある**（CSI も同じ）
  - `tden-term-end-reminder`：同じ日の20時。下書きがまだなら通知（ふだんは来月へ動かされていて動かない）
  - `tden-term-end-certificates`：**毎月1日8時**。アンケート回答スプシ4つ（フォルダ `1wtn2mFtmq2_KEELDW4NQowCiwg6T591S`）の、A列に色の付いた一番下の行より下の新しい回答から認定証を作る。処理した行は `TDEN_certificate/回答の処理記録.csv` に残す（回答スプシには書かない・色も付けない）。迷う生徒だけ案を出して待つ。日本生は前回の認定証メールに返信の形の下書き、海外は WhatsApp の文とファイル一覧
- **送るのはいつもユーザー**。認定証の PDF はユーザーが電子署名してから添付する（Claude は付けない）。毎日の未読を増やす定期タスクは作らない
- 読み書きは Google Sheets コネクタ（sheets_io.py は使わない）。シンボリックリンク・`TDEN_WORKSPACE`・`GROWTH_REPORT_NOTES` は使わない（全部フルパス）
- **Growth Report**：スキル `growth-report`（claude.ai のアカウントのスキル。ルールの正本は claude.ai 側なので SKILL.md・references/gap.md は書き換えない。違う所はタスク側で上書き）。生徒個別の指示は `/Users/goakashi/Documents/Claude/Projects/TDEN-Student Growth Report/student-notes.md`（新しい指示は claude.ai のプロジェクトメモリとこのファイルの両方に）
- **プログレス認定証**：正本は `/Users/goakashi/Documents/Claude/Projects/TDEN_certificate/.claude/skills/tden-certificate/SKILL.md` と `HANDOFF_for_Claude_Code.md`。ひな形・マスター・出力はそのフォルダの1か所だけ（コピーしない）。`generate_from_master.py` には毎回 `--workspace` と `--names`。マスターは控えてから編集、迷う生徒は止めて案を出す。日本語では「プログレス認定証」（「修了証」と書かない）
---

## Airtable 接続情報（アーカイブ・予備経路）
- LPは通常Airtableに書かない。GASが失敗した時だけ `apply.js` が Students に書き、Admin Notification の通知メール（本文の「■ 国:」行）をGASが読み取ってスプシに取り込む
- 海外の申込は 2026-10-11 から `/en/`・`/id/` のフォーム（GASが `生徒_海外` に入れる）。Airtableフォーム「Application Indonesia」を埋め込んでいたWixの旧ページは `/en/`・`/id/` へ転送済みで、フォームには実質たどり着けない（共有リンクから申込があっても通知メール経由で `生徒_海外` へ入る）
- 稼働中の自動化は「Admin Notification - New Application」だけ（他はOFF）。Freeなので**LPからAirtableを毎回読みに行く処理は作らない**こと
- **Base**: Tomodachi English (`appi0RtkRf2MPfJ40`)
- **PATスコープ**: `data.records:read`, `data.records:write`, `schema.bases:read`
- **Cloudflare環境変数**: `AIRTABLE_TOKEN`(Secret), `AIRTABLE_BASE_ID`, `AIRTABLE_TABLE_ID`
- **ユーザー**: admin@airpangaea.com (usrJgUvniXZfDStz3)

## Airtable テーブル構成

### Students テーブル (`tblC4YyYOjtVuKMnV`)
**実際のフィールド数: 47（2026年3月時点）**

#### 基本情報
| フィールド名 | Field ID | 型 | フォーム使用 | 備考 |
|---|---|---|---|---|
| Name | fldiatR2syOAnGeC1 | singleLineText | YES | PK |
| Display Name | fldvBcqTbX2jjHxi8 | singleLineText | | |
| Email | fldwEBlgkxM3TMQeo | email | YES | |
| Phone | fldvaJlyLqANY3IYw | phoneNumber | YES | |
| School Name | fldHofD6n1pignZRl | singleLineText | YES | |
| Gender | fldkgBWAY5URfwVlO | singleSelect | YES | |
| School Year | fldxVi5K2gNiVyWf6 | singleSelect | YES | |
| Country | fld0o4qUSxBA4hkJa | singleSelect | | Japan 自動設定 |

#### 英語レベル・コース
| フィールド名 | Field ID | 型 | フォーム使用 | 備考 |
|---|---|---|---|---|
| English Level | fldteul63pEfP2j9i | singleSelect | YES | |
| Course | fldxssl6Idkzbl1cP | singleSelect | | |
| 希望コース・プラン | fldrgi5NUhq2JdXne | singleSelect | | **編集制限** |
| Comments | flddosiHxBy3F59nM | multilineText | YES | 希望コースも合流 |

#### ステータス・日程
| フィールド名 | Field ID | 型 | フォーム使用 | 備考 |
|---|---|---|---|---|
| Status | fld7kF0rL8NBwqVL9 | singleSelect | YES(自動) | Applied |
| Source | fldq5F1H26trbiiea | singleSelect | YES(自動) | Form |
| Application Date | fld7taraUhhzZTNbL | date | | **編集制限** |
| Start Date | fldjD2Ry1jWu3jrhh | date | | |

#### タイムスロット
| フィールド名 | Field ID | 型 | 備考 |
|---|---|---|---|
| Assigned Timeslot | fldLu3mmJOSGCb7KO | link→Timeslots | |
| Preference 1 | fldgmc11RN7VPgmSc | link→Timeslots | |
| Preference 2 | fld3qeqTnCCFEXvPj | link→Timeslots | |
| Preference 3 | fld78aj1QTbcX4msr | link→Timeslots | |
| Timeslots | fldB3cJ8B7ntH23lU | singleLineText | |
| Timeslots 2 | fldL77tcR0uIZ3zTj | singleLineText | |
| Timeslots 3 | fldPLLwsEB4dWaNGC | link→Timeslots | |
| Timeslots 4 | fldl9QShKF5NDRTaL | link→Timeslots | |

#### 決済
| フィールド名 | Field ID | 型 | 備考 |
|---|---|---|---|
| Payment URL | fldLTpIr7yxaaNg3e | url | |
| Payment Link ID | fld1UqxRenA8eoF8t | singleLineText | |
| Payment Amount | fldQhfDdJXtCAKK6c | number | |
| Currency | fld62u3fJQ5XTIvNi | singleLineText | |
| Payment Date | fldTpIowto3l6bYbW | date | |
| Payment Confirmed | fldm1WMxMPHBfZb7v | checkbox | |
| Payment Error | fldSIOrR6nLWVrptO | multilineText | |
| Link Created Date | fldeLag1Pyo1eRGDc | date | |
| Invoice Link | fldAFMjfpovoWGyzk | url | |
| Payment Link Sent | fldI9DDqxWYr6Lsgi | checkbox | |

#### コミュニケーション・メール
| フィールド名 | Field ID | 型 | 備考 |
|---|---|---|---|
| Zoom Link | fldewj7ZXmwfo4A6c | url | |
| Welcome Email Subject | fldBgM9Q0ZHvl9GBn | multilineText | メール下書き |
| Welcome Email | fld5VJtXrGwOL4xbq | multilineText | メール下書き |
| Welcome Email Sent | fldpzcMLMGzbMoq9Q | checkbox | |
| Grouping Results Email Subject | flduUv6KeCLWs69Pg | multilineText | メール下書き |
| Grouping Results Email | fldDIxmNMXF8nVgaZ | multilineText | メール下書き |
| Payment Confirmation Email Subject | fld0J5osoAKJ95OQ9 | multilineText | メール下書き |
| Payment Confirmation Email | fldDKdWLzuvsCbFNg | multilineText | メール下書き |
| Last Reminder Date | flduJw2USrHXozHdW | date | |
| Last Reminder Subject | fldZR0atkHazMh9gQ | singleLineText | |
| Last Reminder Body | fld5DnYOcacTF12t6 | multilineText | |

#### システム
| フィールド名 | Field ID | 型 |
|---|---|---|
| Created By | fld5cMJBwzCOJgp8u | createdBy |

### Timeslots テーブル (`tblKMHUl1Jt4kLVPv`)
| フィールド名 | Field ID | 型 |
|---|---|---|
| Slot Name | fldicexOtaJX4O9Mk | singleLineText (PK) |
| Teacher | fldT1dTafEyL3uft1 | singleSelect |
| Date/Time | fld7xRLpbtYHsjP58 | date |
| Status | fldDPsECp1M3zrUz1 | singleSelect |
| Max Students | fldrR6evTPtL9r6uZ | number |
| Zoom Link | fldhcoH4Mche6XT7n | url |
| JP Students | fldmQXQyVK0BR75RH | link→Students |
| IND Students | fldgu64z2VmwhyF6D | link→Students |

### Teachers テーブル (`tblnlNFYdAm784JY3`)
| フィールド名 | Field ID | 型 |
|---|---|---|
| Name | fldaWSJb0C5XNePlH | singleLineText (PK) |
| Email | fldb8kbAAhG93qSOE | email |
| Zoom Link | fldGrzHuBTdmCoEUQ | url |
| Timeslots | fldeAmGD9rskpAU2t | link→Timeslots |

---

## フォーム → Airtable マッピング（apply.js の予備経路 `saveToAirtable`）
- Comments の `【希望コース】`・`【学年】`・`【第n希望】` 行は GAS が取り出してスプシの列に入れるので、書式を変えないこと
- Gender: 男→男性, 女→女性, 回答しない→Prefer not to say
- Grade: 半角数字→全角数字（中学1年生→中学１年生 等）
- English Level: 英検3級相当→英検備３級（または同じレベルの英語力）を保有 等
- 希望コース・プラン: Commentsフィールドに `【希望コース】〇〇` として合流
- `typecast: true` を使用（セレクト値の自動変換）

## 重要な注意事項
- **フィールド編集制限**: Airtableのフィールドレベル編集制限が設定されたフィールドは、PAT/MCP問わずAPI経由で書き込み不可（403 INVALID_PERMISSIONS）。エラーメッセージがテーブルレベルと同一のため判別困難。新フィールド追加時は必ず確認。
- **Field ID必須**: PAT経由のAPI呼び出しはフィールド名ではなくField IDを使用すること
- **テストレコード**: Airtable上に `__TEST_*__`, `__DIAG_*__`, `__FINAL_TEST__` 名のテストレコードが残っている場合は削除すること

## Chrome MCP 使用時の注意
- Chrome MCPツールを使う前に必ず `tabs_context_mcp` を最初に呼んでタブIDを取得すること
- tabIdは必ず数値（number）として渡すこと（文字列で渡すとエラーになる）

---

## UTMパラメータ ルール（厳守）

GA4で正しく分類するため、すべての流入URLは以下のルールに従う。**勝手な値を作らない。**

### 4フィールドの役割

| フィールド | 意味 | 値 |
|---|---|---|
| `utm_source` | どこから来た？ | `facebook` / `google` / `line` / `newsletter` / `youtube` / `instagram` / `email` |
| `utm_medium` | どの手段？ | `paid` / `email` / `organic` / `referral` |
| `utm_campaign` | **どのプログラムを売っている？**（時期を含めない） | `td_en` / `td_gap` / `td_combo` |
| `utm_content` | バリエーション（任意）：配信時期・クリエイティブ・位置 | 例: `2026_06` / `video_overseas` / `btn_top` |

### 核心ルール

- **`utm_campaign` はプログラム固定。** 時期・月号は `utm_content` に逃がす。
  - ❌ `utm_campaign=2026june_standard`
  - ✅ `utm_campaign=td_en&utm_content=2026_06`
- すべて**小文字・半角英数・アンダースコアのみ**。スペース・全角文字・大文字禁止（GA4は大小区別する）。
- 時期表記は **`YYYY_MM` 形式**（ソート可能・国際標準）。`2026june` 不可。
- 値は20字以内目安、簡潔に。

### 標準パターン早見表

| シーン | URL末尾 |
|---|---|
| Meta広告（静止画） | `?utm_source=facebook&utm_medium=paid&utm_campaign=td_en&utm_content=image_hero` |
| Meta広告（動画） | `?utm_source=facebook&utm_medium=paid&utm_campaign=td_en&utm_content=video_overseas` |
| Google広告 | `?utm_source=google&utm_medium=paid&utm_campaign=td_en` |
| LINE広告 | `?utm_source=line&utm_medium=paid&utm_campaign=td_en` |
| メルマガ（Std誘導） | `?utm_source=newsletter&utm_medium=email&utm_campaign=td_en&utm_content=2026_06` |
| メルマガ（GAP誘導） | `?utm_source=newsletter&utm_medium=email&utm_campaign=td_gap&utm_content=2026_06` |
| Insta自然投稿 | `?utm_source=instagram&utm_medium=organic&utm_campaign=td_en` |
| YouTube概要欄 | `?utm_source=youtube&utm_medium=referral&utm_campaign=td_en` |

### 旧値からの移行
- `utm_lp=free_trial` は廃止（有償化に伴う）。今後 `utm_lp` フィールド自体を使わない。
- 配信月を含む `utm_campaign` （例: `2026june_standard`）は禁止。次回配信から `utm_content=YYYY_MM` 形式に統一。
