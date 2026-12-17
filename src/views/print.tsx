import type { FC } from 'hono/jsx';
import type { Attachment, Initiative, Loan } from '../db';
import { monthLabel } from '../lib/fiscal';
import { yen } from '../lib/format';
import { adjusted, findTotal } from '../report/lines';
import type { Report } from '../report/types';
import { BridgeTable, BsTable, FiveYearTable, FlowTable, InventoryTable, MonthlyTable, PastFyList, SensitivityTable, Yen } from './components';
import { FiveYearCharts } from './closings';
import { PRODUCT_NOTE, ProductTrendTable } from './products';
import type { ProductTrend } from '../report/products';
import { parseNote, type NoteBlock } from '../report/note';
import { SummaryDoc } from './summary';
import { fiveYearCompare } from '../report/closings';
import { raw } from 'hono/html';
import { groupedBars, stackedBars, waterfall } from './charts';
import { MIX_NOTE, MixLegend, SalesMixTable } from './channels';
import type { SalesMix } from '../report/channels';
import { fyLabel } from '../lib/fiscal';
import { pct, signedYen } from '../lib/format';
import type { TargetRow } from '../report/targets';

export interface PackageData {
  report: Report;
  initiatives: Initiative[];
  attachments: Attachment[];
  loans: Loan[];
  /** 今期の目標と考え方。目標も考え方も未設定なら null（提出用ページに載せない） */
  targets?: { rows: TargetRow[]; note: string | null } | null;
  /** 登録された過去の決算書（別添の資料として名前を載せる） */
  closingDocs?: Attachment[];
  /** 過去の推移で比べる期数（3・5・10） */
  compareYears?: number;
  /** 売れ筋商品の推移（Shopify、上位10商品）。取り込んでいなければ null */
  products?: ProductTrend | null;
  /** 売上の内訳（freee の売上高を Shopify の販売チャネルで分けたもの）。取り込んでいなければ null */
  mix?: SalesMix | null;
}

const TARGET_STATUS = {
  higher: { ok: '目安以上', warn: 'やや下回る', bad: '下回る' },
  lower: { ok: '目安以内', warn: 'やや超過', bad: '超過' },
} as const;
const PROFIT_KEYS = new Set(['gross', 'op', 'ord']);

const STATUS = { planned: '予定', active: '実施中', done: '完了' } as const;

