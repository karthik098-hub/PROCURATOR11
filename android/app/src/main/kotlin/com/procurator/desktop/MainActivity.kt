package com.procurator.desktop

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private val prefsName = "procurator_android_prefs"
    private val keyServerUrl = "server_url"

    private val postNotificationLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
            notifyPermissionsChanged()
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NotificationChannelHelper.ensureChannels(this)
        handleLaunchIntent(intent)

        val root = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.allowFileAccess = false
            settings.allowContentAccess = false

            addJavascriptInterface(ProcuratorNativeBridge(this@MainActivity), "ProcuratorNativeNotifications")

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    return when (uri.scheme?.lowercase()) {
                        "http", "https" -> false
                        "procurator" -> {
                            handleDeepLinkUri(uri)
                            true
                        }
                        else -> true
                    }
                }
            }
        }

        val configBtn = Button(this).apply {
            text = "LAN URL"
            textSize = 11f
            alpha = 0.72f
            setOnClickListener { showServerUrlDialog() }
        }
        val btnParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.END
            marginEnd = 16
            bottomMargin = 16
        }

        root.addView(webView)
        root.addView(configBtn, btnParams)
        setContentView(root)

        val savedUrl = getConfiguredServerUrl()
        if (savedUrl.isNullOrBlank()) {
            showServerUrlDialog()
        } else {
            webView.loadUrl(savedUrl)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLaunchIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        notifyPermissionsChanged()
    }

    private fun handleLaunchIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme?.equals("procurator", ignoreCase = true) == true) {
            handleDeepLinkUri(data)
        }
    }

    private fun handleDeepLinkUri(uri: Uri) {
        val sid = uri.getQueryParameter("sid")?.takeIf { it.matches(Regex("^[A-Za-z0-9_-]{4,64}$")) }
        val route = uri.getQueryParameter("route")
        val target = sid ?: route ?: return
        NotificationScheduleStore.setPendingDeepLink(applicationContext, target)
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('procurator:native-notification-opened'));",
                    null
                )
            }
        }
    }

    private fun notifyPermissionsChanged() {
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('procurator:native-permissions-changed'));",
                    null
                )
            }
        }
    }

    private fun getConfiguredServerUrl(): String? {
        val prefs = getSharedPreferences(prefsName, Context.MODE_PRIVATE)
        return prefs.getString(keyServerUrl, "http://127.0.0.1:3000")
    }

    private fun saveServerUrl(url: String) {
        getSharedPreferences(prefsName, Context.MODE_PRIVATE)
            .edit()
            .putString(keyServerUrl, url)
            .apply()
    }

    private fun showServerUrlDialog() {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 24, 48, 12)
        }
        val label = TextView(this).apply {
            text = "Enter your local Procurator server or LAN Sync desktop address (e.g. http://192.168.1.25:3000):"
        }
        val input = EditText(this).apply {
            setText(getConfiguredServerUrl() ?: "http://127.0.0.1:3000")
        }
        layout.addView(label)
        layout.addView(input)

        AlertDialog.Builder(this)
            .setTitle("Procurator Connection")
            .setView(layout)
            .setPositiveButton("Connect") { _, _ ->
                val raw = input.text.toString().trim()
                val valid = if (raw.startsWith("http://") || raw.startsWith("https://")) raw else "http://$raw"
                saveServerUrl(valid)
                webView.loadUrl(valid)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    fun requestPostNotificationsPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            postNotificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        return granted
    }

    fun requestExactAlarmPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        if (am.canScheduleExactAlarms()) return true
        val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
            data = Uri.parse("package:$packageName")
        }
        startActivity(intent)
        return false
    }

    fun openAppNotificationSettings(): Boolean {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        }
        startActivity(intent)
        return true
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }
}

class ProcuratorNativeBridge(private val activity: MainActivity) {
    private val appContext = activity.applicationContext

    @JavascriptInterface
    fun syncSchedules(jsonStr: String): String {
        val prev = NotificationScheduleStore.loadPayload(appContext)
        val next = NotificationScheduleStore.savePayloadJson(appContext, jsonStr)
            ?: return JSONObject().apply {
                put("ok", false)
                put("error", "INVALID_SCHEDULE_PAYLOAD")
            }.toString()
        val count = ProcuratorAlarmScheduler.syncAll(appContext, prev, next)
        return ProcuratorAlarmScheduler.buildSyncResultJson(count, appContext)
    }

    @JavascriptInterface
    fun getPermissionState(): String {
        val nm = NotificationManagerCompat.from(appContext)
        val postGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val notificationsEnabled = nm.areNotificationsEnabled()
        val canExact = ProcuratorAlarmScheduler.canUseExactAlarms(appContext)

        return JSONObject().apply {
            put("platform", "android")
            put("sdkInt", Build.VERSION.SDK_INT)
            put("postNotificationsGranted", postGranted && notificationsEnabled)
            put("notificationsEnabled", notificationsEnabled)
            put("canScheduleExactAlarms", canExact)
            put("requiresExactOptIn", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        }.toString()
    }

    @JavascriptInterface
    fun requestPostNotifications(): Boolean {
        var result = false
        activity.runOnUiThread {
            result = activity.requestPostNotificationsPermission()
        }
        return result
    }

    @JavascriptInterface
    fun requestExactAlarmAccess(): Boolean {
        activity.runOnUiThread {
            activity.requestExactAlarmPermission()
        }
        return ProcuratorAlarmScheduler.canUseExactAlarms(appContext)
    }

    @JavascriptInterface
    fun openNotificationSettings(): Boolean {
        activity.runOnUiThread {
            activity.openAppNotificationSettings()
        }
        return true
    }

    @JavascriptInterface
    fun scheduleTestNotification(delaySeconds: Int): String {
        val desc = ProcuratorAlarmScheduler.scheduleTestInSeconds(appContext, delaySeconds)
        return JSONObject().apply {
            put("ok", true)
            put("scheduleId", desc.id)
            put("scheduledAtUtcMs", desc.scheduledAtUtcMs)
            put("canScheduleExact", ProcuratorAlarmScheduler.canUseExactAlarms(appContext))
        }.toString()
    }

    @JavascriptInterface
    fun cancelTestNotification(): Boolean {
        ProcuratorAlarmScheduler.cancelTestNotification(appContext)
        return true
    }

    @JavascriptInterface
    fun consumePendingActions(): String {
        return NotificationScheduleStore.consumePendingActionsJson(appContext)
    }

    @JavascriptInterface
    fun consumePendingDeepLink(): String {
        return NotificationScheduleStore.consumePendingDeepLink(appContext)
    }
}
