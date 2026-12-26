package io.github.chrrsy.ledger;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;

/** Asks the launcher to add the widget. */
public class PinActivity extends Activity {
  @Override protected void onResume() {
    super.onResume();
    AppWidgetManager.getInstance(this).requestPinAppWidget(new ComponentName(this, LedgerWidget.class), null, null);
    finish();
  }
}
