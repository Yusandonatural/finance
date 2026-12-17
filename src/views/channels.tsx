import type { FC } from "hono/jsx";
import { raw } from "hono/html";
import { pct, yen } from "../lib/format";
import type { SalesMix } from "../report/channels";
import { stackedBars } from "./charts";
import { Yen } from "./components";

const share = (v: number, total: number) =>
  total ? `${((v / total) * 100).toFixed(1)}%` : "—";
const md = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return `${m}/${d}`;
};

export const MIX_NOTE =
  "freee の売上高を、Shopify の販売チャネル別の売上（純売上＋配送料・税抜）で分け、残りを「Shopify 以外」としています。Shopify 以外には、カフェ・ツアー・Shopify を通さない卸などが入ります。freee は計上日、Shopify は注文日で月を決めるため、月ごとの差は前後することがあります。";

/** 売上の内訳の表（画面と提出用で共用） */
export const SalesMixTable: FC<{ m: SalesMix }> = ({ m }) => {
  const total = m.total.freee;
  const Row: FC<{
    name: string;
    values: (number | null)[];
    sum: number;
    ly: number | null;
    cls?: string;
    title?: string;
  }> = ({ name, values, sum, ly, cls, title }) => (
    <tr class={cls ?? "lv2"}>
      <td class="name" title={title}>
        {name}
      </td>
      {values.map((v) => (
        <Yen v={v} />
      ))}
      <Yen v={sum} />
      <td class="num">{share(sum, total)}</td>
      <Yen v={ly} />
      <td class="num">{ly ? pct(sum, ly) : "—"}</td>
    </tr>
  );
  return (
    <table class="fin monthly mix">
      <thead>
        <tr>
          <th class="name">区分</th>
          {m.months.map((x) => (
            <th>{x.label}</th>
          ))}
          <th>累計</th>
          <th>構成比</th>
          <th>前期同期</th>
          <th>前期比</th>
        </tr>
      </thead>
      <tbody>
        <Row
          name="売上高（freee）"
          values={m.freee}
          sum={m.total.freee}
          ly={m.ly.freee}
          cls="lv1 total"
        />
        {m.groups.map((g) => (
          <Row
            name={`Shopify：${g.label}`}
            values={g.values}
            sum={g.total}
            ly={g.lyTotal}
            title={`${g.note}${g.channels.length ? `（${g.channels.join("、")}）` : ""}`}
          />
        ))}
        <Row
          name="Shopify 計"
          values={m.shopify}
          sum={m.total.shopify}
          ly={m.ly.shopify}
          cls="lv2 sub-total"
        />
        <Row
          name="Shopify 以外（freee − Shopify）"
          values={m.rest}
          sum={m.total.rest}
          ly={m.ly.rest}
          cls="lv2 sub-total"
        />
      </tbody>
    </table>
  );
};

