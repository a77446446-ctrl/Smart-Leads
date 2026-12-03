import React, { useEffect, useState } from 'react';
import { LeadPhotos } from '@/components/cards/LeadPhotos';
import { LeadEngagement } from '@/components/cards/LeadEngagement';
import { PublicationSpeechButton, PublicationSpeechEnabled } from '@/components/cards/PublicationSpeechButton';
import Image from 'next/image';
import Link from 'next/link';
import { Bookmark, MapPin, Clock, Phone, Link as LinkIcon } from 'lucide-react';
import { LeadText, LeadIcon } from '@/components/ui/LeadText';
import { leadMapLabel } from '@/lib/lead-map-link';
import { knownLeadCity, leadLocationLabel } from '@/lib/lead-location';
import { isApplicationThemeId, themePresentation, type ApplicationThemeId } from '@/lib/application-theme';
import { savedPublicationsUrl, themeHasPublications, type PublicTheme } from '@/lib/publication-policy';
import { publicationPath } from '@/lib/publication-links';

interface LeadCardProps {
  lead: any;
  onBuy?: (id: string) => void;
  isPurchased?: boolean;
  highlighted?: boolean;
  feedTheme?: ApplicationThemeId | null;
  onSavedRemoved?: (id: string) => void;
  emphasizeSpeech?: boolean;
}

const phoneContactClass = 'm-1 inline-flex items-center gap-1 whitespace-nowrap rounded border border-black bg-accent px-1.5 py-0.5 align-middle text-[11px] font-black text-black';
const linkContactClass = 'm-1 inline-flex items-center gap-1 whitespace-nowrap rounded border border-black bg-black px-1.5 py-0.5 align-middle text-[11px] font-black text-white';
const openPublicationClass = 'mb-4 inline-flex min-h-9 items-center justify-self-start text-xs font-semibold text-zinc-700 underline decoration-zinc-300 underline-offset-4 hover:text-black';

function formatLeadCreatedAt(value: unknown): string {
  const date = new Date(String(value || ''));
  if (!Number.isFinite(date.getTime())) return 'Время не указано';
  const time = date.toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' });
  const day = date.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit' });
  return `${time}, ${day}`;
}

function recordPublicationOpen(leadId: string, theme: PublicTheme) {
  void fetch('/api/profile/publication-views', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ leadId, theme }), keepalive: true,
  }).catch(() => {});
}

