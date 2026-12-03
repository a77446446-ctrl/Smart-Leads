'use client';

import React, { useEffect, useState } from 'react';
import { 
  LayoutDashboard,
  BarChart3,
  Users as UsersIcon, 
  Database, 
  CreditCard,
  Zap
} from 'lucide-react';

import { LeadIngestMock } from '@/components/ui/LeadIngestMock';
import { DashboardChart } from '@/components/ui/DashboardChart';
import { overviewDayBounds, overviewDayKey, overviewPublicationLabels, shiftOverviewDay, type AdminOverview } from '@/lib/admin-overview';

type OverviewResult = { day: string; stats: AdminOverview | null };
const dayFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
});

export default function AdminDashboardPage() {
  const [selectedDay, setSelectedDay] = useState(() => overviewDayKey(new Date()));
  const [result, setResult] = useState<OverviewResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    async function fetchStats() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch(`/api/admin/stats?date=${selectedDay}`, { cache: 'no-store', signal });
        if (!response.ok) throw new Error('Не удалось загрузить показатели обзора');
        const stats = await response.json() as AdminOverview;
        if (!signal.aborted) setResult({ day: selectedDay, stats });
      } catch {
        if (!signal.aborted) setResult({ day: selectedDay, stats: null });
      } finally {
        pending = false;
      }
    }
    void fetchStats();
    const interval = window.setInterval(fetchStats, 10_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [selectedDay]);

  const current = result?.day === selectedDay ? result : null;
  const data = current?.stats;
  const theme = data?.theme;
  const selectedDate = overviewDayBounds(selectedDay)?.start;
  const stats = [
    { label: 'Доход за день', value: data ? `${data.revenueForDay} ₽` : undefined, hint: 'За выбранную дату, МСК', icon: CreditCard, color: 'var(--accent)' },
    { label: theme ? overviewPublicationLabels[theme] : 'Новые публикации', value: data?.newPublications, hint: 'За выбранную дату, МСК', icon: Database, color: '#00F0FF' },
    { label: 'Активные пользователи', value: data?.activeUsers, hint: 'Входили за последние 7 дней', icon: UsersIcon, color: '#FF00E5' },
    { label: 'Платные подписки', value: data?.paidSubscriptions, hint: 'Действуют сейчас', icon: Zap, color: '#FF8A00' },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-0 pb-20 font-sans sm:px-6">
      <div className="flex flex-col gap-4 border-b border-zinc-700 py-4 sm:py-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="bg-accent border border-zinc-700 p-2 text-black rounded-lg sm:p-2.5">
            <LayoutDashboard className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <h1 className="text-xs sm:text-xs sm:text-sm font-bold tracking-widest text-white uppercase leading-none">ОБЗОР СИСТЕМЫ</h1>
        </div>
        <div className="flex w-full sm:w-auto items-center justify-between bg-zinc-900 border border-zinc-700 rounded-lg shadow-sm overflow-hidden">
          <button type="button" aria-label="Предыдущий день"
            onClick={() => setSelectedDay(day => shiftOverviewDay(day, -1))}
            className="p-3 text-zinc-400 hover:text-white transition-colors hover:bg-zinc-800 rounded-l-lg border-r border-zinc-700"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
          </button>
          <div className="relative flex items-center">
            <input type="date" aria-label="Дата обзора по московскому времени"
              value={selectedDay}
              onChange={(e) => {
                if (overviewDayBounds(e.target.value)) setSelectedDay(e.target.value);
              }}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
            <div className="px-4 py-2 text-xs font-bold text-white uppercase cursor-pointer">
              {selectedDate ? dayFormat.format(selectedDate) : selectedDay}
            </div>
          </div>
          <button type="button" aria-label="Следующий день"
            onClick={() => setSelectedDay(day => shiftOverviewDay(day, 1))}
            className="p-3 text-zinc-400 hover:text-white transition-colors hover:bg-zinc-800 rounded-r-lg border-l border-zinc-700"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:p-6 xl:grid-cols-4 items-stretch" aria-busy={!current}>
        {stats.map((stat) => (
          <div key={stat.label} className="flex h-full flex-col rounded-xl border border-zinc-700 bg-zinc-900 p-3 sm:p-6 shadow-sm">
            <div className="flex items-center gap-2 sm:gap-3 mb-3 sm:mb-6">
              <div 
                className="w-6 h-6 sm:w-8 sm:h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center shrink-0"
                style={{ color: stat.color }}
              >
                <stat.icon className="w-3 h-3 sm:w-4 sm:h-4" />
              </div>
              <h3 className="font-bold text-[8px] sm:text-[10px] uppercase tracking-[0.1em] sm:tracking-[0.2em] text-zinc-400 break-words">{stat.label}</h3>
            </div>
            <div className="mt-auto">
              <div className="text-xl sm:text-3xl font-normal tracking-tight text-white">{stat.value ?? '—'}</div>
              <p className="mt-1 text-[10px] text-zinc-400 sm:text-xs">{stat.hint}</p>
            </div>
          </div>
        ))}
      </div>
      {current && !data && <p role="status" className="text-sm text-red-300 sm:px-6">Не удалось загрузить показатели обзора.</p>}

      {/* Main Grid */}
      <div className="grid grid-cols-1 gap-4 sm:p-6 xl:grid-cols-3">
        <div className="flex flex-col min-h-[400px] rounded-xl border border-zinc-700 bg-zinc-900 p-4 sm:p-6 xl:col-span-2">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400">
              <BarChart3 size={14} />
            </div>
            <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">ГРАФИК ДОХОДНОСТИ</h3>
          </div>
          <div className="flex-1 flex w-full h-full">
            <DashboardChart selectedDay={selectedDay} />
          </div>
        </div>
        
        <div className="xl:col-span-1">
          <LeadIngestMock />
        </div>
      </div>
    </div>
  );
}
