# Retain tree shaking but avoid optimizing reflective ML Kit and JNI paths.
-dontoptimize
# Native JNI looks up model fields and constructors by name.
-keep class com.k2fsa.sherpa.onnx.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
