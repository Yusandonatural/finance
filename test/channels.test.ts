import { describe, expect, it } from 'vitest';
import { channelGroup, parseChannelRows, salesMix, type ChannelYear } from '../src/report/channels';
import type { Report } from '../src/report/types';

const report = (months: number[], sales: [number, number][]) =>
  ({
    meta: { fy: 2026, fyStartMonth: 3 },
    monthly: { months: months.map((m) => ({ month: m, label: `${m}月` })), series: [{ key: 'sales', name: '売上高', values: sales.map(([a, b]) => [a, b, 0]) }] },
  }) as unknown as Report;

const year = (fy: number, rows: ChannelYear['rows'], complete = true, until = `${fy + 1}-02-28`): ChannelYear => ({ fy, start: `${fy}-03-01`, until, complete, rows, fetched_at: '' });

describe('売上の内訳', () => {
  it('販売チャネルを区分に分ける', () => {
    expect(channelGroup('Online Store')).toBe('online');
    expect(channelGroup('Shop')).toBe('online');
    expect(channelGroup('Facebook & Instagram')).toBe('online');
    expect(channelGroup('Draft Orders')).toBe('draft');
    expect(channelGroup('Shopify Mobile for iPhone')).toBe('store');
    expect(channelGroup('Point of Sale')).toBe('store');
    expect(channelGroup('Shopify Claude Connector App')).toBe('draft');
    expect(channelGroup('Some Other App')).toBe('other');
  });

  it('ShopifyQL の応答を読む（行が配列でもオブジェクトでも）', () => {
    const cols = [{ name: 'month' }, { name: 'sales_channel' }, { name: 'net_sales' }, { name: 'shipping_charges' }];
    expect(parseChannelRows({ columns: cols, rows: [['2026-03-01', 'Online Store', '1000.4', '200']] })).toEqual([{ month: '2026-03', channel: 'Online Store', net: 1000, shipping: 200 }]);
    expect(parseChannelRows({ columns: cols, rows: [{ month: '2026-04-01', sales_channel: 'Draft Orders', net_sales: '500', shipping_charges: '0' }] })).toEqual([{ month: '2026-04', channel: 'Draft Orders', net: 500, shipping: 0 }]);
    expect(parseChannelRows(null)).toEqual([]);
  });

  it('freee の売上高から Shopify を引いた残りを出す（1〜2月は翌年の暦月）', () => {
    const r = report([3, 1], [[1000, 800], [500, 400]]);
    const cur = year(2026, [
      { month: '2026-03', channel: 'Online Store', net: 300, shipping: 20 },
      { month: '2026-03', channel: 'Draft Orders', net: 400, shipping: 0 },
      { month: '2027-01', channel: 'Online Store', net: 100, shipping: 0 },
      { month: '2026-01', channel: 'Online Store', net: 9999, shipping: 0 },
    ]);
    const prev = year(2025, [{ month: '2025-03', channel: 'Online Store', net: 200, shipping: 0 }]);
    const m = salesMix(r, cur, prev)!;
    expect(m.shopify).toEqual([720, 100]);
    expect(m.rest).toEqual([280, 400]);
    expect(m.total).toEqual({ freee: 1500, shopify: 820, rest: 680 });
    expect(m.groups.find((g) => g.key === 'online')!.total).toBe(420);
    expect(m.groups.find((g) => g.key === 'online')!.lyTotal).toBe(200);
    expect(m.ly).toEqual({ freee: 1200, shopify: 200, rest: 1000 });
    expect(m.groups.map((g) => g.key)).toEqual(['online', 'draft']);
  });

  it('Shopify を取り込んでいなければ出さない。最後の月の途中までなら印を付ける', () => {
    const r = report([3, 4], [[1000, 0], [1000, 0]]);
    expect(salesMix(r, undefined, undefined)).toBeNull();
    const m = salesMix(r, year(2026, [{ month: '2026-03', channel: 'Online Store', net: 1, shipping: 0 }], false, '2026-04-15'), undefined)!;
    expect(m.partial).toBe(true);
    expect(m.ly.shopify).toBeNull();
  });
});
