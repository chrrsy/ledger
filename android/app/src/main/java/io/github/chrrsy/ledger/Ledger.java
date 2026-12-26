package io.github.chrrsy.ledger;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The parts of core.js the widget needs, with the same rules. The web app stays the source
 * of truth: it hands over each type's symbols and their colors (see meta in Store).
 */
final class Ledger {
  static final String NEW = "\uD83D\uDCA1", DEAD = "\uD83E\uDEA6", REVIVED = "\uD83E\uDEBD";

  static final class Column {
    String id, name, type, start = "", diedOn = "";
    boolean pinned, dead;
    int index;
    Set<String> editDays = new HashSet<>();
  }

  final JSONObject json;
  final JSONObject entries;

  Ledger(String text) throws JSONException {
    json = text == null || text.trim().isEmpty() ? new JSONObject("{\"version\":1,\"columns\":[],\"entries\":{}}") : new JSONObject(text);
    if (json.optJSONArray("columns") == null) json.put("columns", new JSONArray());
    if (json.optJSONObject("entries") == null) json.put("entries", new JSONObject());
    entries = json.getJSONObject("entries");
  }

  String get(String date, String id) {
    JSONObject day = entries.optJSONObject(date);
    return day == null ? "" : day.optString(id, "");
  }

  void set(String date, String id, String value) throws JSONException {
    JSONObject day = entries.optJSONObject(date);
    if (isEmpty(value)) {
      if (day == null) return;
      day.remove(id);
      if (day.length() == 0) entries.remove(date);
    } else {
      if (day == null) entries.put(date, day = new JSONObject());
      day.put(id, value);
    }
  }

  boolean hasColumn(String id) {
    JSONArray cols = json.optJSONArray("columns");
    for (int i = 0; i < cols.length(); i++) {
      JSONObject c = cols.optJSONObject(i);
      if (c != null && id.equals(c.optString("id"))) return true;
    }
    return false;
  }

  // --- values ---------------------------------------------------------------

  static boolean isEmpty(String v) {
    String t = v == null ? "" : v.trim();
    return t.isEmpty() || t.equals("-") || t.equals("\u2014");
  }

  static String bare(String s) { return s.replace("\uFE0F", ""); }

  /** The symbol a value starts with, or "" when it's all note. */
  static String symbolOf(String v) {
    String t = v == null ? "" : v.trim();
    if (t.isEmpty()) return "";
    int cp = t.codePointAt(0);
    if (Character.isLetterOrDigit(cp)) return "";
    int end = Character.charCount(cp);
    // Keep an emoji whole: style marks, skin tones and joined emoji
    while (end < t.length()) {
      int next = t.codePointAt(end);
      if (next == 0xFE0F || (next >= 0x1F3FB && next <= 0x1F3FF)) end += Character.charCount(next);
      else if (next == 0x200D && end + 1 < t.length()) end += 1 + Character.charCount(t.codePointAt(end + 1));
      else break;
    }
    return t.substring(0, end);
  }

  static String noteOf(String v) {
    String t = v == null ? "" : v.trim();
    return t.substring(symbolOf(t).length()).trim();
  }

  static boolean isDead(String v) {
    String t = v.trim().toLowerCase();
    return t.startsWith(DEAD) || t.contains("abandoned") || t.contains("dropped");
  }

  static boolean isRevive(String v) { return bare(symbolOf(v)).equals(REVIVED); }

  /** The value after one tap: through the cycle, then empty. A note is never wiped. */
  static String next(String current, List<String> cycle) {
    if (isEmpty(current)) return cycle.get(0);
    String head = symbolOf(current), note = noteOf(current);
    int at = -1;
    for (int i = 0; i < cycle.size() && !head.isEmpty(); i++) if (bare(cycle.get(i)).equals(bare(head))) { at = i; break; }
    String next = at == -1 ? cycle.get(0) : at + 1 < cycle.size() ? cycle.get(at + 1) : "";
    if (next.isEmpty() && !note.isEmpty()) next = cycle.get(0);
    return note.isEmpty() ? next : next + " " + note;
  }

  // --- the dead rule ----------------------------------------------------------

  private TreeMap<String, String> history(String id) {
    TreeMap<String, String> out = new TreeMap<>();
    for (Iterator<String> it = entries.keys(); it.hasNext(); ) {
      String date = it.next(), v = get(date, id);
      if (!isEmpty(v)) out.put(date, v);
    }
    return out;
  }

  boolean deadBefore(String id, String date) {
    Map.Entry<String, String> last = history(id).lowerEntry(date);
    return last != null && isDead(last.getValue());
  }

  boolean deadRuleBroken(String id) {
    boolean dead = false;
    for (String v : history(id).values()) {
      if (dead && !isRevive(v)) return true;
      dead = isDead(v);
    }
    return false;
  }

  // --- columns ------------------------------------------------------------------

