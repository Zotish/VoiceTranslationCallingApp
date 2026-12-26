export const LANGUAGES = {
  bn: 'Bangla', en: 'English', ar: 'Arabic', zh: 'Chinese', fr: 'French',
  de: 'German', hi: 'Hindi', id: 'Indonesian', it: 'Italian', ja: 'Japanese',
  ko: 'Korean', ms: 'Malay', pt: 'Portuguese', ru: 'Russian', es: 'Spanish',
  ta: 'Tamil', th: 'Thai', tr: 'Turkish', ur: 'Urdu', vi: 'Vietnamese'
};

export function languageName(code) {
  return LANGUAGES[code] || 'Preferred language';
}

export function formatDuration(seconds = 0) {
  const minutes = Math.floor(seconds / 60);
  return String(minutes).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
