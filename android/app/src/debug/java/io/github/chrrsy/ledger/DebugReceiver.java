package io.github.chrrsy.ledger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;
import org.json.JSONArray;
import org.json.JSONObject;

/** Runs files/cases.json (made by core.js) through Ledger.java and writes files/results.json. */
public class DebugReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) {
    try {
      Path dir = c.getFilesDir().toPath();
      if ("sync".equals(i.getAction())) { new Thread(() -> { Store.sync(c.getApplicationContext()); LedgerWidget.redraw(c.getApplicationContext()); }).start(); return; }
      if ("remind".equals(i.getAction())) { c.sendBroadcast(new Intent(c, ClockReceiver.class).setAction(ClockReceiver.REMIND)); return; }
      JSONArray cases = new JSONArray(new String(Files.readAllBytes(dir.resolve("cases.json")), "UTF-8")), out = new JSONArray();
      for (int n = 0; n < cases.length(); n++) {
        JSONObject k = cases.getJSONObject(n), r = new JSONObject();
        Ledger l = new Ledger(k.getString("text"));
        JSONArray cols = new JSONArray(), next = new JSONArray();
        for (Ledger.Column x : l.columns()) cols.put(x.id + "|" + x.type + "|" + x.start + "|" + x.dead + "|" + x.diedOn + "|" + new TreeSet<>(x.editDays) + "|" + l.deadBefore(x.id, k.getString("date")) + "|" + l.deadRuleBroken(x.id));
        JSONArray values = k.getJSONArray("values"), cycle = k.getJSONArray("cycle");
        List<String> cy = new ArrayList<>();
        for (int j = 0; j < cycle.length(); j++) cy.add(cycle.getString(j));
        for (int j = 0; j < values.length(); j++) { String v = values.getString(j); next.put(Ledger.next(v, cy) + "|" + Ledger.symbolOf(v) + "|" + Ledger.noteOf(v)); }
        JSONObject set = k.getJSONObject("set");
        l.set(k.getString("date"), set.getString("id"), set.getString("value"));
        out.put(r.put("cols", cols).put("next", next).put("text", l.serialize()));
      }
      Files.write(dir.resolve("results.json"), out.toString().getBytes("UTF-8"));
    } catch (Exception e) { throw new RuntimeException(e); }
  }
}
