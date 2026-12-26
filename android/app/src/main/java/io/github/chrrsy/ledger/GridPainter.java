package io.github.chrrsy.ledger;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.text.TextPaint;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/** Works out what fits in the widget and draws it, in the app's own look. */
final class GridPainter {
  static final class Tap { float x, y, w, h; String date, id, label; int page = -1; }

  private static final float CELL = 40, MIN_CELL = 36, PAD = 8, LABEL_MAX = 154;

  private final Context context;
  private final Store.View view;
  private final float dp;
  private final int width, height;
  private final Typeface face;
  private final TextPaint text = new TextPaint(Paint.ANTI_ALIAS_FLAG);

  // Layout, in pixels
  private final float cell, dateW, namesH, left, namesTop;
  private final int rows, pages, page;
  private final List<Ledger.Column> cols;
  private final LocalDate today = LocalDate.now();

  GridPainter(Context context, Store.View view, float widthDp, float heightDp, int wantedPage) {
    this.context = context;
    this.view = view;
    dp = context.getResources().getDisplayMetrics().density;
    width = Math.max(1, Math.round(widthDp * dp));
    height = Math.max(1, Math.round(heightDp * dp));
    String font = view.meta.optString("font");
    face = font.equals("serif") ? Typeface.SERIF : font.equals("sans") ? Typeface.SANS_SERIF : Typeface.MONOSPACE;
    text.setTextSize((float) view.meta.optDouble("fontSize", 14) * dp);

    text.setTypeface(Typeface.create(face, Typeface.BOLD));
    float w = text.measureText("today");
    text.setTypeface(face);
    dateW = Math.max(w, text.measureText("we 28")) + 8 * dp;
    float room = width - 2 * PAD * dp - dateW;

    List<Ledger.Column> living = new ArrayList<>(), dead = new ArrayList<>();
    for (Ledger.Column c : view.ledger.columns()) (c.dead ? dead : living).add(c);
    // Shrink a little to keep every living philosophy on one page; otherwise page through them
    cell = Math.max(MIN_CELL * dp, Math.min(CELL * dp, living.isEmpty() ? CELL * dp : room / living.size()));
    int fit = Math.max(1, (int) Math.floor(room / cell + 0.01f));
    pages = Math.max(1, (living.size() + fit - 1) / fit);
    page = Math.max(0, Math.min(wantedPage, pages - 1));
    // Dead ones only fill space that's left over
    if (pages == 1) for (Ledger.Column c : dead) if (living.size() < fit) living.add(c);
    cols = pages == 1 ? living : living.subList(page * fit, Math.min(living.size(), (page + 1) * fit));

    float longest = 0;
    for (Ledger.Column c : cols) longest = Math.max(longest, text.measureText(name(c)));
    float usable = height - 2 * PAD * dp;
    namesH = Math.min(Math.min(longest + 10 * dp, LABEL_MAX * dp), Math.max(usable * 0.45f, usable - 8 * cell));
    rows = Math.max(1, (int) Math.floor((usable - namesH) / cell));
    left = PAD * dp;
    namesTop = height - PAD * dp - namesH;
  }

  private static String name(Ledger.Column c) { return (c.pinned ? "* " : "") + c.name; }

  /** Cut off with three periods, like the app. */
  private String fit(String s, float room) {
    if (text.measureText(s) <= room) return s;
    int n = s.length();
    while (n > 0 && text.measureText(s.substring(0, n) + "...") > room) n = s.offsetByCodePoints(n, -1);
    return s.substring(0, n).trim() + "...";
  }

  /** Today's and yesterday's squares, and the page arrows. Everything else opens the app. */
  List<Tap> taps() {
    List<Tap> out = new ArrayList<>();
    for (int back = 0; back < Math.min(2, rows); back++) {
      LocalDate date = today.minusDays(back);
      for (int i = 0; i < cols.size(); i++) {
        Tap t = new Tap();
        t.x = left + dateW + i * cell; t.y = namesTop - (back + 1) * cell; t.w = t.h = cell;
        t.date = date.toString();
        t.id = cols.get(i).id;
        String v = view.ledger.get(t.date, t.id);
        t.label = cols.get(i).name + ", " + (back == 0 ? "today" : "yesterday") + ", " + (v.isEmpty() ? "empty" : v);
        out.add(t);
      }
    }
    if (pages > 1) {
      for (int i = 0; i < 2; i++) {
        Tap t = new Tap();
        t.w = dateW / 2; t.h = Math.min(namesH, 56 * dp); t.x = left + i * t.w; t.y = namesTop;
        t.page = (page + (i == 0 ? pages - 1 : 1)) % pages;
        t.label = i == 0 ? "previous philosophies" : "next philosophies";
        out.add(t);
      }
    }
    return out;
  }

