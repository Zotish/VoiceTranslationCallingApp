package com.zotish.voicetranslate;

import java.io.*;
import android.content.res.AssetManager;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;
import javax.net.ssl.HttpsURLConnection;

// Immutable Apache-2.0 Alpha Cephei model, int8 conversion by bbbipul.
final class BanglaPack {
    private static final String BASE = "https://huggingface.co/bbbipul/vosk-small-streaming-bn-int8/resolve/"
            + "19d0fc5890941faab7b080a26b6821f3d456fbf1/";
    private static final String[] NAMES = {"tokens.txt", "decoder.onnx", "joiner.int8.onnx", "encoder.int8.onnx"};
    private static final int[] SIZES = {6252, 2093080, 259417, 26214060};
    private static final String[] HASHES = {
        "6f3a4d64d7da07e7dd7f3fd679e07607be3ec149d1b807726dbb8bbcc80a9fe1",
        "fc03e8ca154593b95748198a56de115d4e6048d97c41692f93dfefb05f3693b4",
        "2b2a22fbe5b79b0c900541f10cff1ac5518bd210e4c127cd647a31d8b286e25d",
        "8457d3a60b2baf0cf98079f3480ef7f192f62b0f7c6312dd181f9cf36869449a"
    };
    private final File dir;

    BanglaPack(File root) { dir = new File(root, "bangla-19d0fc58"); }

    String path(String name) { return new File(dir, name).getAbsolutePath(); }

    // The JNI recognizer is file-backed. Refresh these small, signed assets
    // locally on upgrade instead of treating them as downloaded model files.
    void vocabulary(AssetManager assets) throws IOException {
        for (String name : new String[]{"bn.vocab", "domain.txt"}) {
            try (InputStream in = assets.open("speech/" + name);
                 OutputStream out = new FileOutputStream(path(name))) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
            }
        }
    }

    boolean present() {
        for (int i = 0; i < NAMES.length; i++) {
            if (new File(dir, NAMES[i]).length() != SIZES[i]) return false;
        }
        return true;
    }

    boolean verified() throws IOException {
        for (int i = 0; i < NAMES.length; i++) {
            if (!valid(new File(dir, NAMES[i]), i)) return false;
        }
        return true;
    }

    private boolean valid(File file, int index) throws IOException {
        if (file.length() != SIZES[index]) return false;
        MessageDigest hash;
        try { hash = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new IOException(impossible); }
        byte[] buf = new byte[65536];
        try (InputStream in = new FileInputStream(file)) {
            int n;
            while ((n = in.read(buf)) != -1) hash.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : hash.digest()) hex.append(String.format(Locale.ROOT, "%02x", b & 255));
        return HASHES[index].contentEquals(hex);
    }

    void ensure(BooleanSupplier cancelled, IntConsumer progress) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Storage unavailable");
        for (int i = 0; i < NAMES.length; i++) {
            if (cancelled.getAsBoolean()) throw new InterruptedIOException();
            File target = new File(dir, NAMES[i]);
            if (valid(target, i)) continue;
            File partial = new File(dir, NAMES[i] + ".part");
            if (partial.length() >= SIZES[i] && !valid(partial, i)) partial.delete();
            if (partial.length() < SIZES[i]) download(i, partial, cancelled, progress);
            if (!valid(partial, i)) {
                partial.delete();
                throw new IOException("Damaged language pack");
            }
            if (!partial.renameTo(target)) throw new IOException("Cannot store language pack");
        }
    }

    private void download(int index, File partial, BooleanSupplier cancelled, IntConsumer progress) throws IOException {
        URL url = new URL(BASE + NAMES[index]);
        long offset = partial.length();
        for (int hop = 0; hop < 6; hop++) {
            if (cancelled.getAsBoolean()) throw new InterruptedIOException();
            String host = url.getHost().toLowerCase(Locale.ROOT);
            if (!url.getProtocol().equals("https") || !(host.equals("huggingface.co") ||
                    host.endsWith(".huggingface.co") || host.endsWith(".hf.co"))) {
                throw new IOException("Unexpected download location");
            }
            HttpsURLConnection c = (HttpsURLConnection)url.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(10000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Accept-Encoding", "identity");
            if (offset > 0) c.setRequestProperty("Range", "bytes=" + offset + "-");
            try {
                int code = c.getResponseCode();
                if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                    url = new URL(url, c.getHeaderField("Location"));
                    continue;
                }
                if (code == 200) offset = 0;
                else if (code != 206 || !String.valueOf(c.getHeaderField("Content-Range"))
                        .startsWith("bytes " + offset + "-")) throw new IOException("Download unavailable");
                try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(partial, offset > 0)) {
                    byte[] buffer = new byte[32768];
                    int count;
                    int last = -1;
                    while ((count = in.read(buffer)) != -1) {
                        if (cancelled.getAsBoolean()) throw new InterruptedIOException();
                        offset += count;
                        if (offset > SIZES[index]) throw new IOException("Invalid download length");
                        out.write(buffer, 0, count);
                        int percent = (int)(offset * 100 / SIZES[index]);
                        if (percent != last && index == 3) progress.accept(percent);
                        last = percent;
                    }
                    if (offset != SIZES[index]) throw new EOFException();
                }
                return;
            } finally { c.disconnect(); }
        }
        throw new IOException("Too many redirects");
    }
}
