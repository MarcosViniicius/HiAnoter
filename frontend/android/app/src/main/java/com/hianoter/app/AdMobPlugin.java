package com.hianoter.app;

import android.graphics.Rect;
import android.util.Log;
import android.view.View;
import android.webkit.WebView;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.FormError;
import com.google.android.ump.UserMessagingPlatform;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@CapacitorPlugin(name = "HiAnoterAdMob")
public final class AdMobPlugin extends Plugin {
    private static final String TAG = "HiAnoterAdMob";
    private static volatile boolean adsWorking = false;
    private static volatile String adsStatusReason = "loading";

    private final Map<String, Banner> banners = new HashMap<>();
    private final List<PluginCall> pending = new ArrayList<>();
    private ConsentInformation consent;
    private boolean requestedConsent;
    private boolean consentRequestFailed;
    private boolean initializingAds;
    private boolean initializedAds;
    private boolean sessionBannerLoaded;
    private boolean lastLoadFailed;
    private boolean paused;
    private boolean privacyFormOpen;
    private boolean destroyed;

    public static boolean isAdsWorking() {
        return adsWorking;
    }

    public static String getAdsStatusReason() {
        return adsStatusReason;
    }

    @PluginMethod
    public void prepare(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (BuildConfig.ADMOB_HOME_BANNER_ID.isEmpty() && BuildConfig.ADMOB_LIBRARY_BANNER_ID.isEmpty()) {
                syncAdStatus();
                call.resolve(configuration());
                return;
            }
            pending.add(call);
            if (requestedConsent) {
                finishPreparation();
            } else if (consent == null) {
                requestConsent();
            }
        });
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            syncAdStatus();
            call.resolve(statusPayload());
        });
    }

    @PluginMethod
    public void retry(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (BuildConfig.ADMOB_HOME_BANNER_ID.isEmpty() && BuildConfig.ADMOB_LIBRARY_BANNER_ID.isEmpty()) {
                syncAdStatus();
                call.resolve(statusPayload());
                return;
            }
            lastLoadFailed = false;
            if (!requestedConsent || !canRequestAds()) {
                requestedConsent = false;
                pending.add(call);
                requestConsent();
                return;
            }
            if (!initializedAds) {
                pending.add(call);
                finishPreparation();
                return;
            }
            for (Banner banner : banners.values()) {
                if (!banner.loaded && !paused && !privacyFormOpen) {
                    banner.retryPending = false;
                    banner.view.loadAd(new AdRequest.Builder().build());
                }
            }
            syncAdStatus();
            call.resolve(statusPayload());
        });
    }

    private void requestConsent() {
        consent = UserMessagingPlatform.getConsentInformation(getActivity());
        consentRequestFailed = false;
        syncAdStatus();
        consent.requestConsentInfoUpdate(
                getActivity(), new ConsentRequestParameters.Builder().build(),
                () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(getActivity(), this::completeConsent),
                this::completeConsent);
    }

    private void completeConsent(FormError error) {
        consentRequestFailed = error != null;
        if (error != null) {
            Log.w(TAG, "Consent flow failed (" + error.getErrorCode() + "): " + error.getMessage());
        }
        requestedConsent = true;
        finishPreparation();
    }

    private void finishPreparation() {
        if (destroyed || initializingAds) return;
        if (canRequestAds() && !initializedAds) {
            initializingAds = true;
            syncAdStatus();
            new Thread(() -> MobileAds.initialize(getContext(), status -> getActivity().runOnUiThread(() -> {
                initializedAds = true;
                initializingAds = false;
                finishPreparation();
            })), "hianoter-admob-init").start();
            return;
        }
        syncAdStatus();
        List<PluginCall> callbacks = new ArrayList<>(pending);
        pending.clear();
        JSObject config = configuration();
        for (PluginCall call : callbacks) {
            if ("retry".equals(call.getMethodName())) {
                call.resolve(statusPayload());
            } else {
                call.resolve(config);
            }
        }
    }

    private boolean hasActiveLoadedBanner() {
        for (Banner banner : banners.values()) {
            if (banner.loaded) return true;
        }
        return false;
    }

    private void syncAdStatus() {
        boolean configured = !BuildConfig.ADMOB_HOME_BANNER_ID.isEmpty() || !BuildConfig.ADMOB_LIBRARY_BANNER_ID.isEmpty();
        boolean consentOk = canRequestAds();
        boolean working = !destroyed && configured && initializedAds && consentOk && sessionBannerLoaded;
        String reason;
        if (!configured) {
            reason = "unconfigured";
        } else if (working) {
            reason = "active";
        } else if (requestedConsent && !consentOk) {
            reason = consentRequestFailed ? "failed" : "consent_required";
        } else if (lastLoadFailed) {
            reason = "failed";
        } else {
            reason = "loading";
        }
        boolean changed = (adsWorking != working) || !reason.equals(adsStatusReason);
        adsWorking = working;
        adsStatusReason = reason;
        if (changed && !destroyed) {
            notifyListeners("adStatus", statusPayload());
        }
    }

    private JSObject statusPayload() {
        return new JSObject()
                .put("working", adsWorking)
                .put("initialized", initializedAds)
                .put("consentGranted", canRequestAds())
                .put("loaded", sessionBannerLoaded)
                .put("reason", adsStatusReason);
    }

    private JSObject configuration() {
        boolean available = initializedAds && canRequestAds();
        return new JSObject()
                .put("home", available && !BuildConfig.ADMOB_HOME_BANNER_ID.isEmpty())
                .put("library", available && !BuildConfig.ADMOB_LIBRARY_BANNER_ID.isEmpty())
                .put("privacyRequired", consent != null && consent.getPrivacyOptionsRequirementStatus()
                        == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED)
                .put("working", adsWorking)
                .put("reason", adsStatusReason);
    }

    private boolean canRequestAds() {
        return consent != null && consent.canRequestAds();
    }

    @PluginMethod
    public void showPrivacyOptions(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            privacyFormOpen = true;
            for (Banner banner : banners.values()) banner.view.setVisibility(View.INVISIBLE);
            UserMessagingPlatform.showPrivacyOptionsForm(getActivity(), error -> {
                privacyFormOpen = false;
                if (!canRequestAds()) {
                    sessionBannerLoaded = false;
                    removeAll();
                }
                syncAdStatus();
                if (error != null) {
                    call.reject("Não foi possível abrir as opções de publicidade.");
                } else {
                    pending.add(call);
                    finishPreparation();
                }
            });
        });
    }

    @PluginMethod
    public void position(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            String id = call.getString("id", "");
            if (id.isEmpty()) {
                call.resolve();
                return;
            }
            Rect bounds = measure(call);
            Banner banner = banners.get(id);
            if (bounds == null) {
                if (banner != null) {
                    banner.bounds = null;
                    banner.view.setVisibility(View.INVISIBLE);
                }
                call.resolve();
                return;
            }

            String code = switch (call.getString("placement", "")) {
                case "home" -> BuildConfig.ADMOB_HOME_BANNER_ID;
                case "library" -> BuildConfig.ADMOB_LIBRARY_BANNER_ID;
                default -> "";
            };
            if (!code.isEmpty() && initializedAds && canRequestAds()) {
                if (banner == null || banner.boundsWidth != bounds.width()) {
                    remove(id);
                    banner = createBanner(id, call.getString("placement", ""), code, bounds,
                            bounds.width() / call.getDouble("width", 1.0));
                }
                banner.bounds = bounds;
                updateBanner(banner);
            }
            call.resolve();
        });
    }

    private Rect measure(PluginCall call) {
        WebView webView = getBridge().getWebView();
        double windowWidth = call.getDouble("viewportWidth", 0.0);
        if (windowWidth <= 0 || webView.getWidth() <= 0) return null;

        double scale = webView.getWidth() / windowWidth;
        int left = (int) Math.round(call.getDouble("x", -1.0) * scale);
        int top = (int) Math.round(call.getDouble("y", -1.0) * scale);
        int width = (int) Math.round(call.getDouble("width", 0.0) * scale);
        int height = (int) Math.round(call.getDouble("height", 0.0) * scale);
        Rect bounds = new Rect(left, top, left + width, top + height);
        if (width <= 0 || height <= 0 || !new Rect(0, 0, webView.getWidth(), webView.getHeight()).contains(bounds)) return null;

        int[] webOrigin = new int[2];
        int[] rootOrigin = new int[2];
        webView.getLocationInWindow(webOrigin);
        root().getLocationInWindow(rootOrigin);
        bounds.offset(webOrigin[0] - rootOrigin[0], webOrigin[1] - rootOrigin[1]);
        return bounds;
    }

    private FrameLayout root() {
        return getActivity().findViewById(android.R.id.content);
    }

    private Banner createBanner(String id, String placement, String code, Rect bounds, double scale) {
        float density = getContext().getResources().getDisplayMetrics().density;
        int widthDp = (int) (bounds.width() / density);
        AdView view = new AdView(getActivity());
        view.setAdSize(AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(getActivity(), widthDp));
        view.setAdUnitId(code);
        view.setVisibility(View.INVISIBLE);
        Banner banner = new Banner(view, bounds.width());
        banners.put(id, banner);
        root().addView(view, new FrameLayout.LayoutParams(0, 0));
        view.setAdListener(new AdListener() {
            @Override
            public void onAdLoaded() {
                if (banners.get(id) != banner) return;
                banner.loaded = true;
                banner.failureCount = 0;
                sessionBannerLoaded = true;
                lastLoadFailed = false;
                syncAdStatus();
                int height = view.getAdSize().getHeightInPixels(getActivity());
                notifyListeners("bannerSize", new JSObject().put("id", id).put("height", (int) Math.ceil(height / scale) + 1));
                Log.i(TAG, "Banner loaded: " + placement);
                updateBanner(banner);
            }

            @Override
            public void onAdFailedToLoad(LoadAdError error) {
                if (banners.get(id) != banner) return;
                banner.loaded = false;
                banner.failureCount++;
                if (!hasActiveLoadedBanner()) {
                    sessionBannerLoaded = false;
                    lastLoadFailed = true;
                }
                syncAdStatus();
                updateBanner(banner);
                notifyListeners("bannerSize", new JSObject().put("id", id).put("height", 0));
                Log.w(TAG, "Banner failed: " + placement + " (" + error.getDomain() + "/" + error.getCode() + ") " + error.getMessage());
                long delayMs = banner.failureCount == 1 ? 15_000L : 60_000L;
                view.postDelayed(() -> {
                    if (banners.get(id) == banner && !banner.loaded && banner.bounds != null
                            && !paused && !privacyFormOpen && canRequestAds()) {
                        view.loadAd(new AdRequest.Builder().build());
                    } else {
                        banner.retryPending = true;
                    }
                }, delayMs);
            }
        });
        view.loadAd(new AdRequest.Builder().build());
        return banner;
    }

    private void updateBanner(Banner banner) {
        Rect bounds = banner.bounds;
        if (banner.retryPending && bounds != null && !paused && !privacyFormOpen && canRequestAds()) {
            banner.retryPending = false;
            banner.view.loadAd(new AdRequest.Builder().build());
        }
        if (paused || privacyFormOpen || bounds == null || !banner.loaded) {
            banner.view.setVisibility(View.INVISIBLE);
            return;
        }
        AdSize size = banner.view.getAdSize();
        int width = size.getWidthInPixels(getActivity());
        int height = size.getHeightInPixels(getActivity());
        if (height <= 0 || height > bounds.height() || width <= 0 || width > bounds.width()) {
            banner.view.setVisibility(View.INVISIBLE);
            return;
        }
        FrameLayout.LayoutParams layout = new FrameLayout.LayoutParams(width, height);
        layout.leftMargin = bounds.left + (bounds.width() - width) / 2;
        layout.topMargin = bounds.top + (bounds.height() - height) / 2;
        banner.view.setLayoutParams(layout);
        banner.view.setVisibility(View.VISIBLE);
    }

    @PluginMethod
    public void detach(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            remove(call.getString("id", ""));
            call.resolve();
        });
    }

    private void remove(String id) {
        Banner banner = banners.remove(id);
        if (banner == null) return;
        root().removeView(banner.view);
        banner.view.destroy();
    }

    private void removeAll() {
        for (String id : new ArrayList<>(banners.keySet())) remove(id);
    }

    @Override
    protected void handleOnPause() {
        paused = true;
        for (Banner banner : banners.values()) {
            banner.view.setVisibility(View.INVISIBLE);
            banner.view.pause();
        }
    }

    @Override
    protected void handleOnResume() {
        paused = false;
        for (Banner banner : banners.values()) {
            banner.view.resume();
            updateBanner(banner);
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        sessionBannerLoaded = false;
        adsWorking = false;
        adsStatusReason = "loading";
        removeAll();
        pending.clear();
    }

    private static final class Banner {
        private final AdView view;
        private final int boundsWidth;
        private Rect bounds;
        private boolean loaded;
        private boolean retryPending;
        private int failureCount;

        private Banner(AdView view, int boundsWidth) {
            this.view = view;
            this.boundsWidth = boundsWidth;
        }
    }
}
