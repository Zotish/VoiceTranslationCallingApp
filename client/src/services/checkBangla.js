// ML Kit output is never sent to the server for review. Keep risky
// translations on the speaker's phone until they explicitly approve.
export function checkBanglaPhrase(original, translated) {
  if (!/[a-z]/i.test(translated)) return 'repeat';
  // A time followed by an implausible noun can be an ASR error. Never
  // silently replace it with a guessed meeting, person or destination.
  if (/(?:সকালে|বিকেলে|দুপুরে|রাতে)\s+মৃত(?:্যুন)?\s+আছে/u.test(original)) return 'repeat';
  const negative = /(?:^|[\s\p{P}])(?:না|নেই|নাই|করিনি|করোনা|কোরোনা|করবেননা|হয়নি)(?=$|[\s\p{P}])/u.test(original);
  if (negative && !/\b(?:no|not|never|cannot|without|avoid)\b|n['’]t\b/i.test(translated)) return 'repeat';
  if (negative || /[০-৯0-9]/.test(original) || /\d/.test(translated) ||
      /\b(?:to|from|at|near|for|with|meet|call|in)\s+[A-Z][\w'-]+/.test(translated) ||
      /\b(?:invoice|payment|cancel|transfer|amount|visa|account|deadline|address)\b/i.test(translated) ||
      /(?:ইনভ|ইন্ভ|ক্যানসেল|ক্যান্সেল|বাতিল|স্থগিত|রিশিডিউল|টাকা|ক্লায়েন্ট|ক্লায়েন্ট|ঠিকানা|ভিসা|পেমেন্ট|মৃত|ঋণ|লোন)/u.test(original)) return 'review';
  return 'send';
}
