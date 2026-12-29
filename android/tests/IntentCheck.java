package com.zotish.voicetranslate;

// Pure JVM regression check. No network, microphone, model, or Android runtime.
public final class IntentCheck {
    static void check(String speech, String expected) {
        String text = BanglaWords.normalize(speech);
        String actual = BanglaIntent.translate(text);
        if (!java.util.Objects.equals(expected, actual)) throw new AssertionError(text + " -> " + actual);
    }

    public static void main(String[] args) {
        check("আজকের মৃদুতা ক্যানসেল করো না", "Please do not cancel today's meeting.");
        check("আজকের কলটা কনফার্ম করো", "Please confirm today's call.");
        check("আগামীকালের ফ্লাইট পরিবর্তন করবেন না", "Please do not change tomorrow's flight.");
        check("আমি কাল দুপুরে তিনটা লাজেন তোকে ইনভোস্ট পাঠাব", "I will send the invoice to the client tomorrow at 3 PM.");
        check("আমি আজ সকালে দশটায় তোমাকে ফাইলটা পাঠাবো না", "I will not send the file to you today at 10 AM.");
        check("আমি আগামীকাল বিকেলে পাঁচটায় টিমকে রিপোর্ট পাঠাব", "I will send the report to the team tomorrow at 5 PM.");
        check("আমি কালকে ক্লায়েন্টকে ফাইল পাঠাবো", "I will send the file to the client tomorrow.");
        check("আমি রাত একটায় ফাইল পাঠাব", "I will send the file at 1 AM.");
        check("আমি বিকেলে দশটায় ফাইল পাঠাব", null);
        check("আমি রাহুলকে ফাইল পাঠাবো", null);
        check("আমি কাল টাকা পাঠাবো", null);
        check("কালকের ফ্লাইট বাতিল করুন", null);
        check("আজকের কলটা ক্যানসেল করো না প্লিজ", null);
        check("মিটিংটা বাতিল করবেন না?", null);
        check("আমি কালকে বাসায় যামু", "I will go home tomorrow.");
        check("আমি আজ অফিসে ফিরমু না", "I will not return to the office today.");
        check("আপনি কি আমাদের দেখতে পাচ্ছেন", "Can you see us?");
        check("তুমি কি আমাকে শুনতে পাচ্ছ", "Can you hear me?");
        check("কালকে সকালে মিটিং আছে", "There is a meeting tomorrow morning.");
        check("আজকে বিকেলে কল আছে", "There is a call this afternoon.");
        check("কালকে সকালে মৃত ব্যক্তি আছে", null);
        check("আমি কালকে বাসা থেকে যাব", null);
        System.out.println("Intent and fallback checks passed");
    }
}
