// Читаем только DOM одного сообщения. Анимации реакций MAX представлены canvas.
async ({ messages, budgetMs }) => {
  const norm = value => String(value || '').replace(/\s+/g, ' ').trim();
  let iconBytes = 0;
  const images = new Set();
  const results = new Array(messages.length).fill(null);
  const deadline = Date.now() + Math.min(8000, budgetMs);
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const wrappers = Array.from(document.querySelectorAll('.messageWrapper'));
    const original = norm(message.text.split('\n\nКонтакты (ссылки): ')[0]);
    const isMediaOnly = original === 'Медиапубликация';
    const matchesWrapper = node => {
      const body = node.querySelector('.bubbleContent > .text');
      const text = body && norm(body.innerText || body.textContent);
      if (isMediaOnly) return !text && Boolean(node.querySelector('.bubbleContent > .media'));
      if (!text) return false;
      return text === original || norm(node.innerText) === original;
    };
    const matches = wrappers.filter(matchesWrapper);
    const indexed = matches.filter(node => message.domIndex != null
      && node.closest('[data-index]')?.getAttribute('data-index') === message.domIndex);
    const byId = message.id
      ? matches.filter(node => [node.getAttribute('data-mid'), node.getAttribute('data-id'), node.getAttribute('data-message-id')].includes(message.id)
        || Boolean(node.querySelector(`[data-mid="${CSS.escape(message.id)}"], [data-id="${CSS.escape(message.id)}"], [data-message-id="${CSS.escape(message.id)}"]`)))
      : [];
    const matched = byId.length === 1 ? byId : indexed.length === 1 ? indexed : matches;
    if (matched.length !== 1) continue;
    let root = matched[0];
    const icon = button => {
      const emoji = button.querySelector('img[alt]')?.getAttribute('alt') ?? button.querySelector('.animoji')?.getAttribute('aria-label');
      if (emoji && emoji.length <= 32 && /\p{Extended_Pictographic}/u.test(emoji)) return { emoji };
      const canvas = button.querySelector('canvas');
      try {
        if (canvas && canvas.width > 0 && canvas.height > 0 && canvas.width <= 512 && canvas.height <= 512) {
          // Прозрачный кадр не подменяет реакцию пустым изображением.
          const copy = document.createElement('canvas');
          copy.width = 32; copy.height = 32;
          const context = copy.getContext('2d');
          context.drawImage(canvas, 0, 0, 32, 32);
          const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
          if (pixels && pixels.some((value, idx) => idx % 4 === 3 && value > 0)) {
            const image = copy.toDataURL('image/png');
            if (image.length <= 12000 && (images.has(image) || iconBytes + image.length <= 512000)) {
              if (!images.has(image)) { images.add(image); iconBytes += image.length; }
              return { image };
            }
          }
        }
      } catch { /* Недоступный кадр оставляем без выдуманного эмодзи. */ }
      return {};
    };
    const readReactions = target => Array.from(target.querySelectorAll('button.reaction')).slice(0, 16).map(button => ({
      count: norm(button.querySelector('.counter')?.textContent), ...icon(button),
    }));
    let reactions = readReactions(root);
    if (reactions.some(item => !item.emoji && !item.image) && Date.now() < deadline) {
      root.querySelector('button.reaction')?.scrollIntoView({ block: 'center', behavior: 'instant' });
      const until = Math.min(deadline, Date.now() + 1000);
      while (Date.now() < until && reactions.some(item => !item.emoji && !item.image)) {
        await new Promise(resolve => setTimeout(resolve, 100));
        // После прокрутки виртуальный список MAX мог перерисовать узел — повторно проверяем текст.
        if (!document.contains(root) || !matchesWrapper(root)) {
          const refreshed = Array.from(document.querySelectorAll('.messageWrapper')).filter(matchesWrapper);
          if (refreshed.length !== 1) { root = null; break; }
          root = refreshed[0];
        }
        reactions = readReactions(root);
      }
    }
    if (!root || !matchesWrapper(root)) continue;
    const body = root.querySelector('.bubbleContent > .text');
    const meta = root.querySelector('.bubbleContent > .meta');
    const time = norm(meta?.querySelector('time, .time')?.textContent || meta?.textContent).match(/(?:^|[^\d])((?:[01]?\d|2[0-3]):[0-5]\d)(?!\d)/)?.[1];
    const comments = Array.from(root.querySelectorAll('.inlineKeyboard button')).map(button =>
      (button.getAttribute('aria-label') || button.textContent).match(/Комментарии\s*\(([\d\s]+)\)/i)?.[1]).find(Boolean);
    const links = message.text.includes('\n\nКонтакты (ссылки): ')
      ? '\n\nКонтакты (ссылки): ' + message.text.split('\n\nКонтакты (ссылки): ').slice(1).join('\n\nКонтакты (ссылки): ') : '';
    const views = meta?.querySelector('.views, [aria-label*="просмотр" i], [title*="просмотр" i]');
    const viewCount = norm(views?.textContent || views?.getAttribute('aria-label') || views?.getAttribute('title'))
      .match(/\d[\d\s]*(?:[.,]\d{1,2})?\s*[KКMМ]?/iu)?.[0].trim();
    results[index] = { body: body ? (body.innerText || body.textContent).trim() + links : original, reactions,
      views: viewCount, ...(time ? { time } : {}), comments };
  }
  return results;
}
