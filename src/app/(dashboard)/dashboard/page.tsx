'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LeadCard } from '@/components/cards/LeadCard';
import { useUser } from '@/store/useUser';
import { Search, RefreshCw, Loader2 } from 'lucide-react';
import { useSearchParams, useRouter } from 'next/navigation';
import { isApplicationThemeId, themePresentation, type ApplicationThemeId } from '@/lib/application-theme';
import { knownLeadCity } from '@/lib/lead-location';
import { readNewsFeedCache, writeNewsFeedCache } from '@/lib/news-feed-cache';
import { redirectOnExpiredSession } from '@/lib/auth/browser-session';


export default function DashboardPage() {
  const { user, setBalance, setNotifyEnabled } = useUser();
  const searchParams = useSearchParams();
  const router = useRouter();
  const focusedLeadId = searchParams.get('lead');
  const emphasizeSpeech = searchParams.get('listen') === '1';
  const newsCacheUserId = focusedLeadId ? null : user?.id ?? null;
  const [leads, setLeads] = useState<any[]>(() =>
    newsCacheUserId && user?.applicationTheme === 'news' ? readNewsFeedCache(newsCacheUserId) : [],
  );
  const [theme, setTheme] = useState<ApplicationThemeId | null>(isApplicationThemeId(user?.applicationTheme) ? user.applicationTheme : null);
  const presentation = themePresentation(theme);
  const showCityFilter = theme !== 'news';
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [activeCity, setActiveCity] = useState('all');
  const [cityOpen, setCityOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const leadsRequestRef = useRef(false);


  const fetchLeads = useCallback(async (showLoading = true) => {
    if (leadsRequestRef.current) return;
    leadsRequestRef.current = true;
    try {
      if (showLoading) setLoading(true);
      const leadQuery = focusedLeadId ? `&leadId=${encodeURIComponent(focusedLeadId)}` : '';
      const response = await fetch(`/api/leads?status=NEW&take=200${leadQuery}`, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      if (redirectOnExpiredSession(response)) return;
      if (!response.ok) throw new Error(`Сервер вернул ${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error('Сервер вернул неожиданный формат ленты.');
      if (!showLoading && document.querySelector('dialog[data-lead-photo][open]')) return;
      const savedTheme = response.headers.get('X-Application-Theme') ?? (focusedLeadId ? data[0]?.publicationTheme : null);
      if (newsCacheUserId) writeNewsFeedCache(newsCacheUserId, savedTheme === 'news' ? data : []);
      setTheme(isApplicationThemeId(savedTheme) ? savedTheme : null);
      setLeads(data);
      setLoadError('');
    } catch (error) {
      console.error('[ЛЕНТА] Ошибка загрузки:', error);
      setLoadError('Не удалось обновить ленту. Попробуйте ещё раз.');
    } finally {
      leadsRequestRef.current = false;
      if (showLoading) setLoading(false);
    }
  }, [focusedLeadId, newsCacheUserId]);

  useEffect(() => {
    fetchLeads();


    const intervalId = setInterval(() => {
      if (!document.hidden && !document.querySelector('dialog[data-lead-photo][open]')) void fetchLeads(false);
    }, 30_000);
    return () => clearInterval(intervalId);
  }, [fetchLeads]);



  const [modal, setModal] = useState<{show: boolean, type: 'balance' | 'sub' | 'success' | null, msg: string}>({show: false, type: null, msg: ''});

  const handleBuyLead = async (leadId: string) => {
    if (!user) return;
    try {
      const res = await fetch('/api/buy-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId })
      });
      if (redirectOnExpiredSession(res)) return;
      const data = await res.json();
      if (data.error) {
        if (data.code === 'INSUFFICIENT_BALANCE') {
          setModal({ show: true, type: 'balance', msg: 'Недостаточно средств. Пополните кошелек, чтобы забрать этот лид.' });
        } else if (data.code === 'SUBSCRIPTION_REQUIRED') {
          setModal({ show: true, type: 'sub', msg: 'Этот лид доступен только по подписке. Оформите PRO-доступ к категории.' });
        } else {
          setModal({ show: true, type: null, msg: data.error });
        }
        return;
      }
      if (typeof data.newBalance === 'number') setBalance(data.newBalance);
      setModal({ show: true, type: 'success', msg: `Контакт успешно забран! Он теперь находится в разделе "${presentation.myItemsLabel}".` });
      setLeads((currentLeads) => currentLeads.filter((lead) => lead.id !== leadId));
    } catch (err) {
      console.error(err);
      setModal({ show: true, type: null, msg: 'Произошла ошибка при покупке' });
    }
  };

  // Рубрики и города берутся из загруженных карточек.
  const availableCategories = Array.from(new Set(leads.map(l => l.category?.name))).filter(Boolean);
  const availableCities = showCityFilter ? Array.from(new Set(leads.flatMap(lead => {
    const city = knownLeadCity(lead.city);
    return city ? [city] : [];
  }))).sort((left, right) => left.localeCompare(right, 'ru')) : [];

  const query = searchQuery.trim().toLowerCase();
  const filteredLeads = leads.filter(l => {
    const matchesCat = activeCategory === 'all' || l.category?.name === activeCategory;
    const matchesCity = !showCityFilter || activeCity === 'all' || knownLeadCity(l.city) === activeCity;
    const matchesSearch = !query || [l.title, l.rawText, l.city].some(value =>
      typeof value === 'string' && value.toLowerCase().includes(query),
    );
    return matchesCat && matchesCity && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Search & Filters */}
      <div className="space-y-4">
        <div className="relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-[#999]" size={18} />
          <input 
            type="text" 
            placeholder={presentation.searchPlaceholder}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-white border border-black py-4 pl-12 pr-4 text-sm focus:outline-none focus:ring-1 focus:ring-black transition-colors placeholder:text-[#999] text-black"
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-4">
          {/* Categories */}
          <div className="flex-1 min-w-0">
            <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
              <button
                onClick={() => setActiveCategory('all')}
                className={`whitespace-nowrap px-4 py-2 text-xs font-black uppercase border border-black transition-all ${
                  activeCategory === 'all' 
                  ? 'bg-black text-white' 
                  : 'bg-white text-black hover:bg-gray-100'
                }`}
              >
                {presentation.allCategoriesLabel}
              </button>
              {availableCategories.map((catName: string) => (
                <button
                  key={catName}
                  onClick={() => setActiveCategory(catName)}
                  className={`whitespace-nowrap px-4 py-2 text-xs font-black uppercase border border-black transition-all ${
                    activeCategory === catName 
                    ? 'bg-black text-white' 
                    : 'bg-white text-black hover:bg-gray-100'
                  }`}
                >
                  {catName}
                </button>
              ))}
            </div>
          </div>
          
          {showCityFilter && (
            <div className="w-full sm:w-48 shrink-0 relative">
              <button
                onClick={() => setCityOpen(!cityOpen)}
                className="w-full bg-white border border-black px-3 py-2 text-xs font-black uppercase text-left flex justify-between items-center focus:outline-none"
              >
                <span className="truncate pr-2">{activeCity === 'all' ? 'ВСЕ ГОРОДА' : activeCity.toUpperCase()}</span>
                <svg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='black' className="w-4 h-4 shrink-0">
                  <path strokeLinecap='round' strokeLinejoin='round' strokeWidth='2' d={cityOpen ? 'M5 15l7-7 7 7' : 'M19 9l-7 7-7-7'}></path>
                </svg>
              </button>
              {cityOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setCityOpen(false)} />
                  <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-black shadow-[4px_4px_0_0_#000] z-50 max-h-[40vh] sm:max-h-64 overflow-y-auto">
                    <button
                      onClick={() => { setActiveCity('all'); setCityOpen(false); }}
                      className={`w-full text-left px-3 py-3 sm:py-2 text-xs font-black uppercase transition-colors ${activeCity === 'all' ? 'bg-black text-white' : 'hover:bg-accent'}`}
                    >
                      ВСЕ ГОРОДА
                    </button>
                    {availableCities.map((city: string) => (
                      <button
                        key={city}
                        onClick={() => { setActiveCity(city); setCityOpen(false); }}
                        className={`w-full text-left px-3 py-3 sm:py-2 text-xs font-black uppercase transition-colors border-t border-gray-100 ${activeCity === city ? 'bg-black text-white' : 'hover:bg-accent'}`}
                      >
                        {city.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>


      {/* Leads List */}
      <div className="space-y-4">
        <div className="flex justify-between items-center px-1">
          <h2 className="text-sm font-black text-black/50 uppercase tracking-widest">{theme ? presentation.feedTitle : 'Свежие лиды'}</h2>
          <button onClick={() => fetchLeads(true)} disabled={loading} className="text-black text-xs font-black flex items-center gap-1 hover:text-black/70 transition-colors disabled:opacity-50">
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
            {theme ? presentation.refreshLabel : 'Обновить'}
          </button>
        </div>

        {loadError && <p role="alert" className="border border-red-700 px-4 py-3 text-sm text-red-800">{loadError}</p>}
        {loading && leads.length === 0 ? (
          <div className="flex justify-center py-20"><Loader2 className="animate-spin text-accent" size={32} /></div>
        ) : filteredLeads.length > 0 ? (
          filteredLeads.map((lead) => (
            <LeadCard key={lead.id} lead={lead} onBuy={handleBuyLead} highlighted={lead.id === focusedLeadId}
              emphasizeSpeech={emphasizeSpeech && lead.id === focusedLeadId} feedTheme={theme} />
          ))
        ) : !loadError && (
          <div className="text-center py-20 text-zinc-500">
            {leads.length > 0 ? 'По выбранным фильтрам ничего не найдено' : presentation.emptyTitle}
          </div>
        )}
        
        {/* Modal Window */}
        {modal.show && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 px-4 backdrop-blur-sm">
            <div className="bg-white border-[3px] border-black p-6 w-full max-w-sm relative shadow-[8px_8px_0_0_#000]">
              <button
                onClick={() => setModal({show: false, type: null, msg: ''})}
                className="absolute top-2 right-2 text-black font-black text-xl hover:text-accent"
              >
                ✕
              </button>
              
              <h3 className="text-xl font-black uppercase mb-4 mt-2">
                {modal.type === 'balance' ? 'Ошибка оплаты' : modal.type === 'sub' ? 'Нужна подписка' : modal.type === 'success' ? 'Успешно!' : 'Внимание'}
              </h3>
              
              <p className="text-sm font-medium mb-6 leading-relaxed">
                {modal.msg}
              </p>
              
              <button
                onClick={() => {
                  if (modal.type === 'success') {
                    router.push('/my-leads');
                  }
                  setModal({show: false, type: null, msg: ''});
                }}
                className={`w-full py-3 font-black text-sm uppercase tracking-wider border-2 border-black shadow-[4px_4px_0_0_#000] active:translate-x-1 active:translate-y-1 active:shadow-none transition-all ${
                  modal.type === 'success' ? 'bg-green-400 text-black' : 'bg-accent text-black'
                }`}
              >
                ПОНЯТНО
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
