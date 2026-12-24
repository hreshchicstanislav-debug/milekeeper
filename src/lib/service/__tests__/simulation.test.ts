import { it, expect } from 'vitest';
import { DAY, calculateDailyMileageRateToBe as pace } from '../dailyMileageRateToBe';
import type { OdometerEntry } from '../../db/types';

it('walk-forward mileage estimates for 365 daily checkpoints', () => {
  const modes: Record<string, (d: number) => number> = {
    stable: () => 60,
    irregular: (d) => ((d + 369) * 47) % 123,
    seasonal: (d) => Math.round(60 + 43 * Math.sin((2 * Math.PI * d) / 365)),
    change: (d) => (d < 180 ? 25 : 100),
    rare: () => 60,
    parked: (d) => (d < 120 || d > 260 ? 60 : 0),
  };
  for (const [name, drive] of Object.entries(modes)) {
    const rows: OdometerEntry[] = [];
    const errors = [0, 0, 0, 0, 0, 0];
    let n = 0,
      km = 100000;
    const date = (d: number) => new Date(Date.UTC(2025, 0, 1, 6) + d * DAY);
    for (let d = -365; d < 365; d++) {
      km += drive(d);
      if (d >= 0) {
        const last = rows.at(-1)!;
        const age = (+date(d) - Date.parse(last.occurred_at)) / DAY;
        const simple = (window: number, extra = 0) => {
          const first =
            rows.find(
              (r) => Date.parse(last.occurred_at) - Date.parse(r.occurred_at) <= window * DAY && r !== last,
            ) ?? rows.at(-2)!;
          return (
            (last.mileage_km - first.mileage_km) /
            ((Date.parse(last.occurred_at) - Date.parse(first.occurred_at)) / DAY + extra)
          );
        };
        const actual = pace(rows, date(d)).dailyRate;
        expect(actual).not.toBeNull();
        const recent = rows.slice(-50).filter((r) => +date(d) - Date.parse(r.occurred_at) <= 60 * DAY);
        const legacy = (sample: OdometerEntry[]) => {
          if (sample.length < 2) return 0;
          return (
            (last.mileage_km - sample[0].mileage_km) /
            (1 + (Date.parse(last.occurred_at) - Date.parse(sample[0].occurred_at)) / DAY)
          );
        };
        const rates = [
          legacy(recent) || legacy(rows.slice(-14)),
          simple(60),
          actual!,
          simple(90),
          simple(365),
          0.5 * simple(30) + 0.3 * simple(90) + 0.2 * simple(365),
        ];
        rates.forEach((r, i) => (errors[i] += Math.abs(last.mileage_km + r * age - km)));
        n++;
      }
      if (d % (name === 'rare' ? 45 : name === 'irregular' ? 11 : 7) === 0)
        rows.push({
          id: String(d),
          user_id: 'synthetic',
          created_at: '',
          mileage_km: km,
          occurred_at: date(d).toISOString(),
          note: null,
        });
    }
    expect(n).toBe(365);
    console.info('MAE', name, ...errors.map((e) => (e / n).toFixed(2)));
  }
});
