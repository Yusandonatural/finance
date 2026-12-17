/**
 * 売上の内訳：freee の売上高（会計の合計）を、Shopify の販売チャネル別の売上で分け、
 * 残りを「Shopify 以外」（カフェ・ツアー・Shopify を通さない卸など）として示す。
 *
 * Shopify 側は 純売上（値引き・返品を引いた税抜の売上）＋ 配送料。
 * freee は計上日、Shopify は注文日で月を決めるので、月ごとの差は前後することがある。
 */
import type { Report } from './types';

export type ChannelGroupKey = 'online' | 'draft' | 'store' | 'other';

export const CHANNEL_GROUPS: { key: ChannelGroupKey; label: string; note: string }[] = [
  { key: 'online', label: 'オンラインストア', note: '自社サイト・Shop アプリ・SNS から入った注文' },
  { key: 'draft', label: '下書き注文（卸・請求書など）', note: '管理画面や Claude から作った注文' },
  { key: 'store', label: '店頭・対面', note: 'iPhone・POS で受けた注文' },
  { key: 'other', label: 'その他のアプリ経由', note: '上のどれにも当たらない販売チャネル' },
];

export function channelGroup(name: string): ChannelGroupKey {
  const n = name.trim();
  // Claude から作った注文（Shopify Claude Connector App）も、管理画面の下書き注文と同じ扱いにする
  if (/^draft orders?$/i.test(n) || /claude/i.test(n)) return 'draft';
  if (/point of sale|\bpos\b|shopify mobile/i.test(n)) return 'store';
  if (/online store|^shop$|buy button|facebook|instagram|google|youtube|tiktok|pinterest|line/i.test(n)) return 'online';
  return 'other';
}

/** Shopify の月・販売チャネル別の売上（1行） */
export interface ChannelRow {
  /** YYYY-MM */
  month: string;
  channel: string;
  /** 純売上（税抜・値引きと返品を引いた後） */
  net: number;
  shipping: number;
}

/** 年度ごとの保存単位 */
export interface ChannelYear {
  fy: number;
  start: string;
  until: string;
  complete: boolean;
  rows: ChannelRow[];
  fetched_at: string;
}

/** ShopifyQL の応答（行が配列でもオブジェクトでも）を読む */
export function parseChannelRows(payload: unknown): ChannelRow[] {
  const p = payload as { columns?: { name: string }[]; rows?: unknown[] } | null;
  const cols = (p?.columns ?? []).map((c) => c.name);
  const get = (r: unknown, name: string): unknown => {
    if (Array.isArray(r)) {
      const i = cols.indexOf(name);
      return i >= 0 ? r[i] : undefined;
    }
    return r && typeof r === 'object' ? (r as Record<string, unknown>)[name] : undefined;
  };
  const out: ChannelRow[] = [];
  for (const r of p?.rows ?? []) {
    const m = String(get(r, 'month') ?? '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(m)) continue;
    const channel = String(get(r, 'sales_channel') ?? '').trim() || '（不明）';
    const net = Math.round(Number(get(r, 'net_sales')) || 0);
    const shipping = Math.round(Number(get(r, 'shipping_charges')) || 0);
    const same = out.find((x) => x.month === m && x.channel === channel);
    if (same) {
      same.net += net;
      same.shipping += shipping;
    } else out.push({ month: m, channel, net, shipping });
  }
  return out;
}

export interface SalesMixGroup {
  key: ChannelGroupKey;
  label: string;
  note: string;
  channels: string[];
  values: number[];
  total: number;
  lyTotal: number | null;
}

export interface SalesMix {
  fy: number;
  months: { month: number; label: string }[];
  freee: (number | null)[];
  groups: SalesMixGroup[];
  shopify: number[];
  rest: (number | null)[];
  total: { freee: number; shopify: number; rest: number };
  ly: { freee: number | null; shopify: number | null; rest: number | null };
  /** Shopify を取り込んだ日（今期の途中まで） */
  shopifyUntil: string;
  /** 表示している最後の月の途中までしか Shopify を取り込んでいない */
  partial: boolean;
}

const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;

/**
 * 試算表（月次の売上高）と Shopify の販売チャネル別売上を合わせる。
 * cur は今期、prev は前期の Shopify（前期同期の比較用。なければ比較を出さない）。
 */
export function salesMix(report: Report, cur: ChannelYear | undefined, prev: ChannelYear | undefined): SalesMix | null {
  if (!cur || !cur.rows.length) return null;
  const sales = report.monthly.series.find((s) => s.key === 'sales');
  if (!sales) return null;
  const fy = report.meta.fy;
  const sm = report.meta.fyStartMonth;
  const months = report.monthly.months;
  const calYear = (m: number, base: number) => (m >= sm ? base : base + 1);
  const keys = months.map((m) => ym(calYear(m.month, fy), m.month));
  const lyKeys = months.map((m) => ym(calYear(m.month, fy - 1), m.month));

  const sumBy = (rows: ChannelRow[], key: string, g?: ChannelGroupKey) =>
    rows.filter((r) => r.month === key && (!g || channelGroup(r.channel) === g)).reduce((s, r) => s + r.net + r.shipping, 0);

  const used = new Set(cur.rows.filter((r) => keys.includes(r.month)).map((r) => r.channel));
  const groups: SalesMixGroup[] = CHANNEL_GROUPS.map((g) => {
    const values = keys.map((k) => sumBy(cur.rows, k, g.key));
    return {
      ...g,
      channels: [...used].filter((c) => channelGroup(c) === g.key).sort(),
      values,
      total: values.reduce((a, b) => a + b, 0),
      lyTotal: prev ? lyKeys.reduce((s, k) => s + sumBy(prev.rows, k, g.key), 0) : null,
    };
  }).filter((g) => g.total !== 0 || (g.lyTotal ?? 0) !== 0 || g.key === 'online' || g.key === 'draft');

  const freee = (sales.values ?? []).map((v) => (v ? v[0] : null));
  const freeeLy = (sales.values ?? []).map((v) => (v ? v[1] : null));
  const shopify = keys.map((k) => sumBy(cur.rows, k));
  const rest = freee.map((v, i) => (v === null ? null : v - shopify[i]));
  const sum = (a: (number | null)[]) => a.reduce<number>((s, v) => s + (v ?? 0), 0);
  const lyShopify = prev ? lyKeys.reduce((s, k) => s + sumBy(prev.rows, k), 0) : null;
  const lyFreee = freeeLy.some((v) => v !== null) ? sum(freeeLy) : null;
  const lastKey = keys[keys.length - 1] ?? '';
  const lastDay = lastKey ? new Date(Date.UTC(Number(lastKey.slice(0, 4)), Number(lastKey.slice(5, 7)), 0)).toISOString().slice(0, 10) : '';
  return {
    fy,
    months,
    freee,
    groups,
    shopify,
    rest,
    total: { freee: sum(freee), shopify: sum(shopify), rest: sum(rest) },
    ly: { freee: lyFreee, shopify: lyShopify, rest: lyFreee !== null && lyShopify !== null ? lyFreee - lyShopify : null },
    shopifyUntil: cur.until,
    partial: !cur.complete && cur.until < lastDay,
  };
}