  /** Pinned first, then the living oldest first, then the dead, most recently died first. */
  List<Column> columns() {
    List<Column> all = new ArrayList<>();
    JSONArray arr = json.optJSONArray("columns");
    for (int i = 0; i < arr.length(); i++) {
      JSONObject c = arr.optJSONObject(i);
      if (c == null || c.optString("id").isEmpty()) continue;
      Column col = new Column();
      col.index = i;
      col.id = c.optString("id");
      col.name = c.optString("name");
      String type = c.optString("type");
      col.type = type.equals("practice") || type.equals("theory") ? type : "rule";
      col.pinned = c.optBoolean("pinned");
      col.start = c.optString("created");
      TreeMap<String, String> h = new TreeMap<>();
      for (Iterator<String> it = entries.keys(); it.hasNext(); ) {
        String date = it.next(), v = get(date, col.id);
        if (!v.isEmpty()) h.put(date, v);
      }
      if (!h.isEmpty()) {
        if (col.start.isEmpty() || h.firstKey().compareTo(col.start) < 0) col.start = h.firstKey();
        col.dead = isDead(h.lastEntry().getValue());
        if (col.dead) col.diedOn = h.lastKey();
      }
      col.editDays = editDays(c.optJSONArray("history"));
      all.add(col);
    }
    Comparator<Column> byAge = Comparator.<Column, String>comparing((c) -> c.start.isEmpty() ? "9999-12-31" : c.start).thenComparing((c) -> c.index);
    Comparator<Column> byDeath = Comparator.<Column, String>comparing((c) -> c.diedOn).reversed().thenComparing((c) -> c.index);
    List<Column> pinned = new ArrayList<>(), living = new ArrayList<>(), dead = new ArrayList<>();
    for (Column c : all) (c.pinned ? pinned : c.dead ? dead : living).add(c);
    Collections.sort(pinned, byAge);
    Collections.sort(living, byAge);
    Collections.sort(dead, byDeath);
    pinned.addAll(living);
    pinned.addAll(dead);
    return pinned;
  }

  /** Days with an update: edits within 24 hours of the first in a group count as one, on the last one's day. */
  static Set<String> editDays(JSONArray versions) {
    List<JSONObject> groups = new ArrayList<>();
    LocalDateTime started = null;
    for (int i = 0; versions != null && i < versions.length(); i++) {
      JSONObject v = versions.optJSONObject(i);
      if (v == null) continue;
      String at = v.optString("at");
      LocalDateTime t = at.isEmpty() ? null : LocalDateTime.parse(at);
      if (t != null && started != null && ChronoUnit.SECONDS.between(started, t) < 86400) groups.set(groups.size() - 1, v);
      else { groups.add(v); started = t; }
    }
    Set<String> days = new HashSet<>();
    JSONObject prev = null;
    for (JSONObject v : groups) {
      if (prev != null && same(prev, v)) continue;
      if (prev != null && !v.optString("at").isEmpty()) days.add(v.optString("at").substring(0, 10));
      prev = v;
    }
    return days;
  }

  private static boolean same(JSONObject a, JSONObject b) {
    for (String k : new String[] { "name", "text", "type" }) if (!a.optString(k).equals(b.optString(k))) return false;
    return true;
  }

  static String shortDate(LocalDate d) {
    return new String[] { "mo", "tu", "we", "th", "fr", "sa", "su" }[d.getDayOfWeek().getValue() - 1] + " " + d.getDayOfMonth();
  }

  // --- writing the file: byte for byte what core.js serialize() writes -------------

  String serialize() {
    List<String> cols = new ArrayList<>(), days = new ArrayList<>();
    JSONArray arr = json.optJSONArray("columns");
    for (int i = 0; i < arr.length(); i++) cols.add("    " + write(arr.opt(i)));
    List<String> dates = new ArrayList<>();
    for (Iterator<String> it = entries.keys(); it.hasNext(); ) dates.add(it.next());
    Collections.sort(dates, Collections.reverseOrder());
    for (String d : dates) {
      JSONObject day = entries.optJSONObject(d);
      if (day != null && day.length() > 0) days.add("    " + quote(d) + ": " + write(day));
    }
    StringBuilder out = new StringBuilder("{\n  \"version\": 1,\n");
    for (Iterator<String> it = json.keys(); it.hasNext(); ) {
      String k = it.next();
      if (!k.equals("version") && !k.equals("columns") && !k.equals("entries")) out.append("  ").append(quote(k)).append(": ").append(write(json.opt(k))).append(",\n");
    }
    out.append("  \"columns\": ").append(block("[", cols, "]")).append(",\n  \"entries\": ").append(block("{", days, "}")).append("\n}\n");
    return out.toString();
  }

  private static String block(String open, List<String> items, String close) {
    return items.isEmpty() ? open + close : open + "\n" + String.join(",\n", items) + "\n  " + close;
  }

  private static String write(Object v) {
    if (v instanceof JSONObject) {
      List<String> parts = new ArrayList<>();
      JSONObject o = (JSONObject) v;
      for (Iterator<String> it = o.keys(); it.hasNext(); ) { String k = it.next(); parts.add(quote(k) + ":" + write(o.opt(k))); }
      return "{" + String.join(",", parts) + "}";
    }
    if (v instanceof JSONArray) {
      List<String> parts = new ArrayList<>();
      JSONArray a = (JSONArray) v;
      for (int i = 0; i < a.length(); i++) parts.add(write(a.opt(i)));
      return "[" + String.join(",", parts) + "]";
    }
    return v instanceof String ? quote((String) v) : String.valueOf(v);
  }

  /** JSON.stringify's escaping (org.json also escapes slashes, which would rewrite the file). */
  static String quote(String s) {
    StringBuilder b = new StringBuilder("\"");
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      switch (c) {
        case '"': b.append("\\\""); break;
        case '\\': b.append("\\\\"); break;
        case '\n': b.append("\\n"); break;
        case '\r': b.append("\\r"); break;
        case '\t': b.append("\\t"); break;
        case '\b': b.append("\\b"); break;
        case '\f': b.append("\\f"); break;
        default: if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
      }
    }
    return b.append('"').toString();
  }
}
