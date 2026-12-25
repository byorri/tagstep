import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { mondayOf } from './dates.ts';
import { SAVED_EVENT } from './events.ts';

export type DaySummary = {
  titles: string[];
  tags: string[];
  blocks: number;
  images: number;
  questionsOpen: number;
  markers: number;
};
export type WeekDay = { date: string; holiday: string | null; summary: DaySummary | null };
export type Week = { monday: string; year: number; week: number; days: WeekDay[] };

/** Wait after a save before reloading, so a burst of saves while typing causes one request. */
const RELOAD_DELAY_MS = 800;

/** The week around `date`; reloads after every save. */
export function useWeek(date: string): Week | null {
  const monday = mondayOf(date);
  const [week, setWeek] = useState<Week | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const load = () =>
      api<Week>(`/api/week/${monday}`)
        .then((w) => alive && setWeek(w))
        .catch(() => {});
    const onSaved = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, RELOAD_DELAY_MS);
    };
    void load();
    window.addEventListener(SAVED_EVENT, onSaved);
    return () => {
      alive = false;
      window.removeEventListener(SAVED_EVENT, onSaved);
      window.clearTimeout(timer);
    };
  }, [monday]);
  return week;
}
