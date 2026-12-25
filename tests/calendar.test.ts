import { describe, expect, it } from 'vitest';
import {
  addDays,
  easterSunday,
  holidaysNrw,
  isIsoDate,
  isoWeek,
  mondayOf,
  mondayOfIsoWeek,
} from '../shared/calendar.ts';

describe('ISO-Kalenderwochen', () => {
  it('ordnet die Mitschrift vom 14.12.2026 der KW 51 zu', () => {
    expect(isoWeek('2026-12-14')).toEqual({ year: 2026, week: 51 });
    expect(mondayOf('2026-12-18')).toBe('2026-12-14');
  });
  it('2026 hat 53 Wochen; der 01.01.2027 gehört zu KW 53/2026', () => {
    expect(isoWeek('2026-12-31')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2027-01-01')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2027-01-03')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2027-01-04')).toEqual({ year: 2027, week: 1 });
  });
  it('Jahresanfang kann zur Vorjahreswoche gehören und Jahresende zur KW 1', () => {
    expect(isoWeek('2021-01-01')).toEqual({ year: 2020, week: 53 });
    expect(isoWeek('2024-12-30')).toEqual({ year: 2025, week: 1 });
    expect(isoWeek('2026-01-01')).toEqual({ year: 2026, week: 1 });
  });
  it('findet den Montag einer ISO-Woche', () => {
    expect(mondayOfIsoWeek(2026, 51)).toBe('2026-12-14');
    expect(mondayOfIsoWeek(2026, 53)).toBe('2026-12-28');
    expect(mondayOfIsoWeek(2025, 1)).toBe('2024-12-30');
  });
  it('rechnet über Monats- und Jahresgrenzen', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });
  it('validiert Datumsangaben streng', () => {
    expect(isIsoDate('2026-12-14')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('14.12.2026')).toBe(false);
    expect(isIsoDate('2026-12-14/../x')).toBe(false);
  });
});

describe('Feiertage NRW', () => {
  it('berechnet Ostern korrekt', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
  });
  it('enthält die beweglichen und festen Feiertage 2027', () => {
    const h = holidaysNrw(2027);
    expect(h.get('2027-03-26')).toBe('Karfreitag');
    expect(h.get('2027-05-06')).toBe('Christi Himmelfahrt');
    expect(h.get('2027-05-17')).toBe('Pfingstmontag');
    expect(h.get('2027-05-27')).toBe('Fronleichnam');
    expect(h.get('2027-11-01')).toBe('Allerheiligen');
    expect(h.size).toBe(11);
  });
});
