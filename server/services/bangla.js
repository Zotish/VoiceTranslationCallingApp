// Only normalize standalone inflections. Do not fuzzy-match names, prices or places.
const spoken = new Map(Object.entries({
  'আমারে': 'আমাকে', 'তুমার': 'তোমার', 'তোমারে': 'তোমাকে',
  'আপনারে': 'আপনাকে', 'আমাগো': 'আমাদের', 'আপনাগো': 'আপনাদের',
  'যামু': 'যাব', 'যাইতেছি': 'যাচ্ছি', 'যাইতাছি': 'যাচ্ছি', 'আসমু': 'আসব',
  'করমু': 'করব', 'করতেছি': 'করছি', 'করতাছি': 'করছি', 'দিমু': 'দেব',
  'পাঠামু': 'পাঠাব', 'দেখমু': 'দেখব', 'নিমু': 'নেব', 'হইছে': 'হয়েছে',
  'তোমাগো': 'তোমাদের', 'কইছি': 'বলেছি', 'আইছি': 'এসেছি',
  'ফিরমু': 'ফিরব', 'লাগব': 'লাগবে', 'হইবো': 'হবে', 'আছস': 'আছো',
  'কইরেন': 'করবেন', 'কইরো': 'করো', 'কইরা': 'করে', 'লাগবো': 'লাগবে',
  'পারতেছি': 'পারছি', 'হইব': 'হবে', 'পাইছি': 'পেয়েছি', 'কেমনডা': 'কেমন',
  'করবেননা': 'করবেন না', 'করিওনা': 'করিও না',
  'মিটিংটা': 'meeting টা', 'মিটিং': 'meeting', 'ইনভয়েস': 'invoice',
  'ডেডলাইন': 'deadline', 'ক্লায়েন্ট': 'client', 'ক্যানসেল': 'cancel', 'ক্যান্সেল': 'cancel'
}).map(([k, v]) => [k.normalize(), v]));

function normalizeBangla(text) {
  return text.normalize().trim()
    .replace(/^আমি(আজ|কাল|আগামীকাল)(?=কে|\s)/u, 'আমি $1')
    .replace(/^(তুমি|আপনি|তুই)কি(?=\s)/u, '$1 কি')
    .replace(/^(তুমি|আপনি|আপনে|তুই) কেমো? না(ছো|ছ|ছেন|ছিস)(?=[।?!.]*$)/u, '$1 কেমন আ$2')
    .replace(/^(আজ|কাল) কে (?=(?:সকাল|শোকাল|দুপুর|বিকেল|রাত))/u, '$1কে ')
    .replace(/(^|\s)(?:শোকালে)(?=\s)/gu, '$1সকালে')
    .replace(/(^|\s)আমা (?:কে|কি) (?=শু|দেখ)/gu, '$1আমাকে ')
    .replace(/(^|\s)শুন্তে(?=\s)/gu, '$1শুনতে')
    .replace(/(^|\s)আফিসে(?=\s)/gu, '$1অফিসে')
    .replace(/^আমি কাল কে /u, 'আমি কালকে ')
    .replace(/(^|\s)জামু(?=[।.?!]*$)/u, '$1যামু')
    .replace(/(অফিসে|বাসায়|বাড়িতে|স্কুলে) জামো(?=[।.?!]*$)/u, '$1 যাব')
    .replace(/(^|\s)(cancel|send|pay|call|book|confirm|change|delete|share|check|ক্যানসেল|ক্যান্সেল|কনফার্ম|চেক|সেন্ড|দেরি|ভুল|বাতিল|ফোন|কল|বুক|অপেক্ষা|পেমেন্ট|পরিবর্তন)[,،]?\s+কো?রোনা(?=[\p{P}\s]*$)/iu, '$1$2 কোরো না')
    .replace(/[\p{Script=Bengali}\u200c\u200d]+/gu, word => spoken.get(word) ?? word);
}

function ambiguousCommand(source) {
  // Only a known action can disambiguate fused negative endings. Otherwise
  // prompt for a repeat instead of synthesizing a guessed instruction.
  return /(?:^|[\s\p{P}])(?:কোরোনা(?=$|[\s\p{P}])|করোনা[\p{P}\s]*$)/u.test(source);
}

