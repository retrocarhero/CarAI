package uk.co.carai.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.annotation.NonNull;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Collections;
import java.util.List;

/**
 * Native Google Play Billing v7 Capacitor plugin for Car AI (Audit Finding #20).
 * Launches Google Play purchase sheets, restores active purchases/subscriptions,
 * and opens Google Play subscription management. Server verification happens in
 * Supabase Edge Function `verify-play-purchase`.
 */
@CapacitorPlugin(name = "PlayBilling")
public class PlayBillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private BillingClient billingClient;
    private PluginCall pendingPurchaseCall;
    private String pendingProductId;

    @Override
    public void load() {
        super.load();
        billingClient = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(
                PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()
            )
            .build();
    }

    private void ensureConnected(Runnable onReady, PluginCall call) {
        if (billingClient != null && billingClient.isReady()) {
            onReady.run();
            return;
        }
        billingClient.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult billingResult) {
                if (billingResult.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                    onReady.run();
                } else {
                    call.reject("Google Play Billing unavailable: " + billingResult.getDebugMessage());
                }
            }

            @Override
            public void onBillingServiceDisconnected() {
                // Reconnects automatically on next call
            }
        });
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        String productId = call.getString("productId");
        String purchaseType = call.getString("purchaseType", "inapp");
        if (productId == null || productId.trim().isEmpty()) {
            call.reject("Missing productId");
            return;
        }

        String playProductType = "subscription".equals(purchaseType)
            ? BillingClient.ProductType.SUBS
            : BillingClient.ProductType.INAPP;

        ensureConnected(() -> {
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(Collections.singletonList(
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(productId)
                        .setProductType(playProductType)
                        .build()
                ))
                .build();

            billingClient.queryProductDetailsAsync(params, (result, productDetailsList) -> {
                if (result.getResponseCode() != BillingClient.BillingResponseCode.OK
                    || productDetailsList == null
                    || productDetailsList.isEmpty()) {
                    call.reject(
                        "Product \"" + productId + "\" not found in Google Play Console ("
                            + result.getDebugMessage() + ")"
                    );
                    return;
                }

                ProductDetails details = productDetailsList.get(0);
                BillingFlowParams.ProductDetailsParams.Builder pdParams =
                    BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details);

                if (BillingClient.ProductType.SUBS.equals(playProductType)) {
                    List<ProductDetails.SubscriptionOfferDetails> offers =
                        details.getSubscriptionOfferDetails();
                    if (offers == null || offers.isEmpty()) {
                        call.reject("No active subscription offer found for " + productId);
                        return;
                    }
                    pdParams.setOfferToken(offers.get(0).getOfferToken());
                }

                BillingFlowParams flowParams = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(Collections.singletonList(pdParams.build()))
                    .build();

                Activity activity = getActivity();
                if (activity == null) {
                    call.reject("Android Activity unavailable");
                    return;
                }

                pendingPurchaseCall = call;
                pendingProductId = productId;
                activity.runOnUiThread(() -> {
                    BillingResult launchResult = billingClient.launchBillingFlow(activity, flowParams);
                    if (launchResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                        pendingPurchaseCall = null;
                        pendingProductId = null;
                        call.reject("Failed to launch Play purchase flow: " + launchResult.getDebugMessage());
                    }
                });
            });
        }, call);
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult billingResult, List<Purchase> purchases) {
        if (pendingPurchaseCall == null) return;
        PluginCall call = pendingPurchaseCall;
        String expectedProduct = pendingProductId;
        pendingPurchaseCall = null;
        pendingProductId = null;

        int code = billingResult.getResponseCode();
        if (code == BillingClient.BillingResponseCode.OK && purchases != null && !purchases.isEmpty()) {
            Purchase matched = purchases.get(0);
            for (Purchase p : purchases) {
                if (p.getProducts().contains(expectedProduct)) {
                    matched = p;
                    break;
                }
            }
            if (matched.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                JSObject ret = new JSObject();
                ret.put("purchaseToken", matched.getPurchaseToken());
                ret.put("productId", matched.getProducts().isEmpty() ? expectedProduct : matched.getProducts().get(0));
                call.resolve(ret);
                return;
            }
            call.reject("Purchase is pending confirmation in Google Play.");
        } else if (code == BillingClient.BillingResponseCode.USER_CANCELED) {
            call.reject("Purchase cancelled.");
        } else {
            call.reject("Google Play purchase failed: " + billingResult.getDebugMessage());
        }
    }

    @PluginMethod
    public void restorePurchases(PluginCall call) {
        ensureConnected(() -> {
            JSArray all = new JSArray();
            QueryPurchasesParams subsParams = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.SUBS)
                .build();

            billingClient.queryPurchasesAsync(subsParams, (subRes, subList) -> {
                if (subRes.getResponseCode() == BillingClient.BillingResponseCode.OK && subList != null) {
                    for (Purchase p : subList) {
                        if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED && !p.getProducts().isEmpty()) {
                            JSObject obj = new JSObject();
                            obj.put("productId", p.getProducts().get(0));
                            obj.put("purchaseToken", p.getPurchaseToken());
                            obj.put("purchaseType", "subscription");
                            all.put(obj);
                        }
                    }
                }

                QueryPurchasesParams inappParams = QueryPurchasesParams.newBuilder()
                    .setProductType(BillingClient.ProductType.INAPP)
                    .build();

                billingClient.queryPurchasesAsync(inappParams, (inappRes, inappList) -> {
                    if (inappRes.getResponseCode() == BillingClient.BillingResponseCode.OK && inappList != null) {
                        for (Purchase p : inappList) {
                            if (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED && !p.getProducts().isEmpty()) {
                                JSObject obj = new JSObject();
                                obj.put("productId", p.getProducts().get(0));
                                obj.put("purchaseToken", p.getPurchaseToken());
                                obj.put("purchaseType", "inapp");
                                all.put(obj);
                            }
                        }
                    }
                    JSObject ret = new JSObject();
                    ret.put("purchases", all);
                    call.resolve(ret);
                });
            });
        }, call);
    }

    @PluginMethod
    public void manageSubscriptions(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Android Activity unavailable");
            return;
        }
        Intent intent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("https://play.google.com/store/account/subscriptions?package=uk.co.carai.app")
        );
        activity.startActivity(intent);
        call.resolve();
    }
}

