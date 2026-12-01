'use client';
import React, { useRef, useState } from 'react';

const mediaUrl = (id: string) => `/api/lead-media/${encodeURIComponent(id)}`;

export function LeadPhotos({ photos }: { photos?: { id: string; mimeType?: string }[] }) {
  const [failed, setFailed] = useState<string[]>([]);
  const [selected, setSelected] = useState<{ id: string; alt: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const visible = (photos || []).filter(photo => !failed.includes(photo.id)).slice(0, 7);
  if (!visible.length) return null;

  return <div className="mb-4 grid grid-cols-1 gap-2" aria-label="Медиа исходного сообщения">
    {visible.map((photo, index) => {
      const src = mediaUrl(photo.id);
      const removeFailed = () => setFailed(current => [...current, photo.id]);
      if (photo.mimeType === 'video/mp4') {
        return <video key={photo.id} controls preload="none" playsInline className="max-h-96 w-full rounded-lg bg-black" onError={removeFailed}>
          <source src={src} type="video/mp4" />
          Ваш браузер не поддерживает видео.
        </video>;
      }

      const alt = `Фотография ${index + 1} из сообщения`;
      return <button key={photo.id} type="button" aria-haspopup="dialog" aria-label={`Увеличить фото ${index + 1}`}
        className="block w-full cursor-zoom-in overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => {
          setSelected({ id: photo.id, alt });
          dialog.current?.showModal();
        }}>
        {/* Фотография защищена сессией и загружается напрямую с того же сайта. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} loading="lazy" decoding="async" className="max-h-96 w-full object-contain" onError={removeFailed} />
      </button>;
    })}
    <dialog ref={dialog} data-lead-photo aria-label="Просмотр фотографии"
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-center justify-center bg-transparent p-4 pt-20 backdrop:bg-black/85 open:flex"
      onClick={event => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      onClose={() => {
        if (!dialog.current?.open) setSelected(null);
      }}>
      <button type="button" aria-label="Закрыть фото"
        className="absolute right-4 top-4 grid h-11 w-11 place-items-center border border-white bg-black text-2xl leading-none text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => dialog.current?.close()}>
        <span aria-hidden="true">×</span>
      </button>
      {selected && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={mediaUrl(selected.id)} alt={selected.alt} className="max-h-full max-w-full object-contain"
          onError={() => dialog.current?.close()} />
      )}
    </dialog>
  </div>;
}
