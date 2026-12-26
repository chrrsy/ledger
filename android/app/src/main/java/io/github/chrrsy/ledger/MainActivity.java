package io.github.chrrsy.ledger;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** The ledger web app, full screen, with a bridge to the data the widget uses. */
public class MainActivity extends Activity {
  private static final int PICK_FILE = 1, SAVE_FILE = 2;
  private static MainActivity current;
  private boolean resumed;

  private WebView web;
  private ValueCallback<Uri[]> picking;
  private String saving;

  /**
   * The widget or a background sync changed the data: let the web app take it in, if it's on
   * screen. In the background it would take the change and then be frozen before sending it;
   * the sync job sends it instead, and the web app catches up in onResume.
   */
  static void widgetChanged() {
    MainActivity a = current;
    if (a != null) a.runOnUiThread(() -> { if (a.resumed) a.pull(); });
  }

  private void pull() {
    if (web != null) web.evaluateJavascript("window.ledgerApp && window.ledgerApp.pull()", null);
  }

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    current = this;
    FrameLayout frame = new FrameLayout(this);
    frame.setBackgroundResource(R.color.bg);
    web = new WebView(this);
    web.setBackgroundColor(0);
    frame.addView(web);
    setContentView(frame);
    // Keep clear of the status bar, the gesture bar and the keyboard
    frame.setOnApplyWindowInsetsListener((v, insets) -> {
      android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
      v.setPadding(i.left, i.top, i.right, i.bottom);
      return WindowInsets.CONSUMED;
    });
    barIcons(getResources().getConfiguration());

    String start = getString(R.string.start_url);
    Uri home = Uri.parse(start);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setTextZoom(100); // the app has its own font sizes
    web.addJavascriptInterface(new Bridge(), "LedgerAndroid");
    web.setWebViewClient(new WebViewClient() {
      // Only the ledger itself opens in here (it can reach the bridge); links go to the browser
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
        Uri u = r.getUrl();
        if (home.getScheme().equals(u.getScheme()) && home.getAuthority().equals(u.getAuthority())
            && u.getPath() != null && u.getPath().startsWith(home.getPath()) && !u.getPath().endsWith(".apk")) return false;
        open(u);
        return true;
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (picking != null) picking.onReceiveValue(null);
        picking = callback;
        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK_FILE);
        return true;
      }
    });
    web.loadUrl(start);
  }

  private void barIcons(Configuration c) {
    boolean night = (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
    getWindow().getDecorView().post(() -> getWindow().getInsetsController().setSystemBarsAppearance(night ? 0 : light, light));
  }

  @Override public void onConfigurationChanged(Configuration c) {
    super.onConfigurationChanged(c);
    ((FrameLayout) web.getParent()).setBackgroundResource(R.color.bg);
    barIcons(c);
  }

  private void open(Uri u) {
    try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { /* nothing can open it */ }
  }

  @Override protected void onResume() { super.onResume(); resumed = true; web.onResume(); pull(); }

  @Override protected void onPause() {
    resumed = false;
    // Send unsent changes now, before Android freezes the app
    web.evaluateJavascript("window.ledgerApp && window.ledgerApp.leaving()", null);
    SyncJob.soon(this); // keeps the app awake until they're sent
    super.onPause();
  }

  @Override protected void onStop() { super.onStop(); LedgerWidget.redraw(this); }

  @Override protected void onDestroy() {
    if (current == this) current = null;
    web.destroy();
    web = null;
    super.onDestroy();
  }

  /** Back closes an open dialog, menu or drawer first, then leaves the app. */
  @Override public void onBackPressed() {
    web.evaluateJavascript("!!(window.ledgerApp && window.ledgerApp.back())", (closed) -> { if (!"true".equals(closed)) moveTaskToBack(true); });
  }

  @Override protected void onActivityResult(int request, int result, Intent d) {
    Uri uri = result == RESULT_OK && d != null ? d.getData() : null;
    if (request == PICK_FILE && picking != null) {
      picking.onReceiveValue(uri == null ? null : new Uri[] { uri });
      picking = null;
    } else if (request == SAVE_FILE) {
      if (uri != null && saving != null) {
        try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
          out.write(saving.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
          android.widget.Toast.makeText(this, String.valueOf(e.getMessage()), android.widget.Toast.LENGTH_LONG).show();
        }
      }
      saving = null;
    }
  }

  @Override public void onRequestPermissionsResult(int request, String[] names, int[] results) {
    boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
    web.evaluateJavascript("window.ledgerApp && window.ledgerApp.reminderAllowed(" + ok + ")", null);
  }

  /** What the web app can call, as window.LedgerAndroid. */
  private final class Bridge {
    @JavascriptInterface public int version() {
      try {
        return (int) getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
      } catch (PackageManager.NameNotFoundException e) { return 0; }
    }

    @JavascriptInterface public String pull() { return Store.pull(getApplicationContext()); }

    @JavascriptInterface public boolean save(String data, String synced, double syncedAt, int rev, String meta) {
      if (!Store.save(getApplicationContext(), data, synced, (long) syncedAt, rev, meta)) return false;
      runOnUiThread(() -> LedgerWidget.redraw(getApplicationContext()));
      return true;
    }

    @JavascriptInterface public String reminder() { return ClockReceiver.reminder(getApplicationContext()); }

    /** "HH:MM", or "" for none. Asks for permission to notify the first time. */
    @JavascriptInterface public void setReminder(String time) {
      ClockReceiver.setReminder(getApplicationContext(), time);
      if (!time.isEmpty() && android.os.Build.VERSION.SDK_INT >= 33
          && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        runOnUiThread(() -> requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1));
      }
    }

    @JavascriptInterface public void saveFile(String name, String text) {
      runOnUiThread(() -> {
        saving = text;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
      });
    }

    @JavascriptInterface public void openUrl(String url) {
      Uri u = Uri.parse(url);
      if ("https".equals(u.getScheme())) runOnUiThread(() -> open(u));
    }
  }
}
