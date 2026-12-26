package io.github.chrrsy.ledger;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;

/** Moves the widget to the new day at midnight, and sends the daily reminder. */
public class ClockReceiver extends BroadcastReceiver {
  static final String MIDNIGHT = "midnight", REMIND = "remind", CHANNEL = "reminder";

  @Override public void onReceive(Context c, Intent intent) {
    if (REMIND.equals(intent.getAction()) && Store.todayUnfinished(c)) remind(c);
    LedgerWidget.redraw(c);
    schedule(c);
    SyncJob.schedulePeriodic(c);
  }

  static String reminder(Context c) { return LedgerWidget.prefs(c).getString("reminder", ""); }

  static void setReminder(Context c, String time) {
    LedgerWidget.prefs(c).edit().putString("reminder", time).apply();
    schedule(c);
  }

  static void schedule(Context c) {
    LocalDateTime now = LocalDateTime.now();
    if (LedgerWidget.ids(c).length > 0) at(c, MIDNIGHT, LocalDate.now().plusDays(1).atTime(0, 0, 5));
    String time = reminder(c);
    if (time.isEmpty()) c.getSystemService(AlarmManager.class).cancel(intent(c, REMIND));
    else {
      LocalDateTime next = LocalDate.now().atTime(LocalTime.parse(time));
      at(c, REMIND, next.isAfter(now) ? next : next.plusDays(1));
    }
  }

  private static void at(Context c, String what, LocalDateTime when) {
    c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,
        when.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(), intent(c, what));
  }

  private static PendingIntent intent(Context c, String what) {
    return PendingIntent.getBroadcast(c, 0, new Intent(c, ClockReceiver.class).setAction(what), PendingIntent.FLAG_IMMUTABLE);
  }

  private static void remind(Context c) {
    Store.View v = Store.view(c);
    NotificationManager m = c.getSystemService(NotificationManager.class);
    m.createNotificationChannel(new NotificationChannel(CHANNEL, v.text("reminderChannel", "Daily reminder"), NotificationManager.IMPORTANCE_DEFAULT));
    m.notify(1, new Notification.Builder(c, CHANNEL)
        .setSmallIcon(R.drawable.ic_notify)
        .setContentTitle(v.text("reminderTitle", "ledger"))
        .setContentText(v.text("reminderBody", "Today isn't filled in yet"))
        .setContentIntent(PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
        .setAutoCancel(true)
        .build());
  }
}