  Bitmap draw(boolean night) {
    int bg = night ? 0xFF111111 : 0xFFFFFFFF, fg = night ? 0xFFEEEEEE : 0xFF111111;
    int muted = night ? 0xFF777777 : 0xFF888888, line = night ? 0xFF333333 : 0xFFDDDDDD;
    Bitmap b = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
    Canvas g = new Canvas(b);
    g.drawColor(bg);
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    float gridLeft = left + dateW, gridRight = gridLeft + cols.size() * cell, gridTop = namesTop - rows * cell;
    float hair = Math.max(1, Math.round(dp));

    for (int r = 0; r < rows; r++) {
      LocalDate date = today.minusDays(r);
      String key = date.toString();
      float top = namesTop - (r + 1) * cell;
      text.setTypeface(r == 0 ? Typeface.create(face, Typeface.BOLD) : face);
      text.setColor(r == 0 ? fg : muted);
      String label = r == 0 ? "today" : Ledger.shortDate(date);
      g.drawText(label, gridLeft - 8 * dp - text.measureText(label), top + cell / 2 - (text.ascent() + text.descent()) / 2, text);
      for (int i = 0; i < cols.size(); i++) drawCell(g, p, cols.get(i), key, gridLeft + i * cell, top, night, fg);
    }
    text.setTypeface(face);

    // Names, reading bottom to top, right under today
    for (int i = 0; i < cols.size(); i++) {
      Ledger.Column c = cols.get(i);
      float x = gridLeft + i * cell;
      p.setColor(c.type.equals("rule") ? (night ? 0xFF3A3254 : 0xFFE6DDF8) : c.type.equals("practice") ? (night ? 0xFF243A55 : 0xFFD9E7F8) : bg);
      g.drawRect(x, namesTop, x + cell, namesTop + namesH, p);
      text.setColor(c.dead ? muted : fg);
      text.setStrikeThruText(c.dead);
      String s = fit(name(c), namesH - 10 * dp);
      g.save();
      g.translate(x + cell / 2 - (text.ascent() + text.descent()) / 2, namesTop + 5 * dp + text.measureText(s));
      g.rotate(-90);
      g.drawText(s, 0, 0, text);
      g.restore();
      text.setStrikeThruText(false);
    }

    // Grid lines
    p.setColor(line);
    for (int r = 0; r <= rows; r++) rect(g, p, left, namesTop - r * cell, gridRight, hair);
    for (int i = 0; i <= cols.size(); i++) g.drawRect(gridLeft + i * cell, gridTop, gridLeft + i * cell + hair, namesTop + namesH, p);

    // A new month: a line above its first day, and its name beside the grid if there's room
    p.setColor(muted);
    text.setColor(muted);
    for (int r = 0; r < rows - 1; r++) {
      LocalDate date = today.minusDays(r);
      if (date.getDayOfMonth() != 1) continue;
      float y = namesTop - (r + 1) * cell;
      rect(g, p, left, y, gridRight, 2 * hair);
      String m = MONTHS[date.getMonthValue() - 1] + (date.getMonthValue() == 1 ? " '" + String.valueOf(date.getYear()).substring(2) : "");
      if (gridRight + 8 * dp + text.measureText(m) <= width - PAD * dp / 2) g.drawText(m, gridRight + 8 * dp, y - (text.ascent() + text.descent()) / 2, text);
    }

    if (pages > 1) {
      Paint a = new Paint(Paint.ANTI_ALIAS_FLAG);
      a.setStyle(Paint.Style.STROKE); a.setStrokeWidth(2 * dp); a.setColor(fg);
      float y = namesTop + 28 * dp, s = 6 * dp;
      for (int i = 0; i < 2; i++) {
        float x = left + dateW / 2 * (i + 0.5f) - 2 * dp, d = i == 0 ? -s / 2 : s / 2;
        Path path = new Path();
        path.moveTo(x - d, y - s); path.lineTo(x + d, y); path.lineTo(x - d, y + s);
        g.drawPath(path, a);
      }
      text.setColor(muted);
      String n = (page + 1) + "/" + pages;
      g.drawText(n, left + (dateW - 4 * dp - text.measureText(n)) / 2, y + 30 * dp, text);
    }
    return b;
  }

