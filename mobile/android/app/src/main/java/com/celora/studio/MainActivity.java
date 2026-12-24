package com.celora.studio;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int CELORA_PERM_REQ = 701;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new CeloraNativeBridge(), "CeloraNative");
        }
    }

    private String[] getRequiredPermissions() {
        // Batch 6: the system photo/file picker needs no broad media permission.
        // Only legacy Android needs write access for Documents export.
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q) {
            return new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE};
        }
        return new String[0];
    }

    private boolean checkAllGranted() {
        for (String p : getRequiredPermissions()) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return true;
    }

    private void notifyWebPermissions(boolean granted) {
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().post(() ->
                this.bridge.getWebView().evaluateJavascript(
                    "if(window.__onCeloraPermissionsResult){window.__onCeloraPermissionsResult(" + granted + ");}",
                    null
                )
            );
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CELORA_PERM_REQ) {
            notifyWebPermissions(checkAllGranted());
        }
    }

    public class CeloraNativeBridge {
        @JavascriptInterface
        public boolean hasMediaPermission() {
            return checkAllGranted();
        }

        @JavascriptInterface
        public void requestAppPermissions() {
            runOnUiThread(() -> {
                if (checkAllGranted()) {
                    notifyWebPermissions(true);
                    return;
                }
                ActivityCompat.requestPermissions(MainActivity.this, getRequiredPermissions(), CELORA_PERM_REQ);
            });
        }
    }
}
