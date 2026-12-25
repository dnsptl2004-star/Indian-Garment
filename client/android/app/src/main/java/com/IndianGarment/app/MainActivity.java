package com.IndianGarment.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.tasks.Task;
import java.security.MessageDigest;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private ActivityResultLauncher<Intent> googleSignInLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }

        View rootView = findViewById(android.R.id.content);
        if (rootView != null) {
            rootView.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(rootView, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(rootView);
        }

        googleSignInLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (result.getData() == null) {
                    dispatchGoogleAuthResult(null, "canceled");
                    return;
                }
                Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(result.getData());
                try {
                    GoogleSignInAccount account = task.getResult(ApiException.class);
                    String idToken = account != null ? account.getIdToken() : null;
                    if (idToken != null && !idToken.isEmpty()) {
                        dispatchGoogleAuthResult(idToken, null);
                    } else {
                        dispatchGoogleAuthResult(null, "Google did not return an ID token for this account.");
                    }
                } catch (ApiException e) {
                    int code = e.getStatusCode();
                    if (code == CommonStatusCodes.CANCELED || code == 12501) {
                        dispatchGoogleAuthResult(null, "canceled");
                    } else if (code == CommonStatusCodes.DEVELOPER_ERROR || code == 10) {
                        String sha1 = getSigningSha1();
                        String shaHint = sha1 != null ? " (Package: " + getPackageName() + ", SHA-1: " + sha1 + ")" : "";
                        dispatchGoogleAuthResult(
                            null,
                            "[10] Add Android OAuth Client ID in Google Cloud Console" + shaHint
                        );
                    } else if (code == 12500) {
                        dispatchGoogleAuthResult(
                            null,
                            "[12500] Google Sign-In failed. Ensure OAuth Consent Screen is published or phone Gmail is a Test User."
                        );
                    } else {
                        dispatchGoogleAuthResult(
                            null,
                            "[" + code + "] " + (e.getMessage() != null ? e.getMessage() : "Google Sign-In failed.")
                        );
                    }
                } catch (Exception e) {
                    dispatchGoogleAuthResult(null, e.getMessage() != null ? e.getMessage() : "Google Sign-In failed.");
                }
            }
        );

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new GoogleAuthBridge(), "AndroidGoogleAuth");
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ return Boolean(window.__handleAndroidBack && window.__handleAndroidBack()); })()",
                    value -> {
                        if ("true".equals(value)) {
                            return;
                        }
                        setEnabled(false);
                        getOnBackPressedDispatcher().onBackPressed();
                        setEnabled(true);
                    }
                );
            }
        });
    }

    @SuppressWarnings("deprecation")
    private String getSigningSha1() {
        try {
            PackageManager pm = getPackageManager();
            Signature[] signatures;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = pm.getPackageInfo(getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                signatures = info.signingInfo != null ? info.signingInfo.getApkContentsSigners() : null;
            } else {
                PackageInfo info = pm.getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
                signatures = info.signatures;
            }
            if (signatures == null || signatures.length == 0) return null;
            byte[] digest = MessageDigest.getInstance("SHA-1").digest(signatures[0].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < digest.length; i++) {
                if (i > 0) sb.append(':');
                sb.append(String.format("%02X", digest[i] & 0xFF));
            }
            return sb.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private void dispatchGoogleAuthResult(String idToken, String error) {
        runOnUiThread(() -> {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            WebView webView = getBridge().getWebView();
            String tokenJson = idToken != null ? JSONObject.quote(idToken) : "null";
            String errorJson = error != null ? JSONObject.quote(error) : "null";
            String script = "window.__onNativeGoogleAuthResult && window.__onNativeGoogleAuthResult({ idToken: "
                + tokenJson + ", error: " + errorJson + " });";
            webView.evaluateJavascript(script, null);
        });
    }

    private class GoogleAuthBridge {
        @JavascriptInterface
        public void signIn(String serverClientId) {
            if (serverClientId == null || serverClientId.trim().isEmpty()) {
                dispatchGoogleAuthResult(null, "Google Client ID is not configured in app.");
                return;
            }
            String cleanClientId = serverClientId.trim();
            runOnUiThread(() -> {
                try {
                    GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                        .requestIdToken(cleanClientId)
                        .requestEmail()
                        .build();
                    GoogleSignInClient client = GoogleSignIn.getClient(MainActivity.this, gso);
                    client.signOut().addOnCompleteListener(MainActivity.this, task -> {
                        if (googleSignInLauncher != null) {
                            googleSignInLauncher.launch(client.getSignInIntent());
                        } else {
                            dispatchGoogleAuthResult(null, "Google Sign-In launcher unavailable.");
                        }
                    });
                } catch (Exception e) {
                    dispatchGoogleAuthResult(null, e.getMessage() != null ? e.getMessage() : "Google Sign-In failed.");
                }
            });
        }
    }
}
