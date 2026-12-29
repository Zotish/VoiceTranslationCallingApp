const { normalizeBangla } = require('./bangla');

// Exact slot grammars only. Do not complete truncated phrases or infer a missing
// person, place or amount. Ambiguous phonetic alternatives need confirmation.
const dictionary = obj => new Map(Object.entries(obj).map(([key, val]) => [key.normalize(), val]));
const destinations = dictionary({ বাসায়: 'home', বাড়িতে: 'home', ঘরে: 'home', অফিসে: 'to the office',
  স্কুলে: 'to school', কাজে: 'to work', দেশে: 'back to my country', বাজারে: 'to the market' });
const days = dictionary({ আজ: 'today', আজকে: 'today', কাল: 'tomorrow', কালকে: 'tomorrow',
  আগামীকাল: 'tomorrow', পরশু: 'the day after tomorrow' });
const items = dictionary({ ফাইল: 'file', রিপোর্ট: 'report', ইমেইল: 'email', ডকুমেন্ট: 'document',
  মেসেজ: 'message', লিংক: 'link', ইনভয়েস: 'invoice', invoice: 'invoice', email: 'email', file: 'file', report: 'report' });
const people = dictionary({ ক্লায়েন্টকে: 'the client', কাস্টমারকে: 'the customer', তোমাকে: 'you',
  আপনাকে: 'you', ম্যানেজারকে: 'the manager', টিমকে: 'the team', 'client কে': 'the client' });
const events = dictionary({ meeting: 'meeting', call: 'call', মিটিং: 'meeting', কল: 'call', অর্ডার: 'order',
  বুকিং: 'booking', ফ্লাইট: 'flight', টিকিট: 'ticket', অ্যাপয়েন্টমেন্ট: 'appointment' });
const actions = dictionary({ ক্যানসেল: 'cancel', ক্যান্সেল: 'cancel', বাতিল: 'cancel', cancel: 'cancel',
  কনফার্ম: 'confirm', confirm: 'confirm', রিশিডিউল: 'reschedule', reschedule: 'reschedule' });
const hours = 'এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো'.normalize().split(' ');
const clock = (when, number) => {
  const h = hours.indexOf(number) + 1;
  if (!h) return null;
  if (/^সকাল/.test(when)) return h === 12 ? null : h+' AM';
  if (/^দুপুর/.test(when)) return h > 4 && h !== 12 ? null : h+' PM';
  if (/^বিকেল/.test(when)) return h < 2 || h > 6 ? null : h+' PM';
  if (/^রাত/.test(when)) return h === 12 || h <= 4 ? h+' AM' : h >= 7 ? h+' PM' : null;
  return null;
};

