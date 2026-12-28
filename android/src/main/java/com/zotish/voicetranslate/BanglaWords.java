package com.zotish.voicetranslate;

import java.text.Normalizer;
import java.util.regex.Pattern;

final class BanglaWords {
    private static final Pattern CLOSED = Pattern.compile("(?:^| )(?:না|নেই|নাই|পাচ্ছ|পাচ্ছো|আছেন|আছো|কেমন গেল)$");
    private static final Pattern IMPERATIVE = Pattern.compile("(?:^| )(?:কর|কোরো|করো|করবেন|দাও|দিন|পাঠাও|পাঠাব|যাব|যামু|যাও)$");

    static int endFrames(String text) {
        if (CLOSED.matcher(text).find()) return 3;
        return IMPERATIVE.matcher(text).find() ? 9 : 6;
    }

    static String normalize(String transcript) {
        String text = Normalizer.normalize(transcript.trim(), Normalizer.Form.NFC);
        // Limit phonetic alternatives to the surrounding domain. A name or
        // possible payment must still be reviewed locally before it is sent.
        if (text.matches(".*(?:ক্যানসেল|ক্যান্সেল|বাতিল|স্থগিত|রিশিডিউল).*")) {
            text = text.replaceAll("(?<!\\S)(?:মৃদুতা|মৃদুনা|মিটিনটা)(?= (?:ক্যানসেল|ক্যান্সেল|বাতিল|স্থগিত|রিশিডিউল))", "মিটিংটা");
        }
        if (text.matches(".*(?:পাঠা|পাঠি|দেও|দেব|পেয়ে|পেয়|ইমেইল).*")) {
            text = text.replaceAll("(?<!\\S)(?:ইনভোস্ট|ইনভোজেশ|ইনভোজ|ইনভোস|ইনভয়েজ)(?!\\S)", "ইনভয়েস");
            if (text.matches(".*(?:ইনভয়েস|ইনভয়েস|ফাইল|রিপোর্ট|মেসেজ|ইমেইল).*")) {
                text = text.replaceAll("(?<!\\S)(?:ক্লাজেন|ক্লাজেন্ট|লাজেন) ?(?:তোকে|ত্বকে|টকে|কে)(?!\\S)", "ক্লায়েন্টকে");
                text = text.replaceAll("(সকালে|দুপুরে|বিকেলে|রাতে) (এক|দুই|তিন|চার|পাঁচ|ছয়|সাত|আট|নয়|দশ|এগারো|বারো)টা (?=ক্লায়েন্টকে)", "$1 $2টায় ");
            }
        }
        return text.replaceAll("(?<!\\S)যামু(?!\\S)", "যাব")
            .replaceAll("(?<!\\S)ফিরমু(?!\\S)", "ফিরব")
            .replaceAll("(?<!\\S)করমু(?!\\S)", "করব");
    }
}
