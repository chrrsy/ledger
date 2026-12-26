package io.github.chrrsy.ledger;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the widget knows, shared with the web app inside MainActivity.
 *
 *   data    the ledger as last seen (from the web app, or from GitHub)
 *   synced  the GitHub file as of the last sync by either side
 *   syncedAt  when `synced` was read or written, to tell which side's copy is newer
 *   dirty   the web app has changes that aren't on GitHub yet, so `data` is ahead of `synced`
 *   ops     cells tapped on the widget that the web app hasn't taken in yet
 *   rev     goes up on every change made here; the web app must have seen it before it saves
 *   meta    from the web app: GitHub connection, each type's symbols, colors, wording
 *
 * The web app keeps its own copy. When it opens it calls pull(), merges `synced` as if it had
 * just read it from GitHub, applies the ops, and confirms with save().
 */
final class Store {
  private static final Object LOCK = new Object(), NETWORK = new Object();

  private static AtomicFile file(Context c) { return new AtomicFile(new File(c.getFilesDir(), "ledger-state.json")); }

  private static JSONObject read(Context c) {
    try {
      return new JSONObject(new String(file(c).readFully(), StandardCharsets.UTF_8));
    } catch (IOException | JSONException e) {
      return new JSONObject();
    }
  }

  private static void write(Context c, JSONObject s) {
    AtomicFile f = file(c);
    FileOutputStream out = null;
    try {
      out = f.startWrite();
      out.write(s.toString().getBytes(StandardCharsets.UTF_8));
      f.finishWrite(out);
    } catch (IOException e) {
      if (out != null) f.failWrite(out);
      throw new RuntimeException(e);
    }
  }

  private static JSONArray ops(JSONObject s) {
    JSONArray a = s.optJSONArray("ops");
    return a == null ? new JSONArray() : a;
  }

  private static void apply(Ledger l, JSONArray ops) throws JSONException {
    for (int i = 0; i < ops.length(); i++) {
      JSONObject op = ops.getJSONObject(i);
      // Skip a philosophy that has been deleted on another device
      if (l.hasColumn(op.getString("id"))) l.set(op.getString("date"), op.getString("id"), op.getString("value"));
    }
  }

  // --- for the web app --------------------------------------------------------

  static String pull(Context c) {
    synchronized (LOCK) {
      JSONObject s = read(c), out = new JSONObject();
      try {
        out.put("rev", s.optInt("rev")).put("synced", s.optString("synced")).put("syncedAt", s.optLong("syncedAt")).put("ops", ops(s));
      } catch (JSONException e) { throw new RuntimeException(e); }
      return out.toString();
    }
  }

  /** False if the widget changed something the web app hasn't pulled yet. */
  static boolean save(Context c, String data, String synced, long syncedAt, int rev, String meta) {
    synchronized (LOCK) {
      JSONObject s = read(c);
      if (s.optInt("rev") != rev) return false;
      try {
        s.put("data", data).put("synced", synced).put("syncedAt", syncedAt).put("dirty", !data.equals(synced)).put("ops", new JSONArray()).put("meta", new JSONObject(meta));
      } catch (JSONException e) { return false; }
      write(c, s);
      return true;
    }
  }

  // --- for the widget -----------------------------------------------------------

  static final class View {
    Ledger ledger;
    JSONObject meta;

    List<String> cycle(String type) {
      List<String> out = new ArrayList<>();
      JSONObject cycles = meta.optJSONObject("cycles");
      JSONArray a = cycles == null ? null : cycles.optJSONArray(type);
      for (int i = 0; a != null && i < a.length(); i++) out.add(a.optString(i));
      return out;
    }

    String text(String key, String fallback) {
      JSONObject t = meta.optJSONObject("text");
      return t == null ? fallback : t.optString(key, fallback);
    }
  }

  /** The ledger with widget taps applied, or null before the app has been opened once. */
  static View view(Context c) {
    synchronized (LOCK) {
      JSONObject s = read(c);
      if (!s.has("data") || s.optJSONObject("meta") == null) return null;
      try {
        View v = new View();
        v.ledger = new Ledger(s.getString("data"));
        apply(v.ledger, ops(s));
        v.meta = s.getJSONObject("meta");
        return v;
      } catch (JSONException e) { return null; }
    }
  }

  /** Cycle one square. Returns a message when the dead rule doesn't allow it, else null. */
  static String tap(Context c, String date, String id) {
    synchronized (LOCK) {
      View v = view(c);
      if (v == null) return null;
      Ledger.Column col = null;
      for (Ledger.Column x : v.ledger.columns()) if (x.id.equals(id)) col = x;
      if (col == null) return null;
      List<String> cycle = v.cycle(col.type);
      if (v.ledger.deadBefore(id, date)) { cycle = new ArrayList<>(); cycle.add(Ledger.REVIVED); }
      if (cycle.isEmpty()) return null;
      String value = Ledger.next(v.ledger.get(date, id), cycle);
      try {
        v.ledger.set(date, id, value);
        if (v.ledger.deadRuleBroken(id)) return v.text("afterDead", "After " + Ledger.DEAD + " the next entry has to be " + Ledger.REVIVED + " revived");
        JSONObject s = read(c);
        JSONArray kept = new JSONArray(), all = ops(s);
        for (int i = 0; i < all.length(); i++) {
          JSONObject op = all.getJSONObject(i);
          if (!(op.getString("date").equals(date) && op.getString("id").equals(id))) kept.put(op);
        }
        kept.put(new JSONObject().put("date", date).put("id", id).put("value", value));
        s.put("ops", kept).put("rev", s.optInt("rev") + 1);
        write(c, s);
      } catch (JSONException e) { throw new RuntimeException(e); }
      return null;
    }
  }

