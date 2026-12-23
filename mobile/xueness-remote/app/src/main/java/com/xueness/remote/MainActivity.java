package com.xueness.remote;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import android.view.DisplayCutout;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebHistoryItem;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.io.OutputStream;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Xueness 遥控: pairs with one computer by its QR code, then shows that computer's Xueness phone page in a WebView.
 * Everything runs on the computer; this app keeps the encrypted pairing, pins the computer's certificate, picks a
 * reachable address (LAN first, then Tailscale) and hands the page photos from the camera or the gallery.
 */
public final class MainActivity extends Activity {
    private static final int REQ_FILES = 11;
    private static final int REQ_CAMERA = 12;
    private static final int REQ_CAMERA_PERMISSION = 13;
    private static final int REQ_SCAN = 14;
    private static final int REQ_SCAN_PERMISSION = 15;
    private static final int REQ_INSTALL_PERMISSION = 16;
    private static final int REQ_SAVE_FILE = 17;
    private static final int MAX_NATIVE_SAVE_BASE64_CHARS = 32 * 1024 * 1024;
    private static final long PHOTO_MAX_AGE_MS = 60L * 60L * 1000L;
    private static final int MAX_CAPTURED_PHOTO_PX = 2048;
    private static final long RESUME_CHECK_COOLDOWN_MS = 3000L;
    private static final long RENDER_CRASH_LOOP_WINDOW_MS = 10000L;
    private static final long BACK_DISPATCH_TIMEOUT_MS = 400L;
    private static final String JS_HANDLE_BACK =
        "(function(){try{return typeof window.__xnHandleBack==='function'&&window.__xnHandleBack()===true;}catch(e){return false;}})()";
    private static final String[] ALLOWED_IMAGE_MIME_TYPES = {
        "image/jpeg", "image/png", "image/gif", "image/webp"
    };

    private final ExecutorService io = Executors.newCachedThreadPool();
    private final AtomicInteger requestGen = new AtomicInteger(0);
    private volatile Remote.Cancellation activeCancellation;
    private volatile Remote.Cancellation resumeCancellation;
    private volatile Remote.Cancellation updateCheckCancel;
    private volatile Remote.Cancellation updateDownloadCancel;
    private boolean updateCheckInFlight;
    private boolean updateDownloadInFlight;
    private AppUpdater.ReleaseInfo availableUpdate;
    private AlertDialog updateProgressDialog;
    private Uri pendingInstallApkUri;
    private byte[] pendingSaveBytes;
    private String pendingSaveName;

    private PairingStore store;
    private PairingStore.Pairing pairing;
    private String origin;
    private boolean clearHistoryOnLoad;
    private boolean initialized;
    private boolean panelBusy;
    private long lastOpenedAtMs;
    private long lastRenderCrashMs;
    private int mainFrame403RetryCount;

    private FrameLayout root;
    private LinearLayout webContainer;
    private LinearLayout connectionBar;
    private View connectionDivider;
    private TextView connectionDot;
    private TextView connectionLabel;
    private TextView connectionAction;
    private WebView web;
    private ScrollView panelScroll;
    private LinearLayout panel;
    private LinearLayout plate;
    private OrbitView orbit;
    private TextView titleView;
    private TextView stateLine;
    private TextView status;
    private LinearLayout steps;
    /** What the page may show about the connection (name, network, app version): nothing secret. */
    private volatile String connectionInfo = "";
    /** The page's own background while it is on screen; 0 leaves the app's colours. */
    private int pageBackground;
    private boolean pageDark;
    private Button scan, paste, retry, cancelBtn, forget, checkUpdateBtn;

