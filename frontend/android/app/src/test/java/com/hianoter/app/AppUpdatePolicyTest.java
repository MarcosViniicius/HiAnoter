package com.hianoter.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class AppUpdatePolicyTest {

    private static final long BASE_TIME_MS = 1_700_000_000_000L;

    @Test
    public void returnsNoneWhenNoUpdateAvailable() {
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, false, 8, null, 0L, BASE_TIME_MS, -1, true, true);
        assertEquals(AppUpdatePolicy.Action.NONE, action);
    }

    @Test
    public void promptsFlexibleImmediatelyForNewVersion() {
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, true, 8, 0, BASE_TIME_MS, BASE_TIME_MS, -1, true, true);
        assertEquals(AppUpdatePolicy.Action.FLEXIBLE, action);
    }

    @Test
    public void doesNotRepeatFlexibleForSameVersionBeforeSevenDays() {
        long sixDaysLater = BASE_TIME_MS + (6L * AppUpdatePolicy.MILLIS_PER_DAY);
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, true, 8, 6, BASE_TIME_MS, sixDaysLater, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.NONE, action);
    }

    @Test
    public void promptsFlexibleAgainWhenEvenNewerVersionArrivesBeforeSevenDays() {
        long threeDaysLater = BASE_TIME_MS + (3L * AppUpdatePolicy.MILLIS_PER_DAY);
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, true, 9, 3, BASE_TIME_MS, threeDaysLater, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.FLEXIBLE, action);
    }

    @Test
    public void enforcesImmediateAtSevenDaysFromPlayStaleness() {
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, true, 8, 7, BASE_TIME_MS, BASE_TIME_MS, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.IMMEDIATE, action);
    }

    @Test
    public void enforcesImmediateAtSevenDaysFromLocalTimestampWhenPlayStalenessNull() {
        long sevenDaysLater = BASE_TIME_MS + (7L * AppUpdatePolicy.MILLIS_PER_DAY);
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, true, 8, null, BASE_TIME_MS, sevenDaysLater, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.IMMEDIATE, action);
    }

    @Test
    public void doesNotEnforceImmediateJustBeforeSevenDaysLocally() {
        long almostSevenDays = BASE_TIME_MS + (7L * AppUpdatePolicy.MILLIS_PER_DAY) - 60_000L;
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, true, 8, null, BASE_TIME_MS, almostSevenDays, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.NONE, action);
    }

    @Test
    public void resumesInterruptedImmediateUpdate() {
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, true, false, 8, 7, BASE_TIME_MS, BASE_TIME_MS, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.IMMEDIATE, action);
    }

    @Test
    public void completesDownloadedUpdateFlexiblyBeforeSevenDays() {
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                true, false, true, 8, 2, BASE_TIME_MS, BASE_TIME_MS, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.COMPLETE_FLEXIBLE, action);
    }

    @Test
    public void completesDownloadedUpdateMandatorilyAtSevenDays() {
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                true, false, true, 8, 7, BASE_TIME_MS, BASE_TIME_MS, 8, true, true);
        assertEquals(AppUpdatePolicy.Action.COMPLETE_MANDATORY, action);
    }

    @Test
    public void fallsBackToFlexibleIfImmediateNotAllowedAtSevenDays() {
        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                false, false, true, 8, 8, BASE_TIME_MS, BASE_TIME_MS, 8, false, true);
        assertEquals(AppUpdatePolicy.Action.FLEXIBLE, action);
    }
}