  // --- GitHub -------------------------------------------------------------------

  /** The web app has changes that aren't on GitHub yet. */
  static boolean dirty(Context c) {
    synchronized (LOCK) { return read(c).optBoolean("dirty"); }
  }

  static boolean connected(Context c) {
    synchronized (LOCK) {
      JSONObject meta = read(c).optJSONObject("meta");
      return meta != null && meta.optJSONObject("github") != null;
    }
  }

  /** Read the file, add the widget's taps, write it back. False if it should be tried again later. */
  static boolean sync(Context c) {
    synchronized (NETWORK) {
      for (int attempt = 0; attempt < 4; attempt++) {
        JSONObject github;
        JSONArray push = new JSONArray();
        synchronized (LOCK) {
          JSONObject s = read(c), meta = s.optJSONObject("meta");
          github = meta == null ? null : meta.optJSONObject("github");
          JSONArray all = ops(s);
          for (int i = 0; i < all.length(); i++) if (!all.optJSONObject(i).optBoolean("pushed")) push.put(all.optJSONObject(i));
        }
        if (github == null) return true;
        try {
          StringBuilder path = new StringBuilder();
          for (String part : github.getString("path").split("/")) path.append('/').append(android.net.Uri.encode(part));
          String url = c.getString(R.string.api_base) + "repos/" + github.getString("repo") + "/contents" + path;
          long at = System.currentTimeMillis();
          Response r = request("GET", url, github.getString("token"), null);
          if (r.status != 200) return r.status == 404 || r.status == 401 || r.status == 403; // the web app explains these
          JSONObject f = new JSONObject(r.body);
          String text = new String(Base64.decode(f.optString("content"), Base64.DEFAULT), StandardCharsets.UTF_8);
          Ledger remote = new Ledger(text);
          apply(remote, push);
          if (push.length() > 0) {
            String out = remote.serialize();
            if (!out.equals(text)) {
              JSONObject body = new JSONObject()
                  .put("message", "ledger: " + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")))
                  .put("content", Base64.encodeToString(out.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP))
                  .put("sha", f.getString("sha"));
              Response w = request("PUT", url, github.getString("token"), body.toString());
              if (w.status == 409 || w.status == 422) continue; // changed meanwhile: read again
              if (w.status / 100 != 2) return w.status == 401 || w.status == 403;
              text = out;
              at = System.currentTimeMillis();
            }
          }
          finish(c, text, at, push);
          return true;
        } catch (IOException e) {
          return false;
        } catch (JSONException e) {
          return true; // the file isn't valid JSON: leave it alone, the web app says so
        }
      }
      return false;
    }
  }

  private static void finish(Context c, String text, long at, JSONArray pushed) throws JSONException {
    synchronized (LOCK) {
      JSONObject s = read(c);
      boolean dirty = s.optBoolean("dirty");
      if (text.equals(s.optString("synced")) && pushed.length() == 0) return; // nothing new
      s.put("synced", text).put("syncedAt", at);
      if (!dirty) s.put("data", text);
      // Taps that reached GitHub are done, unless the web app still has its own unsent changes:
      // then it must also apply them, so they aren't undone by its older copy.
      JSONArray left = new JSONArray(), all = ops(s);
      for (int i = 0; i < all.length(); i++) {
        JSONObject op = all.getJSONObject(i);
        boolean sent = false;
        for (int j = 0; j < pushed.length(); j++) sent |= same(op, pushed.getJSONObject(j));
        if (sent && !dirty) continue;
        if (sent) op.put("pushed", true);
        left.put(op);
      }
      s.put("ops", left).put("rev", s.optInt("rev") + 1);
      write(c, s);
    }
  }

  private static boolean same(JSONObject a, JSONObject b) {
    for (String k : new String[] { "date", "id", "value" }) if (!a.optString(k).equals(b.optString(k))) return false;
    return true;
  }

  private static final class Response { int status; String body; }

  private static Response request(String method, String url, String token, String body) throws IOException {
    HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
    try {
      h.setRequestMethod(method);
      h.setConnectTimeout(8000);
      h.setReadTimeout(15000);
      h.setUseCaches(false);
      h.setRequestProperty("Accept", "application/vnd.github+json");
      h.setRequestProperty("Authorization", "Bearer " + token);
      h.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
      h.setRequestProperty("User-Agent", "ledger-app");
      if (body != null) {
        h.setDoOutput(true);
        h.setRequestProperty("Content-Type", "application/json");
        h.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
      }
      Response r = new Response();
      r.status = h.getResponseCode();
      InputStream in = r.status < 400 ? h.getInputStream() : h.getErrorStream();
      ByteArrayOutputStream buf = new ByteArrayOutputStream();
      if (in != null) { byte[] b = new byte[8192]; for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n); }
      r.body = buf.toString("UTF-8");
      return r;
    } finally {
      h.disconnect();
    }
  }

  // --- daily reminder ---------------------------------------------------------------

  /** True if a living philosophy has no symbol today. */
  static boolean todayUnfinished(Context c) {
    View v = view(c);
    if (v == null) return false;
    String today = LocalDate.now().toString();
    for (Ledger.Column col : v.ledger.columns()) if (!col.dead && Ledger.symbolOf(v.ledger.get(today, col.id)).isEmpty()) return true;
    return false;
  }
}
