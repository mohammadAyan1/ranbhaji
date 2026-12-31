import {
    sequelize, PaymentTransaction, Product, Package, Subscription,
    SubscriptionItem, User, Address, RetailOrder, RetailOrderItem, WalletTransaction, PackageFixedItem
} from "../models/index.js";
import crypto from "crypto";

// --- PhonePe PG v2 (Standard Checkout OAuth) Config ---
const getPhonePeConfig = () => {
    const env = (process.env.PHONEPE_ENV || "production").toLowerCase();
    const isSandbox = env === "sandbox" || env === "uat";

    const clientId = (process.env.PHONEPE_CLIENT_ID || "").trim();
    const clientSecret = (process.env.PHONEPE_CLIENT_SECRET || "").trim();
    const clientVersion = String(process.env.PHONEPE_CLIENT_VERSION || "1").trim();

    // Legacy PG v1 fallback config
    const merchantId = (process.env.PHONEPE_MERCHANT_ID || "").trim();
    const saltKey = (process.env.PHONEPE_SALT_KEY || "").trim();
    const saltIndex = String(process.env.PHONEPE_SALT_INDEX || "1").trim();

    const hasV2 = Boolean(
        clientId && clientSecret &&
        !clientId.includes("aapka_") &&
        !clientSecret.includes("aapka_")
    );
    const hasLiveV1 = Boolean(
        merchantId && saltKey &&
        !merchantId.includes("aapka_") &&
        !saltKey.includes("aapki_") &&
        merchantId !== "PGTESTPAYUAT86"
    );

    const authUrl = process.env.PHONEPE_AUTH_URL || (
        isSandbox
            ? "https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token"
            : "https://api.phonepe.com/apis/identity-manager/v1/oauth/token"
    );
    const v2BaseUrl = process.env.PHONEPE_V2_BASE_URL || (
        isSandbox
            ? "https://api-preprod.phonepe.com/apis/pg-sandbox"
            : "https://api.phonepe.com/apis/pg"
    );

    return {
        isSandbox,
        hasV2,
        hasLiveV1,
        clientId,
        clientSecret,
        clientVersion,
        authUrl,
        v2BaseUrl,
        merchantId,
        saltKey,
        saltIndex,
        v1PayUrl: process.env.PHONEPE_PAY_URL || "https://api.phonepe.com/apis/hermes/pg/v1/pay",
        v1StatusUrl: process.env.PHONEPE_STATUS_URL || "https://api.phonepe.com/apis/hermes/pg/v1/status",
        allowSimulation: process.env.PHONEPE_ALLOW_SIMULATION === "true"
    };
};

// In-memory OAuth token cache for PhonePe PG v2
let cachedV2Token = null;
let cachedV2TokenExpiresAt = 0;

const getPhonePeV2AccessToken = async (cfg) => {
    const nowSec = Math.floor(Date.now() / 1000);
    if (cachedV2Token && nowSec < cachedV2TokenExpiresAt - 60) {
        return cachedV2Token;
    }

    const body = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        client_version: cfg.clientVersion,
        grant_type: "client_credentials"
    });

    const resp = await fetch(cfg.authUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
        signal: AbortSignal.timeout(10000)
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.access_token) {
        const errDetail = data.message || data.code || data.error_description || `HTTP ${resp.status}`;
        throw new Error(`PhonePe OAuth failed: ${errDetail}`);
    }

    cachedV2Token = data.access_token;
    cachedV2TokenExpiresAt = data.expires_at
        ? Number(data.expires_at)
        : nowSec + Number(data.expires_in || 900);

    return cachedV2Token;
};

/**
 * Fulfill a verified successful PaymentTransaction idempotently inside a DB transaction.
 */
