import 'server-only';

import { prisma } from '@/lib/prisma';
import { PUBLICATION_SPEECH_SETTING_KEY } from '@/lib/publication-speech-settings';

export async function readPublicationSpeechEnabled(): Promise<boolean> {
  const setting = await prisma.setting.findUnique({
    where: { key: PUBLICATION_SPEECH_SETTING_KEY },
    select: { value: true },
  });
  return setting?.value !== 'false';
}
