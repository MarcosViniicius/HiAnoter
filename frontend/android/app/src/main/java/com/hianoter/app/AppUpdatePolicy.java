package com.hianoter.app;

final class AppUpdatePolicy {
    static final int MANDATORY_STALENESS_DAYS = 7;
    static final long MILLIS_PER_DAY = 24L * 60L * 60L * 1000L;

    enum Action {
        NONE,
        FLEXIBLE,
        IMMEDIATE,
        COMPLETE_FLEXIBLE,
        COMPLETE_MANDATORY
    }

    private AppUpdatePolicy() {}

    static int effectiveStalenessDays(Integer playStalenessDays, long firstSeenOutdatedMillis, long nowMillis) {
        int localDays = 0;
        if (firstSeenOutdatedMillis > 0L && nowMillis > firstSeenOutdatedMillis) {
            long elapsedDays = (nowMillis - firstSeenOutdatedMillis) / MILLIS_PER_DAY;
            localDays = (int) Math.min(elapsedDays, Integer.MAX_VALUE);
        }
        int playDays = playStalenessDays != null && playStalenessDays >= 0 ? playStalenessDays : 0;
        return Math.max(playDays, localDays);
    }

    static Action decide(
            boolean isDownloaded,
            boolean isDeveloperTriggeredInProgress,
            boolean isUpdateAvailable,
            int availableVersionCode,
            Integer playStalenessDays,
            long firstSeenOutdatedMillis,
            long nowMillis,
            int lastFlexiblePromptVersionCode,
            boolean immediateAllowed,
            boolean flexibleAllowed) {
        int stalenessDays = effectiveStalenessDays(playStalenessDays, firstSeenOutdatedMillis, nowMillis);
        boolean isMandatory = stalenessDays >= MANDATORY_STALENESS_DAYS;

        if (isDownloaded) {
            return isMandatory ? Action.COMPLETE_MANDATORY : Action.COMPLETE_FLEXIBLE;
        }
        if (isDeveloperTriggeredInProgress) {
            return immediateAllowed ? Action.IMMEDIATE : Action.NONE;
        }
        if (!isUpdateAvailable) {
            return Action.NONE;
        }
        if (isMandatory) {
            if (immediateAllowed) return Action.IMMEDIATE;
            if (flexibleAllowed) return Action.FLEXIBLE;
            return Action.NONE;
        }
        if (flexibleAllowed && availableVersionCode > lastFlexiblePromptVersionCode) {
            return Action.FLEXIBLE;
        }
        return Action.NONE;
    }
}
