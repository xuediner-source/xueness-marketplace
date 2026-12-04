package com.xueness.remote;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Xueness 遥控: pairs with one computer by its QR code, then shows that computer's Xueness phone page in a WebView.
 * Everything runs on the computer; this app only keeps the pairing, checks the computer's certificate, picks a
 * reachable address (LAN first, then Tailscale) and hands the page photos from the camera or the gallery.
 */
public final class MainActivity extends Activity {
    private static final int REQ_FILES = 11, REQ_CAMERA = 12, REQ_CAMERA_PERMISSION = 13;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private PairingStore store;
    private PairingStore.Pairing pairing;
    private String origin;
    private WebView web;
    private LinearLayout panel;
    private TextView status;
    private Button scan, paste, retry, forget;
    private ValueCallback<Uri[]> fileCallback;
    private Uri pendingPhoto;
    private boolean captureAfterPermission;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = new PairingStore(this);
        buildViews();
        if (!openLinkFrom(getIntent())) start();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openLinkFrom(intent);
    }

    @Override protected void onDestroy() {
        io.shutdownNow();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    // ---- screens ------------------------------------------------------------------------------------------------

    private Button button(String label, View.OnClickListener action) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setOnClickListener(action);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(8);
        button.setLayoutParams(params);
        return button;
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private void buildViews() {
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        web.setVisibility(View.GONE);
        setUpWeb();
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER_HORIZONTAL);
        panel.setPadding(dp(28), dp(96), dp(28), dp(28));
        TextView title = new TextView(this);
        title.setText("Xueness 遥控");
        title.setTextSize(26);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        panel.addView(title);
        status = new TextView(this);
        status.setTextSize(15);
        status.setLineSpacing(0, 1.3f);
        status.setPadding(0, dp(16), 0, dp(16));
        panel.addView(status);
        scan = button("扫码配对", v -> startScan());
        paste = button("粘贴配对链接", v -> askForLink());
        retry = button("重新连接", v -> connect());
        forget = button("忘记这台电脑", v -> confirmForget());
        panel.addView(scan);
        panel.addView(paste);
        panel.addView(retry);
        panel.addView(forget);
        root.addView(panel, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
    }

    /** The pairing screen with a message; `paired` shows reconnect/forget instead of the pairing buttons first. */
    private void showPanel(String message, boolean busy) {
        boolean paired = pairing != null;
        web.setVisibility(View.GONE);
        panel.setVisibility(View.VISIBLE);
        status.setText(message);
        scan.setVisibility(busy || paired ? View.GONE : View.VISIBLE);
        paste.setVisibility(busy || paired ? View.GONE : View.VISIBLE);
        retry.setVisibility(!busy && paired ? View.VISIBLE : View.GONE);
        forget.setVisibility(!busy && paired ? View.VISIBLE : View.GONE);
    }

    private void start() {
        pairing = store.load();
        if (pairing == null) showPanel("在电脑上打开 Xueness「设置 → 手机遥控」，生成配对二维码，然后在这里扫码。", false);
        else connect();
    }

    private void connect() {
        if (pairing == null) { start(); return; }
        final PairingStore.Pairing current = pairing;
        showPanel("正在连接「" + current.name + "」…", true);
        io.execute(() -> {
            try {
                String found = Remote.reachable(current);
                runOnUiThread(() -> open(found));
            } catch (Remote.Revoked revoked) {
                store.clear();
                runOnUiThread(() -> { pairing = null; showPanel("这台手机已在电脑上被移除。请在电脑上重新生成二维码配对。", false); });
            } catch (Exception e) {
                runOnUiThread(() -> showPanel("连不上「" + current.name + "」。请确认电脑上的 Xueness 正在运行并开启了手机遥控，手机和电脑在同一个 Wi-Fi，或都登录了同一个 Tailscale 账号。", false));
            }
        });
    }

    private void open(String found) {
        origin = found;
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setCookie(origin, "xn_phone=" + pairing.token + "; Path=/; Secure; HttpOnly; SameSite=Strict");
        cookies.flush();
        panel.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        web.loadUrl(origin + "/");
    }

    private void confirmForget() {
        new AlertDialog.Builder(this).setMessage("忘记这台电脑后需要重新扫码配对。也请在电脑上移除这台手机。")
            .setPositiveButton("忘记", (d, w) -> { store.clear(); pairing = null; origin = null; CookieManager.getInstance().removeAllCookies(null); start(); })
            .setNegativeButton("取消", null).show();
    }

    // ---- pairing ------------------------------------------------------------------------------------------------

    private void startScan() {
        new IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE).setPrompt("扫描电脑「设置 → 手机遥控」里的二维码")
            .setBeepEnabled(false).setOrientationLocked(false).initiateScan();
    }

    private void askForLink() {
        EditText input = new EditText(this);
        input.setHint("xueness-remote://v1?…");
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard != null && clipboard.hasPrimaryClip() && clipboard.getPrimaryClip().getItemCount() > 0) {
            CharSequence text = clipboard.getPrimaryClip().getItemAt(0).coerceToText(this);
            if (text != null && text.toString().startsWith("xueness-remote://")) input.setText(text);
        }
        new AlertDialog.Builder(this).setTitle("粘贴配对链接").setView(input)
            .setPositiveButton("配对", (d, w) -> pairWith(input.getText().toString())).setNegativeButton("取消", null).show();
    }

    private boolean openLinkFrom(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !"xueness-remote".equals(data.getScheme())) return false;
        pairWith(data.toString());
        return true;
    }

    private void pairWith(String text) {
        final Remote.Link link;
        try { link = Remote.parse(text); } catch (RuntimeException e) { showPanel("这不是 Xueness 的配对二维码或链接。", false); return; }
        showPanel("正在与「" + link.name + "」配对…", true);
        io.execute(() -> {
            try {
                PairingStore.Pairing paired = Remote.pair(link, (Build.MANUFACTURER + " " + Build.MODEL).trim());
                store.save(paired);
                runOnUiThread(() -> { pairing = paired; connect(); });
            } catch (Exception e) {
                String why = e.getMessage() == null ? "" : e.getMessage();
                runOnUiThread(() -> showPanel("配对没有成功：" + why, false));
            }
        });
    }

    // ---- the page -----------------------------------------------------------------------------------------------

    private void setUpWeb() {
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportZoom(false);
        settings.setTextZoom(100);
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Only the certificate this phone paired with; anything else is refused.
                if (pairing != null && pairing.fingerprint.equalsIgnoreCase(PinnedTls.fingerprint(error.getCertificate()))) handler.proceed();
                else { handler.cancel(); showPanel("电脑的证书与配对时不同，已拒绝连接。若电脑重新生成过证书，请忘记这台电脑后重新配对。", false); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (origin != null && url.toString().startsWith(origin + "/")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, url)); } catch (Exception ignored) { }
                return true;
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() == 403) connect();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showPanel("与电脑的连接中断了。", false);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                if (params.isCaptureEnabled()) {
                    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        captureAfterPermission = true;
                        requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA_PERMISSION);
                    } else takePhoto();
                    return true;
                }
                Intent pick = params.createIntent();
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(pick, REQ_FILES); } catch (Exception e) { deliver(null); }
                return true;
            }
        });
    }

    private void takePhoto() {
        pendingPhoto = PhotoProvider.newPhoto();
        Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        capture.putExtra(MediaStore.EXTRA_OUTPUT, pendingPhoto);
        capture.setClipData(ClipData.newRawUri("", pendingPhoto));
        capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivityForResult(capture, REQ_CAMERA); } catch (Exception e) { deliver(null); }
    }

    private void deliver(Uri[] uris) {
        if (fileCallback != null) fileCallback.onReceiveValue(uris);
        fileCallback = null;
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != REQ_CAMERA_PERMISSION || !captureAfterPermission) return;
        captureAfterPermission = false;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) takePhoto(); else deliver(null);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == IntentIntegrator.REQUEST_CODE) {
            IntentResult result = IntentIntegrator.parseActivityResult(requestCode, resultCode, data);
            if (result != null && result.getContents() != null) pairWith(result.getContents());
            return;
        }
        if (requestCode == REQ_CAMERA) { deliver(resultCode == RESULT_OK && pendingPhoto != null ? new Uri[] { pendingPhoto } : null); return; }
        if (requestCode == REQ_FILES) {
            if (resultCode != RESULT_OK || data == null) { deliver(null); return; }
            List<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
            deliver(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override public void onBackPressed() {
        if (web.getVisibility() == View.VISIBLE && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