function conversation(raw) {
  const text = normalizeBangla(raw).replace(/[।.!?,]+$/u, '').replace(/\s+/g, ' ').toLowerCase()
    .replace(/(?:কেন্শেল|কানশেল|কেনশেল|ক্যানশেল|ক্যন্সেল),? (?:কোরোনা|করোনা)$/u, 'cancel করো না');
  const result = (english, review = false) => ({ text: english, translated: true, review });
  let m = text.match(/^(?:(?:তুমি|আপনি|আপনে|তুই) )?(?:কি )?(আমাকে|আমাদের|তাকে) (শুনতে|দেখতে) (?:পাচ্ছ|পাচ্ছো|পাচ্ছেন|পারছ|পারছেন|পাইতেছ|পাইতেছেন|পারতেছ|পারতেছেন|পাতছো|পাত্ছো|পাচছো|পাতছ)$/u);
  if (m) return result('Can you ' + (m[2] === 'শুনতে' ? 'hear' : 'see') + ' ' +
    ({ আমাকে:'me', আমাদের:'us', তাকে:'them' })[m[1]] + '?');
  m = text.match(/^(?:তুমি|আপনি|আপনে) কেমন (?:আছ|আছো|আছেন|আছিস)$/u);
  if (m) return result('How are you?');
  m = text.match(/^(আজ|আজকে|গতকাল) (?:তোমার|আপনার|তোর) (দিন|মিটিং|meeting|কাজ|ক্লাস)(?:টা)? কেমন (?:গেল|গেলো|গেছে|গেছিল|গালো)$/u);
  if (m) return result('How was your ' + ({দিন:'day',মিটিং:'meeting',meeting:'meeting',কাজ:'work',ক্লাস:'class'})[m[2]] +
    (m[1] === 'গতকাল' ? ' yesterday?' : ' today?'));
  if (/\?$/.test(raw.trim())) return null;
  m = text.match(/^(আজ|আজকে|কাল|কালকে|আগামীকাল) (সকালে?|দুপুরে?|বিকেলে?|রাতে?)(?: (\S+?)টা(?:য়)?)? (meeting|কল|কনফারেন্স|মৃত|মৃতু|মৃত্যুন|মিতুন) আছে$/u);
  if (m) {
    const time = m[3] ? clock(m[2], m[3]) : null;
    if (m[3] && !time) return null;
    const period = /^সকাল/.test(m[2]) ? 'morning' : /^রাত/.test(m[2]) ? 'night' : 'afternoon';
    const what = m[4] === 'কল' ? 'call' : m[4] === 'কনফারেন্স' ? 'conference' : 'meeting';
    const when = time ? days.get(m[1]) + ' at ' + time : (days.get(m[1]) === 'today' ? 'this' : 'tomorrow') + ' ' + period;
    return result('There is a ' + what + ' ' + when + '.', true);
  }
  m = text.match(/^(?:আমি )?(টাকা|পেমেন্ট|payment|ফাইল|file) (পেয়েছি|পাইনি)$/u);
  if (m) {
    const thing = m[1] === 'টাকা' ? 'money' : /ফাইল|file/.test(m[1]) ? 'file' : 'payment';
    return result((m[2] === 'পাইনি' ? 'I have not received the ' : 'I received the ') + thing + '.', true);
  }
  m = text.match(/^আমি (?:(\S+) )?(\S+) (যাব|যাবো|ফিরব|ফিরবো|আসব|আসবো)( না)?$/u);
  if (m && destinations.has(m[2]) && (!m[1] || days.has(m[1]))) {
    const verb = m[3].startsWith('য') ? 'go' : m[3].startsWith('ফ') ? 'return' : 'come';
    return result('I will ' + (m[4] ? 'not ' : '') + verb + ' ' + destinations.get(m[2]) +
      (m[1] ? ' ' + days.get(m[1]) : '') + '.', !!m[4]);
  }
  m = text.match(/^(?:(আজকের|আগামীকালের) )?(\S+?)(?: ?টা|টি)? (\S+) (?:করো|কোরো|করবেন|করুন)( না)?$/u);
  if (m && actions.has(m[3])) {
    const noun = events.get(m[2]) || (/^(?:মৃদুতা|মিটিন|মৃদুনা|মিটু|মিটুতা)$/.test(m[2]) ? 'meeting' : null);
    if (noun) return result('Please ' + (m[4] ? 'do not ' : '') + actions.get(m[3]) + ' ' +
      (!m[1] ? 'the' : m[1] === 'আজকের' ? "today's" : "tomorrow's") + ' ' + noun + '.', true);
  }
  // Use phonetic business vocabulary only within an entire delivery clause.
  // The original ASR remains visible alongside the proposed translation.
  const delivery = text.replace(/(দুপুর|সকাল|বিকেল|রাত)(ে?) (\S+?)তাজ /u, '$1$2 $3টায় ')
    .replace(/ (?:ক্লাজেন্টকে|লাজেন্টকে|লাজেন তকে|লাজেন ত্বকে|ক্লাজেন ত্বকে) /u, ' ক্লায়েন্টকে ')
    .replace(/ (?:ইন্ভয়েশ|ইন ভাজেশ|ইনভোশ|ইনভোজেশ|ইনভোস্ট|ইনভোস) /u, ' invoice ')
    .replace(/ পা[ঠথ]া[বভ]ো?(?= না$|$)/u, ' পাঠাব');
  m = delivery.match(/^আমি (?:(আজ|আজকে|কাল|কালকে|আগামীকাল) )?(?:(সকালে?|দুপুরে?|বিকেলে?|রাতে?) (\S+?)টা(?:য়)? )?(?:(client কে|\S+কে|(?:ক্লাজেন|লাজেন) (?:ত্বকে|তোকে)) )?(\S+?)(?:টা|টি)? পাঠাবো?( না)?$/u);
  if (m) {
    const at = m[2] && clock(m[2],m[3]);
    const receiver = people.get(m[4]) || (/^(?:ক্লাজেন|লাজেন) (?:ত্বকে|তোকে)$/.test(m[4]) ? 'the client' : null);
    const item = items.get(m[5]) || (/^(?:ইনভোস্ট|ইনভোজেশ|ইনভোজ|ইনভোস)$/.test(m[5]) ? 'invoice' : null);
    if (!item || (m[4] && !receiver) || (m[2] && !at)) return null;
    return result('I will ' + (m[6] ? 'not ' : '') + 'send the ' + item +
      (receiver ? ' to ' + receiver : '') + (m[1] ? ' ' + days.get(m[1]) : '') + (at ? ' at ' + at : '') + '.', true);
  }
  return null;
}