const fulfillSuccessfulPayment = async ({ paymentTxn, txnId, deliveryTimeSlotFromMeta = null, transaction }) => {
    if (paymentTxn.status === "success") return;

    await paymentTxn.update({ status: "success" }, { transaction });

    if (txnId.startsWith("PKG_")) {
        const parts = txnId.split("_");
        const package_id = parseInt(parts[1], 10);
        const rawBilling = parts[2];
        const type = rawBilling === "Y" || rawBilling === "yearly" ? "yearly" : "monthly";
        const address_id = parseInt(parts[3], 10);
        const batch_id = parseInt(parts[4], 10) || null;

        let delivery_time_slot = deliveryTimeSlotFromMeta || null;
        if (!delivery_time_slot && parts.length >= 7) {
            const slotHex = parts[5];
            if (slotHex && slotHex !== "none") {
                delivery_time_slot = Buffer.from(slotHex, "hex").toString("utf8");
            }
        }

        const pkg = await Package.findByPk(package_id, {
            include: [{ model: PackageFixedItem, as: "FixedItems", include: [{ model: Product }] }],
            transaction
        });

        if (!pkg) {
            throw new Error(`Package #${package_id} not found during payment fulfillment`);
        }

        let amount = parseFloat(pkg.price);
        let yearly_amount_paid = null;
        let total_services = pkg.services_per_month;

        if (type === "yearly") {
            const annual_total = parseFloat(pkg.price) * 12;
            amount = annual_total * 0.75;
            yearly_amount_paid = amount;
            total_services = pkg.services_per_month * 12;
        }

        const user = await User.findByPk(paymentTxn.user_id, { transaction });

        // --- Renewal Chain & Locked Price ---
        const oldSub = await Subscription.findOne({
            where: { user_id: user.id, package_id },
            order: [["created_at", "DESC"]],
            transaction
        });

        let renewal_count = 1;
        let locked_price = amount;

        if (oldSub) {
            let isEligible = false;
            if (oldSub.status === "active" || oldSub.status === "paused") {
                isEligible = true;
            } else if (oldSub.status === "completed" && oldSub.end_date) {
                const endDate = new Date(oldSub.end_date);
                const sevenDaysAgo = new Date();
                sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
                if (endDate >= sevenDaysAgo) {
                    isEligible = true;
                }
            }
            if (isEligible) {
                renewal_count = oldSub.renewal_count + 1;
                locked_price = parseFloat(oldSub.locked_price || oldSub.Package?.price || pkg.price);
                if (renewal_count >= 3) {
                    if (type === "yearly") {
                        amount = locked_price * 12 * 0.75;
                        yearly_amount_paid = amount;
                    } else {
                        amount = locked_price;
                    }
                }
            }
        }

        let newBalance = parseFloat(user.wallet_balance || 0) + parseFloat(paymentTxn.amount);

        // --- Post-paid Debt Recovery ---
        if (parseFloat(user.postpaid_debt || 0) > 0) {
            const debt = parseFloat(user.postpaid_debt);
            newBalance -= debt;
            await user.update({ postpaid_debt: 0 }, { transaction });
            await WalletTransaction.create({
                user_id: user.id,
                amount: debt,
                type: "debit",
                reason: "Recovery for previous post-paid serving"
            }, { transaction });
        }

        await user.update({ wallet_balance: newBalance }, { transaction });

        await WalletTransaction.create({
            user_id: user.id,
            amount,
            type: "credit",
            reason: `${type === "yearly" ? "Yearly" : "Monthly"} package purchase: ${pkg.name} (PhonePe)`
        }, { transaction });

        const subscription = await Subscription.create({
            user_id: user.id,
            package_id,
            type,
            status: "active",
            yearly_amount_paid,
            total_services,
            address_id,
            batch_id: batch_id || null,
            delivery_time_slot: delivery_time_slot || null,
            renewal_count,
            locked_price
        }, { transaction });

        const fixedItemRows = (pkg.FixedItems || []).map(fi => ({
            subscription_id: subscription.id,
            product_id: fi.product_id,
            qty_gm: fi.default_qty_gm,
            is_fixed: true,
            is_seasonal: false
        }));
        if (fixedItemRows.length > 0) {
            await SubscriptionItem.bulkCreate(fixedItemRows, { transaction });
        }
    } else if (txnId.startsWith("RTL_")) {
        const parts = txnId.split("_");
        const order_id = parseInt(parts[1], 10);

        const retailOrder = await RetailOrder.findByPk(order_id, { transaction });
        if (retailOrder) {
            await retailOrder.update({ payment_status: "success" }, { transaction });
        }
    }
};