  private static final String[] MONTHS = { "Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec." };

  private static void rect(Canvas g, Paint p, float x, float y, float right, float h) { g.drawRect(x, y, right, y + h, p); }

  private void drawCell(Canvas g, Paint p, Ledger.Column c, String date, float x, float y, boolean night, int fg) {
    String v = view.ledger.get(date, c.id), symbol = Ledger.symbolOf(v);
    boolean edited = c.editDays.contains(date);
    String shown = symbol.isEmpty() && edited ? Ledger.NEW : symbol;
    int color = 0;
    if (!shown.isEmpty()) color = color(kind(shown), night);
    else if (v.isEmpty() && view.ledger.deadBefore(c.id, date)) color = night ? 0xFF1D1D1D : 0xFFF1F1F1;
    int alpha = c.dead ? 115 : 255;
    if (color != 0) { p.setColor(color); p.setAlpha(alpha); g.drawRect(x, y, x + cell, y + cell, p); }
    if (!shown.isEmpty()) {
      float s = 18 * dp;
      symbol(g, p, shown, x + (cell - s) / 2, y + (cell - s) / 2, s, alpha);
    }
    if (edited && !Ledger.bare(shown).equals(Ledger.NEW)) symbol(g, p, Ledger.NEW, x + cell - 14 * dp, y + cell - 14 * dp, 13 * dp, alpha);
    if (!Ledger.noteOf(v).isEmpty()) {
      Path t = new Path();
      t.moveTo(x + cell - 6 * dp, y); t.lineTo(x + cell, y); t.lineTo(x + cell, y + 6 * dp); t.close();
      p.setColor(fg); p.setAlpha(alpha);
      g.drawPath(t, p);
    }
    p.setAlpha(255);
  }

  private String kind(String symbol) {
    JSONObject kinds = view.meta.optJSONObject("kinds");
    return kinds == null ? "other" : kinds.optString(Ledger.bare(symbol), "other");
  }

  private static int color(String kind, boolean night) {
    switch (kind) {
      case "yes": return night ? 0xFF24502D : 0xFFBFE8C6;
      case "ok": return night ? 0xFF2A5677 : 0xFFBBDDF5;
      case "no": return night ? 0xFF5C2724 : 0xFFF6C1BD;
      case "skip": return night ? 0xFF2C2C2C : 0xFFE6E6E6;
      case "idea": return night ? 0xFF3F3615 : 0xFFFDF4D2;
      case "dead": return night ? 0xFF3A3A3A : 0xFFCFCFCF;
      case "doubt": return night ? 0xFF5A3D1C : 0xFFFCD9B0;
      case "revived": return night ? 0xFF1F4746 : 0xFFD3F0EF;
      default: return night ? 0xFF2C3150 : 0xFFDFE3F5;
    }
  }

  private void symbol(Canvas g, Paint p, String s, float x, float y, float size, int alpha) {
    int id = context.getResources().getIdentifier("e_" + Integer.toHexString(Ledger.bare(s).codePointAt(0)), "drawable", context.getPackageName());
    p.setAlpha(alpha);
    if (id != 0) {
      g.drawBitmap(BitmapFactory.decodeResource(context.getResources(), id), null, new RectF(x, y, x + size, y + size), p);
    } else { // not one of the app's own symbols: the phone's emoji
      TextPaint t = new TextPaint(text);
      t.setTypeface(Typeface.DEFAULT); t.setTextSize(size * 0.85f); t.setAlpha(alpha);
      g.drawText(s, x + (size - t.measureText(s)) / 2, y + size / 2 - (t.ascent() + t.descent()) / 2, t);
    }
  }
}
