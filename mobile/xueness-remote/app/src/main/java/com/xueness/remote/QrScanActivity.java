package com.xueness.remote;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.DisplayCutout;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.zxing.BarcodeFormat;
import com.journeyapps.barcodescanner.BarcodeCallback;
import com.journeyapps.barcodescanner.BarcodeResult;
import com.journeyapps.barcodescanner.CameraPreview;
import com.journeyapps.barcodescanner.DecoratedBarcodeView;
import com.journeyapps.barcodescanner.DefaultDecoderFactory;
import com.journeyapps.barcodescanner.camera.CenterCropStrategy;

import java.util.Collections;

/**
 * Self-contained QR code scanner using ZXing's DecoratedBarcodeView directly without CaptureManager
 * (which requires androidx.core runtime classes not bundled in this lightweight APK).
 */
public final class QrScanActivity extends Activity {
    static final String EXTRA_SCAN_RESULT = "com.xueness.remote.SCAN_RESULT";
    private static final int REQ_CAMERA = 101;

    private DecoratedBarcodeView barcodeView;
    private Button torchButton;
    private boolean torchOn;
    private boolean permissionRequested;
    private boolean finishedWithResult;
    private boolean errorShown;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        barcodeView = new DecoratedBarcodeView(this);
        barcodeView.setStatusText("");
        barcodeView.getBarcodeView().setPreviewScalingStrategy(new CenterCropStrategy());
        barcodeView.getBarcodeView().setDecoderFactory(
            new DefaultDecoderFactory(Collections.singletonList(BarcodeFormat.QR_CODE))
        );
        barcodeView.getBarcodeView().addStateListener(new CameraPreview.StateListener() {
            @Override public void previewSized() { }
            @Override public void previewStarted() { }
            @Override public void previewStopped() { }
            @Override public void cameraClosed() { }

            @Override public void cameraError(Exception error) {
                runOnUiThread(() -> showCameraErrorAndFinish());
            }
        });
        root.addView(barcodeView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);

        Button closeButton = createOverlayButton(getString(R.string.btn_back));
        closeButton.setOnClickListener(v -> finish());
        topBar.addView(closeButton);

        android.view.View spacer = new android.view.View(this);
        topBar.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_FLASH)) {
            torchButton = createOverlayButton(getString(R.string.btn_torch_on));
            torchButton.setOnClickListener(v -> toggleTorch());
            topBar.addView(torchButton);
        }

        FrameLayout.LayoutParams topParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        root.addView(topBar, topParams);

        TextView prompt = new TextView(this);
        prompt.setText(R.string.scan_prompt);
        prompt.setTextColor(Color.WHITE);
        prompt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        prompt.setGravity(Gravity.CENTER);
        prompt.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable promptBg = new GradientDrawable();
        promptBg.setColor(0xAA000000);
        promptBg.setCornerRadius(dp(20));
        prompt.setBackground(promptBg);

        FrameLayout.LayoutParams promptParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        promptParams.leftMargin = dp(20);
        promptParams.rightMargin = dp(20);
        promptParams.bottomMargin = dp(36);
        root.addView(prompt, promptParams);

        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int top = 0, bottom = 0, left = 0, right = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                top = bars.top;
                bottom = bars.bottom;
                left = bars.left;
                right = bars.right;
            } else {
                top = insets.getSystemWindowInsetTop();
                bottom = insets.getSystemWindowInsetBottom();
                left = insets.getSystemWindowInsetLeft();
                right = insets.getSystemWindowInsetRight();
                if (Build.VERSION.SDK_INT >= 28) {
                    DisplayCutout cutout = insets.getDisplayCutout();
                    if (cutout != null) {
                        top = Math.max(top, cutout.getSafeInsetTop());
                        bottom = Math.max(bottom, cutout.getSafeInsetBottom());
                        left = Math.max(left, cutout.getSafeInsetLeft());
                        right = Math.max(right, cutout.getSafeInsetRight());
                    }
                }
            }
            topBar.setPadding(left + dp(16), top + dp(12), right + dp(16), dp(12));
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) prompt.getLayoutParams();
            lp.leftMargin = left + dp(20);
            lp.rightMargin = right + dp(20);
            lp.bottomMargin = bottom + dp(32);
            prompt.setLayoutParams(lp);
            return insets;
        });

        setContentView(root);
        startSingleDecode();
    }

    private void startSingleDecode() {
        barcodeView.decodeSingle(new BarcodeCallback() {
            @Override public void barcodeResult(BarcodeResult result) {
                if (finishedWithResult || result == null) return;
                String text = result.getText();
                if (text == null || text.trim().isEmpty()) {
                    startSingleDecode();
                    return;
                }
                finishedWithResult = true;
                Intent data = new Intent();
                data.putExtra(EXTRA_SCAN_RESULT, text);
                setResult(RESULT_OK, data);
                finish();
            }
        });
    }

    private void toggleTorch() {
        if (barcodeView == null || torchButton == null) return;
        try {
            if (torchOn) {
                barcodeView.setTorchOff();
                torchOn = false;
                torchButton.setText(R.string.btn_torch_on);
            } else {
                barcodeView.setTorchOn();
                torchOn = true;
                torchButton.setText(R.string.btn_torch_off);
            }
        } catch (RuntimeException ignored) {
            torchOn = false;
            torchButton.setText(R.string.btn_torch_on);
        }
    }

    private Button createOverlayButton(String label) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextColor(Color.WHITE);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        btn.setMinHeight(dp(44));
        btn.setMinimumHeight(dp(44));
        btn.setMinWidth(dp(64));
        btn.setPadding(dp(16), dp(8), dp(16), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0x99000000);
        bg.setStroke(dp(1), 0x44FFFFFF);
        bg.setCornerRadius(dp(22));
        btn.setBackground(bg);
        return btn;
    }

    private void showCameraErrorAndFinish() {
        if (errorShown || isFinishing() || isDestroyed()) return;
        errorShown = true;
        new AlertDialog.Builder(this)
            .setTitle(R.string.camera_unavailable_title)
            .setMessage(R.string.scan_camera_error)
            .setPositiveButton(R.string.btn_ok, (d, w) -> finish())
            .setOnCancelListener(d -> finish())
            .show();
    }

    @Override protected void onResume() {
        super.onResume();
        if (finishedWithResult) return;
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            try {
                barcodeView.resume();
            } catch (RuntimeException e) {
                showCameraErrorAndFinish();
            }
        } else if (!permissionRequested) {
            permissionRequested = true;
            requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA);
        } else {
            finish();
        }
    }

    @Override protected void onPause() {
        torchOn = false;
        if (torchButton != null) torchButton.setText(R.string.btn_torch_on);
        if (barcodeView != null) {
            try {
                barcodeView.pauseAndWait();
            } catch (RuntimeException ignored) {
            }
        }
        super.onPause();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                try {
                    barcodeView.resume();
                } catch (RuntimeException e) {
                    showCameraErrorAndFinish();
                }
            } else {
                finish();
            }
        }
    }

    @Override public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (barcodeView != null && barcodeView.onKeyDown(keyCode, event)) return true;
        return super.onKeyDown(keyCode, event);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