// Resolve public merchantId for PhonePe Mobile SDK (prefer configured PHONEPE_MERCHANT_ID, fallback to JWT / clientId)
const extractSdkMerchantId = (jwtToken, cfg) => {
    if (cfg.merchantId && !cfg.merchantId.includes("aapka_")) return cfg.merchantId;
    try {
        if (jwtToken && typeof jwtToken === "string" && jwtToken.includes(".")) {
            const payloadB64 = jwtToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
            const decoded = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf8"));
            if (decoded?.merchantId) return decoded.merchantId;
        }
    } catch (_) {
        // fallback below
    }
    return cfg.clientId;
};

// Shared handler for Web Checkout (/initiate) and React Native Mobile SDK (/sdk-order, /sdk/initiate, or mode="sdk" / platform="android"|"ios")
const createPhonePeOrder = async (req, res, forceSdk = false) => {
    const t = await sequelize.transaction();
    try {
        const {
            type,
            package_id,
            billing_type,
            address_id,
            batch_id,
            delivery_time_slot,
            items,
            redirectUrl,
            mode,
            platform,
            flow,
            sdk
        } = req.body;
        const normPlatform = typeof platform === "string" ? platform.trim().toLowerCase() : "";
        const normMode = typeof mode === "string" ? mode.trim().toLowerCase() : "";
        const normFlow = typeof flow === "string" ? flow.trim().toLowerCase() : "";
        const isSdkMode = Boolean(
            forceSdk ||
            sdk === true ||
            normMode === "sdk" ||
            normFlow === "sdk" ||
            normPlatform === "sdk" ||
            normPlatform === "android" ||
            normPlatform === "ios"
        );
        const user_id = req.user.id;
        const cfg = getPhonePeConfig();

        if (!type || (type !== "package" && type !== "retail")) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Invalid payment type. Must be 'package' or 'retail'." });
        }

        let amount = 0;
        let pkg = null;
        let retailOrder = null;

        if (type === "package") {
            if (!package_id || !billing_type || !address_id) {
                await t.rollback();
                return res.status(400).json({ success: false, message: "package_id, billing_type, and address_id are required for package payment" });
            }

            pkg = await Package.findByPk(package_id, { transaction: t });
            if (!pkg || pkg.status !== "active") {
                await t.rollback();
                return res.status(404).json({ success: false, message: "Package not found or inactive" });
            }

            amount = parseFloat(pkg.price);
            if (billing_type === "yearly") {
                amount = amount * 12 * 0.75; // 25% discount
            }
        } else {
            // retail
            if (!address_id || !items || !Array.isArray(items) || items.length === 0) {
                await t.rollback();
                return res.status(400).json({ success: false, message: "address_id and non-empty items array are required for retail payment" });
            }

            let subtotal = 0;
            const itemsToSave = [];

            for (const item of items) {
                const product = await Product.findByPk(item.product_id, { transaction: t });
                if (!product || product.status !== "active") {
                    await t.rollback();
                    return res.status(404).json({ success: false, message: `Product ID ${item.product_id} not found or inactive` });
                }

                const qtyVal = parseFloat(item.quantity);
                let baseQty = qtyVal;
                if (product.unit === "gm" || product.unit === "ml") {
                    baseQty = qtyVal * 1000;
                }

                const pricePerGm = parseFloat(product.selling_price_per_gm);
                const itemCost = baseQty * pricePerGm;
                subtotal += itemCost;

                itemsToSave.push({
                    product_id: product.id,
                    quantity: baseQty,
                    price_per_unit: pricePerGm,
                    total_price: itemCost
                });
            }

            const user = await User.findByPk(user_id, { transaction: t });
            const deliveryCharge = 30.00;
            const discountPercent = parseFloat(user?.discount_percentage || 0);
            let discountAmount = 0;
            if (discountPercent > 0) {
                discountAmount = parseFloat(((subtotal * discountPercent) / 100).toFixed(2));
            }
            const discountedSubtotal = Math.max(0, subtotal - discountAmount);
            const totalAmount = parseFloat((discountedSubtotal + deliveryCharge).toFixed(2));
            amount = totalAmount;

            // Cutoff Logic (8 PM IST cutoff & No delivery on Sunday rule)
            const now = new Date();
            const istDateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
            const istHour = parseInt(now.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false }).split(":")[0], 10);
            const [y, m, d] = istDateStr.split("-").map(Number);
            const deliveryDate = new Date(y, m - 1, d);

            if (istHour < 20) {
                deliveryDate.setDate(deliveryDate.getDate() + 1);
            } else {
                deliveryDate.setDate(deliveryDate.getDate() + 2);
            }
            if (deliveryDate.getDay() === 0) {
                deliveryDate.setDate(deliveryDate.getDate() + 1);
            }

            const yyyy = deliveryDate.getFullYear();
            const mm = String(deliveryDate.getMonth() + 1).padStart(2, "0");
            const dd = String(deliveryDate.getDate()).padStart(2, "0");
            const deliveryDateStr = `${yyyy}-${mm}-${dd}`;

            retailOrder = await RetailOrder.create({
                user_id,
                address_id,
                subtotal,
                discount_percent: discountPercent,
                discount_amount: discountAmount,
                total_amount: totalAmount,
                delivery_charge: deliveryCharge,
                payment_method: "phonepe",
                payment_status: "pending",
                delivery_date: deliveryDateStr,
                delivery_status: "pending"
            }, { transaction: t });

            for (const item of itemsToSave) {
                await RetailOrderItem.create({
                    order_id: retailOrder.id,
                    product_id: item.product_id,
                    quantity: item.quantity,
                    price_per_unit: item.price_per_unit,
                    total_price: item.total_price
                }, { transaction: t });
            }
        }

        // Keep merchantOrderId strictly <= 63 chars (PhonePe v2 requirement)
        let customTxnId = "";
        if (type === "package") {
            const bCode = billing_type === "yearly" ? "Y" : "M";
            customTxnId = `PKG_${package_id}_${bCode}_${address_id}_${batch_id || 0}_${Date.now()}`;
        } else {
            customTxnId = `RTL_${retailOrder.id}_${Date.now()}`;
        }

        const paymentTxn = await PaymentTransaction.create({
            user_id,
            amount,
            payment_method: "phonepe",
            gateway_txn_id: customTxnId,
            status: "pending",
            type: type === "package" ? (billing_type === "yearly" ? "yearly_booking" : "package_purchase") : "extra_item"
        }, { transaction: t });

        if (type === "retail" && retailOrder) {
            await retailOrder.update({ phonepe_txn_id: customTxnId }, { transaction: t });
        }

        const amountInPaise = Math.round(amount * 100);
        const frontendUrl = process.env.FRONTEND_URL || req.headers.origin || "http://localhost:5173";
        const redirectSeparator = redirectUrl && redirectUrl.includes("?") ? "&" : "?";
        const finalRedirectUrl = redirectUrl
            ? `${redirectUrl}${redirectSeparator}txnId=${customTxnId}&type=${type}`
            : `${frontendUrl}/payment-status?txnId=${customTxnId}&type=${type}`;

        await t.commit();

        // 1. PhonePe PG v2 (Mobile SDK Order OR Standard Web Checkout OAuth Flow)
        if (cfg.hasV2) {
            try {
                const accessToken = await getPhonePeV2AccessToken(cfg);
                const metaInfo = {
                    udf1: delivery_time_slot ? String(delivery_time_slot).slice(0, 250) : "",
                    udf2: `USER_${user_id}`,
                    udf3: type
                };

                if (isSdkMode) {
                    const sdkPayloadBody = {
                        merchantOrderId: customTxnId,
                        amount: amountInPaise,
                        expireAfter: 1200,
                        paymentFlow: {
                            type: "PG_CHECKOUT"
                        },
                        metaInfo
                    };

                    const sdkResp = await fetch(`${cfg.v2BaseUrl}/checkout/v2/sdk/order`, {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `O-Bearer ${accessToken}`
                        },
                        body: JSON.stringify(sdkPayloadBody),
                        signal: AbortSignal.timeout(10000)
                    });

                    const sdkData = await sdkResp.json().catch(() => ({}));
                    if (sdkResp.ok && sdkData.orderId && sdkData.token) {
                        const sdkMerchantId = extractSdkMerchantId(sdkData.token, cfg);
                        return res.status(200).json({
                            success: true,
                            mode: "sdk",
                            environment: cfg.isSandbox ? "SANDBOX" : "PRODUCTION",
                            orderId: sdkData.orderId,
                            token: sdkData.token,
                            expireAt: sdkData.expireAt || null,
                            merchantId: sdkMerchantId,
                            flowId: `USER_${user_id}`,
                            merchantOrderId: customTxnId,
                            txnId: customTxnId,
                            sdkPayload: {
                                orderId: sdkData.orderId,
                                merchantId: sdkMerchantId,
                                token: sdkData.token,
                                paymentMode: { type: "PAY_PAGE" }
                            }
                        });
                    }

                    console.error("[PhonePe v2 SDK Order Error]", sdkResp.status, sdkData);
                    await paymentTxn.update({ status: "failed" }).catch(() => {});
                    return res.status(502).json({
                        success: false,
                        message: sdkData.message || sdkData.code || "PhonePe gateway rejected SDK order initiation"
                    });
                }

                const v2Payload = {
                    merchantOrderId: customTxnId,
                    amount: amountInPaise,
                    expireAfter: 1200,
                    paymentFlow: {
                        type: "PG_CHECKOUT",
                        message: type === "package" ? `Package: ${pkg.name}` : `Retail Order #${retailOrder.id}`,
                        merchantUrls: {
                            redirectUrl: finalRedirectUrl
                        }
                    },
                    metaInfo
                };

                const resp = await fetch(`${cfg.v2BaseUrl}/checkout/v2/pay`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `O-Bearer ${accessToken}`
                    },
                    body: JSON.stringify(v2Payload),
                    signal: AbortSignal.timeout(10000)
                });

                const data = await resp.json().catch(() => ({}));
                if (resp.ok && data.redirectUrl) {
                    return res.status(200).json({
                        success: true,
                        redirectUrl: data.redirectUrl,
                        orderId: data.orderId || customTxnId,
                        merchantOrderId: customTxnId,
                        txnId: customTxnId
                    });
                }

                console.error("[PhonePe v2 Pay Error]", resp.status, data);
                await paymentTxn.update({ status: "failed" }).catch(() => {});
                return res.status(502).json({
                    success: false,
                    message: data.message || data.code || "PhonePe gateway rejected payment initiation"
                });
            } catch (apiErr) {
                console.error("[PhonePe v2 Error]", apiErr.message);
                await paymentTxn.update({ status: "failed" }).catch(() => {});
                return res.status(502).json({
                    success: false,
                    message: apiErr.message || "Unable to connect to PhonePe gateway"
                });
            }
        }

        if (isSdkMode) {
            await paymentTxn.update({ status: "failed" }).catch(() => {});
            return res.status(500).json({
                success: false,
                message: "PhonePe PG v2 OAuth credentials are required for Mobile SDK orders."
            });
        }

        // 2. Legacy PhonePe PG v1 Flow (if live v1 credentials are configured)
        if (cfg.hasLiveV1) {
            try {
                const callbackUrl = `${req.protocol}://${req.get("host")}/api/payment/phonepe/callback`;
                const phonepePayload = {
                    merchantId: cfg.merchantId,
                    merchantTransactionId: customTxnId,
                    merchantUserId: `USER_${user_id}`,
                    amount: amountInPaise,
                    redirectUrl: finalRedirectUrl,
                    redirectMode: "REDIRECT",
                    callbackUrl,
                    mobileNumber: req.user.phone ? req.user.phone.replace(/[^0-9]/g, "").slice(-10) : "9999999999",
                    paymentInstrument: { type: "PAY_PAGE" }
                };
                const base64Payload = Buffer.from(JSON.stringify(phonepePayload)).toString("base64");
                const checksum = crypto.createHash("sha256").update(base64Payload + "/pg/v1/pay" + cfg.saltKey).digest("hex") + "###" + cfg.saltIndex;

                const resp = await fetch(cfg.v1PayUrl, {
                    method: "POST",
                    headers: {
                        "X-VERIFY": checksum,
                        "Content-Type": "application/json",
                        "accept": "application/json"
                    },
                    body: JSON.stringify({ request: base64Payload }),
                    signal: AbortSignal.timeout(10000)
                });
                const data = await resp.json().catch(() => ({}));
                if (resp.ok && data.success && data.data?.instrumentResponse?.redirectInfo?.url) {
                    return res.status(200).json({
                        success: true,
                        redirectUrl: data.data.instrumentResponse.redirectInfo.url,
                        merchantOrderId: customTxnId,
                        txnId: customTxnId
                    });
                }
                await paymentTxn.update({ status: "failed" }).catch(() => {});
                return res.status(502).json({
                    success: false,
                    message: data.message || "PhonePe v1 gateway rejected payment initiation"
                });
            } catch (apiErr) {
                console.error("[PhonePe v1 Error]", apiErr.message);
                await paymentTxn.update({ status: "failed" }).catch(() => {});
                return res.status(502).json({ success: false, message: apiErr.message });
            }
        }

        // 3. Explicit simulation fallback only if allowed when no live credentials exist
        if (cfg.allowSimulation || process.env.NODE_ENV !== "production") {
            const simulatedUrl = `${finalRedirectUrl}&simulated=true`;
            return res.status(200).json({
                success: true,
                redirectUrl: simulatedUrl,
                simulatedUrl,
                merchantOrderId: customTxnId,
                txnId: customTxnId
            });
        }

        return res.status(500).json({
            success: false,
            message: "PhonePe credentials are not configured on the server."
        });
    } catch (error) {
        await t.rollback().catch(() => {});
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/payment/phonepe/initiate
export const initiatePhonePePayment = (req, res) => createPhonePeOrder(req, res, false);

// POST /api/payment/phonepe/sdk-order
export const initiatePhonePeSdkOrder = (req, res) => createPhonePeOrder(req, res, true);

// Helper to verify status with PhonePe API
const checkPhonePeOrderState = async (txnId, cfg) => {
    if (cfg.hasV2) {
        const accessToken = await getPhonePeV2AccessToken(cfg);
        const resp = await fetch(`${cfg.v2BaseUrl}/checkout/v2/order/${encodeURIComponent(txnId)}/status`, {
            method: "GET",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `O-Bearer ${accessToken}`
            },
            signal: AbortSignal.timeout(10000)
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(data.message || data.code || `PhonePe status HTTP ${resp.status}`);
        }
        return {
            state: data.state, // 'COMPLETED' | 'FAILED' | 'PENDING'
            deliveryTimeSlot: data.metaInfo?.udf1 || null,
            raw: data
        };
    }

    if (cfg.hasLiveV1) {
        const checksum = crypto.createHash("sha256").update(`/pg/v1/status/${cfg.merchantId}/${txnId}` + cfg.saltKey).digest("hex") + "###" + cfg.saltIndex;
        const resp = await fetch(`${cfg.v1StatusUrl}/${cfg.merchantId}/${txnId}`, {
            method: "GET",
            headers: {
                "X-VERIFY": checksum,
                "X-MERCHANT-ID": cfg.merchantId,
                "accept": "application/json"
            },
            signal: AbortSignal.timeout(10000)
        });
        const data = await resp.json().catch(() => ({}));
        let state = "PENDING";
        if (data.success && data.code === "PAYMENT_SUCCESS") state = "COMPLETED";
        else if (data.code === "PAYMENT_ERROR" || data.code === "PAYMENT_DECLINED" || data.code === "TRANSACTION_NOT_FOUND") state = "FAILED";
        return { state, deliveryTimeSlot: null, raw: data };
    }

    return { state: "PENDING", deliveryTimeSlot: null, raw: null };
};

// GET /api/payment/phonepe/status/:txnId
export const getPhonePeStatus = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { txnId } = req.params;
        const cfg = getPhonePeConfig();

        const paymentTxn = await PaymentTransaction.findOne({
            where: { gateway_txn_id: txnId },
            transaction: t
        });

        if (!paymentTxn) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "Transaction record not found" });
        }

        if (paymentTxn.status === "success") {
            await t.commit();
            return res.status(200).json({ success: true, status: "success", message: "Payment successful" });
        }
        if (paymentTxn.status === "failed") {
            await t.commit();
            return res.status(200).json({ success: true, status: "failed", message: "Payment failed" });
        }

        let state = "PENDING";
        let deliveryTimeSlotFromMeta = null;

        const canSimulate = !cfg.hasV2 && !cfg.hasLiveV1 && (cfg.allowSimulation || process.env.NODE_ENV !== "production");
        if (canSimulate && (txnId.includes("_simulated") || req.query.simulated === "true")) {
            state = "COMPLETED";
        } else {
            try {
                const statusResult = await checkPhonePeOrderState(txnId, cfg);
                state = statusResult.state || "PENDING";
                deliveryTimeSlotFromMeta = statusResult.deliveryTimeSlot;
            } catch (err) {
                console.error("[PhonePe Status Check Error]", err.message);
                if (canSimulate) {
                    state = "COMPLETED";
                } else {
                    await t.commit();
                    return res.status(200).json({ success: true, status: "pending", message: "Awaiting gateway confirmation" });
                }
            }
        }

        if (state === "COMPLETED") {
            await fulfillSuccessfulPayment({
                paymentTxn,
                txnId,
                deliveryTimeSlotFromMeta,
                transaction: t
            });
            await t.commit();
            return res.status(200).json({ success: true, status: "success", message: "Payment verified successfully" });
        }

        if (state === "FAILED") {
            await paymentTxn.update({ status: "failed" }, { transaction: t });
            if (txnId.startsWith("RTL_")) {
                const retailOrderId = parseInt(txnId.split("_")[1], 10);
                const retailOrder = await RetailOrder.findByPk(retailOrderId, { transaction: t });
                if (retailOrder) await retailOrder.update({ payment_status: "failed" }, { transaction: t });
            }
            await t.commit();
            return res.status(200).json({ success: true, status: "failed", message: "Payment failed at PhonePe gateway" });
        }

        await t.commit();
        return res.status(200).json({ success: true, status: "pending", message: "Payment verification pending" });
    } catch (error) {
        await t.rollback().catch(() => {});
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/payment/phonepe/callback
export const phonepeCallback = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const cfg = getPhonePeConfig();
        const body = req.body || {};

        // PhonePe PG v2 webhook payload format: { event, payload: { merchantOrderId, state, ... } }
        let txnId = body?.payload?.merchantOrderId || body?.merchantOrderId || null;

        // Legacy PG v1 base64 response fallback
        if (!txnId && body?.response) {
            try {
                const decoded = JSON.parse(Buffer.from(body.response, "base64").toString("utf8"));
                txnId = decoded?.data?.merchantTransactionId || null;
            } catch (_) {
                // ignore malformed base64
            }
        }

        if (txnId) {
            const paymentTxn = await PaymentTransaction.findOne({
                where: { gateway_txn_id: txnId },
                transaction: t
            });

            if (paymentTxn && paymentTxn.status === "pending" && (cfg.hasV2 || cfg.hasLiveV1)) {
                const statusResult = await checkPhonePeOrderState(txnId, cfg);
                if (statusResult.state === "COMPLETED") {
                    await fulfillSuccessfulPayment({
                        paymentTxn,
                        txnId,
                        deliveryTimeSlotFromMeta: statusResult.deliveryTimeSlot,
                        transaction: t
                    });
                } else if (statusResult.state === "FAILED") {
                    await paymentTxn.update({ status: "failed" }, { transaction: t });
                    if (txnId.startsWith("RTL_")) {
                        const retailOrderId = parseInt(txnId.split("_")[1], 10);
                        const retailOrder = await RetailOrder.findByPk(retailOrderId, { transaction: t });
                        if (retailOrder) await retailOrder.update({ payment_status: "failed" }, { transaction: t });
                    }
                }
            }
        }

        await t.commit();
        return res.status(200).json({ success: true, message: "Callback processed" });
    } catch (error) {
        await t.rollback().catch(() => {});
        console.error("[PhonePe Callback Error]", error.message);
        return res.status(200).json({ success: true, message: "Callback acknowledged" });
    }
};