function englishConversation(raw) {
  // Complete clauses only. Do not collapse a yes/no question into a statement.
  const text = raw.trim().toLowerCase().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
  const who = { you: 'আপনাকে', him: 'তাকে', her: 'তাকে', them: 'তাদেরকে' };
  const m = text.match(/^(?:(yes|no)[.,]? )?i (can|cannot|can't|can’t) (hear|see) (you|him|her|them)( clearly)?$/);
  if (m) {
    const negative = m[2] !== 'can';
    if (m[1] && (m[1] === 'yes') === negative) return null;
    return (m[1] ? (negative ? 'না, ' : 'হ্যাঁ, ') : '') + 'আমি ' + who[m[4]] +
      (m[5] ? ' স্পষ্টভাবে' : '') + (m[3] === 'hear' ? ' শুনতে' : ' দেখতে') +
      (negative ? ' পাচ্ছি না।' : ' পাচ্ছি।');
  }
  const report = text.match(/^my (day|meeting|trip|flight|call) was (good|great|bad|wonderful|fine)(?:[.,!] (thank you|thanks))?$/);
  if (!report) return null;
  const subject = { day: 'দিনটা', meeting: 'মিটিংটা', trip: 'ভ্রমণটা', flight: 'ফ্লাইটটা', call: 'কলটা' };
  const tone = { good: 'ভালো', great: 'দারুণ', bad: 'খারাপ', wonderful: 'চমৎকার', fine: 'ভালো' };
  return 'আমার ' + subject[report[1]] + ' ' + tone[report[2]] + ' ছিল।' + (report[3] ? ' ধন্যবাদ।' : '');
}

function uncertain(text) {
  return /(?:মৃত(?:্যুন|ু)?|মৃদুতা|বাশাজ|মিটুতা|মিটুটা|লাজেন)(?=\s|[।?!.,]|$)/u.test(text) ||
    /(?:ফাইল গাছ|অফিসের জাম|ত্বকে ইনভ|ইনভোজ|ইনভোস|মৃদু না ক্যানসেল|মিতুন আছে)/u.test(text) ||
    /(?:ত্বকে|পাথাবো|ইন্ভয়েশ|ইনভোস্ট|ইনভোজেশ|কানশেল|কেন্শেল)/u.test(text);
}

module.exports = { conversation, uncertain, englishConversation };