export const SalesMixPage: FC<{
  mix: SalesMix | null;
  connected: boolean;
  fetchedAt: string | null;
  monthTitle: string;
  hasReport: boolean;
}> = ({ mix, connected, fetchedAt, monthTitle, hasReport }) => {
  const fetched = fetchedAt
    ? new Date(fetchedAt).toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;
  return (
    <>
      <header class="pagehead">
        <div>
          <p class="eyebrow">freee の売上高 × Shopify の販売チャネル</p>
          <h1>売上の内訳</h1>
          {mix && (
            <div class="chips">
              <span class="chip">{monthTitle}までの累計</span>
              <span class="chip">Shopify 取込 {md(mix.shopifyUntil)}まで</span>
            </div>
          )}
        </div>
        <div class="head-actions">
          <form method="post" action="/mix/sync" class="inline-form">
            <button class="btn" type="submit" disabled={!connected}>
              Shopify から取り込む
            </button>
          </form>
        </div>
      </header>
      <p class="lead">
        会計の売上高（freee）のうち、どれだけが Shopify
        経由の売上で、どの販売チャネルから来ているかを月ごとに分けます。残りが
        Shopify 以外の売上です。
      </p>

      {!hasReport && (
        <p class="flash error">
          試算表がまだありません。先に「freee 取込」から月を取り込んでください。
        </p>
      )}
      {hasReport && !mix && (
        <section class="card">
          <div class="card-head">
            <div>
              <h2>Shopify の販売チャネル別売上を取り込む</h2>
              <p class="card-sub">
                {fetched ? `最終取込 ${fetched}` : "まだ取り込んでいません"}
                。今期・前期・前々期の3年度を取り込みます（今期は毎回取り直します）。
              </p>
            </div>
            <span class="status warn">未取込</span>
          </div>
          <form method="post" action="/mix/sync" class="upload">
            <button class="btn primary" disabled={!connected}>
              Shopify から取り込む
            </button>
          </form>
        </section>
      )}

      {mix && (
        <>
          {mix.partial && (
            <p class="flash error">
              Shopify は {md(mix.shopifyUntil)}{" "}
              までしか取り込んでいません。「Shopify
              から取り込む」で取り直すと、最後の月まで揃います。
            </p>
          )}
          <section class="kpis" aria-label="売上の内訳の要約">
            <div class="kpi">
              <div class="kpi-head">
                <span class="kpi-label">売上高（freee）</span>
                {m(mix).lyFreee}
              </div>
              <div class="kpi-val">
                {yen(mix.total.freee)}
                <span class="unit">円</span>
              </div>
              <div class="kpi-foot">
                <span class="kpi-sub">会計の売上高・累計</span>
              </div>
            </div>
            <div class="kpi">
              <div class="kpi-head">
                <span class="kpi-label">うち Shopify</span>
                <span class="delta flat">
                  {share(mix.total.shopify, mix.total.freee)}
                </span>
              </div>
              <div class="kpi-val">
                {yen(mix.total.shopify)}
                <span class="unit">円</span>
              </div>
              <div class="kpi-foot">
                <span class="kpi-sub">
                  {mix.ly.shopify
                    ? `前期同期 ${mix.ly.shopify.toLocaleString("ja-JP")}（${pct(mix.total.shopify, mix.ly.shopify)}）`
                    : "純売上＋配送料"}
                </span>
              </div>
            </div>
            <div class="kpi">
              <div class="kpi-head">
                <span class="kpi-label">Shopify 以外</span>
                <span class="delta flat">
                  {share(mix.total.rest, mix.total.freee)}
                </span>
              </div>
              <div class="kpi-val">
                {yen(mix.total.rest)}
                <span class="unit">円</span>
              </div>
              <div class="kpi-foot">
                <span class="kpi-sub">
                  {mix.ly.rest !== null
                    ? `前期同期 ${mix.ly.rest.toLocaleString("ja-JP")}`
                    : "カフェ・ツアー・直接の卸など"}
                </span>
              </div>
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2>月別の内訳</h2>
                <p class="card-sub">
                  棒の合計が freee の売上高。色は Shopify
                  の販売チャネルと、Shopify 以外。
                </p>
              </div>
            </div>
            <MixLegend m={mix} />
            <div class="mix-chart">
              {raw(
                stackedBars(
                  mix.months.map((x) => x.label),
                  [
                    ...mix.groups.map((g) => ({
                      name: g.label,
                      cls: `mix-${g.key}`,
                      values: g.values,
                    })),
                    {
                      name: "Shopify 以外",
                      cls: "mix-rest",
                      values: mix.rest.map((v) => v ?? 0),
                    },
                  ],
                  "月別の売上の内訳",
                ),
              )}
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2>内訳の表</h2>
                <p class="card-sub">
                  販売チャネルの名前にカーソルを合わせると、含まれる Shopify
                  のチャネル名が出ます。
                </p>
              </div>
            </div>
            <div class="scroll">
              <SalesMixTable m={mix} />
            </div>
            <p class="note">{MIX_NOTE}</p>
            <ul class="mix-channels">
              {mix.groups
                .filter((g) => g.channels.length)
                .map((g) => (
                  <li>
                    <strong>{g.label}</strong>：{g.channels.join("、")}
                  </li>
                ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
};

export const MixLegend: FC<{ m: SalesMix }> = ({ m: mix }) => (
  <div class="legend">
    {mix.groups.map((g) => (
      <span class="legend-item">
        <span class={`sw mix-${g.key}`}></span>
        {g.label}
      </span>
    ))}
    <span class="legend-item">
      <span class="sw mix-rest"></span>
      Shopify 以外
    </span>
  </div>
);

/** KPI の前期比バッジ */
function m(mix: SalesMix) {
  return {
    lyFreee: mix.ly.freee ? (
      <span class={`delta ${mix.total.freee >= mix.ly.freee ? "good" : "bad"}`}>
        前期比 {pct(mix.total.freee, mix.ly.freee)}
      </span>
    ) : null,
  };
}