function validEnglish(source, english) {
  if (ambiguousCommand(source)) return false;
  if (/(?:^|\s)(?:কালকে|আগামীকাল|আগামিকাল|কাল)(?=\s|$)/u.test(source) &&
      /\btoday\b/i.test(english) && !/(?:^|\s)আজ(?:কে)?(?:\s|$)/u.test(source)) return false;
  if (/(?:^|\s)(?:কাল|কালকে|আগামীকাল|আগামিকাল)(?:\s|$)/u.test(source) &&
      /\s(?:যাবো?|আসবো?|করবো?|পাঠাবো?|ফিরবো?)(?:\s|[।?!.,]|$)/u.test(source) &&
      !/\btomorrow\b/i.test(english)) return false;
  if (/শুনতে\s+(?:পা|পাই)/u.test(source) && /\blistening to\b/i.test(english)) return false;
  if (/(?:^|[\s\p{P}])(?:কোরো|করো|করবেন|করিও|করিস|koro|korben)\s+(?:না|na)(?=$|[\s\p{P}])/iu.test(source)) {
    if (!/\b(?:do not|don['’]t|never|must not|should not|shouldn['’]t|avoid)\b/i.test(english)) return false;
    if (/\b(?:corona|covid)\b/i.test(english)) return false;
  }
  // A reversed instruction is worse than asking for a repeat. Check both providers.
  const negative = /(?:^|\s)(?:না|নাই|নেই|নয়|নয়|কখনোই না|করিনি|হয়নি|হয়নি|যাবেনা|করবনা|পাইনি|পারিনি|যাইনি|দিইনি|korona|korben na)(?=$|[\s।?!.,])/iu;
  if (negative.test(source) && !/(?:\b(?:not|no|never|cannot|neither|nor|nothing|nobody|nowhere|without|avoid|unable)\b|n['’]t\b)/i.test(english)) return false;
  const digits = value => value.replace(/[০-৯]/g, d => String(d.charCodeAt(0) - 0x09e6))
    .replace(/(?<=\d),(?=\d{3}\b)/g, '').match(/\d+(?:\.\d+)?/g) || [];
  const expected = digits(source);
  const actual = digits(english);
  return !expected.length || expected.every(number => {
    const i = actual.indexOf(number);
    if (i < 0) return false;
    actual.splice(i, 1);
    return true;
  });
}

function needsReview(source, english) {
  // Do not introduce a negative statement into an affirmative utterance.
  if (/(?:\b(?:no|not|never|cannot|nothing|nobody|nowhere|without|unable)\b|n['’]t\b)/i.test(english) &&
      !/(?:^|\s)(?:না|নাই|নেই|নয়|নয়|করিনি|হয়নি|হয়নি|পাইনি|পারিনি|যাইনি|দিইনি|না।)(?=$|[\s।?!.,])/iu.test(source)) return true;
  if (/[০-৯0-9]/u.test(source) || /\d/.test(english) ||
      /\b(?:invoice|payment|cancel|transfer|amount|visa|account|deadline|address|loan)\b/i.test(english)) return true;
  // A capitalized destination or payee may be a transliteration, or an ASR
  // error. A spelling already present in the input needs no second approval.
  const names = /\b(?:to|from|near|for|at|in|via|with|towards|visit|contact|call|meet|ask|tell|reach)\s+([A-Z][a-zA-Z'-]+)/g;
  const known = new Set(source.toLowerCase().match(/[a-z'-]+/g));
  const subject = english.match(/^([A-Z][a-z]+)(?: [A-Z][a-z]+)? (?:is|was|will|has|can|said|went|called|sent|received)\b/);
  if (subject && !/^(?:This|It|That|He|She|There|Who|What|When|How|Where|Today|Tomorrow|Yesterday)$/.test(subject[1]) &&
      !known.has(subject[1].toLowerCase())) return true;
  for (const [, name] of english.matchAll(names)) {
    if (!known.has(name.toLowerCase())) return true;
  }
  return false;
}

module.exports = { normalizeBangla, validEnglish, needsReview, ambiguousCommand };
