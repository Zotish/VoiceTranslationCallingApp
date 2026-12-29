package com.zotish.voicetranslate;

import java.text.Normalizer;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// High-precision offline grammar for commands and delivery commitments.
// Require a complete parse. Never drop unknown words, recipients or qualifiers.
final class BanglaIntent {
    private static final Map<String, String> NOUNS = dictionary(
        "মিটিং", "meeting", "কল", "call", "বুকিং", "booking", "ফ্লাইট", "flight",
        "টিকিট", "ticket", "অর্ডার", "order", "অ্যাপয়েন্টমেন্ট", "appointment");
    private static final Map<String, String> ACTIONS = dictionary(
        "ক্যানসেল", "cancel", "ক্যান্সেল", "cancel", "বাতিল", "cancel", "কনফার্ম", "confirm",
        "চেঞ্জ", "change", "পরিবর্তন", "change", "রিশিডিউল", "reschedule");
    private static final Map<String, String> ITEMS = dictionary(
        "ইনভয়েস", "invoice", "ফাইল", "file", "রিপোর্ট", "report", "ইমেইল", "email",
        "মেসেজ", "message", "ডকুমেন্ট", "document", "লিংক", "link", "কোটেশন", "quote");
    private static final Map<String, String> PEOPLE = dictionary(
        "ক্লায়েন্টকে", "the client", "কাস্টমারকে", "the customer", "তোমাকে", "you",
        "আপনাকে", "you", "তোকে", "you", "ম্যানেজারকে", "the manager", "টিমকে", "the team");
    private static final Map<String, String> DAYS = dictionary(
        "আজ", "today", "আজকে", "today", "আগামীকাল", "tomorrow", "আগামিকাল", "tomorrow",
        "কাল", "tomorrow", "কালকে", "tomorrow");
    private static final Map<String, String> HOURS = dictionary(
        "এক","1", "দুই","2", "তিন","3", "চার","4", "পাঁচ","5", "ছয়","6",
        "সাত","7", "আট","8", "নয়","9", "দশ","10", "এগারো","11", "বারো","12");
    private static final Pattern COMMAND = Pattern.compile(
        "(?:(আজকের|আগামীকালের|আগামিকালের) )?(\\S+?)(?:টা|টি)? (\\S+) (?:করো|কোরো|করবেন|করুন)( না)?");
    private static final Pattern PERCEPTION = Pattern.compile(
        "(?:তুমি|আপনি|আপনে|তুই) (?:কি )?(আমাকে|আমাদের) (শুনতে|দেখতে) (?:পাচ্ছ|পাচ্ছো|পাচ্ছেন|পারছেন|পাইতেছ|পাইতেছেন)");
    private static final Pattern SCHEDULE = Pattern.compile(
        "(আজ|আজকে|কাল|কালকে|আগামীকাল) (সকালে|দুপুরে|বিকেলে|রাতে) (মিটিং|মৃত|মৃত্যুন|কল|ফ্লাইট) আছে");
    private static final Pattern MOVEMENT = Pattern.compile(
        "আমি (?:(আজ|আজকে|কাল|কালকে|আগামীকাল) )?(বাসায়|বাড়িতে|অফিসে|স্কুলে) (যাবো?|ফিরবো?)( না)?");
    private static final Pattern SEND = Pattern.compile(
        "আমি (?:(আজ|আজকে|আগামীকাল|আগামিকাল|কাল|কালকে) )?" +
        "(?:(সকাল|সকালে|দুপুর|দুপুরে|বিকেল|বিকেলে|রাত|রাতে) (\\S+?)টায় )?" +
        "(?:(\\S+কে) )?(\\S+?)(?:টা|টি)? পাঠাবো?( না)?");

    private static Map<String, String> dictionary(String... items) {
        Map<String, String> map = new HashMap<>();
        for (int i = 0; i < items.length; i += 2) map.put(normal(items[i]), items[i + 1]);
        return map;
    }

    private static String normal(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFC);
    }

    static String translate(String text) {
        String phrase = normal(text.trim().replaceFirst("[।.!]+$", ""));
        Matcher perception = PERCEPTION.matcher(phrase);
        if (perception.matches()) {
            return "Can you " + (perception.group(2).equals("শুনতে") ? "hear" : "see") +
                (perception.group(1).equals("আমাকে") ? " me?" : " us?");
        }
        Matcher movement = MOVEMENT.matcher(phrase);
        if (movement.matches()) {
            String day = DAYS.get(movement.group(1));
            String place = movement.group(2);
            String target = place.equals("অফিসে") ? "to the office" : place.equals("স্কুলে") ? "to school" : "home";
            return "I will " + (movement.group(4) == null ? "" : "not ") +
                (movement.group(3).startsWith("ফ") ? "return " : "go ") + target + (day == null ? "" : " " + day) + ".";
        }
        Matcher schedule = SCHEDULE.matcher(phrase);
        if (schedule.matches()) {
            String day = DAYS.get(schedule.group(1));
            String period = schedule.group(2);
            String part = period.equals("সকালে") ? "morning" : period.equals("রাতে") ? "night" : "afternoon";
            String event = NOUNS.get(schedule.group(3));
            // An ambiguous event is a private suggestion only. Keep the
            // original wording and require explicit speaker confirmation.
            if (event == null) event = "meeting";
            return "There is a " + event + " " + (day.equals("today") ? "this" : day) + " " + part + ".";
        }
        Matcher command = COMMAND.matcher(phrase);
        if (command.matches()) {
            String noun = NOUNS.get(command.group(2));
            String verb = ACTIONS.get(command.group(3));
            if (noun == null || verb == null) return null;
            String when = command.group(1) == null ? "the" :
                command.group(1).equals("আজকের") ? "today's" : "tomorrow's";
            return (command.group(4) == null ? "Please " : "Please do not ") + verb + " " + when + " " + noun + ".";
        }
        Matcher send = SEND.matcher(phrase);
        if (!send.matches()) return null;
        String day = DAYS.get(send.group(1));
        String period = send.group(2);
        String person = PEOPLE.get(send.group(4));
        String item = ITEMS.get(send.group(5));
        if (item == null || (send.group(4) != null && person == null)) return null;
        String at = "";
        if (period != null) {
            String hour = HOURS.get(send.group(3));
            if (hour == null) return null;
            boolean twelve = hour.equals("12");
            int h = Integer.parseInt(hour);
            boolean night = period.startsWith("রাত");
            boolean am = period.startsWith("সকাল") || (night && (twelve || h <= 4));
            if ((period.startsWith("সকাল") && twelve) ||
                (period.startsWith("দুপুর") && !twelve && h > 4) ||
                (period.startsWith("বিকেল") && (h < 2 || h > 6)) ||
                (night && h > 4 && h < 7)) return null;
            at = " at " + hour + (am ? " AM" : " PM");
        }
        return (send.group(6) == null ? "I will" : "I will not") + " send the " + item +
            (person == null ? "" : " to " + person) + (day == null ? "" : " " + day) + at + ".";
    }
}