/** 「目標の考え方」を文書として組む（独立したページ用） */
const NoteDoc: FC<{ blocks: NoteBlock[] }> = ({ blocks }) => (
  <div class="note-doc">
    {blocks.map((b) => {
      switch (b.type) {
        case 'title':
          return <p class="nd-title">{b.text}</p>;
        case 'byline':
          return <p class="nd-byline">{b.text}</p>;
        case 'h':
          return (
            <h3 class="nd-h">
              <span class="nd-no">{b.no}</span>
              {b.text}
            </h3>
          );
        case 'p':
          return <p class="nd-p">{b.text}</p>;
        case 'ul':
          return (
            <ul class="nd-ul">
              {b.items.map((it) => (
                <li>
                  {it.label && <strong>{it.label}：</strong>}
                  {it.text}
                </li>
              ))}
            </ul>
          );
        case 'ol':
          return (
            <ol class="nd-ol">
              {b.items.map((it) => (
                <li>
                  <span class="nd-oln">{it.no}</span>
                  <div>
                    {it.label && <strong class="nd-ol-label">{it.label}</strong>}
                    {it.text}
                  </div>
                </li>
              ))}
            </ol>
          );
        case 'table':
          return (
            <table class="nd-table">
              <thead>
                <tr>
                  {b.head.map((h) => (
                    <th>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r) => (
                  <tr>
                    {r.map((c, i) => (
                      <td class={i === 1 && /\d/.test(c) ? 'num' : ''}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          );
      }
    })}
  </div>
);

const Page: FC<{ title: string; no: number; cls?: string; children?: unknown }> = ({ title, no, cls, children }) => (
  <section class={`sheet ${cls ?? ''}`}>
    <h2>
      <span class="no">{no}.</span> {title}
    </h2>
    {children as never}
  </section>
);

export const PrintView: FC<{ data: PackageData; version: number | null; createdAt: string | null }> = ({ data, version, createdAt }) => {
  const r = data.report;
  const m = r.meta;
  const title = `月次試算表 ${monthLabel(m.fy, m.fyStartMonth, m.month)}末`;
  const errors = r.checks.filter((c) => !c.ok && c.severity === 'error');
  const netAssets = findTotal(r.bs, '純資産');
  const officer = r.bs.find((l) => !l.isTotal && l.name.includes('役員借入金'));
  const na = netAssets ? adjusted(netAssets)[0] : null;
  const ol = officer ? adjusted(officer)[0] : null;
  const naPrev = netAssets?.fyEnd?.[0] ?? null;
  const olPrev = officer?.fyEnd?.[0] ?? null;
  const commonAtt = data.attachments.filter((a) => a.initiative_id === null);
  const dateStr = new Date(createdAt ?? r.meta.generatedAt).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' });
  const tg = data.targets ?? null;
  const five = fiveYearCompare(r.pastFy, data.compareYears ?? 5);
  const closingDocs = data.closingDocs ?? [];
  // 節の並び。目標の考え方（事業の展望）とサマリーを先頭に置き、そのあと決算書類と資料を続ける
  const sections: [string, string][] = (
    [
      tg?.note ? ['note', '目標の考え方'] : null,
      ['summary', 'サマリー'],
      ['pl', '損益計算書（累計・3期比較）'],
      ['cr', '製造原価報告書（累計・3期比較）'],
      ['bs', '貸借対照表'],
      ['monthly', '月次推移'],
      data.mix ? ['mix', '売上の内訳（販売チャネル別）'] : null,
      ['inventory', '月末棚卸の見積と補正'],
      ['loans', '借入金明細'],
      tg ? ['targets', '今期の目標'] : null,
      ['initiatives', '当期の施策と添付資料'],
      ['closings', '過去の決算'],
      data.products ? ['products', '売れ筋商品の推移'] : null,
    ] as ([string, string] | null)[]
  ).filter((x): x is [string, string] => x !== null);
  const toc = sections.map((x) => x[1]);
  const ref = (key: string): [number, string] | null => {
    const i = sections.findIndex((x) => x[0] === key);
    return i < 0 ? null : [i + 1, sections[i][1]];
  };
  const no = (key: string) => ref(key)?.[0] ?? 0;
  const asOf = `〜${m.month}月`;
  const ser = (key: string) => r.monthly.series.find((x) => x.key === key);
  const col = (key: string, c: number) => (ser(key)?.values ?? []).map((v) => (v ? v[c] : null));
  const cats = r.monthly.months.map((x) => x.label);
  const steps = [
    { label: 'freee 上の\n純損益', value: r.bridge.rawNetIncome, kind: 'total' as const },
    ...r.bridge.items.map((i) => ({ label: i.label.replace(/^月末/, '').replace(/棚卸 見積$/, '\n棚卸').replace('（荒茶など）', '').replace(/^減価償却費 月割.*/, '減価償却\n月割'), value: i.amount, kind: 'delta' as const })),
    { label: '補正後の\n純損益', value: r.bridge.adjustedNetIncome, kind: 'total' as const },
  ];
  return (
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex,nofollow" />
        <title>{`${m.companyName} ${title}`}</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500;700&family=Noto+Serif+JP:wght@500;700&display=swap" rel="stylesheet" />
        <style>{raw(`@page { @top-right { content: "${m.companyName.replace(/["\\<>]/g, '')}　${title}"; } }`)}</style>
        <link rel="stylesheet" href="/print.css" />
      </head>
      <body>
        <div class="toolbar noprint">
          <button onclick="window.print()">印刷 / PDF に保存</button>
          <span>{version ? `確定版 第${version}版` : '下書き（未確定）'}</span>
          {errors.length > 0 && <span class="err">検算エラーがあります</span>}
        </div>
        {!version && <div class="watermark">下書き</div>}

        <section class="sheet cover">
          <div class="cover-top">
            <span class="cover-mark">悠</span>
            <span class="cover-kind">金融機関ご提出用資料</span>
          </div>
          <div class="cover-title">
            <p class="cover-period">{fyLabel(m.fy, m.fyStartMonth)}</p>
            <h1>
              月次試算表
              <span>{monthLabel(m.fy, m.fyStartMonth, m.month)}末</span>
            </h1>
            <p class="cover-sub">{m.periodLabel}・前期／前々期同期比較</p>
          </div>
          <div class="cover-grid">
            <div>
              <h3>作成基準</h3>
              <ol class="notes">
                {r.notes.map((n) => (
                  <li>{n}</li>
                ))}
              </ol>
            </div>
            <div>
              <h3>目次</h3>
              <ol class="toc">
                {toc.map((t) => (
                  <li>{t}</li>
                ))}
              </ol>
              <table class="meta">
                <tbody>
                  <tr>
                    <th>版</th>
                    <td>{version ? `第${version}版` : '下書き'}</td>
                  </tr>
                  <tr>
                    <th>出典</th>
                    <td>freee 会計（{m.fetchedAt ? new Date(m.fetchedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '—'} 取得）</td>
                  </tr>
                  <tr>
                    <th>月末棚卸</th>
                    <td>{m.method === 'manual' ? '実地簡易棚卸（未入力区分は据置）' : '期首棚卸高を据置（据置法）'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <div class="cover-foot">
            <p class="company">{m.companyName}</p>
            <p class="date">{dateStr}</p>
          </div>
        </section>

        {tg?.note && (
          <Page title="目標の考え方" no={no('note')} cls="note-page">
            <NoteDoc blocks={parseNote(tg.note)} />
          </Page>
        )}
        <Page title="サマリー" no={no('summary')} cls="summary-page">
          <p class="sub">この資料の要点です。数字は {monthLabel(m.fy, m.fyStartMonth, m.fyStartMonth)}〜{m.month}月累計（棚卸補正後）。各項目の詳細は右の番号のページにあります。</p>
          <SummaryDoc r={r} targets={tg} initiatives={data.initiatives} products={data.products ?? null} compareYears={data.compareYears ?? 5} refOf={ref} />
        </Page>

        <Page title="損益計算書（累計・3期比較）" no={no('pl')}>
          <p class="sub">単位：円　棚卸補正後（作成基準 参照）</p>
          <FlowTable lines={r.pl} labels={r.labels} compact />
        </Page>
        <Page title="製造原価報告書（累計・3期比較）" no={no('cr')}>
          <p class="sub">単位：円　棚卸補正後</p>
          <FlowTable lines={r.cr} labels={r.labels} compact />
        </Page>
        <Page title="貸借対照表" no={no('bs')}>
          <p class="sub">単位：円　当月末は棚卸補正後、前期末・前々期末は決算確定値</p>
          <BsTable lines={r.bs} labels={r.labels} compact />
        </Page>
        <Page title="月次推移" no={no('monthly')} cls="landscape">
          <p class="sub">単位：円　棚卸補正は期首月の期首棚卸振替の戻しとして反映</p>
          <div class="chart-row">
            <figure>
              <figcaption>
                月次売上高 <span class="legend"><i class="sw cur"></i>当期 <i class="sw prev"></i>前期</span>
              </figcaption>
              {raw(groupedBars({ categories: cats, series: [{ name: '当期', cls: 'cur', values: col('sales', 0) }, { name: '前期', cls: 'prev', values: col('sales', 1) }], height: 230, ariaLabel: '月次売上高' }))}
            </figure>
            <figure>
              <figcaption>
                月次経常利益 <span class="legend"><i class="sw cur"></i>当期 <i class="sw prev"></i>前期</span>
              </figcaption>
              {raw(groupedBars({ categories: cats, series: [{ name: '当期', cls: 'cur', values: col('ord', 0) }, { name: '前期', cls: 'prev', values: col('ord', 1) }], height: 230, ariaLabel: '月次経常利益' }))}
            </figure>
          </div>
          <MonthlyTable r={r} />
        </Page>
        {data.mix && (
          <Page title="売上の内訳（販売チャネル別）" no={no('mix')} cls="landscape">
            <p class="sub">
              単位：円　{monthLabel(m.fy, m.fyStartMonth, m.fyStartMonth)}〜{m.month}月。Shopify は {Number(data.mix.shopifyUntil.slice(5, 7))}/{Number(data.mix.shopifyUntil.slice(8, 10))} まで取込
            </p>
            <figure class="mix-figure">
              <figcaption>
                月別の売上の内訳 <MixLegend m={data.mix} />
              </figcaption>
              {raw(stackedBars(data.mix.months.map((x) => x.label), [...data.mix.groups.map((g) => ({ name: g.label, cls: `mix-${g.key}`, values: g.values })), { name: 'Shopify 以外', cls: 'mix-rest', values: data.mix.rest.map((v) => v ?? 0) }], '月別の売上の内訳', 210))}
            </figure>
            <SalesMixTable m={data.mix} />
            <p class="sub">{MIX_NOTE}</p>
          </Page>
        )}
        <Page title="月末棚卸の見積と補正" no={no('inventory')}>
          <h3>月末棚卸</h3>
          <InventoryTable r={r} />
          <h3>当期純損益への影響（freee 値からの増減）</h3>
          <div class="chart-row">
            <figure>{raw(waterfall(steps, '当期純損益の補正内訳'))}</figure>
            <div>
              <BridgeTable r={r} />
            </div>
          </div>
          <h3>見積方法による違い（参考）</h3>
          <SensitivityTable r={r} />
        </Page>
        <Page title="借入金明細" no={no('loans')}>
          <h3>勘定科目別残高</h3>
          <table class="fin">
            <thead>
              <tr>
                <th class="name">勘定科目</th>
                <th>{r.labels.bsCur}</th>
                <th>{r.labels.prevFyEnd}</th>
                <th>増減</th>
              </tr>
            </thead>
            <tbody>
              {r.borrowings.map((b) => (
                <tr>
                  <td class="name">{b.name}</td>
                  <Yen v={b.cur} />
                  <Yen v={b.prevFyEnd} />
                  <Yen v={b.prevFyEnd === null ? null : b.cur - b.prevFyEnd} signed />
                </tr>
              ))}
            </tbody>
          </table>
          {data.loans.length > 0 && (
            <>
              <h3>借入先別</h3>
              <table class="fin">
                <thead>
                  <tr>
                    <th class="name">借入先</th>
                    <th class="name">科目</th>
                    <th>当初元本</th>
                    <th>年利</th>
                    <th class="name">借入日</th>
                    <th class="name">最終返済</th>
                    <th>月返済額</th>
                    <th>残高</th>
                    <th class="name">備考</th>
                  </tr>
                </thead>
                <tbody>
                  {data.loans.map((l) => (
                    <tr>
                      <td class="name">{l.lender}</td>
                      <td class="name">{l.account_name ?? ''}</td>
                      <Yen v={l.principal} />
                      <td class="num">{l.rate === null ? '—' : `${l.rate}%`}</td>
                      <td class="name">{l.started_on ?? ''}</td>
                      <td class="name">{l.ends_on ?? ''}</td>
                      <Yen v={l.monthly_payment} />
                      <Yen v={l.balance_override} />
                      <td class="name">{l.note ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {na !== null && ol !== null && (
            <>
              <h3>役員借入金を含めた実質純資産（参考）</h3>
              <table class="fin">
                <thead>
                  <tr>
                    <th class="name"></th>
                    <th>{r.labels.bsCur}</th>
                    <th>{r.labels.prevFyEnd}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td class="name">純資産</td>
                    <Yen v={na} />
                    <Yen v={naPrev} />
                  </tr>
                  <tr>
                    <td class="name">役員借入金</td>
                    <Yen v={ol} />
                    <Yen v={olPrev} />
                  </tr>
                  <tr class="total">
                    <td class="name">実質純資産</td>
                    <Yen v={na + ol} />
                    <Yen v={naPrev === null || olPrev === null ? null : naPrev + olPrev} />
                  </tr>
                </tbody>
              </table>
            </>
          )}
        </Page>
        {tg && (
          <Page title="今期の目標" no={no('targets')}>
            <p class="sub">
              単位：円　前期実績は決算確定値。{asOf}の実績・目安は棚卸補正後。目安＝今期目標 × 前期の同じ時期までに通期の何割だったか（季節の偏りを考慮）
            </p>
            <table class="fin">
              <thead>
                <tr>
                  <th class="name">科目</th>
                  <th>前期実績</th>
                  <th>今期目標</th>
                  <th>前期比（利益は差額）</th>
                  <th>{asOf} 実績</th>
                  <th>{asOf} 目安</th>
                  <th>進捗（実績÷目標）</th>
                  <th class="name">状況</th>
                </tr>
              </thead>
              <tbody>
                {tg.rows.map((r) => (
                  <tr class={r.kind === 'derived' ? 'total lv1' : 'lv2'}>
                    <td class="name">{r.name}</td>
                    <Yen v={r.prior} />
                    <Yen v={r.target} />
                    <td class="num">{r.target === null || r.prior === null ? '—' : PROFIT_KEYS.has(r.key) ? signedYen(r.target - r.prior) : pct(r.target, r.prior)}</td>
                    <Yen v={r.ytd} />
                    <Yen v={r.expected} />
                    <td class="num">{r.target && r.ytd !== null && r.target > 0 ? `${((r.ytd / r.target) * 100).toFixed(1)}%` : '—'}</td>
                    <td class="name">{r.status ? TARGET_STATUS[r.better][r.status] : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {tg.note && <p class="sub">目標の考え方は「{no('note')}. 目標の考え方」に載せています。</p>}
          </Page>
        )}

        <Page title="当期の施策と添付資料" no={no('initiatives')}>
          {data.initiatives.length === 0 && <p class="sub">登録なし</p>}
          {data.initiatives.map((i, idx) => (
            <div class="initiative">
              <h3>
                {idx + 1}. {i.title}（{STATUS[i.status]}
                {i.started_on ? `・${i.started_on} 開始` : ''}）
              </h3>
              <table class="kv">
                <tbody>
                  {i.category && (
                    <tr>
                      <th>区分</th>
                      <td>{i.category}</td>
                    </tr>
                  )}
                  {i.purpose && (
                    <tr>
                      <th>目的</th>
                      <td>{i.purpose}</td>
                    </tr>
                  )}
                  {i.related_accounts && (
                    <tr>
                      <th>関連科目</th>
                      <td>{i.related_accounts}</td>
                    </tr>
                  )}
                  {i.expected_effect && (
                    <tr>
                      <th>期待効果</th>
                      <td>{i.expected_effect}</td>
                    </tr>
                  )}
                  {i.progress && (
                    <tr>
                      <th>進捗</th>
                      <td>{i.progress}</td>
                    </tr>
                  )}
                  {data.attachments.some((a) => a.initiative_id === i.id) && (
                    <tr>
                      <th>添付</th>
                      <td>
                        {data.attachments
                          .filter((a) => a.initiative_id === i.id)
                          .map((a) => a.title)
                          .join('、')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          ))}
          {commonAtt.length > 0 && (
            <>
              <h3>添付資料</h3>
              <ol>
                {commonAtt.map((a) => (
                  <li>
                    {a.title}（{a.filename}）
                  </li>
                ))}
              </ol>
            </>
          )}
          <p class="sub">添付資料は本資料とあわせて別ファイルでお渡しします。</p>
        </Page>
        <Page title="過去の決算" no={no('closings')}>
          <p class="sub">単位：円　決算確定値（freee 会計の通期試算表）</p>
          {five.years.length >= 2 && (
            <>
              <h3>過去{five.years.length}期の推移</h3>
              <FiveYearCharts closings={r.pastFy} height={170} n={data.compareYears ?? 5} />
              <div class={five.years.length > 5 ? 'five-wide' : ''}>
                <FiveYearTable f={five} />
              </div>
              <p class="sub">金額の下の小さな数字は前年比。{five.salesCagr !== null ? `売上高の年平均伸び率 ${five.salesCagr >= 0 ? '+' : '▲'}${Math.abs(five.salesCagr).toFixed(1)}%（${five.cagrFrom}〜${five.cagrTo}年度）。` : ''}</p>
            </>
          )}
          <h3>全期の決算</h3>
          <PastFyList items={r.pastFy} />
          <p class="sub">減価償却費（年）：{r.pastFy.slice(0, 5).map((p) => `${p.fy}年度 ${yen(p.depreciation)}`).join('、')}</p>
          {closingDocs.length > 0 && (
            <>
              <h3>決算書（別添）</h3>
              <ol class="docs-list">
                {closingDocs.map((a) => (
                  <li>
                    {a.title}（{a.filename}）
                  </li>
                ))}
              </ol>
            </>
          )}
        </Page>
        {data.products && (
          <Page title="売れ筋商品の推移" no={no('products')}>
            <p class="sub">
              単位：円　Shopify の商品別売上（会計年度 3月〜2月）。順位は{data.products.basisFy}年度の売上の順、数字の下の小さな値は前年比
            </p>
            <div class={data.products.cols.length > 5 ? 'five-wide' : ''}>
              <ProductTrendTable t={data.products} spark={false} />
            </div>
            <p class="sub">{PRODUCT_NOTE}</p>
          </Page>
        )}
      </body>
    </html>
  );
};
