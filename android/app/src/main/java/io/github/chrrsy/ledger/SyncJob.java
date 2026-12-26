package io.github.chrrsy.ledger;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;

/** Syncs with GitHub in the background: soon after a tap, and about every 15 minutes. */
public class SyncJob extends JobService {
  private static final int SOON = 1, PERIODIC = 2;
  private static Handler worker;

  private static synchronized Handler worker() {
    if (worker == null) {
      HandlerThread t = new HandlerThread("sync");
      t.start();
      worker = new Handler(t.getLooper());
    }
    return worker;
  }

  private static final Object TAPS = new Object();

  /**
   * After a tap, or when you leave the app. A plain background thread isn't enough: Android freezes the app right after the
   * tap is handled, so the upload would stall. An expedited job keeps it awake until it's done.
   */
  static void soon(Context c) {
    if (!Store.connected(c)) return;
    c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(SOON, new ComponentName(c, SyncJob.class))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setExpedited(true)
        .setPersisted(true)
        .build());
  }

  static void schedulePeriodic(Context c) {
    JobScheduler s = c.getSystemService(JobScheduler.class);
    if (LedgerWidget.ids(c).length == 0) { s.cancel(PERIODIC); return; }
    if (s.getPendingJob(PERIODIC) != null) return;
    s.schedule(new JobInfo.Builder(PERIODIC, new ComponentName(c, SyncJob.class))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setPeriodic(15 * 60 * 1000)
        .setPersisted(true)
        .build());
  }

  @Override public boolean onStartJob(JobParameters params) {
    boolean soon = params.getJobId() == SOON;
    Runnable run = () -> {
      // The web app may still be sending its own changes, just after you left it
      for (int i = 0; i < 32 && soon && Store.dirty(this); i++) SystemClock.sleep(250);
      boolean ok = Store.sync(this);
      LedgerWidget.redraw(this);
      MainActivity.widgetChanged();
      jobFinished(params, !ok && soon);
    };
    // Another tap replaces this job, so quick taps end up in one save
    if (soon) { worker().removeCallbacksAndMessages(TAPS); worker().postDelayed(run, TAPS, 1200); }
    else worker().post(run);
    return true;
  }

  @Override public boolean onStopJob(JobParameters params) { return params.getJobId() == SOON; }
}
