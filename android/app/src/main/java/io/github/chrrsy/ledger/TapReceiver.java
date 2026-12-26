package io.github.chrrsy.ledger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.Toast;
import java.util.List;

/** A tap on a square or a page arrow of the widget. */
public class TapReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent intent) {
    Uri u = intent.getData();
    if (u == null) return;
    List<String> path = u.getPathSegments();
    if ("page".equals(u.getAuthority())) {
      LedgerWidget.prefs(c).edit().putInt("page" + path.get(0), Integer.parseInt(path.get(1))).apply();
      LedgerWidget.redraw(c);
      return;
    }
    String problem = Store.tap(c, path.get(0), path.get(1));
    if (problem != null) { Toast.makeText(c, problem, Toast.LENGTH_LONG).show(); return; }
    LedgerWidget.redraw(c);
    MainActivity.widgetChanged();
    SyncJob.soon(c);
  }
}