export const LeadCard = ({ lead, onBuy, isPurchased, highlighted, feedTheme, onSavedRemoved, emphasizeSpeech = false }: LeadCardProps) => {
  const [expanded, setExpanded] = useState(false);
  const [savedOverride, setSavedOverride] = useState<boolean | null>(null);
  const [savingPublication, setSavingPublication] = useState(false);
  const [saveError, setSaveError] = useState('');

  const isInfo = lead.category?.slug === 'info' || lead.category?.name?.toLowerCase().includes('инфо');
  const isPublic = lead.accessMode === 'PUBLIC';
  const theme = isApplicationThemeId(lead.publicationTheme) ? lead.publicationTheme : feedTheme;
  const isNews = theme === 'news';
  const presentation = themePresentation(theme);
  const canBuy = Boolean(onBuy && !isPurchased && !isInfo && !isPublic);
  const publicTheme = isPublic && themeHasPublications(lead.publicationTheme) ? lead.publicationTheme : null;
  const bookmark = lead.isPublicationSaved ?? lead.isNewsSaved;
  const canBookmark = publicTheme !== null && typeof bookmark === 'boolean';
  const isSaved = savedOverride ?? Boolean(bookmark);
  const hasDetails = Boolean(canBuy && presentation.detailsLabel);
  const canExpand = (lead.rawText?.length || 0) > 280 || hasDetails;
  const displayDate = lead.publishedAt || lead.createdAt;

  // Mask contacts if it's not purchased yet, regardless of price
  const shouldMask = !isPurchased && !isInfo && !isPublic;
  const locationLabel = isNews ? knownLeadCity(lead.city) : leadLocationLabel(lead.rawText, lead.city);

  const leadId = lead.id;
  const shortPublicationUrl = publicTheme && onBuy && !highlighted && !canExpand ? publicationPath(leadId) : null;
  useEffect(() => {
    if (highlighted && publicTheme) recordPublicationOpen(leadId, publicTheme);
  }, [highlighted, leadId, publicTheme]);

  const toggleBookmark = async () => {
    if (!publicTheme || savingPublication) return;
    const saved = !isSaved;
    setSavingPublication(true);
    setSaveError('');
    const errorText = isNews ? 'Не удалось изменить сохранение новости' : 'Не удалось изменить сохранение публикации';
    try {
      const response = await fetch(savedPublicationsUrl(publicTheme), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId: lead.id, saved }),
      });
      const result = await response.json().catch(() => null) as { saved?: boolean; error?: string } | null;
      if (!response.ok || result?.saved !== saved) {
        setSaveError(result?.error || errorText);
        return;
      }
      setSavedOverride(saved);
      if (!saved) onSavedRemoved?.(lead.id);
    } catch {
      setSaveError(`${errorText}. Проверьте подключение и повторите.`);
    } finally {
      setSavingPublication(false);
    }
  };

  const renderTextWithLinks = (text: string, truncateAt?: number, markAddresses = true) => {
    if (!text) return null;
    const combinedRegex = /(\[(?:контакт скрыт(?::(?:phone|link|yandex))?|ссылка скрыта)\]|контакт\s+скрыт|https?:\/\/[^\s]+|[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\/[^\s]*|@[a-zA-Z0-9_]+|(?:\+?7|8)[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}|\b\d{10}\b)/gi;
    
    let currentLength = 0;
    const parts = text.split(combinedRegex);
    const result: React.ReactNode[] = [];
    
    for (let i = 0; i < parts.length; i++) {
      let part = parts[i];
      if (!part) continue;
      const nextPart = parts[i + 1] || '';
      const literalHidden = /^контакт\s+скрыт$/iu.test(nextPart);
      const phoneContext = /(?:номер\s+телефона|телефон|phone)\s*[:—–-]?\s*$/iu.test(part)
        || /[☎📞📱]\s*$/u.test(part);
      const partLiteralHidden = /^контакт\s+скрыт$/iu.test(part);
      const partPhoneContext = /(?:номер\s+телефона|телефон|phone)\s*[:—–-]?\s*$/iu.test(parts[i - 1] || '')
        || /[☎📞📱]\s*$/u.test(parts[i - 1] || '');
      if (/^\[контакт скрыт:phone\]$/iu.test(nextPart) || /^(?:\+?7|8)[\s-]?\(?\d{3}\)?/u.test(nextPart)
        || (literalHidden && phoneContext)) {
        part = part.replace(/[☎📞📱][\uFE0F\u200D]*\s*$/u, '');
      } else if (literalHidden || /^\[(?:контакт скрыт:link|ссылка скрыта)\]$/iu.test(nextPart) || /^(?:https?:\/\/|@)/iu.test(nextPart)) {
        part = part.replace(/[🔗][\uFE0F\u200D]*\s*$/u, '');
      }
      if (!part) continue;
      
      let nodeToAdd: React.ReactNode = <LeadText text={part} markAddresses={markAddresses} />;
      let charsToAdd = part.length;
      
      if (/^(?:\[(?:контакт скрыт|ссылка скрыта)|контакт\s+скрыт)/iu.test(part)) {
        charsToAdd = 16;
        if (/^\[контакт скрыт:phone\]$/iu.test(part) || (partLiteralHidden && partPhoneContext)) {
          nodeToAdd = <span key={i} className={phoneContactClass}><Phone size={10} /> КОНТАКТ СКРЫТ</span>;
        } else if (/^\[контакт скрыт:yandex\]$/iu.test(part)) {
          nodeToAdd = <span key={i} className={linkContactClass}><MapPin size={10} /> КОНТАКТ СКРЫТ</span>;
        } else {
          nodeToAdd = <span key={i} className={linkContactClass}><LinkIcon size={10} /> КОНТАКТ СКРЫТ</span>;
        }
      } else if (part.match(/(https?:\/\/[^\s]+|[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\/[^\s]*|@[a-zA-Z0-9_]+)/)) {
        charsToAdd = 16; 
        const mapLabel = leadMapLabel(part);
        const isMapLink = Boolean(mapLabel);
        
        if (shouldMask && !isMapLink) {
          nodeToAdd = <span key={i} className={linkContactClass}><LinkIcon size={10} /> КОНТАКТ СКРЫТ</span>;
        } else {
          let href = part;
          if (part.startsWith('@')) href = `https://t.me/${part.substring(1)}`;
          else if (!part.startsWith('http')) href = `https://${part}`;
          
          let linkText = part;
          let linkClass = "m-1 inline-flex items-center gap-1 break-all rounded border border-black px-1.5 py-0.5 align-middle text-xs font-bold transition-all ";

          if (isMapLink) {
             linkText = mapLabel || part;
             
             linkClass += "bg-white text-black shadow-[2px_2px_0_0_#000] hover:translate-y-[2px] hover:translate-x-[2px] hover:shadow-none";
          } else {
             linkClass += "bg-black text-white hover:bg-zinc-800";
          }
          
          nodeToAdd = <a key={i} href={href} target="_blank" rel="noopener noreferrer" className={linkClass} onClick={(e) => e.stopPropagation()}>{isMapLink ? <LeadIcon kind="location" /> : <LinkIcon size={11} />}<LeadText text={linkText} /></a>;
        }
      } else if (part.match(/(?:\+?7|8)[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}|\b\d{10}\b/)) {
        charsToAdd = 16;
        if (shouldMask) {
          nodeToAdd = <span key={i} className={phoneContactClass}><Phone size={10} /> КОНТАКТ СКРЫТ</span>;
        } else {
          const cleanPhone = part.replace(/[^\d+]/g, '');
          nodeToAdd = <a key={i} href={`tel:${cleanPhone}`} className={phoneContactClass} onClick={(e) => e.stopPropagation()}><Phone size={10} />{part}</a>;
        }
      } else {
        if (truncateAt && currentLength + charsToAdd > truncateAt) {
           nodeToAdd = <LeadText markAddresses={markAddresses} text={Array.from(part.substring(0, truncateAt - currentLength)).join('').replace(/[\uD800-\uDBFF]$/, '') + '…'} />;
           result.push(<React.Fragment key={i}>{nodeToAdd}</React.Fragment>);
           break;
        }
      }
      
      result.push(<React.Fragment key={i}>{nodeToAdd}</React.Fragment>);
      currentLength += charsToAdd;
      
      if (truncateAt && currentLength >= truncateAt) {
         if (i < parts.length - 1 && typeof nodeToAdd !== 'string') result.push(<React.Fragment key={i + '_dots'}>...</React.Fragment>);
         break;
      }
    }
    
    return result;
  };

  return (
    <div id={`lead-${lead.id}`} className={`bg-white border-2 border-black p-4 md:p-5 flex flex-col h-full relative shadow-[4px_4px_0_0_#000] ${highlighted ? 'ring-4 ring-accent ring-offset-2' : ''}`}>
      {isNews && lead.category?.imageUrl && (
        <div className="pointer-events-none absolute bottom-1 right-1 h-32 w-32 opacity-[0.18] md:h-40 md:w-40">
          <Image src={lead.category.imageUrl} alt="" fill sizes="(min-width: 768px) 160px, 128px" className="object-contain object-right-bottom grayscale" />
        </div>
      )}
      <div className="flex-grow z-10 relative">
        {!isNews && lead.category?.imageUrl && (
          <div className="absolute bottom-0 right-2 w-40 h-40 opacity-[0.15] mix-blend-multiply pointer-events-none flex items-end justify-end z-[-1]">
            <Image src={lead.category.imageUrl} alt="" fill sizes="160px" className="object-contain grayscale" />
          </div>
        )}

        {/* Header (Category & Time) */}
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`text-[9px] uppercase tracking-widest font-black px-2 py-0.5 border border-black w-fit ${
              isInfo ? 'bg-purple-500 text-white' : 'bg-black text-accent'
            }`}>
              {isInfo ? 'СИСТЕМА' : (lead.category?.name || 'Лид')}
            </span>
            {isPurchased && (
              <span className="text-[9px] uppercase tracking-widest font-black px-2 py-0.5 border border-black w-fit bg-green-500 text-black">
                ПОЛУЧЕНО
              </span>
            )}
          </div>
          <div title={lead.publishedAt ? 'Время публикации в MAX (МСК)' : 'Добавлено в приложение (МСК)'} className="flex items-center text-[#666] text-[11px] font-medium gap-1 ml-2 shrink-0">
            <Clock size={12} aria-hidden="true" />
            {formatLeadCreatedAt(displayDate)}
          </div>
        </div>

        {/* Title */}
        <h3 className="text-black font-bold text-[17px] leading-snug mb-3">
          {shortPublicationUrl ? (
            <Link href={shortPublicationUrl} prefetch={false}
              className="hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">
              <LeadText text={lead.title} />
            </Link>
          ) : <LeadText text={lead.title} />}
        </h3>

        {(isPurchased || isPublic) && <LeadPhotos photos={lead.media} />}

        {/* Text Body */}
        <p className="text-[#333] text-[14px] leading-relaxed mb-6 font-medium whitespace-pre-wrap break-words">
          {expanded ? renderTextWithLinks(lead.rawText) : renderTextWithLinks(lead.rawText, 280)}
        </p>

        <div className="grid grid-cols-2 items-start gap-x-3">
          {canExpand && <button type="button"
            onClick={() => {
              if (!expanded && publicTheme) recordPublicationOpen(leadId, publicTheme);
              setExpanded(!expanded);
            }}
            aria-expanded={expanded}
            className={openPublicationClass}
          >
            {expanded ? 'Свернуть' : hasDetails ? presentation.detailsLabel : isPublic && theme ? presentation.actionLabel : 'Подробнее'}
          </button>}
          {shortPublicationUrl && <Link href={shortPublicationUrl} prefetch={false} className={openPublicationClass}>
            {presentation.actionLabel}
          </Link>}
          <PublicationSpeechEnabled.Consumer>{enabled => enabled && (
            <PublicationSpeechButton title={lead.title ?? ''} body={lead.rawText ?? ''} contactHidden={shouldMask} emphasized={emphasizeSpeech} />
          )}</PublicationSpeechEnabled.Consumer>
        </div>
        <LeadEngagement value={lead.sourceEngagement} />
      </div>
      
      {(locationLabel || (!isInfo && !isPublic)) && <div className="flex flex-wrap items-start justify-between gap-3 mt-auto pt-4 border-t border-[#ddd] relative">
        {locationLabel && <div className="flex min-w-0 flex-1 items-start gap-1.5 text-[#666] text-xs font-bold z-10 relative">
          <LeadIcon kind={/^метро\s/iu.test(locationLabel) ? 'metro' : 'location'} />
          <span className="min-w-0 whitespace-pre-wrap break-words">{renderTextWithLinks(locationLabel, undefined, false)}</span>
        </div>}
        {!isInfo && !isPublic && (
          <div className="ml-auto shrink-0 text-[11px] font-black uppercase bg-white text-black px-2 py-1 border border-black shadow-[2px_2px_0_0_var(--accent)] z-10 relative">
            {lead.category?.paymentMode === 'SUBSCRIPTION' || lead.category?.paymentMode === 'PRO'
              ? 'Контакт по подписке'
              : lead.price > 0 ? `Контакт за ${lead.price} ₽` : 'Контакт бесплатно'}
          </div>
        )}
      </div>}

      {canBuy && (!hasDetails || expanded) && (
        <button 
          onClick={() => onBuy?.(lead.id)}
          className="w-full mt-5 py-4 bg-accent text-black font-black text-sm border border-black hover:brightness-95 active:scale-[0.98] transition-all flex items-center justify-center gap-2 uppercase tracking-tighter"
        >
          {theme && !themeHasPublications(theme) ? presentation.actionLabel : 'Забрать контакт'}
        </button>
      )}

      {canBookmark && (
        <div className="relative z-10 mt-4 space-y-2">
          <button type="button" onClick={toggleBookmark} disabled={savingPublication}
            aria-label={onSavedRemoved ? 'Убрать из сохранённых' : isNews ? 'Сохранить новость' : 'Сохранить публикацию'}
            aria-pressed={onSavedRemoved ? undefined : isSaved}
            className="inline-flex min-h-11 items-center gap-2 border border-black bg-white px-3.5 text-xs font-bold text-black
              shadow-[4px_4px_0_#000] enabled:hover:bg-accent/10
              enabled:active:translate-y-1 enabled:active:shadow-none
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[5px] focus-visible:outline-black
              motion-safe:transition-[background-color,box-shadow,transform] motion-safe:duration-150 disabled:opacity-60"
          >
            <Bookmark size={16} aria-hidden="true" className={isSaved ? 'fill-accent' : undefined} />
            {savingPublication ? 'Обновляем…' : onSavedRemoved ? 'Убрать из сохранённых' : isSaved ? 'Сохранено' : 'Сохранить'}
          </button>
          {saveError && <p role="alert" className="text-xs font-medium text-red-700">{saveError}</p>}
        </div>
      )}

      {isPurchased && !isInfo && lead.status !== 'ARCHIVED' && (
        <div className="flex justify-center mt-5">
          <button 
            onClick={async () => {
              if (confirm('Удалить лид в архив?')) {
                 try {
                   await fetch('/api/archive-lead', { method: 'POST', body: JSON.stringify({ leadId: lead.id }) });
                   window.location.reload();
                 } catch (e) {}
              }
            }}
            className="w-[160px] py-2 font-black text-[10px] border border-black shadow-[2px_2px_0_0_#000] active:translate-y-0.5 active:shadow-none transition-all flex items-center justify-center gap-3 uppercase tracking-tighter bg-white text-black hover:bg-gray-100"
          >
            <span className="text-red-500 text-sm leading-none font-bold">✕</span> В АРХИВ
          </button>
        </div>
      )}
    </div>
  );
};
