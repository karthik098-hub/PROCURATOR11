# Keep @JavascriptInterface bridge methods intact
-keepattributes *Annotation*
-keepclassmembers class com.procurator.desktop.ProcuratorNativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
