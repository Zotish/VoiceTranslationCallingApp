const SUPPORTED_LANGUAGES = new Set([
  'bn', 'zh', 'en', 'es', 'fr', 'de', 'hi', 'ja', 'ko', 'ar',
  'pt', 'ru', 'tr', 'th', 'vi', 'it', 'ms', 'id', 'ur', 'ta'
]);

async function translateText(text, fromLang, toLang) {
  if (fromLang === toLang) return text;
  const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;
  if (!apiKey) throw new Error('Caption translation is unavailable');
  const languageCode = lang => lang === 'zh' ? 'zh-CN' : lang;
  const response = await fetch('https://translation.googleapis.com/language/translate/v2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
    body: JSON.stringify({
      q: text,
      source: languageCode(fromLang),
      target: languageCode(toLang),
      format: 'text'
    }),
    signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) throw new Error('Caption translation provider failed');
  const result = (await response.json()).data?.translations?.[0]?.translatedText;
  if (!result) throw new Error('Caption translation provider returned no text');
  return result;
}

function isSupportedLanguage(language) {
  return SUPPORTED_LANGUAGES.has(language);
}

module.exports = { translateText, isSupportedLanguage };