    private ValueCallback<Uri[]> fileCallback;
    private Uri pendingPhoto;
    private boolean captureAfterPermission;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private OnBackInvokedCallback backCallback;
    private boolean backCallbackRegistered;
    private boolean backDispatchInFlight;
    private int backDispatchSeq;
    private Runnable backDispatchTimeout;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = new PairingStore(this);
        io.execute(() -> {
            PhotoProvider.cleanupOldPhotos(getApplicationContext(), PHOTO_MAX_AGE_MS);
            UpdateProvider.cleanupUpdates(getApplicationContext(), null);
        });
        buildViews();
        initBackCallback();
        // Always load stored pairing BEFORE inspecting any external deep link so a bad/cancelled link never hides it.
        pairing = store.load();
        if (!openLinkFrom(getIntent())) {
            start();
        }
        maybeAutoCheckForUpdate();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openLinkFrom(intent);
    }

    @Override protected void onResume() {
        super.onResume();
        if (pairing != null && origin != null && webContainer != null && webContainer.getVisibility() == View.VISIBLE && !panelBusy) {
            if (SystemClock.elapsedRealtime() - lastOpenedAtMs >= RESUME_CHECK_COOLDOWN_MS) {
                checkReachabilityOnResume();
            }
        }
        maybeAutoCheckForUpdate();
    }

    @Override public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyThemeColors();
    }

    @Override protected void onDestroy() {
        nextRequestGen();
        cancelResumeCheck();
        cancelUpdateOperations();
        dismissUpdateProgressDialog();
        pendingInstallApkUri = null;
        pendingSaveBytes = null;
        pendingSaveName = null;
        cancelPendingBackDispatch();
        updateBackNavigation(false);
        deliver(null);
        if (pendingPhoto != null) {
            PhotoProvider.deletePhoto(getApplicationContext(), pendingPhoto);
            pendingPhoto = null;
        }
        try {
            CookieManager.getInstance().removeSessionCookies(null);
        } catch (Exception ignored) {
        }
        io.shutdownNow();
        if (web != null) {
            web.stopLoading();
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    // ---- back navigation ----------------------------------------------------------------------------------------

    private void initBackCallback() {
        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = this::handleWebBack;
        }
    }

    private void updateBackNavigation(boolean intercept) {
        if (Build.VERSION.SDK_INT < 33 || backCallback == null) return;
        if (intercept && !backCallbackRegistered) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
            backCallbackRegistered = true;
        } else if (!intercept && backCallbackRegistered) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
            backCallbackRegistered = false;
        }
    }

    private void cancelPendingBackDispatch() {
        backDispatchInFlight = false;
        backDispatchSeq++;
        if (backDispatchTimeout != null) {
            mainHandler.removeCallbacks(backDispatchTimeout);
            backDispatchTimeout = null;
        }
    }

    private boolean canWebGoBackWithinOrigin() {
        if (web == null || origin == null || !web.canGoBack()) return false;
        WebBackForwardList list = web.copyBackForwardList();
        if (list == null) return false;
        int index = list.getCurrentIndex();
        if (index <= 0 || index >= list.getSize()) return false;
        WebHistoryItem prev = list.getItemAtIndex(index - 1);
        return prev != null && isSameOrigin(prev.getUrl(), origin);
    }

    private void fallbackWebBack() {
        if (isFinishing() || isDestroyed()) return;
        if (webContainer != null && webContainer.getVisibility() == View.VISIBLE && web != null) {
            if (canWebGoBackWithinOrigin()) web.goBack();
            else moveTaskToBack(true);
        }
    }

    private void handleWebBack() {
        if (isFinishing() || isDestroyed()) return;
        if (webContainer == null || webContainer.getVisibility() != View.VISIBLE || web == null) return;
        if (origin == null || !isSameOrigin(web.getUrl(), origin)) {
            fallbackWebBack();
            return;
        }
        if (backDispatchInFlight) return;

        final WebView targetWeb = web;
        final int seq = ++backDispatchSeq;
        backDispatchInFlight = true;
        Runnable timeout = () -> {
            if (seq != backDispatchSeq || !backDispatchInFlight) return;
            cancelPendingBackDispatch();
            if (web == targetWeb) fallbackWebBack();
        };
        backDispatchTimeout = timeout;
        mainHandler.postDelayed(timeout, BACK_DISPATCH_TIMEOUT_MS);

        try {
            targetWeb.evaluateJavascript(JS_HANDLE_BACK, result -> {
                if (seq != backDispatchSeq) return;
                cancelPendingBackDispatch();
                if (isFinishing() || isDestroyed() || web != targetWeb) return;
                if (webContainer == null || webContainer.getVisibility() != View.VISIBLE) return;
                if ("true".equals(result == null ? "" : result.trim())) return;
                fallbackWebBack();
            });
        } catch (RuntimeException e) {
            cancelPendingBackDispatch();
            fallbackWebBack();
        }
    }

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (webContainer != null && webContainer.getVisibility() == View.VISIBLE && web != null) {
            handleWebBack();
        } else {
            super.onBackPressed();
        }
    }

    // ---- request generation & cancellation ----------------------------------------------------------------------

    private int nextRequestGen() {
        Remote.Cancellation prev = activeCancellation;
        activeCancellation = null;
        if (prev != null) prev.cancel();
        cancelResumeCheck();
        return requestGen.incrementAndGet();
    }

    private Remote.Cancellation beginCancellation() {
        Remote.Cancellation cancel = new Remote.Cancellation();
        activeCancellation = cancel;
        return cancel;
    }

    private void cancelResumeCheck() {
        Remote.Cancellation prev = resumeCancellation;
        resumeCancellation = null;
        if (prev != null) prev.cancel();
    }

    private boolean isCurrentUi(int gen) {
        return gen == requestGen.get() && !isFinishing() && !isDestroyed();
    }

    // ---- screens & theming --------------------------------------------------------------------------------------

    private Button button(int labelRes, View.OnClickListener action) {
        Button btn = new Button(this);
        btn.setText(labelRes);
        btn.setAllCaps(false);
        btn.setOnClickListener(action);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(8);
        btn.setLayoutParams(params);
        return btn;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private String displayName(String name) {
        return name == null || name.isEmpty() ? getString(R.string.default_computer_name) : name;
    }

    private void buildViews() {
        root = new FrameLayout(this);
        attachInsetsListener(root);

        webContainer = new LinearLayout(this);
        webContainer.setOrientation(LinearLayout.VERTICAL);
        webContainer.setVisibility(View.GONE);

        buildConnectionBar();
        webContainer.addView(connectionBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        connectionDivider = new View(this);
        webContainer.addView(connectionDivider, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(1))));

        web = createWebView();
        webContainer.addView(web, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        root.addView(webContainer, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        panelScroll = new ScrollView(this);
        panelScroll.setFillViewport(true);
        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER_HORIZONTAL);
        panel.setPadding(dp(20), dp(20), dp(20), dp(28));

        plate = Look.plate(this);
        orbit = new OrbitView(this);
        plate.addView(orbit, new LinearLayout.LayoutParams(dp(212), ViewGroup.LayoutParams.WRAP_CONTENT));
        titleView = new TextView(this);
        titleView.setText("Xueness");
        titleView.setTextSize(24);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setTextColor(0xFFEEF1F7);
        titleView.setPadding(0, dp(14), 0, 0);
        plate.addView(titleView);
        stateLine = new TextView(this);
        stateLine.setTextSize(14);
        stateLine.setTextColor(0xFF98A1B3);
        stateLine.setGravity(Gravity.CENTER_HORIZONTAL);
        stateLine.setPadding(0, dp(6), 0, 0);
        plate.addView(stateLine);
        panel.addView(plate, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        steps = new LinearLayout(this);
        steps.setOrientation(LinearLayout.VERTICAL);
        steps.setPadding(dp(4), dp(14), dp(4), dp(6));
        panel.addView(steps, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        status = new TextView(this);
        status.setTextSize(15);
        status.setLineSpacing(0, 1.35f);
        status.setPadding(dp(4), dp(18), dp(4), dp(10));
        panel.addView(status, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        scan = button(R.string.btn_scan, v -> startScan());
        paste = button(R.string.btn_paste, v -> askForLink());
        retry = button(R.string.btn_retry, v -> connect());
        cancelBtn = button(R.string.btn_cancel, v -> cancelActiveOperation());
        forget = button(R.string.btn_forget, v -> confirmForget());
        checkUpdateBtn = button(R.string.btn_check_update, v -> onCheckUpdateAction());
        updateCheckUpdateButtonLabel();
        panel.addView(scan);
        panel.addView(paste);
        panel.addView(retry);
        panel.addView(cancelBtn);
        panel.addView(forget);
        panel.addView(checkUpdateBtn);

        panelScroll.addView(panel, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(panelScroll, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        applyThemeColors();
    }

    private void buildConnectionBar() {
        connectionBar = new LinearLayout(this);
        connectionBar.setOrientation(LinearLayout.HORIZONTAL);
        connectionBar.setGravity(Gravity.CENTER_VERTICAL);
        connectionBar.setMinimumHeight(dp(36));
        connectionBar.setPadding(dp(12), dp(4), dp(8), dp(4));
        connectionBar.setContentDescription(getString(R.string.cd_connection_menu));
        connectionBar.setOnClickListener(v -> showConnectionMenu());

        connectionDot = new TextView(this);
        connectionDot.setText("●");
        connectionDot.setTextSize(10);
        connectionDot.setPadding(0, 0, dp(6), 0);
        connectionBar.addView(connectionDot);

        connectionLabel = new TextView(this);
        connectionLabel.setTextSize(12.5f);
        connectionLabel.setSingleLine(true);
        connectionLabel.setEllipsize(TextUtils.TruncateAt.END);
        connectionBar.addView(connectionLabel, new LinearLayout.LayoutParams(
            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        connectionAction = new TextView(this);
        connectionAction.setText(R.string.btn_connection_menu);
        connectionAction.setTextSize(12.5f);
        connectionAction.setTypeface(Typeface.DEFAULT_BOLD);
        connectionAction.setPadding(dp(10), dp(6), dp(8), dp(6));
        connectionAction.setOnClickListener(v -> showConnectionMenu());
        connectionBar.addView(connectionAction);
    }

    private void attachInsetsListener(View target) {
        target.setOnApplyWindowInsetsListener((v, windowInsets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets insets = windowInsets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsets.CONSUMED;
            }
            @SuppressWarnings("deprecation")
            int left = windowInsets.getSystemWindowInsetLeft();
            @SuppressWarnings("deprecation")
            int top = windowInsets.getSystemWindowInsetTop();
            @SuppressWarnings("deprecation")
            int right = windowInsets.getSystemWindowInsetRight();
            @SuppressWarnings("deprecation")
            int bottom = windowInsets.getSystemWindowInsetBottom();
            if (Build.VERSION.SDK_INT >= 28) {
                DisplayCutout cutout = windowInsets.getDisplayCutout();
                if (cutout != null) {
                    left = Math.max(left, cutout.getSafeInsetLeft());
                    top = Math.max(top, cutout.getSafeInsetTop());
                    right = Math.max(right, cutout.getSafeInsetRight());
                    bottom = Math.max(bottom, cutout.getSafeInsetBottom());
                }
            }
            v.setPadding(left, top, right, bottom);
            @SuppressWarnings("deprecation")
            WindowInsets consumed = windowInsets.consumeSystemWindowInsets();
            return consumed;
        });
    }

    private void applyThemeColors() {
        int surface = getColor(R.color.surface_bg);
        int textPrimary = getColor(R.color.text_primary);
        int textSecondary = getColor(R.color.text_secondary);
        int barBg = getColor(R.color.bar_bg);
        int divider = getColor(R.color.bar_divider);
        int online = getColor(R.color.status_online);

        if (root != null) root.setBackgroundColor(surface);
        if (panelScroll != null) panelScroll.setBackgroundColor(surface);
        if (status != null) status.setTextColor(textSecondary);
        for (Button each : new Button[] {scan, paste, retry, cancelBtn, forget, checkUpdateBtn}) {
            if (each != null) Look.style(each, each == scan || each == retry);
        }
        fillSteps();
        if (connectionBar != null) connectionBar.setBackgroundColor(barBg);
        if (connectionDivider != null) connectionDivider.setBackgroundColor(divider);
        if (connectionDot != null) connectionDot.setTextColor(online);
        if (connectionLabel != null) connectionLabel.setTextColor(textSecondary);
        if (connectionAction != null) connectionAction.setTextColor(textPrimary);
        if (web != null) web.setBackgroundColor(surface);

        applyPageColors();
    }

    private void fillSteps() {
        if (steps == null) return;
        steps.removeAllViews();
        String[] words = getResources().getStringArray(R.array.onboarding_steps);
        for (int i = 0; i < words.length; i++) steps.addView(Look.step(this, i + 1, words[i]));
    }

    /** The bars around the page take the page's background, which follows the computer's appearance. */
    private void applyPageColors() {
        boolean page = pageBackground != 0 && webContainer != null && webContainer.getVisibility() == View.VISIBLE;
        int surface = page ? pageBackground : getColor(R.color.surface_bg);
        boolean night = page ? pageDark : (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        if (root != null) root.setBackgroundColor(surface);
        applySystemBarAppearance(surface, night);
    }

    private void applySystemBarAppearance(int barColor, boolean night) {
        Window window = getWindow();
        if (window == null) return;
        window.setStatusBarColor(barColor);
        window.setNavigationBarColor(barColor);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(night ? 0 : mask, mask);
            }
        } else {
            View decor = window.getDecorView();
            @SuppressWarnings("deprecation")
            int flags = decor.getSystemUiVisibility();
            @SuppressWarnings("deprecation")
            int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | (Build.VERSION.SDK_INT >= 27 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
            @SuppressWarnings("deprecation")
            int updated = night ? (flags & ~lightFlags) : (flags | lightFlags);
            @SuppressWarnings("deprecation")
            Runnable apply = () -> decor.setSystemUiVisibility(updated);
            apply.run();
        }
    }

    private void updateConnectionBarLabel() {
        if (connectionLabel != null && pairing != null && origin != null) {
            String netLabel = getString(Remote.isTailscaleOrigin(origin) ? R.string.network_tailscale : R.string.network_lan);
            connectionLabel.setText(getString(R.string.connection_bar_label, displayName(pairing.name), netLabel));
            try {
                connectionInfo = new org.json.JSONObject().put("name", displayName(pairing.name)).put("network", netLabel)
                    .put("app", AppUpdater.currentVersionName(this)).put("update", availableUpdate == null ? "" : availableUpdate.version).toString();
            } catch (org.json.JSONException e) {
                connectionInfo = "";
            }
        }
        if (connectionAction != null) {
            connectionAction.setText(availableUpdate != null ? R.string.btn_connection_menu_update : R.string.btn_connection_menu);
        }
    }

    private void updateCheckUpdateButtonLabel() {
        if (checkUpdateBtn == null) return;
        if (availableUpdate != null) {
            checkUpdateBtn.setText(getString(R.string.connection_menu_update_available, availableUpdate.version));
        } else {
            checkUpdateBtn.setText(getString(R.string.btn_check_update, AppUpdater.currentVersionName(this)));
        }
    }

    private void showConnectionMenu() {
        if (pairing == null || isFinishing() || isDestroyed()) return;
        String addr = origin == null ? "" : origin;
        String netLabel = getString(Remote.isTailscaleOrigin(addr) ? R.string.network_tailscale : R.string.network_lan);
        String ver = AppUpdater.currentVersionName(this);
        String msg = getString(R.string.connection_menu_message, addr, netLabel, ver, PinnedTls.formatFingerprint(pairing.fingerprint));

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(24), dp(12), dp(24), dp(4));

        TextView info = new TextView(this);
        info.setText(msg);
        info.setTextSize(14);
        info.setLineSpacing(0, 1.3f);
        info.setTextColor(getColor(R.color.text_secondary));
        info.setPadding(0, 0, 0, dp(12));
        content.addView(info);

        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(displayName(pairing.name))
            .setView(content)
            .setNegativeButton(R.string.btn_cancel, null)
            .create();

        Button reconnectBtn = button(R.string.btn_retry, v -> {
            dialog.dismiss();
            connect();
        });
        Button updateBtn = button(R.string.btn_update_now, v -> {
            dialog.dismiss();
            onCheckUpdateAction();
        });
        updateBtn.setText(availableUpdate != null
            ? getString(R.string.connection_menu_update_available, availableUpdate.version)
            : getString(R.string.connection_menu_check_update, ver));
        Button forgetMenuBtn = button(R.string.btn_forget, v -> {
            dialog.dismiss();
            confirmForget();
        });
        content.addView(reconnectBtn);
        content.addView(updateBtn);
        content.addView(forgetMenuBtn);

        dialog.show();
    }

    /** Show the native pairing/status panel; Cancel and Forget remain available while connecting. */
    private void showPanel(String message, boolean busy) {
        initialized = true;
        panelBusy = busy;
        boolean paired = pairing != null;
        webContainer.setVisibility(View.GONE);
        panelScroll.setVisibility(View.VISIBLE);
        cancelPendingBackDispatch();
        updateBackNavigation(false);
        boolean first = !busy && !paired && message.equals(getString(R.string.onboarding_guide));
        boolean trouble = !busy && !first && !(paired && message.equals(getString(R.string.ready_to_connect, displayName(pairing.name))));
        orbit.show(busy ? OrbitView.Mode.BUSY : trouble ? OrbitView.Mode.TROUBLE : OrbitView.Mode.REST);
        stateLine.setText(busy ? message : getString(first ? R.string.state_first : trouble ? R.string.state_trouble : R.string.state_ready));
        steps.setVisibility(first ? View.VISIBLE : View.GONE);
        status.setVisibility(busy || first ? View.GONE : View.VISIBLE);
        status.setText(message);
        applyPageColors();
        scan.setVisibility(busy || paired ? View.GONE : View.VISIBLE);
        paste.setVisibility(busy || paired ? View.GONE : View.VISIBLE);
        retry.setVisibility(!busy && paired ? View.VISIBLE : View.GONE);
        cancelBtn.setVisibility(busy ? View.VISIBLE : View.GONE);
        forget.setVisibility(paired ? View.VISIBLE : View.GONE);
        if (checkUpdateBtn != null) {
            checkUpdateBtn.setVisibility(busy ? View.GONE : View.VISIBLE);
            updateCheckUpdateButtonLabel();
        }
    }

    private void cancelActiveOperation() {
        nextRequestGen();
        if (pairing != null) {
            showPanel(getString(R.string.ready_to_connect, displayName(pairing.name)), false);
        } else {
            showPanel(getString(R.string.onboarding_guide), false);
        }
    }

    private void start() {
        if (pairing == null) {
            showPanel(getString(R.string.onboarding_guide), false);
        } else {
            connect();
        }
    }

    // ---- connection & failover ----------------------------------------------------------------------------------

    private void connect() {
        if (pairing == null) {
            start();
            return;
        }
        mainFrame403RetryCount = 0;
        final int gen = nextRequestGen();
        final Remote.Cancellation cancel = beginCancellation();
        final PairingStore.Pairing current = pairing;
        showPanel(getString(R.string.status_connecting, displayName(current.name)), true);

        io.execute(() -> {
            try {
                String found = Remote.reachable(current, cancel);
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) open(found, gen);
                });
            } catch (Remote.Revoked revoked) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) handleRevoked();
                });
            } catch (Remote.PluginDisabled disabled) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(getString(R.string.err_plugin_disabled), false);
                });
            } catch (Remote.RateLimited limited) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(getString(R.string.err_rate_limited), false);
                });
            } catch (Remote.SourceRefused refused) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(getString(R.string.err_source_refused), false);
                });
            } catch (Remote.CertMismatch mismatch) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) handleCertMismatch();
                });
            } catch (Remote.Cancelled cancelled) {
                // Cancelled explicitly or superseded by a newer request.
            } catch (Exception e) {
                String message = formatConnectError(current, e);
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(message, false);
                });
            }
        });
    }

    /** Probe active origin on resume; fail over seamlessly between LAN and Tailscale if it dropped. */
    private void checkReachabilityOnResume() {
        final int gen = requestGen.get();
        final PairingStore.Pairing current = pairing;
        final String currentOrigin = origin;
        if (current == null || currentOrigin == null) return;

        cancelResumeCheck();
        final Remote.Cancellation cancel = new Remote.Cancellation();
        resumeCancellation = cancel;

        io.execute(() -> {
            try {
                Remote.checkOrigin(currentOrigin, current, cancel);
                // Active origin still healthy; stay put without disturbing the page or unsent draft.
            } catch (Remote.Revoked revoked) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) handleRevoked();
                });
            } catch (Remote.PluginDisabled disabled) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) showPanel(getString(R.string.err_plugin_disabled), false);
                });
            } catch (Remote.RateLimited limited) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) showPanel(getString(R.string.err_rate_limited), false);
                });
            } catch (Remote.SourceRefused refused) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) showPanel(getString(R.string.err_source_refused), false);
                });
            } catch (Remote.CertMismatch mismatch) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) handleCertMismatch();
                });
            } catch (Remote.Cancelled cancelled) {
                // Ignore cancelled background check.
            } catch (Exception dropped) {
                // Current origin failed (e.g. Wi-Fi <-> 5G+Tailscale); probe all candidates for failover.
                try {
                    String found = Remote.reachable(current, cancel);
                    runOnUiThread(() -> {
                        if (!isCurrentUi(gen) || pairing != current) return;
                        if (!found.equals(origin)) {
                            String net = getString(Remote.isTailscaleOrigin(found) ? R.string.network_tailscale : R.string.network_lan);
                            Toast.makeText(this, getString(R.string.toast_switched_origin, displayName(current.name), net), Toast.LENGTH_SHORT).show();
                            open(found, gen);
                        }
                    });
                } catch (Remote.Revoked revoked) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) handleRevoked();
                    });
                } catch (Remote.PluginDisabled disabled) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) showPanel(getString(R.string.err_plugin_disabled), false);
                    });
                } catch (Remote.RateLimited limited) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) showPanel(getString(R.string.err_rate_limited), false);
                    });
                } catch (Remote.SourceRefused refused) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) showPanel(getString(R.string.err_source_refused), false);
                    });
                } catch (Remote.CertMismatch mismatch) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) handleCertMismatch();
                    });
                } catch (Remote.Cancelled cancelled) {
                    // Ignore cancelled failover.
                } catch (Exception unreachable) {
                    String msg = formatConnectError(current, unreachable);
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) showPanel(msg, false);
                    });
                }
            }
        });
    }

    private void handleMainFrameHttpError(int statusCode) {
        if (pairing == null || isFinishing() || isDestroyed()) return;
        if (statusCode == 429) {
            nextRequestGen();
            showPanel(getString(R.string.err_rate_limited), false);
            return;
        }
        if (statusCode != 403) return;

        final int gen = nextRequestGen();
        final Remote.Cancellation cancel = beginCancellation();
        final PairingStore.Pairing current = pairing;
        final String currentOrigin = origin;
        showPanel(getString(R.string.status_connecting, displayName(current.name)), true);

        io.execute(() -> {
            try {
                String found = currentOrigin != null
                    ? Remote.checkOrigin(currentOrigin, current, cancel)
                    : Remote.reachable(current, cancel);
                runOnUiThread(() -> {
                    if (!isCurrentUi(gen) || pairing != current) return;
                    if (mainFrame403RetryCount < 1) {
                        mainFrame403RetryCount++;
                        open(found, gen);
                    } else {
                        showPanel(getString(R.string.err_disconnected, displayName(current.name)), false);
                    }
                });
            } catch (Remote.Revoked revoked) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen) && pairing == current) handleRevoked();
                });
            } catch (Remote.PluginDisabled disabled) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(getString(R.string.err_plugin_disabled), false);
                });
            } catch (Remote.RateLimited limited) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(getString(R.string.err_rate_limited), false);
                });
            } catch (Remote.SourceRefused refused) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(getString(R.string.err_source_refused), false);
                });
            } catch (Remote.CertMismatch mismatch) {
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) handleCertMismatch();
                });
            } catch (Remote.Cancelled cancelled) {
                // Superseded.
            } catch (Exception e) {
                if (currentOrigin == null) {
                    String msg = formatConnectError(current, e);
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen)) showPanel(msg, false);
                    });
                    return;
                }
                // Active origin failed; fall back to probing all addresses.
                try {
                    String found = Remote.reachable(current, cancel);
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) open(found, gen);
                    });
                } catch (Remote.Revoked revoked) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen) && pairing == current) handleRevoked();
                    });
                } catch (Remote.PluginDisabled disabled) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen)) showPanel(getString(R.string.err_plugin_disabled), false);
                    });
                } catch (Remote.RateLimited limited) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen)) showPanel(getString(R.string.err_rate_limited), false);
                    });
                } catch (Remote.SourceRefused refused) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen)) showPanel(getString(R.string.err_source_refused), false);
                    });
                } catch (Remote.CertMismatch mismatch) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen)) handleCertMismatch();
                    });
                } catch (Remote.Cancelled cancelled) {
                    // Superseded.
                } catch (Exception finalErr) {
                    String msg = formatConnectError(current, finalErr);
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen)) showPanel(msg, false);
                    });
                }
            }
        });
    }

    private void open(String found, int gen) {
        if (!isCurrentUi(gen) || pairing == null || web == null) return;
        final PairingStore.Pairing current = pairing;
        final String cookieValue = "xn_phone=" + current.token + "; Path=/; Secure; HttpOnly; SameSite=Strict";
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        // Clear previous session cookies (avoid stale DHCP IP cookies) and set the session cookie in memory
        // without flush() so the plaintext token is not persisted to Chromium's unencrypted SQLite file.
        cookies.removeSessionCookies(removed -> cookies.setCookie(found, cookieValue, ok -> runOnUiThread(() -> {
            if (!isCurrentUi(gen) || pairing != current || web == null) return;
            origin = found;
            clearHistoryOnLoad = true;
            cancelPendingBackDispatch();
            initialized = true;
            panelBusy = false;
            lastOpenedAtMs = SystemClock.elapsedRealtime();
            // The line above the page stays until the page says it shows the connection itself.
            connectionBar.setVisibility(View.VISIBLE);
            connectionDivider.setVisibility(View.VISIBLE);
            pageBackground = 0;
            updateConnectionBarLabel();
            panelScroll.setVisibility(View.GONE);
            webContainer.setVisibility(View.VISIBLE);
            applyPageColors();
            updateBackNavigation(true);
            web.loadUrl(found + "/");
        })));
    }

    private void wipeWebSession() {
        clearHistoryOnLoad = false;
        cancelPendingBackDispatch();
        CookieManager cookies = CookieManager.getInstance();
        cookies.removeAllCookies(null);
        cookies.flush();
        WebStorage.getInstance().deleteAllData();
        if (web != null) {
            web.stopLoading();
            web.loadUrl("about:blank");
            web.clearCache(true);
            web.clearHistory();
            web.clearSslPreferences();
        }
        if (!io.isShutdown()) {
            io.execute(() -> PhotoProvider.deleteAllPhotos(getApplicationContext()));
        }
    }

    private void wipeWebSessionFromBackground() {
        if (isFinishing() || isDestroyed()) return;
        CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(() -> {
            try {
                if (!isDestroyed()) wipeWebSession();
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void handleRevoked() {
        nextRequestGen();
        wipeWebSession();
        store.clear();
        pairing = null;
        origin = null;
        showPanel(getString(R.string.err_revoked), false);
    }

    private void handleCertMismatch() {
        nextRequestGen();
        if (web != null) {
            web.stopLoading();
            web.clearSslPreferences();
        }
        showPanel(getString(R.string.err_cert_mismatch), false);
    }

    private void confirmForget() {
        new AlertDialog.Builder(this)
            .setMessage(R.string.forget_confirm_message)
            .setPositiveButton(R.string.btn_forget_confirm, (d, w) -> {
                nextRequestGen();
                wipeWebSession();
                store.clear();
                pairing = null;
                origin = null;
                start();
            })
            .setNegativeButton(R.string.btn_cancel, null)
            .show();
    }

    // ---- pairing ------------------------------------------------------------------------------------------------

    private void startScan() {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_SCAN_PERMISSION);
            return;
        }
        launchQrScanner();
    }

    private void launchQrScanner() {
        try {
            startActivityForResult(new Intent(this, QrScanActivity.class), REQ_SCAN);
        } catch (RuntimeException e) {
            showCameraUnavailableDialog(false);
        }
    }

    private void askForLink() {
        EditText input = new EditText(this);
        input.setHint(R.string.paste_dialog_hint);
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard != null && clipboard.hasPrimaryClip()) {
            ClipData clip = clipboard.getPrimaryClip();
            if (clip != null && clip.getItemCount() > 0) {
                CharSequence raw = clip.getItemAt(0).coerceToText(this);
                String text = raw == null ? "" : raw.toString().trim();
                if (text.startsWith("xueness-remote://")) input.setText(text);
            }
        }
        new AlertDialog.Builder(this)
            .setTitle(R.string.paste_dialog_title)
            .setView(input)
            .setPositiveButton(R.string.btn_pair, (d, w) -> handleUserProvidedLink(input.getText().toString()))
            .setNegativeButton(R.string.btn_cancel, null)
            .show();
    }

    private boolean openLinkFrom(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !"xueness-remote".equals(data.getScheme())) return false;
        // Clear consumed deep-link data immediately so configuration change / recreation cannot replay it.
        setIntent(new Intent(this, MainActivity.class));
        final Remote.Link link;
        try {
            link = Remote.parse(data.toString(), getString(R.string.default_computer_name));
        } catch (RuntimeException e) {
            if (pairing != null) {
                if (!initialized) start();
                new AlertDialog.Builder(this)
                    .setTitle(R.string.err_invalid_link_title)
                    .setMessage(R.string.err_invalid_link)
                    .setPositiveButton(R.string.btn_ok, null)
                    .show();
            } else {
                showPanel(getString(R.string.err_invalid_link), false);
            }
            return true;
        }
        confirmExternalPair(link);
        return true;
    }

    private void confirmExternalPair(Remote.Link link) {
        final boolean wasUninitialized = !initialized;
        if (wasUninitialized) {
            showPanel(pairing != null
                ? getString(R.string.ready_to_connect, displayName(pairing.name))
                : getString(R.string.onboarding_guide), false);
        }
        List<String> allAddresses = Remote.candidates(link.lan, link.tailscale);
        StringBuilder message = new StringBuilder();
        if (pairing != null) {
            message.append(getString(R.string.confirm_pair_replace_warning, displayName(pairing.name)));
        }
        message.append(getString(
            R.string.confirm_pair_message,
            displayName(link.name),
            TextUtils.join(", ", allAddresses),
            link.port,
            PinnedTls.formatFingerprint(link.fingerprint)
        ));
        final boolean[] confirmed = { false };
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(R.string.confirm_pair_title)
            .setMessage(message.toString())
            .setPositiveButton(R.string.btn_confirm_pair, (d, w) -> {
                confirmed[0] = true;
                pairWithLink(link);
            })
            .setNegativeButton(R.string.btn_cancel, null)
            .create();
        dialog.setOnDismissListener(d -> {
            if (!confirmed[0] && wasUninitialized && pairing != null) connect();
        });
        dialog.show();
    }

    private void handleUserProvidedLink(String text) {
        final Remote.Link link;
        try {
            link = Remote.parse(text, getString(R.string.default_computer_name));
        } catch (RuntimeException e) {
            if (pairing != null) {
                new AlertDialog.Builder(this)
                    .setTitle(R.string.err_invalid_link_title)
                    .setMessage(R.string.err_invalid_link)
                    .setPositiveButton(R.string.btn_ok, null)
                    .show();
            } else {
                showPanel(getString(R.string.err_invalid_link), false);
            }
            return;
        }
        if (pairing != null) {
            confirmExternalPair(link);
        } else {
            pairWithLink(link);
        }
    }

    private void pairWithLink(Remote.Link link) {
        final int gen = nextRequestGen();
        final Remote.Cancellation cancel = beginCancellation();
        if (web != null) web.clearSslPreferences();
        showPanel(getString(R.string.status_pairing, displayName(link.name)), true);

        io.execute(() -> {
            try {
                String deviceName = (Build.MANUFACTURER + " " + Build.MODEL).trim();
                PairingStore.Pairing paired = Remote.pair(link, deviceName, cancel);
                if (cancel.isCancelled() || gen != requestGen.get()) return;
                wipeWebSessionFromBackground();
                try {
                    store.save(paired);
                } catch (Exception saveError) {
                    runOnUiThread(() -> {
                        if (isCurrentUi(gen)) showPanel(getString(R.string.err_save_failed), false);
                    });
                    return;
                }
                runOnUiThread(() -> {
                    if (!isCurrentUi(gen)) return;
                    pairing = paired;
                    origin = null;
                    connect();
                });
            } catch (Remote.Cancelled cancelled) {
                // Cancelled explicitly or superseded.
            } catch (Exception e) {
                String message = formatPairError(link, e);
                runOnUiThread(() -> {
                    if (isCurrentUi(gen)) showPanel(message, false);
                });
            }
        });
    }

    // ---- error copy mapping -------------------------------------------------------------------------------------

    private String formatConnectError(PairingStore.Pairing current, Exception e) {
        if (e instanceof Remote.CertMismatch) return getString(R.string.err_cert_mismatch);
        if (e instanceof Remote.RateLimited) return getString(R.string.err_rate_limited);
        if (e instanceof Remote.PluginDisabled) return getString(R.string.err_plugin_disabled);
        if (e instanceof Remote.SourceRefused) return getString(R.string.err_source_refused);
        String name = displayName(current.name);
        String tried = e instanceof Remote.Unreachable u
            ? u.triedSummary
            : Remote.formatTried(Remote.candidates(current.lan, current.tailscale), current.port);
        Throwable rootCause = e instanceof Remote.Unreachable ? e.getCause() : e;
        if (rootCause instanceof SocketTimeoutException) {
            return getString(R.string.err_unreachable_timeout, name, tried);
        }
        if (rootCause instanceof ConnectException) {
            return getString(R.string.err_unreachable_refused, name, tried);
        }
        return getString(R.string.err_unreachable_generic, name, tried);
    }

    private String formatPairError(Remote.Link link, Exception e) {
        if (e instanceof Remote.CertMismatch) return getString(R.string.err_cert_mismatch);
        if (e instanceof Remote.RateLimited) return getString(R.string.err_rate_limited);
        if (e instanceof Remote.PluginDisabled) return getString(R.string.err_plugin_disabled);
        if (e instanceof Remote.SourceRefused) return getString(R.string.err_source_refused);
        if (e instanceof Remote.PairingFailed failed) {
            if ("phone_code_invalid".equals(failed.code) || "invalid_code".equals(failed.code)) {
                return getString(R.string.err_code_invalid);
            }
            if ("too_many_devices".equals(failed.code)) {
                return getString(R.string.err_too_many_devices);
            }
            if ("phone_paused".equals(failed.code)) {
                return getString(R.string.err_rate_limited);
            }
            if ("plugin_disabled".equals(failed.code)) {
                return getString(R.string.err_plugin_disabled);
            }
            if ("phone_source_refused".equals(failed.code)) {
                return getString(R.string.err_source_refused);
            }
            return getString(R.string.err_pairing_rejected, failed.status);
        }
        String name = displayName(link.name);
        String tried = e instanceof Remote.Unreachable u
            ? u.triedSummary
            : Remote.formatTried(Remote.candidates(link.lan, link.tailscale), link.port);
        Throwable rootCause = e instanceof Remote.Unreachable ? e.getCause() : e;
        if (rootCause instanceof SocketTimeoutException) {
            return getString(R.string.err_pair_unreachable_timeout, name, tried);
        }
        if (rootCause instanceof ConnectException) {
            return getString(R.string.err_pair_unreachable_refused, name, tried);
        }
        return getString(R.string.err_pair_unreachable_generic, name, tried);
    }

    // ---- origin matching ----------------------------------------------------------------------------------------

    static boolean isSameOrigin(String url, String expectedOrigin) {
        if (url == null || expectedOrigin == null) return false;
        return isSameOrigin(Uri.parse(url), expectedOrigin);
    }

    static boolean isSameOrigin(Uri url, String expectedOrigin) {
        if (url == null || expectedOrigin == null) return false;
        Uri expected = Uri.parse(expectedOrigin);
        String scheme = url.getScheme();
        String expectedScheme = expected.getScheme();
        String host = url.getHost();
        String expectedHost = expected.getHost();
        if (scheme == null || expectedScheme == null || host == null || expectedHost == null) return false;
        if (!scheme.equalsIgnoreCase(expectedScheme) || !host.equalsIgnoreCase(expectedHost)) return false;
        return effectivePort(url) == effectivePort(expected);
    }

    private static int effectivePort(Uri uri) {
        int port = uri.getPort();
        if (port != -1) return port;
        String scheme = uri.getScheme();
        if ("https".equalsIgnoreCase(scheme)) return 443;
        if ("http".equalsIgnoreCase(scheme)) return 80;
        return -1;
    }

    // ---- WebView & JS escape hatch ------------------------------------------------------------------------------

    private final class NativeBridge {
        @JavascriptInterface public void showMenu() {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || web == null || origin == null) return;
                if (isSameOrigin(web.getUrl(), origin)) showConnectionMenu();
            });
        }

        @JavascriptInterface public void reconnect() {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || web == null || origin == null) return;
                if (isSameOrigin(web.getUrl(), origin)) connect();
            });
        }

        @JavascriptInterface public void checkForUpdate() {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || web == null || origin == null) return;
                if (isSameOrigin(web.getUrl(), origin)) onCheckUpdateAction();
            });
        }

        /** Name, network and app version as JSON, for the page's own connection row. */
        @JavascriptInterface public String connection() {
            return connectionInfo;
        }

        /** The page shows the connection itself and says which background it has, so the app stops drawing around it. */
        @JavascriptInterface public void pageShown(String background, boolean dark) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || web == null || origin == null) return;
                if (!isSameOrigin(web.getUrl(), origin) || background == null || !background.matches("#[0-9a-fA-F]{6}")) return;
                pageBackground = Color.parseColor(background);
                pageDark = dark;
                connectionBar.setVisibility(View.GONE);
                connectionDivider.setVisibility(View.GONE);
                applyPageColors();
            });
        }

        @JavascriptInterface public void saveDownload(String filename, String mimeType, String base64Data) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || web == null || origin == null) return;
                if (isSameOrigin(web.getUrl(), origin)) startNativeSaveDownload(filename, mimeType, base64Data);
            });
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView createWebView() {
        WebView view = new WebView(this);
        view.setBackgroundColor(getColor(R.color.surface_bg));
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportZoom(false);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        view.addJavascriptInterface(new NativeBridge(), "XuenessNative");

        view.setWebViewClient(new WebViewClient() {
            @SuppressLint("WebViewClientOnReceivedSslError")
            @Override public void onReceivedSslError(WebView webView, SslErrorHandler handler, SslError error) {
                String errorUrl = error == null ? null : error.getUrl();
                if (origin == null || !isSameOrigin(errorUrl, origin)) {
                    // Never allow untrusted third-party subresources and never disrupt the active PC workspace for them.
                    handler.cancel();
                    return;
                }
                if (pairing != null && PinnedTls.matchesCertificate(pairing.fingerprint, error.getCertificate())) {
                    handler.proceed();
                } else {
                    handler.cancel();
                    handleCertMismatch();
                }
            }

            @Override public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
                Uri url = request == null ? null : request.getUrl();
                if (url == null) return true;
                if (origin != null && isSameOrigin(url, origin)) return false;
                if (!request.hasGesture()) return true;
                String scheme = url.getScheme() == null ? "" : url.getScheme().toLowerCase(Locale.ROOT);
                if (!"http".equals(scheme) && !"https".equals(scheme) && !"mailto".equals(scheme)) {
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override public void onPageFinished(WebView webView, String url) {
                if (webView == web && clearHistoryOnLoad && origin != null && isSameOrigin(url, origin)) {
                    clearHistoryOnLoad = false;
                    WebBackForwardList history = webView.copyBackForwardList();
                    if (history != null && history.getSize() <= 1) {
                        webView.clearHistory();
                    }
                }
            }

            @Override public void onReceivedHttpError(WebView webView, WebResourceRequest request, WebResourceResponse response) {
                if (request == null || response == null || !request.isForMainFrame()) return;
                int code = response.getStatusCode();
                if (code == 403 || code == 429) {
                    handleMainFrameHttpError(code);
                }
            }

            @Override public void onReceivedError(WebView webView, WebResourceRequest request, WebResourceError error) {
                if (request == null || !request.isForMainFrame()) return;
                Uri u = request.getUrl();
                if (u != null && "about".equalsIgnoreCase(u.getScheme())) return;
                if (pairing != null) {
                    showPanel(getString(R.string.err_disconnected, displayName(pairing.name)), false);
                }
            }

            @Override public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                if (webView != web) return true;
                recoverFromRenderProcessGone();
                return true;
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                if (params.isCaptureEnabled()) {
                    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        captureAfterPermission = true;
                        requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA_PERMISSION);
                    } else {
                        takePhoto();
                    }
                    return true;
                }
                boolean allowMultiple = params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                Intent pick;
                if (isImageOnly(params.getAcceptTypes())) {
                    pick = params.createIntent();
                    pick.setType("image/*");
                    pick.putExtra(Intent.EXTRA_MIME_TYPES, ALLOWED_IMAGE_MIME_TYPES);
                    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple);
                } else {
                    pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType("*/*");
                    pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple);
                }
                try {
                    startActivityForResult(pick, REQ_FILES);
                } catch (ActivityNotFoundException fallbackNeeded) {
                    try {
                        Intent fallback = params.createIntent();
                        fallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple);
                        startActivityForResult(fallback, REQ_FILES);
                    } catch (Exception e) {
                        deliver(null);
                    }
                } catch (Exception e) {
                    deliver(null);
                }
                return true;
            }
        });

        return view;
    }

    private void recoverFromRenderProcessGone() {
        deliver(null);
        clearHistoryOnLoad = false;
        cancelPendingBackDispatch();
        if (web != null) {
            webContainer.removeView(web);
            web.destroy();
            web = null;
        }
        web = createWebView();
        webContainer.addView(web, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        long now = SystemClock.elapsedRealtime();
        boolean crashLoop = lastRenderCrashMs > 0 && (now - lastRenderCrashMs) < RENDER_CRASH_LOOP_WINDOW_MS;
        lastRenderCrashMs = now;
        if (pairing != null && !crashLoop) {
            connect();
        } else if (pairing != null) {
            nextRequestGen();
            showPanel(getString(R.string.err_renderer_gone), false);
        } else {
            nextRequestGen();
            showPanel(getString(R.string.onboarding_guide), false);
        }
    }

    /** True only when every declared accept filter is an image type (so mixed .json/.png pickers keep document access). */
    private static boolean isImageOnly(String[] acceptTypes) {
        if (acceptTypes == null || acceptTypes.length == 0) return false;
        boolean foundAny = false;
        for (String raw : acceptTypes) {
            if (raw == null) continue;
            for (String token : raw.split(",")) {
                String lower = token.trim().toLowerCase(Locale.ROOT);
                if (lower.isEmpty()) continue;
                foundAny = true;
                boolean isImg = lower.startsWith("image/")
                    || ".png".equals(lower) || ".jpg".equals(lower) || ".jpeg".equals(lower)
                    || ".webp".equals(lower) || ".gif".equals(lower);
                if (!isImg) return false;
            }
        }
        return foundAny;
    }

    private static String resolveSafeSaveMime(String rawMime, String fileName) {
        String mime = rawMime == null ? "" : rawMime.trim().toLowerCase(Locale.ROOT);
        int semi = mime.indexOf(';');
        if (semi >= 0) mime = mime.substring(0, semi).trim();
        if ("application/json".equals(mime)
            || "image/png".equals(mime)
            || "text/plain".equals(mime)
            || "text/markdown".equals(mime)
            || "application/x-ndjson".equals(mime)) {
            return mime;
        }
        String lowerName = fileName.toLowerCase(Locale.ROOT);
        if (lowerName.endsWith(".png")) return "image/png";
        if (lowerName.endsWith(".md") || lowerName.endsWith(".markdown")) return "text/markdown";
        if (lowerName.endsWith(".txt")) return "text/plain";
        if (lowerName.endsWith(".jsonl") || lowerName.endsWith(".ndjson")) return "application/x-ndjson";
        if (lowerName.endsWith(".json")) return "application/json";
        return "application/json";
    }

    private void startNativeSaveDownload(String rawName, String rawMime, String base64Data) {
        if (base64Data == null || base64Data.isEmpty() || base64Data.length() > MAX_NATIVE_SAVE_BASE64_CHARS) {
            Toast.makeText(this, R.string.toast_file_save_failed, Toast.LENGTH_SHORT).show();
            return;
        }
        String sanitized = (rawName == null ? "" : rawName)
            .replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_")
            .trim();
        if (sanitized.isEmpty() || ".".equals(sanitized) || "..".equals(sanitized)) sanitized = "xueness-export.json";
        if (sanitized.length() > 120) sanitized = sanitized.substring(0, 120);
        final String fileName = sanitized;
        final String safeMime = resolveSafeSaveMime(rawMime, fileName);
        io.execute(() -> {
            final byte[] decoded;
            try {
                decoded = Base64.decode(base64Data, Base64.DEFAULT);
            } catch (IllegalArgumentException badBase64) {
                runOnUiThread(() -> {
                    if (!isFinishing() && !isDestroyed()) {
                        Toast.makeText(this, R.string.toast_file_save_failed, Toast.LENGTH_SHORT).show();
                    }
                });
                return;
            }
            if (decoded == null || decoded.length == 0) return;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                pendingSaveBytes = decoded;
                pendingSaveName = fileName;
                Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                create.addCategory(Intent.CATEGORY_OPENABLE);
                create.setType(safeMime);
                create.putExtra(Intent.EXTRA_TITLE, fileName);
                try {
                    startActivityForResult(create, REQ_SAVE_FILE);
                } catch (Exception e) {
                    pendingSaveBytes = null;
                    pendingSaveName = null;
                    Toast.makeText(this, R.string.toast_file_save_failed, Toast.LENGTH_SHORT).show();
                }
            });
        });
    }

    // ---- camera & gallery ---------------------------------------------------------------------------------------

    private void takePhoto() {
        pendingPhoto = PhotoProvider.newPhoto();
        Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        capture.putExtra(MediaStore.EXTRA_OUTPUT, pendingPhoto);
        capture.setClipData(ClipData.newRawUri("", pendingPhoto));
        capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivityForResult(capture, REQ_CAMERA);
        } catch (Exception e) {
            PhotoProvider.deletePhoto(this, pendingPhoto);
            pendingPhoto = null;
            showCameraUnavailableDialog(true);
        }
    }

    private void showCameraPermissionDialog(boolean forFileChooser) {
        if (isFinishing() || isDestroyed()) {
            if (forFileChooser) deliver(null);
            return;
        }
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(R.string.camera_permission_title)
            .setMessage(forFileChooser ? R.string.camera_permission_photo_message : R.string.camera_permission_scan_message)
            .setPositiveButton(R.string.btn_open_settings, (d, w) -> openAppSettings())
            .setNegativeButton(R.string.btn_cancel, null)
            .create();
        if (forFileChooser) {
            dialog.setOnDismissListener(d -> deliver(null));
        }
        dialog.show();
    }

    private void showCameraUnavailableDialog(boolean forFileChooser) {
        if (isFinishing() || isDestroyed()) {
            if (forFileChooser) deliver(null);
            return;
        }
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(R.string.camera_unavailable_title)
            .setMessage(R.string.camera_unavailable_message)
            .setPositiveButton(R.string.btn_ok, null)
            .create();
        if (forFileChooser) {
            dialog.setOnDismissListener(d -> deliver(null));
        }
        dialog.show();
    }

    private void openAppSettings() {
        Intent settings = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getPackageName(), null)
        );
        try {
            startActivity(settings);
        } catch (Exception ignored) {
        }
    }

    private void deliver(Uri[] uris) {
        if (fileCallback != null) fileCallback.onReceiveValue(uris);
        fileCallback = null;
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == REQ_CAMERA_PERMISSION && captureAfterPermission) {
            captureAfterPermission = false;
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
                takePhoto();
            } else {
                showCameraPermissionDialog(true);
            }
            return;
        }
        if (requestCode == REQ_SCAN_PERMISSION) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
                launchQrScanner();
            } else {
                showCameraPermissionDialog(false);
            }
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_INSTALL_PERMISSION) {
            Uri apkUri = pendingInstallApkUri;
            if (apkUri != null && getPackageManager().canRequestPackageInstalls()) {
                pendingInstallApkUri = null;
                launchApkInstaller(apkUri);
            }
            return;
        }
        if (requestCode == REQ_SAVE_FILE) {
            byte[] bytes = pendingSaveBytes;
            String savedName = pendingSaveName != null ? pendingSaveName : "export";
            pendingSaveBytes = null;
            pendingSaveName = null;
            Uri target = resultCode == RESULT_OK && data != null ? data.getData() : null;
            if (target == null || bytes == null) return;
            io.execute(() -> {
                boolean ok = false;
                try (OutputStream out = getContentResolver().openOutputStream(target, "wt")) {
                    if (out != null) {
                        out.write(bytes);
                        out.flush();
                        ok = true;
                    }
                } catch (Exception ignored) {
                }
                final boolean succeeded = ok;
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    Toast.makeText(
                        this,
                        succeeded ? getString(R.string.toast_file_saved, savedName) : getString(R.string.toast_file_save_failed),
                        Toast.LENGTH_SHORT
                    ).show();
                });
            });
            return;
        }
        if (requestCode == REQ_SCAN) {
            if (resultCode == RESULT_OK && data != null) {
                String scanned = data.getStringExtra(QrScanActivity.EXTRA_SCAN_RESULT);
                if (scanned != null && !scanned.trim().isEmpty()) {
                    handleUserProvidedLink(scanned);
                }
            }
            return;
        }
        if (requestCode == REQ_CAMERA) {
            Uri captured = pendingPhoto;
            pendingPhoto = null;
            final ValueCallback<Uri[]> target = fileCallback;
            if (resultCode != RESULT_OK || captured == null || target == null) {
                if (captured != null) PhotoProvider.deletePhoto(getApplicationContext(), captured);
                deliver(null);
                return;
            }
            io.execute(() -> {
                boolean ready = PhotoProvider.prepareCapturedPhoto(getApplicationContext(), captured, MAX_CAPTURED_PHOTO_PX);
                if (!ready) PhotoProvider.deletePhoto(getApplicationContext(), captured);
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed() || fileCallback != target) {
                        if (ready) PhotoProvider.deletePhoto(getApplicationContext(), captured);
                        if (fileCallback == target) deliver(null);
                        return;
                    }
                    deliver(ready ? new Uri[] { captured } : null);
                });
            });
            return;
        }
        if (requestCode == REQ_FILES) {
            if (resultCode != RESULT_OK || data == null) {
                deliver(null);
                return;
            }
            List<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) {
                ClipData clip = data.getClipData();
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri u = clip.getItemAt(i).getUri();
                    if (u != null) uris.add(u);
                }
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            deliver(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    // ---- in-app updates -----------------------------------------------------------------------------------------

    private void cancelUpdateOperations() {
        Remote.Cancellation c1 = updateCheckCancel;
        updateCheckCancel = null;
        if (c1 != null) c1.cancel();
        Remote.Cancellation c2 = updateDownloadCancel;
        updateDownloadCancel = null;
        if (c2 != null) c2.cancel();
    }

    private void dismissUpdateProgressDialog() {
        if (updateProgressDialog != null) {
            try {
                if (updateProgressDialog.isShowing()) updateProgressDialog.dismiss();
            } catch (Exception ignored) {
            }
            updateProgressDialog = null;
        }
    }

    private void maybeAutoCheckForUpdate() {
        if (updateCheckInFlight || updateDownloadInFlight || isFinishing() || isDestroyed()) return;
        if (!AppUpdater.shouldAutoCheck(this, System.currentTimeMillis())) return;
        checkForUpdate(false);
    }

    private void onCheckUpdateAction() {
        if (availableUpdate != null) {
            showUpdateAvailableDialog(availableUpdate, true);
        } else {
            checkForUpdate(true);
        }
    }

    private void checkForUpdate(boolean manual) {
        if (updateDownloadInFlight || isFinishing() || isDestroyed()) return;
        if (updateCheckInFlight) {
            if (manual) Toast.makeText(this, R.string.toast_checking_update, Toast.LENGTH_SHORT).show();
            return;
        }
        updateCheckInFlight = true;
        final Remote.Cancellation cancel = new Remote.Cancellation();
        updateCheckCancel = cancel;
        final String currentVer = AppUpdater.currentVersionName(this);
        if (manual) {
            Toast.makeText(this, R.string.toast_checking_update, Toast.LENGTH_SHORT).show();
        }

        io.execute(() -> {
            try {
                AppUpdater.ReleaseInfo found = AppUpdater.checkLatest(currentVer, cancel);
                AppUpdater.markChecked(getApplicationContext(), System.currentTimeMillis());
                runOnUiThread(() -> {
                    updateCheckInFlight = false;
                    if (updateCheckCancel == cancel) updateCheckCancel = null;
                    if (isFinishing() || isDestroyed()) return;
                    availableUpdate = found;
                    updateConnectionBarLabel();
                    updateCheckUpdateButtonLabel();
                    if (found == null) {
                        if (manual) {
                            Toast.makeText(this, getString(R.string.toast_up_to_date, currentVer), Toast.LENGTH_SHORT).show();
                        }
                        return;
                    }
                    if (!manual && AppUpdater.isVersionSkipped(this, found.version)) {
                        return;
                    }
                    showUpdateAvailableDialog(found, manual);
                });
            } catch (Remote.Cancelled cancelled) {
                runOnUiThread(() -> {
                    updateCheckInFlight = false;
                    if (updateCheckCancel == cancel) updateCheckCancel = null;
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    updateCheckInFlight = false;
                    if (updateCheckCancel == cancel) updateCheckCancel = null;
                    if (isFinishing() || isDestroyed() || !manual) return;
                    showUpdateErrorDialog(formatUpdateError(e));
                });
            }
        });
    }

    private void showUpdateAvailableDialog(AppUpdater.ReleaseInfo info, boolean manual) {
        if (info == null || isFinishing() || isDestroyed()) return;
        String currentVer = AppUpdater.currentVersionName(this);
        String summary = getString(R.string.update_available_summary, currentVer, info.version, formatSize(info.bytes));
        String notes = info.notes.isEmpty() ? getString(R.string.update_default_notes) : info.notes;
        AlertDialog.Builder builder = new AlertDialog.Builder(this)
            .setTitle(getString(R.string.update_available_title, info.version))
            .setMessage(summary + "\n\n" + notes)
            .setPositiveButton(R.string.btn_update_now, (d, w) -> {
                AppUpdater.clearSkippedVersion(this);
                startUpdateDownload(info);
            })
            .setNegativeButton(R.string.btn_update_later, null);
        if (!manual) {
            builder.setNeutralButton(R.string.btn_update_skip, (d, w) -> AppUpdater.skipVersion(this, info.version));
        }
        builder.show();
    }

    private void startUpdateDownload(AppUpdater.ReleaseInfo info) {
        if (info == null || updateDownloadInFlight || isFinishing() || isDestroyed()) return;
        updateDownloadInFlight = true;
        final Remote.Cancellation cancel = new Remote.Cancellation();
        updateDownloadCancel = cancel;

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(24), dp(16), dp(24), dp(8));

        ProgressBar bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setIndeterminate(true);
        box.addView(bar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView progressText = new TextView(this);
        progressText.setText(R.string.update_downloading_indeterminate);
        progressText.setTextSize(13.5f);
        progressText.setTextColor(getColor(R.color.text_secondary));
        progressText.setPadding(0, dp(10), 0, 0);
        box.addView(progressText);

        dismissUpdateProgressDialog();
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(getString(R.string.update_downloading_title, info.version))
            .setView(box)
            .setCancelable(false)
            .setNegativeButton(R.string.btn_cancel, (d, w) -> cancel.cancel())
            .create();
        updateProgressDialog = dialog;
        dialog.show();

        final long[] lastUiUpdate = { 0L };
        io.execute(() -> {
            try {
                Uri apkUri = AppUpdater.downloadAndVerify(getApplicationContext(), info, cancel, (done, total) -> {
                    long now = SystemClock.elapsedRealtime();
                    if (done < total && (now - lastUiUpdate[0]) < 120L) return;
                    lastUiUpdate[0] = now;
                    runOnUiThread(() -> {
                        if (isFinishing() || isDestroyed() || updateProgressDialog != dialog) return;
                        if (total > 0L) {
                            int pct = (int) Math.min(100L, Math.max(0L, (done * 100L) / total));
                            bar.setIndeterminate(false);
                            bar.setProgress(pct);
                            progressText.setText(getString(R.string.update_downloading_progress, formatSize(done), formatSize(total), pct));
                        }
                    });
                });
                runOnUiThread(() -> {
                    updateDownloadInFlight = false;
                    if (updateDownloadCancel == cancel) updateDownloadCancel = null;
                    dismissUpdateProgressDialog();
                    if (isFinishing() || isDestroyed()) return;
                    installVerifiedApk(apkUri);
                });
            } catch (Remote.Cancelled cancelled) {
                runOnUiThread(() -> {
                    updateDownloadInFlight = false;
                    if (updateDownloadCancel == cancel) updateDownloadCancel = null;
                    dismissUpdateProgressDialog();
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    updateDownloadInFlight = false;
                    if (updateDownloadCancel == cancel) updateDownloadCancel = null;
                    dismissUpdateProgressDialog();
                    if (isFinishing() || isDestroyed()) return;
                    showUpdateErrorDialog(formatUpdateError(e));
                });
            }
        });
    }

    private void installVerifiedApk(Uri apkUri) {
        if (apkUri == null || isFinishing() || isDestroyed()) return;
        if (!getPackageManager().canRequestPackageInstalls()) {
            pendingInstallApkUri = apkUri;
            new AlertDialog.Builder(this)
                .setTitle(R.string.update_install_perm_title)
                .setMessage(R.string.update_install_perm_message)
                .setPositiveButton(R.string.btn_allow_install, (d, w) -> openUnknownSourcesSettings())
                .setNegativeButton(R.string.btn_cancel, (d, w) -> pendingInstallApkUri = null)
                .show();
            return;
        }
        launchApkInstaller(apkUri);
    }

    private void openUnknownSourcesSettings() {
        Intent intent = new Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + getPackageName())
        );
        try {
            startActivityForResult(intent, REQ_INSTALL_PERMISSION);
        } catch (Exception e) {
            pendingInstallApkUri = null;
            showUpdateErrorDialog(getString(R.string.update_err_installer));
        }
    }

    private void launchApkInstaller(Uri apkUri) {
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(apkUri, "application/vnd.android.package-archive");
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(install);
        } catch (Exception e) {
            showUpdateErrorDialog(getString(R.string.update_err_installer));
        }
    }

    private void showUpdateErrorDialog(String message) {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this)
            .setTitle(R.string.update_error_title)
            .setMessage(message)
            .setPositiveButton(R.string.btn_ok, null)
            .show();
    }

    private String formatUpdateError(Exception e) {
        if (e instanceof AppUpdater.UpdateException ue) {
            if ("checksum_mismatch".equals(ue.reason) || "missing_checksum".equals(ue.reason)) {
                return getString(R.string.update_err_checksum);
            }
            if ("signature_mismatch".equals(ue.reason)) {
                return getString(R.string.update_err_signature);
            }
            if ("invalid_apk".equals(ue.reason) || "package_mismatch".equals(ue.reason)
                || "downgrade".equals(ue.reason) || "version_mismatch".equals(ue.reason)) {
                return getString(R.string.update_err_invalid);
            }
        }
        return getString(R.string.update_err_network);
    }

    private static String formatSize(long bytes) {
        if (bytes <= 0L) return "0 KB";
        if (bytes < 1024L * 1024L) {
            return String.format(Locale.ROOT, "%.0f KB", Math.max(1.0, bytes / 1024.0));
        }
        return String.format(Locale.ROOT, "%.2f MB", bytes / (1024.0 * 1024.0));
    }
}
