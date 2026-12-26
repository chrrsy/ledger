package io.github.chrrsy.ledger;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Bundle;
import android.util.SizeF;
import android.util.TypedValue;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class LedgerWidget extends AppWidgetProvider {
  static SharedPreferences prefs(Context c) { return c.getSharedPreferences("widget", Context.MODE_PRIVATE); }

  static int[] ids(Context c) {
    return AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c, LedgerWidget.class));
  }

  static void redraw(Context c) {
    AppWidgetManager m = AppWidgetManager.getInstance(c);
    for (int id : ids(c)) draw(c, m, id);
  }

  @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
    for (int id : ids) draw(c, m, id);
    ClockReceiver.schedule(c);
    SyncJob.schedulePeriodic(c);
  }

  @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) { draw(c, m, id); }

  @Override public void onDeleted(Context c, int[] ids) {
    SharedPreferences.Editor e = prefs(c).edit();
    for (int id : ids) e.remove("page" + id);
    e.apply();
  }

  private static void draw(Context c, AppWidgetManager m, int id) {
    Bundle o = m.getAppWidgetOptions(id);
    // The sizes it can have (upright, sideways); Android picks the matching one
    List<SizeF> sizes = o.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
    if (sizes == null || sizes.isEmpty()) {
      sizes = new ArrayList<>();
      int w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0), h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
      sizes.add(new SizeF(w > 0 ? w : 340, h > 0 ? h : 380));
    }
    Store.View view = Store.view(c);
    Map<SizeF, RemoteViews> views = new HashMap<>();
    for (SizeF s : sizes) if (views.size() < 4) views.put(s, build(c, view, id, s));
    m.updateAppWidget(id, views.size() == 1 ? views.values().iterator().next() : new RemoteViews(views));
  }

  private static RemoteViews build(Context c, Store.View view, int id, SizeF size) {
    RemoteViews root = new RemoteViews(c.getPackageName(), view == null || view.ledger.columns().isEmpty() ? R.layout.widget_empty : R.layout.widget);
    root.setOnClickPendingIntent(android.R.id.background, PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE));
    if (view == null || view.ledger.columns().isEmpty()) {
      root.setTextViewText(R.id.message, view == null ? c.getString(R.string.widget_setup) : view.text("noPhilosophies", c.getString(R.string.widget_none)));
      return root;
    }
    GridPainter p = new GridPainter(c, view, size.getWidth(), size.getHeight(), prefs(c).getInt("page" + id, 0));
    root.setIcon(R.id.grid, "setImageIcon", Icon.createWithBitmap(p.draw(false)), Icon.createWithBitmap(p.draw(true)));
    root.removeAllViews(R.id.taps);
    for (GridPainter.Tap t : p.taps()) {
      RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.tap);
      int px = TypedValue.COMPLEX_UNIT_PX;
      v.setViewLayoutWidth(R.id.tap, t.w, px);
      v.setViewLayoutHeight(R.id.tap, t.h, px);
      v.setViewLayoutMargin(R.id.tap, RemoteViews.MARGIN_LEFT, t.x, px);
      v.setViewLayoutMargin(R.id.tap, RemoteViews.MARGIN_TOP, t.y, px);
      v.setContentDescription(R.id.tap, t.label);
      Uri what = t.id == null
          ? new Uri.Builder().scheme("ledger").authority("page").appendPath(String.valueOf(id)).appendPath(String.valueOf(t.page)).build()
          : new Uri.Builder().scheme("ledger").authority("cell").appendPath(t.date).appendPath(t.id).build();
      Intent i = new Intent(c, TapReceiver.class).setData(what).addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
      v.setOnClickPendingIntent(R.id.tap, PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
      root.addView(R.id.taps, v);
    }
    return root;
  }
}
