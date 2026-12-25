import { Op } from "sequelize";
import { sequelize } from "../confiq/db.js";
import {
    DeliverySchedule, DeliveryItem, Subscription, SubscriptionItem, User, Product,
    WalletTransaction, Notification, WaterSubscription, Package, Address,
    ScheduleSeasonalSelection, PackageSeasonalConfig, PackageFixedItem, PackageSeasonalPool,
    RetailOrder, RetailOrderItem, Batch, MissedProductLog, ReturnedProductLog,
    LossLog, PurchaseLog, BatchProductTask, AttendanceLog, DailyStockLog
} from "../models/index.js";
import path from "path";
import { generateDeliveryDates, generateWaterDeliveryDates } from "../utils/scheduleEngine.js";
import { getDeliveryTypeInfo, calculateSubscriptionPayableAmount, DELIVERY_TYPE_LABELS, isCancelledSchedule } from "../utils/deliveryType.js";

const getNetWalletPaidForScheduleIds = async (scheduleIds, transaction = null) => {
    if (!Array.isArray(scheduleIds) || scheduleIds.length === 0) return 0;
    const txns = await WalletTransaction.findAll({
        where: { reference_id: { [Op.in]: scheduleIds } },
        transaction
    });
    let net = 0;
    for (const tx of txns) {
        if (tx.type === 'debit') net += parseFloat(tx.amount || 0);
        else if (tx.type === 'credit') net -= parseFloat(tx.amount || 0);
    }
    return Math.max(0, net);
};

export const ensureNotSunday = (dateStr) => {
    if (!dateStr) return dateStr;
    const parts = dateStr.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    if (d.getDay() === 0) { // 0 is Sunday
        d.setDate(d.getDate() + 1); // Move to Monday
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    }
    return dateStr;
};

export const getNextDayNotSunday = (baseDateStr) => {
    let d;
    if (baseDateStr) {
        const parts = baseDateStr.split('-').map(Number);
        d = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
        d = new Date();
    }
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 0) { // Sunday -> move to Monday
        d.setDate(d.getDate() + 1);
    }
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
};

// GET /api/today-deliveries  (delivery role)
export const getTodayDeliveries = async (req, res) => {
    try {
        const today = req.query.date || new Date().toISOString().split('T')[0];


        const deliveryBoyId = req.user.id;

        const schedules = await DeliverySchedule.findAll({
            where: {
                scheduled_date: today,
                status: ['pending', 'ready_for_delivery'],
                delivery_boy_id: deliveryBoyId
            },
            include: [
                {
                    model: Subscription,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                        { model: Package, attributes: ['id', 'name'] },
                        { model: Address }
                    ]
                },
                {
                    model: WaterSubscription,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                        { model: Address },
                        { model: Product, as: 'Product' }
                    ]
                }
            ]
        });

        const retailOrders = await RetailOrder.findAll({
            where: {
                delivery_date: today,
                delivery_status: ['pending', 'ready_for_delivery'],
                delivery_boy_id: deliveryBoyId
            },
            include: [
                { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                { model: Address },
                { model: RetailOrderItem, as: 'Items', include: [{ model: Product }] }
            ]
        });

        // Group by user
        const userMap = {};
        for (const sched of schedules) {
            if (isCancelledSchedule(sched)) continue;
            let user, package_name;
            let addressStr = "No address provided";
            let defaultAddr;
            let address_id = null;

            if (sched.Subscription) {
                user = sched.Subscription.User;
                const typeInfo = getDeliveryTypeInfo(sched);
                package_name = typeInfo.delivery_type === 'regular'
                    ? sched.Subscription.Package.name
                    : `${typeInfo.delivery_type_label} (${sched.Subscription.Package.name})`;
                if (sched.Subscription.Address) {
                    const addr = sched.Subscription.Address;
                    address_id = addr.id;
                    addressStr = `${addr.address_line}${addr.landmark ? ', ' + addr.landmark : ''}, ${addr.city} - ${addr.pincode}`;
                } else {
                    defaultAddr = await Address.findOne({ where: { user_id: user.id, is_default: true } });
                }
            } else if (sched.WaterSubscription) {
                user = sched.WaterSubscription.User;
                package_name = sched.WaterSubscription.Product ? sched.WaterSubscription.Product.name : `${sched.WaterSubscription.water_type} Water (${sched.WaterSubscription.container})`;
                if (sched.WaterSubscription.Address) {
                    const addr = sched.WaterSubscription.Address;
                    address_id = addr.id;
                    addressStr = `${addr.address_line}${addr.landmark ? ', ' + addr.landmark : ''}, ${addr.city} - ${addr.pincode}`;
                } else {
                    defaultAddr = await Address.findOne({ where: { user_id: user.id, is_default: true } });
                }
            }

            if (!user || user.status !== 'active') continue;

            if (defaultAddr) {
                address_id = defaultAddr.id;
                addressStr = `${defaultAddr.address_line}${defaultAddr.landmark ? ', ' + defaultAddr.landmark : ''}, ${defaultAddr.city} - ${defaultAddr.pincode}`;
            }

            let lat = null;
            let lng = null;
            if (sched.Subscription?.Address) {
                lat = sched.Subscription.Address.latitude || null;
                lng = sched.Subscription.Address.longitude || null;
            } else if (sched.WaterSubscription?.Address) {
                lat = sched.WaterSubscription.Address.latitude || null;
                lng = sched.WaterSubscription.Address.longitude || null;
            } else if (defaultAddr) {
                lat = defaultAddr.latitude || null;
                lng = defaultAddr.longitude || null;
            }

            if (!userMap[user.id]) {
                userMap[user.id] = {
                    user: {
                        id: user.id,
                        name: user.name,
                        phone: user.phone,
                        address: addressStr,
                        address_id: address_id,
                        latitude: lat,
                        longitude: lng
                    },
                    schedules: []
                };
            }

            // Load delivery items
            let items = await DeliveryItem.findAll({
                where: { schedule_id: sched.id },
                include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit', 'category', 'image_url'] }]
            });

            if (items.length > 0) {
                const uniqueMap = {};
                const toKeep = [];
                for (const item of items) {
                    if (!uniqueMap[item.product_id]) {
                        uniqueMap[item.product_id] = true;
                        toKeep.push(item);
                    } else {
                        await item.destroy().catch(e => console.error(e));
                    }
                }
                items = toKeep;
            }

            if (items.length === 0) {
                // Auto-fill delivery items if empty (safety fallback)
                if (sched.Subscription) {
                    const subItems = await SubscriptionItem.findAll({
                        where: { subscription_id: sched.Subscription.id, is_active: true }
                    });
                    if (subItems.length > 0) {
                        const deliveryItems = subItems.map(item => ({
                            schedule_id: sched.id,
                            product_id: item.product_id,
                            qty_gm: item.qty_gm
                        }));
                        await DeliveryItem.bulkCreate(deliveryItems);
                        // Re-fetch
                        items = await DeliveryItem.findAll({
                            where: { schedule_id: sched.id },
                            include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit', 'category', 'image_url'] }]
                        });
                    }
                } else if (sched.WaterSubscription) {
                    const sub = sched.WaterSubscription;
                    const products = await Product.findAll({ where: { category: 'water', status: 'active' } });
                    const matchedProduct = products.find(p => {
                        const nameLower = p.name.toLowerCase();
                        return nameLower.includes(sub.water_type.toLowerCase()) && nameLower.includes(sub.container.toLowerCase());
                    });
                    if (matchedProduct) {
                        const capacity = parseFloat(sub.capacity_liters) || 1;
                        const bottles = parseInt(sub.bottles_per_delivery) || 1;
                        const totalVolume = capacity * bottles;
                        const qty = matchedProduct.unit === 'ml' ? totalVolume * 1000 : totalVolume;
                        await DeliveryItem.create({
                            schedule_id: sched.id,
                            product_id: matchedProduct.id,
                            qty_gm: qty
                        });
                        // Re-fetch
                        items = await DeliveryItem.findAll({
                            where: { schedule_id: sched.id },
                            include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit', 'category', 'image_url'] }]
                        });
                    }
                }
            }

            const schedTypeInfo = getDeliveryTypeInfo(sched);
            userMap[user.id].schedules.push({
                schedule_id: sched.id,
                type: 'package',
                status: sched.status,
                delivery_type: schedTypeInfo.delivery_type,
                delivery_type_label: schedTypeInfo.delivery_type_label,
                is_missing_delivery: schedTypeInfo.is_missing_delivery,
                is_returned_serving: schedTypeInfo.is_returned_serving,
                time_slot: sched.delivery_time_slot || null,
                package: package_name,
                items: items
                    .filter(i => i.packed_qty === null || parseFloat(i.packed_qty) > 0)
                    .map(i => ({
                        delivery_item_id: i.id,
                        product_id: i.product_id,
                        product: i.Product?.name,
                        hindi_name: i.Product?.hindi_name,
                        qty_gm: i.packed_qty !== null ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm),
                        unit: i.Product?.unit,
                        image_url: i.Product?.image_url || null,
                        image: i.Product?.image_url || null,
                        return_status: i.return_status || 'none',
                        return_qty: i.return_qty !== null && i.return_qty !== undefined ? parseFloat(i.return_qty) : null,
                        return_reason: i.return_reason || null
                    }))
            });
        }

        for (const ro of retailOrders) {
            const user = ro.User;
            if (!user || user.status !== 'active') continue;

            let addressStr = "No address provided";
            let address_id = null;
            let lat = null;
            let lng = null;
            if (ro.Address) {
                address_id = ro.Address.id;
                addressStr = `${ro.Address.address_line}${ro.Address.landmark ? ', ' + ro.Address.landmark : ''}, ${ro.Address.city} - ${ro.Address.pincode}`;
                lat = ro.Address.latitude || null;
                lng = ro.Address.longitude || null;
            }

            if (!userMap[user.id]) {
                userMap[user.id] = {
                    user: {
                        id: user.id,
                        name: user.name,
                        phone: user.phone,
                        address: addressStr,
                        address_id: address_id,
                        latitude: lat,
                        longitude: lng
                    },
                    schedules: []
                };
            }

            userMap[user.id].schedules.push({
                schedule_id: ro.id,
                type: 'retail',
                status: ro.delivery_status,
                time_slot: ro.delivery_time_slot || null,
                package: "Retail Order",
                total_amount: ro.total_amount,
                payment_method: ro.payment_method,
                payment_status: ro.payment_status,
                items: ro.Items
                    .filter(i => i.packed_qty === null || parseFloat(i.packed_qty) > 0)
                    .map(i => ({
                        item_id: i.id,
                        product_id: i.product_id,
                        product: i.Product?.name,
                        hindi_name: i.Product?.hindi_name,
                        qty_gm: i.packed_qty !== null ? parseFloat(i.packed_qty) : parseFloat(i.quantity),
                        unit: i.Product?.unit,
                        image_url: i.Product?.image_url || null,
                        image: i.Product?.image_url || null
                    }))
            });
        }

        res.status(200).json({ success: true, deliveries: Object.values(userMap) });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/mark-delivered  (delivery role)
export const markDelivered = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { schedule_id, type, remark, latitude, longitude } = req.body;
        const photo_url = req.file ? `/uploads/${req.file.filename}` : null;
        const delivery_lat = (latitude !== undefined && latitude !== null && latitude !== '') ? parseFloat(latitude) : null;
        const delivery_lng = (longitude !== undefined && longitude !== null && longitude !== '') ? parseFloat(longitude) : null;

        if (!photo_url && !remark) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "At least a photo or remark is required" });
        }

        if (type === 'retail') {
            const ro = await RetailOrder.findByPk(schedule_id, { include: [{ model: User }], transaction: t });
            if (!ro || !['pending', 'ready_for_delivery'].includes(ro.delivery_status)) {
                await t.rollback();
                return res.status(400).json({ success: false, message: "Retail Delivery not found or already processed" });
            }

            const per_service_amount = parseFloat(ro.total_price || ro.total_amount || 0);
            const user = ro.User;

            let newBalance = parseFloat(user.wallet_balance) - per_service_amount;
            let newDue = parseFloat(user.due_amount);

            if (newBalance < 0) {
                newDue += Math.abs(newBalance);
                newBalance = 0;
            }

            await user.update({ wallet_balance: newBalance, due_amount: newDue }, { transaction: t });
            await WalletTransaction.create({
                user_id: user.id, amount: per_service_amount, type: 'debit',
                reason: `Retail Delivery on ${ro.delivery_date}`,
                reference_id: ro.id
            }, { transaction: t });

            await ro.update({
                delivery_status: 'delivered',
                actual_delivery_date: new Date().toISOString().split('T')[0],
                delivered_at: new Date(),
                delivery_photo_url: photo_url,
                delivery_remark: remark || null,
                delivery_latitude: delivery_lat,
                delivery_longitude: delivery_lng
            }, { transaction: t });

            await t.commit();
            return res.status(200).json({ success: true, message: "Retail order marked as delivered" });
        }

        const schedule = await DeliverySchedule.findByPk(schedule_id, {
            include: [
                { model: Subscription, include: [{ model: Package }, { model: User }] },
                { model: WaterSubscription, include: [{ model: User }] }
            ],
            transaction: t
        });
        if (!schedule || !['pending', 'ready_for_delivery'].includes(schedule.status)) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Delivery not found or already processed" });
        }

        let sub, user, per_service_amount, name;
        let deliveryItems = [];
        if (schedule.Subscription) {
            sub = schedule.Subscription;
            user = sub.User;
            const pkgPrice = parseFloat(sub.locked_price || sub.Package.price || 0);
            const servicesCount = parseInt(sub.Package.services_per_month || sub.total_services || 1);
            per_service_amount = servicesCount > 0 ? (pkgPrice / servicesCount) : 0;
            name = sub.Package.name;

            // Load delivery items, or auto-fill them if they don't exist
            deliveryItems = await DeliveryItem.findAll({
                where: { schedule_id: schedule.id },
                include: [{ model: Product }],
                transaction: t
            });

            if (deliveryItems.length === 0) {
                const subItems = await SubscriptionItem.findAll({
                    where: { subscription_id: sub.id, is_active: true },
                    include: [{ model: Product }],
                    transaction: t
                });

                const selections = await ScheduleSeasonalSelection.findAll({
                    where: { schedule_id: schedule.id },
                    include: [{ model: Product }],
                    transaction: t
                });

                const itemsToCreate = [];
                const defaultFixedItems = subItems.filter(i => i.is_fixed);

                const packageSeasonalConfig = await PackageSeasonalConfig.findOne({
                    where: { package_id: sub.Package.id },
                    transaction: t
                });

                if (selections.length > 0) {
                    // 1. Add all selections (custom fixed and seasonal)
                    itemsToCreate.push(...selections.map(sel => ({
                        schedule_id: schedule.id,
                        product_id: sel.product_id,
                        qty_gm: sel.qty_gm
                    })));

                    // 2. Add default fixed items that are not in selections, BUT only if selections were auto-generated
                    const isManualSelection = selections.some(sel => sel.is_auto === false);
                    if (!isManualSelection) {
                        const selectionProductIds = selections.map(sel => sel.product_id);
                        const missingFixed = defaultFixedItems.filter(f => !selectionProductIds.includes(f.product_id));
                        itemsToCreate.push(...missingFixed.map(item => ({
                            schedule_id: schedule.id,
                            product_id: item.product_id,
                            qty_gm: item.qty_gm
                        })));
                    }
                } else {
                    // Use default fixed and seasonal
                    itemsToCreate.push(...defaultFixedItems.map(item => ({
                        schedule_id: schedule.id,
                        product_id: item.product_id,
                        qty_gm: item.qty_gm
                    })));

                    if (packageSeasonalConfig) {
                        const defaultSeasonal = subItems.filter(i => i.is_seasonal);
                        itemsToCreate.push(...defaultSeasonal.map(item => ({
                            schedule_id: schedule.id,
                            product_id: item.product_id,
                            qty_gm: item.qty_gm
                        })));
                    } else {
                        const seasonalItems = subItems.filter(i => i.is_seasonal);
                        itemsToCreate.push(...seasonalItems.map(item => ({
                            schedule_id: schedule.id,
                            product_id: item.product_id,
                            qty_gm: item.qty_gm
                        })));
                    }
                }

                if (itemsToCreate.length > 0) {
                    await DeliveryItem.bulkCreate(itemsToCreate, { transaction: t });
                    deliveryItems = await DeliveryItem.findAll({
                        where: { schedule_id: schedule.id },
                        include: [{ model: Product }],
                        transaction: t
                    });
                }
            }
        } else if (schedule.WaterSubscription) {
            sub = schedule.WaterSubscription;
            user = sub.User;
            per_service_amount = sub.per_delivery_amount !== null && sub.per_delivery_amount !== undefined
                ? parseFloat(sub.per_delivery_amount)
                : (parseFloat(sub.price_per_bottle) * (parseInt(sub.bottles_per_delivery) || 1));
            name = `${sub.water_type} Water (${sub.container})`;
        }

        const scheduleTypeInfo = getDeliveryTypeInfo(schedule);
        let newBalance = parseFloat(user.wallet_balance || 0);
        let newDue = parseFloat(user.due_amount || 0);

        let final_debit_amount = per_service_amount;
        let debitReason = `Delivery on ${schedule.scheduled_date} — ${name}`;

        if (schedule.Subscription) {
            const packageMargin = parseFloat(sub.Package?.margin_percent) || 0;
            const marginMultiplier = 1 + (packageMargin / 100);

            const missedLogsForDate = await MissedProductLog.findAll({
                where: { user_id: user.id, next_schedule_date: schedule.scheduled_date },
                transaction: t
            });
            const missedSourceIds = [...new Set(missedLogsForDate.map(l => l.source_id).filter(Boolean))];
            const alreadyPaidOnSource = await getNetWalletPaidForScheduleIds(missedSourceIds, t);

            let unpaidCarryOverBudget = 0;
            if (scheduleTypeInfo.delivery_type === 'regular' && missedLogsForDate.length > 0) {
                for (const ml of missedLogsForDate) {
                    const p = await Product.findByPk(ml.product_id, { transaction: t });
                    if (p) {
                        unpaidCarryOverBudget += parseFloat(ml.missed_qty || 0) * parseFloat(p.purchase_price_per_gm || 0) * marginMultiplier;
                    }
                }
                if (alreadyPaidOnSource >= per_service_amount - 0.5) {
                    unpaidCarryOverBudget = 0;
                }
            }

            let alreadyPaidOnReturnOriginal = false;
            if (scheduleTypeInfo.is_returned_serving) {
                const returnedLogsForDate = await ReturnedProductLog.findAll({
                    where: { user_id: user.id, next_schedule_date: schedule.scheduled_date },
                    transaction: t
                });
                const retDates = [...new Set(returnedLogsForDate.map(l => l.returned_date).filter(Boolean))];
                if (retDates.length > 0) {
                    const origSchedules = await DeliverySchedule.findAll({
                        where: { subscription_id: sub.id, scheduled_date: { [Op.in]: retDates } },
                        attributes: ['id'],
                        transaction: t
                    });
                    const origIds = origSchedules.map(s => s.id);
                    const paidOnOrig = await getNetWalletPaidForScheduleIds(origIds, t);
                    if (paidOnOrig > 0) {
                        alreadyPaidOnReturnOriginal = true;
                    }
                }
            }

            const payableCalc = calculateSubscriptionPayableAmount({
                deliveryType: scheduleTypeInfo.delivery_type,
                perServiceAmount: per_service_amount,
                marginPercent: packageMargin,
                deliveryItems,
                alreadyPaidOnSource,
                alreadyPaidOnReturnOriginal,
                unpaidCarryOverBudget
            });

            final_debit_amount = payableCalc.payableAmount;

            if (scheduleTypeInfo.delivery_type === 'missing_delivery') {
                debitReason = `Missing Item Delivery on ${schedule.scheduled_date} — ${name}`;
            } else if (scheduleTypeInfo.delivery_type === 'return_item' || scheduleTypeInfo.delivery_type === 'return_order') {
                debitReason = `${scheduleTypeInfo.delivery_type_label} on ${schedule.scheduled_date} — ${name}`;
            } else if (payableCalc.isPartialDelivery) {
                debitReason = `Delivery on ${schedule.scheduled_date} — ${name} (Partial: ${payableCalc.deliveredItemsCount}/${payableCalc.totalNonZeroItems} items delivered)`;
            }
        } else if (schedule.WaterSubscription && scheduleTypeInfo.is_returned_serving) {
            final_debit_amount = 0;
        }

        // Reconcile against any prior manual wallet debit for this exact schedule (prevents double charge & refunds over-deduction on partial deliveries)
        const existingSchedulePaid = await getNetWalletPaidForScheduleIds([schedule.id], t);
        const netDelta = Math.round((final_debit_amount - existingSchedulePaid) * 100) / 100;

        if (netDelta > 0) {
            newBalance -= netDelta;
            if (newBalance < 0) {
                newDue += Math.abs(newBalance);
                newBalance = 0;
            }
            newBalance = Math.round(newBalance * 100) / 100;
            newDue = Math.round(newDue * 100) / 100;

            await user.update({ wallet_balance: newBalance, due_amount: newDue }, { transaction: t });
            await WalletTransaction.create({
                user_id: user.id,
                amount: netDelta,
                type: 'debit',
                reason: debitReason,
                reference_id: schedule.id
            }, { transaction: t });
        } else if (netDelta < 0) {
            const refund_amount = Math.abs(netDelta);
            if (newDue > 0) {
                if (refund_amount >= newDue) {
                    const remaining = refund_amount - newDue;
                    newDue = 0;
                    newBalance += remaining;
                } else {
                    newDue -= refund_amount;
                }
            } else {
                newBalance += refund_amount;
            }
            newBalance = Math.round(newBalance * 100) / 100;
            newDue = Math.round(newDue * 100) / 100;

            await user.update({ wallet_balance: newBalance, due_amount: newDue }, { transaction: t });
            await WalletTransaction.create({
                user_id: user.id,
                amount: refund_amount,
                type: 'credit',
                reason: `Adjustment refund for undelivered/missed items on ${schedule.scheduled_date}`,
                reference_id: schedule.id
            }, { transaction: t });
        }

        await schedule.update({
            status: 'delivered',
            actual_delivery_date: new Date().toISOString().split('T')[0],
            delivered_at: new Date(),
            delivery_boy_id: req.user.id,
            delivery_remark: remark || null,
            delivery_photo_url: photo_url || null,
            delivery_latitude: delivery_lat,
            delivery_longitude: delivery_lng
        }, { transaction: t });

        const shouldCountServing = scheduleTypeInfo.delivery_type === 'regular';
        const newCompleted = shouldCountServing ? (sub.services_completed + 1) : sub.services_completed;
        const totalServices = sub.total_services;
        let isFullyDelivered = newCompleted >= totalServices;

        // --- NEW LOGIC: Post-paid Serving Generation ---
        if (shouldCountServing && schedule.Subscription && newCompleted === totalServices && sub.renewal_count >= 3 && !sub.postpaid_serving_given) {
            const lastSchedule = await DeliverySchedule.findOne({
                where: { subscription_id: sub.id },
                order: [['scheduled_date', 'DESC']],
                transaction: t
            });
            let nextDateStr = new Date().toISOString().split('T')[0];
            if (lastSchedule) {
                const gap_days = 30 / sub.Package.services_per_month;
                const d = new Date(lastSchedule.scheduled_date);
                d.setDate(d.getDate() + Math.round(gap_days));
                if (d.getDay() === 0) d.setDate(d.getDate() - 1);
                nextDateStr = d.toISOString().split('T')[0];
            }
            await DeliverySchedule.create({
                subscription_id: sub.id,
                scheduled_date: nextDateStr,
                status: 'pending'
            }, { transaction: t });

            await sub.update({ postpaid_serving_given: true, end_date: nextDateStr }, { transaction: t });

            const cost = parseFloat(sub.locked_price || sub.Package.price) / sub.Package.services_per_month;
            const userForDebt = await User.findByPk(sub.user_id, { transaction: t });
            await userForDebt.update({ postpaid_debt: parseFloat(userForDebt.postpaid_debt) + cost }, { transaction: t });

            isFullyDelivered = false; // Post-paid schedule created, so still 1 delivery pending
        }

        const subUpdateData = { services_completed: newCompleted };
        if (isFullyDelivered) {
            subUpdateData.status = 'completed';
        }
        await sub.update(subUpdateData, { transaction: t });
        // ------------------------------------------

        // Stock deduction logic
        let itemsForStockDeduction = [];
        if (schedule.Subscription) {
            itemsForStockDeduction = deliveryItems;
        } else if (schedule.WaterSubscription) {
            itemsForStockDeduction = await DeliveryItem.findAll({
                where: { schedule_id: schedule.id },
                include: [{ model: Product }],
                transaction: t
            });
            if (itemsForStockDeduction.length === 0) {
                const wsub = schedule.WaterSubscription;
                const products = await Product.findAll({ where: { category: 'water', status: 'active' }, transaction: t });
                const matchedProduct = products.find(p => {
                    const nameLower = p.name.toLowerCase();
                    return nameLower.includes(wsub.water_type.toLowerCase()) && nameLower.includes(wsub.container.toLowerCase());
                });
                if (matchedProduct) {
                    const qty = matchedProduct.unit === 'ml' ? 2000 : 1;
                    const createdItem = await DeliveryItem.create({
                        schedule_id: schedule.id,
                        product_id: matchedProduct.id,
                        qty_gm: qty
                    }, { transaction: t });
                    const reloadedItem = await DeliveryItem.findByPk(createdItem.id, {
                        include: [{ model: Product }],
                        transaction: t
                    });
                    itemsForStockDeduction = [reloadedItem];
                }
            }
        }

        for (const item of itemsForStockDeduction) {
            if (item.Product) {
                const qtyDeduct = (item.packed_qty !== null && item.packed_qty !== undefined)
                    ? parseFloat(item.packed_qty)
                    : parseFloat(item.qty_gm || 0);
                if (qtyDeduct <= 0) continue;

                const product = await Product.findByPk(item.product_id, { transaction: t });
                if (product) {
                    const currentStock = parseFloat(product.current_stock || 0);
                    const soldQty = parseFloat(product.total_sold_qty || 0);

                    await product.update({
                        current_stock: currentStock - qtyDeduct,
                        total_sold_qty: soldQty + qtyDeduct
                    }, { transaction: t });
                }
            }
        }

        await t.commit();
        res.status(200).json({ success: true, message: "Delivery marked complete", new_wallet_balance: newBalance });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/return-item  (user)
export const requestReturn = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { items, return_reason } = req.body;
        const return_photo_url = req.file ? `/uploads/${req.file.filename}` : null;

        let itemsList = [];
        if (items) {
            try {
                itemsList = typeof items === 'string' ? JSON.parse(items) : items;
            } catch (e) {
                await t.rollback();
                return res.status(400).json({ success: false, message: "Invalid items format" });
            }
        } else {
            // Fallback for single-item requests (backward compatibility)
            const { delivery_item_id, return_qty } = req.body;
            if (!delivery_item_id) {
                await t.rollback();
                return res.status(400).json({ success: false, message: "No items specified for return" });
            }
            itemsList = [{ delivery_item_id, return_qty }];
        }

        if (itemsList.length === 0) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "No items selected for return" });
        }

        for (const returnReq of itemsList) {
            const item = await DeliveryItem.findByPk(returnReq.delivery_item_id, {
                include: [{
                    model: DeliverySchedule,
                    include: [
                        { model: Subscription, required: false },
                        { model: WaterSubscription, required: false }
                    ]
                }],
                transaction: t
            });

            if (!item) {
                await t.rollback();
                return res.status(404).json({ success: false, message: `Delivery item ID ${returnReq.delivery_item_id} not found` });
            }

            // Verify ownership
            const userId = item.DeliverySchedule?.Subscription?.user_id || item.DeliverySchedule?.WaterSubscription?.user_id;
            if (userId !== req.user.id) {
                await t.rollback();
                return res.status(403).json({ success: false, message: "Unauthorized return request" });
            }

            if (item.return_status !== 'none') {
                await t.rollback();
                return res.status(400).json({ success: false, message: `Return already requested/processed for item ${returnReq.delivery_item_id}` });
            }

            const maxReturnableQty = item.packed_qty !== null && item.packed_qty !== undefined
                ? parseFloat(item.packed_qty)
                : parseFloat(item.qty_gm || 0);
            if (maxReturnableQty <= 0) {
                await t.rollback();
                return res.status(400).json({ success: false, message: `Item ${returnReq.delivery_item_id} was not delivered (missed) and cannot be returned` });
            }

            const requestedQty = parseFloat(returnReq.return_qty);
            if (isNaN(requestedQty) || requestedQty <= 0 || requestedQty > maxReturnableQty) {
                await t.rollback();
                return res.status(400).json({ success: false, message: `Invalid return quantity for item ${returnReq.delivery_item_id} (Max: ${maxReturnableQty})` });
            }

            await item.update({
                return_status: 'requested',
                return_qty: requestedQty,
                return_reason: return_reason || "No reason specified",
                return_photo_url,
                returned_by: 'user'
            }, { transaction: t });
        }

        await t.commit();
        res.status(200).json({ success: true, message: "Return request(s) submitted successfully" });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/return-item/:id/review  (admin)
export const reviewReturn = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { status, will_purchase, is_rescheduled, reschedule_date, add_to_stock, is_waste, waste_qty } = req.body; // 'approved' or 'rejected'
        const item = await DeliveryItem.findByPk(req.params.id, {
            include: [{
                model: DeliverySchedule,
                include: [
                    { model: Subscription, include: [{ model: Package }, { model: User }] },
                    { model: WaterSubscription, include: [{ model: User }] }
                ]
            }]
        });
        if (!item || item.return_status !== 'requested') {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Return not found or not pending" });
        }

        const user = item.DeliverySchedule?.Subscription?.User || item.DeliverySchedule?.WaterSubscription?.User;
        if (!user) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "User associated with delivery not found" });
        }

        if (status === 'approved') {
            const product = await Product.findByPk(item.product_id);
            const returnQty = parseFloat(item.return_qty || item.qty_gm || 0);

            let actualWasteQty = 0;
            if (waste_qty !== undefined && waste_qty !== null && waste_qty !== '') {
                const parsedWaste = parseFloat(waste_qty);
                if (isNaN(parsedWaste) || parsedWaste < 0 || parsedWaste > returnQty) {
                    await t.rollback();
                    return res.status(400).json({ success: false, message: `Waste quantity must be between 0 and ${returnQty}` });
                }
                actualWasteQty = parsedWaste;
            } else if (is_rescheduled) {
                actualWasteQty = is_waste ? returnQty : 0;
            } else {
                actualWasteQty = add_to_stock ? 0 : returnQty;
            }
            const stockRestoreQty = Math.max(0, returnQty - actualWasteQty);

            // Always deduct from total_sold_qty since the item was returned
            await product.update({
                total_sold_qty: Math.max(0, parseFloat(product.total_sold_qty || 0) - returnQty)
            }, { transaction: t });

            if (is_rescheduled) {
                // Reschedule Delivery Flow
                if (actualWasteQty > 0) {
                    const WasteLog = sequelize.models.WasteLog;
                    if (WasteLog) {
                        await WasteLog.create({
                            product_id: product.id,
                            quantity: actualWasteQty,
                            remark: stockRestoreQty > 0 ? "Returned Partial Waste (Rescheduled)" : "Returned Waste (Rescheduled)"
                        }, { transaction: t });
                    }
                }
                if (stockRestoreQty > 0) {
                    // Add good/usable quantity back to stock
                    await product.update({
                        current_stock: parseFloat(product.current_stock || 0) + stockRestoreQty
                    }, { transaction: t });
                }

                const shouldPurchase = will_purchase !== undefined ? Boolean(will_purchase) : (actualWasteQty > 0);
                const nextDateStr = reschedule_date ? ensureNotSunday(reschedule_date) : getNextDayNotSunday();

                const subWhere = item.DeliverySchedule.subscription_id
                    ? { subscription_id: item.DeliverySchedule.subscription_id }
                    : { water_subscription_id: item.DeliverySchedule.water_subscription_id };

                let nextSchedule = await DeliverySchedule.findOne({
                    where: {
                        ...subWhere,
                        scheduled_date: nextDateStr
                    },
                    transaction: t
                });

                if (!nextSchedule) {
                    const sourceItems = await DeliveryItem.findAll({
                        where: { schedule_id: item.schedule_id },
                        attributes: ['id', 'return_status'],
                        transaction: t
                    });
                    const nonRejectedOrReturned = sourceItems.filter(si => si.id === item.id || si.return_status !== 'none');
                    const isFullReturn = sourceItems.length > 0 && nonRejectedOrReturned.length === sourceItems.length && (item.DeliverySchedule?.status === 'returned' || sourceItems.length > 1);

                    nextSchedule = await DeliverySchedule.create({
                        subscription_id: item.DeliverySchedule.subscription_id || null,
                        water_subscription_id: item.DeliverySchedule.water_subscription_id || null,
                        scheduled_date: nextDateStr,
                        status: 'pending',
                        is_returned_serving: true,
                        delivery_type: isFullReturn ? 'return_order' : 'return_item'
                    }, { transaction: t });
                }

                const existingNextItem = await DeliveryItem.findOne({
                    where: { schedule_id: nextSchedule.id, product_id: item.product_id },
                    transaction: t
                });

                if (existingNextItem) {
                    await existingNextItem.update({
                        qty_gm: parseFloat(existingNextItem.qty_gm) + returnQty,
                        will_purchase: shouldPurchase || existingNextItem.will_purchase
                    }, { transaction: t });
                } else {
                    await DeliveryItem.create({
                        schedule_id: nextSchedule.id,
                        product_id: item.product_id,
                        qty_gm: returnQty,
                        packed_qty: null,
                        will_purchase: shouldPurchase
                    }, { transaction: t });
                }

                await ReturnedProductLog.create({
                    user_id: user.id,
                    product_id: product.id,
                    returned_date: item.DeliverySchedule.scheduled_date,
                    returned_qty: returnQty,
                    next_schedule_date: nextSchedule.scheduled_date
                }, { transaction: t });

                await Notification.create({
                    user_id: user.id,
                    title: 'Return Approved',
                    message: `Your return for ${product.name} has been approved. The item will be delivered to you on ${nextDateStr}.`,
                    type: 'alert',
                    scheduled_at: new Date()
                }, { transaction: t });

            } else {
                // Cancelled (No Reschedule) Flow
                if (actualWasteQty > 0) {
                    const WasteLog = sequelize.models.WasteLog;
                    if (WasteLog) {
                        await WasteLog.create({
                            product_id: product.id,
                            quantity: actualWasteQty,
                            remark: stockRestoreQty > 0 ? "Returned Partial Waste (Cancelled)" : "Returned Waste (Cancelled)"
                        }, { transaction: t });
                    }
                }
                if (stockRestoreQty > 0) {
                    // Add good/usable quantity back to stock
                    await product.update({
                        current_stock: parseFloat(product.current_stock || 0) + stockRestoreQty
                    }, { transaction: t });
                }

                // Log in transactions with 0 amount to show it was cancelled
                await WalletTransaction.create({
                    user_id: user.id,
                    amount: 0,
                    type: 'credit', // 0 amount, just for history
                    reason: `Return Cancelled for ${product.name}: No replacement will be delivered. Reason: ${item.return_reason || 'N/A'}`,
                    reference_id: item.DeliverySchedule.id
                }, { transaction: t });

                await Notification.create({
                    user_id: user.id,
                    title: 'Return Accepted (Cancelled)',
                    message: `Your return for ${product.name} was accepted, but the replacement delivery has been cancelled.`,
                    type: 'alert',
                    scheduled_at: new Date()
                }, { transaction: t });
            }
        } else {
            await Notification.create({
                user_id: user.id,
                title: 'Return Rejected',
                message: `Your return request has been reviewed and rejected.`,
                type: 'alert',
                scheduled_at: new Date()
            }, { transaction: t });
        }

        await item.update({ return_status: status }, { transaction: t });
        await t.commit();
        res.status(200).json({ success: true, message: `Return ${status}` });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/delivery-history (user)
export const getDeliveryHistory = async (req, res) => {
    try {
        const schedules = await DeliverySchedule.findAll({
            include: [{
                model: Subscription,
                where: { user_id: req.user.id },
                include: [{ model: Package, attributes: ['name'] }]
            }, {
                model: DeliveryItem,
                as: 'DeliveryItems',
                include: [{ model: Product, attributes: ['id', 'name', 'unit'] }]
            }],
            where: { status: 'delivered' },
            order: [['actual_delivery_date', 'DESC']]
        });

        const enrichedHistory = schedules.map(s => {
            const obj = s.toJSON();
            const typeInfo = getDeliveryTypeInfo(obj);
            obj.delivery_type = typeInfo.delivery_type;
            obj.delivery_type_label = typeInfo.delivery_type_label;
            obj.is_missing_delivery = typeInfo.is_missing_delivery;
            obj.is_returned_serving = typeInfo.is_returned_serving;

            const enrichedItems = (obj.DeliveryItems || [])
                .filter(i => {
                    const orderedQty = parseFloat(i.qty_gm || 0);
                    const deliveredQty = i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : orderedQty;
                    return orderedQty > 0 || deliveredQty > 0;
                })
                .map(i => {
                    const orderedQty = parseFloat(i.qty_gm || 0);
                    const actualDeliveredQty = i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : orderedQty;
                    const isMissed = orderedQty > 0 && actualDeliveredQty <= 0;
                    const isDelivered = actualDeliveredQty > 0;
                    const isReturned = isDelivered && (i.return_status === 'approved' || i.return_status === 'requested');

                    let itemDeliveryStatus = 'delivered';
                    let itemDeliveryStatusLabel = 'Delivered';
                    if (isMissed) {
                        itemDeliveryStatus = 'not_delivered';
                        itemDeliveryStatusLabel = 'Not Delivered (Missed)';
                    } else if (i.return_status === 'approved') {
                        itemDeliveryStatus = 'returned';
                        itemDeliveryStatusLabel = 'Returned';
                    } else if (i.return_status === 'requested') {
                        itemDeliveryStatus = 'return_requested';
                        itemDeliveryStatusLabel = 'Return Requested';
                    }

                    return {
                        ...i,
                        ordered_qty: orderedQty,
                        delivered_qty: actualDeliveredQty,
                        is_delivered: isDelivered,
                        is_missed: isMissed,
                        is_returned: isReturned,
                        can_return: isDelivered && i.return_status === 'none',
                        item_delivery_status: itemDeliveryStatus,
                        item_delivery_status_label: itemDeliveryStatusLabel
                    };
                });

            const deliveredItems = enrichedItems.filter(i => i.is_delivered);
            const missedItems = enrichedItems.filter(i => i.is_missed);
            const returnedItems = enrichedItems.filter(i => i.is_returned);

            obj.DeliveryItems = enrichedItems;
            obj.delivered_items = deliveredItems;
            obj.missed_items = missedItems;
            obj.returned_items = returnedItems;
            obj.summary = {
                total_items: enrichedItems.length,
                delivered_count: deliveredItems.length,
                missed_count: missedItems.length,
                returned_count: returnedItems.length,
                net_kept_count: Math.max(0, deliveredItems.length - returnedItems.length)
            };

            return obj;
        });

        res.status(200).json({ success: true, history: enrichedHistory });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/deliveries (admin)
export const getCompletedDeliveries = async (req, res) => {
    try {
        const { from_date, to_date, order_id, user_id, delivery_boy_id, all_time } = req.query;
        let whereClause = { status: 'delivered' };

        if (order_id) {
            whereClause.id = order_id;
        } else if (all_time === 'true') {
            // no date filter
        } else if (from_date && to_date) {
            whereClause.actual_delivery_date = { [Op.between]: [from_date, to_date] };
        } else {
            const today = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }).split(',')[0];
            const [m, d, y] = today.split('/');
            whereClause.actual_delivery_date = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
        }

        if (delivery_boy_id) {
            whereClause.delivery_boy_id = delivery_boy_id;
        }

        const includeSubscriptionWhere = user_id ? { user_id } : undefined;

        const deliveries = await DeliverySchedule.findAll({
            where: whereClause,
            include: [
                {
                    model: Subscription,
                    where: includeSubscriptionWhere,
                    required: !!user_id,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone'] },
                        { model: Package, attributes: ['id', 'name'] }
                    ]
                },
                {
                    model: WaterSubscription,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone'] }
                    ]
                },
                {
                    model: User,
                    as: 'DeliveryBoy',
                    attributes: ['id', 'name', 'phone']
                },
                {
                    model: DeliveryItem,
                    as: 'DeliveryItems',
                    include: [{ model: Product, attributes: ['id', 'name', 'unit'] }]
                }
            ],
            order: [['actual_delivery_date', 'DESC'], ['id', 'DESC']]
        });

        const deliveriesData = deliveries.map(d => d.toJSON());

        // Enrich with MissedProductLogs
        const userIds = deliveriesData.map(d => d.subscription_id ? d.Subscription?.user_id : null).filter(Boolean);
        const dates = deliveriesData.map(d => d.scheduled_date);

        if (userIds.length > 0 && dates.length > 0) {
            const missedLogs = await MissedProductLog.findAll({
                where: {
                    user_id: { [Op.in]: userIds },
                    next_schedule_date: { [Op.in]: dates }
                }
            });

            if (missedLogs.length > 0) {
                for (const delivery of deliveriesData) {
                    const userId = delivery.Subscription?.user_id;
                    const date = delivery.scheduled_date;
                    if (!userId) continue;

                    const relevantLogs = missedLogs.filter(log => log.user_id === userId && log.next_schedule_date === date);
                    for (const item of delivery.DeliveryItems) {
                        const log = relevantLogs.find(l => l.product_id === item.product_id);
                        if (log) {
                            item.carried_over_qty = log.missed_qty;
                        }
                    }
                }
            }
        }

        // Ensure delivery_time_slot, delivered_at, and delivery_type are set on each delivery
        for (const delivery of deliveriesData) {
            delivery.delivery_time_slot = delivery.delivery_time_slot || delivery.Subscription?.delivery_time_slot || null;
            if (!delivery.delivered_at && delivery.actual_delivery_date) {
                delivery.delivered_at = delivery.actual_delivery_date;
            }
            const typeInfo = getDeliveryTypeInfo(delivery);
            delivery.delivery_type = typeInfo.delivery_type;
            delivery.delivery_type_label = typeInfo.delivery_type_label;
            delivery.is_missing_delivery = typeInfo.is_missing_delivery;
            delivery.is_returned_serving = typeInfo.is_returned_serving;
        }

        // Fetch all distinct delivery boys who have completed at least one delivery
        const deliveredBoysRaw = await DeliverySchedule.findAll({
            where: { status: 'delivered', delivery_boy_id: { [Op.ne]: null } },
            attributes: [[sequelize.fn('DISTINCT', sequelize.col('delivery_boy_id')), 'delivery_boy_id']],
            raw: true
        });
        const deliveredBoyIds = deliveredBoysRaw.map(r => r.delivery_boy_id).filter(Boolean);

        let deliveryBoys = [];
        if (deliveredBoyIds.length > 0) {
            deliveryBoys = await User.findAll({
                where: { id: deliveredBoyIds },
                attributes: ['id', 'name', 'phone'],
                order: [['name', 'ASC']]
            });
        } else {
            deliveryBoys = await User.findAll({
                where: { role: 'delivery' },
                attributes: ['id', 'name', 'phone'],
                order: [['name', 'ASC']]
            });
        }

        res.status(200).json({ success: true, deliveries: deliveriesData, deliveryBoys });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/returns (admin)
export const getReturns = async (req, res) => {
    try {
        const { from_date, to_date, order_id, user_id, delivery_boy_id, all_time } = req.query;
        let scheduleWhere = {};

        let itemWhere = { return_status: { [Op.ne]: 'none' } };

        if (order_id) {
            scheduleWhere.id = order_id;
        } else if (all_time === 'true' || all_time === true) {
            // no date filter
        } else if (from_date && to_date) {
            scheduleWhere[Op.or] = [
                { actual_delivery_date: { [Op.between]: [`${from_date}`, `${to_date}`] } },
                { scheduled_date: { [Op.between]: [`${from_date}`, `${to_date}`] } }
            ];
        } else if (from_date) {
            scheduleWhere[Op.or] = [
                { actual_delivery_date: { [Op.gte]: `${from_date}` } },
                { scheduled_date: { [Op.gte]: `${from_date}` } }
            ];
        } else if (to_date) {
            scheduleWhere[Op.or] = [
                { actual_delivery_date: { [Op.lte]: `${to_date}` } },
                { scheduled_date: { [Op.lte]: `${to_date}` } }
            ];
        } else {
            const now = new Date();
            now.setMinutes(now.getMinutes() + 330);
            const todayFormatted = now.toISOString().split('T')[0];
            scheduleWhere[Op.or] = [
                { actual_delivery_date: todayFormatted },
                { scheduled_date: todayFormatted }
            ];
        }

        if (delivery_boy_id) {
            scheduleWhere.delivery_boy_id = delivery_boy_id;
        }

        const subWhere = user_id ? { user_id } : undefined;
        const hasScheduleWhere = Reflect.ownKeys(scheduleWhere).length > 0;

        const returns = await DeliveryItem.findAll({
            where: itemWhere,
            include: [
                { model: Product },
                {
                    model: DeliverySchedule,
                    where: hasScheduleWhere ? scheduleWhere : undefined,
                    required: true,
                    include: [
                        { model: Subscription, required: !!user_id, where: subWhere, include: [{ model: User, attributes: ['id', 'name', 'phone'] }, { model: Package, attributes: ['id', 'name'] }] },
                        { model: WaterSubscription, required: false, include: [{ model: User, attributes: ['id', 'name', 'phone'] }] }
                    ]
                }
            ],
            order: [['id', 'DESC']]
        });
        const returnsData = returns.map(r => r.toJSON());

        // Enrich with next_schedule_date
        const userIds = returnsData.map(r => r.DeliverySchedule?.Subscription?.user_id || r.DeliverySchedule?.WaterSubscription?.user_id).filter(Boolean);
        const dates = returnsData.map(r => r.DeliverySchedule?.scheduled_date).filter(Boolean);

        if (userIds.length > 0 && dates.length > 0) {
            const returnedLogs = await ReturnedProductLog.findAll({
                where: {
                    user_id: { [Op.in]: userIds },
                    returned_date: { [Op.in]: dates }
                }
            });

            if (returnedLogs.length > 0) {
                for (const item of returnsData) {
                    const userId = item.DeliverySchedule?.Subscription?.user_id || item.DeliverySchedule?.WaterSubscription?.user_id;
                    const date = item.DeliverySchedule?.scheduled_date;
                    if (userId && date) {
                        const log = returnedLogs.find(l => l.user_id === userId && l.returned_date === date && l.product_id === item.product_id);
                        if (log) {
                            item.next_schedule_date = log.next_schedule_date;
                        }
                    }
                }
            }
        }

        // Enrich with is_full_return
        const scheduleIds = [...new Set(returnsData.map(r => r.schedule_id))];
        if (scheduleIds.length > 0) {
            const allItems = await DeliveryItem.findAll({
                where: { schedule_id: { [Op.in]: scheduleIds } },
                attributes: ['schedule_id', 'return_status']
            });
            const scheduleItemCounts = {};
            allItems.forEach(item => {
                if (!scheduleItemCounts[item.schedule_id]) {
                    scheduleItemCounts[item.schedule_id] = { total: 0, returned: 0 };
                }
                scheduleItemCounts[item.schedule_id].total++;
                if (item.return_status !== 'none') {
                    scheduleItemCounts[item.schedule_id].returned++;
                }
            });
            for (const r of returnsData) {
                const counts = scheduleItemCounts[r.schedule_id];
                if (counts && counts.total > 0 && counts.total === counts.returned) {
                    r.is_full_return = true;
                } else {
                    r.is_full_return = false;
                }
            }
        }

        res.status(200).json({ success: true, returns: returnsData });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/demands (admin)
export const getProductDemands = async (req, res) => {
    try {
        const { date } = req.query;
        let dateStr = date;
        if (!dateStr) {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            dateStr = tomorrow.toISOString().split('T')[0];
        }

        const schedules = await DeliverySchedule.findAll({
            where: { scheduled_date: dateStr, status: { [Op.ne]: 'skipped' } },
            include: [
                {
                    model: Subscription,
                    required: false,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                        { model: SubscriptionItem, as: 'Items', include: [{ model: Product }] },
                        { model: Package, include: [{ model: PackageSeasonalConfig, as: 'SeasonalConfig' }] }
                    ]
                },
                {
                    model: WaterSubscription,
                    required: false,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] }
                    ],
                    attributes: ['id', 'status', 'water_type', 'container', 'capacity_liters', 'bottles_per_delivery']
                },
                { model: DeliveryItem, as: 'DeliveryItems', required: false, include: [{ model: Product }] },
                { model: ScheduleSeasonalSelection, as: 'SeasonalSelections', required: false, include: [{ model: Product }] },
                { model: Batch, required: false }
            ]
        });

        const retailOrders = await RetailOrder.findAll({
            where: { delivery_date: dateStr, delivery_status: { [Op.ne]: 'cancelled' } },
            include: [
                { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                { model: RetailOrderItem, as: 'Items', include: [{ model: Product }] },
                { model: Batch, required: false }
            ]
        });

        const waterProducts = await Product.findAll({ where: { category: 'water', status: 'fresh' } });
        const actualWaterProducts = waterProducts.length > 0 ? waterProducts : await Product.findAll({ where: { category: 'water' } });

        const demandMap = {};
        const waterDemandsMap = {};

        const addWaterDemand = (sub, batchName, user) => {
            if (!user || user.status !== 'active') return;
            const cap = parseFloat(sub.capacity_liters || 1);
            const bottles = parseInt(sub.bottles_per_delivery || 1);
            if (!waterDemandsMap[cap]) {
                waterDemandsMap[cap] = { capacity: cap, total: 0, glass: 0, plastic: 0, orders: [] };
            }
            waterDemandsMap[cap].total += bottles;
            if (sub.container === 'glass') waterDemandsMap[cap].glass += bottles;
            else if (sub.container === 'plastic') waterDemandsMap[cap].plastic += bottles;

            waterDemandsMap[cap].orders.push({
                userName: user ? user.name : 'Unknown',
                phone: user ? user.phone : 'Unknown',
                water_type: sub.water_type,
                container: sub.container,
                bottles: bottles,
                capacity: cap,
                batch: batchName || 'Unassigned'
            });
        };

        const addDemand = (p, qty, source, batchName, user) => {
            if (!demandMap[p.id]) {
                demandMap[p.id] = {
                    id: p.id,
                    name: p.name,
                    hindi_name: p.hindi_name || null,
                    category: p.category,
                    unit: p.unit,
                    waste_percentage: parseFloat(p.waste_percentage || 0),
                    closing_stock_usable_percentage: parseFloat(p.closing_stock_usable_percentage !== null && p.closing_stock_usable_percentage !== undefined ? p.closing_stock_usable_percentage : 100),
                    total_package_qty: 0,
                    total_retail_qty: 0,
                    total_return_qty: 0,
                    package_details: {},
                    retail_details: {},
                    return_details: {}
                };
            }
            if (source === 'package') {
                demandMap[p.id].total_package_qty += qty;
                const key = `${qty}_${batchName || 'Unassigned'}`;
                if (!demandMap[p.id].package_details[key]) {
                    demandMap[p.id].package_details[key] = { qty, batch: batchName || 'Unassigned', count: 0, orders: [] };
                }
                demandMap[p.id].package_details[key].count += 1;
                if (user) {
                    demandMap[p.id].package_details[key].orders.push({ userName: user.name, phone: user.phone });
                }
            } else if (source === 'return') {
                demandMap[p.id].total_return_qty += qty;
                const key = `${qty}_${batchName || 'Unassigned'}`;
                if (!demandMap[p.id].return_details[key]) {
                    demandMap[p.id].return_details[key] = { qty, batch: batchName || 'Unassigned', count: 0, orders: [] };
                }
                demandMap[p.id].return_details[key].count += 1;
                if (user) {
                    demandMap[p.id].return_details[key].orders.push({ userName: user.name, phone: user.phone });
                }
            } else {
                demandMap[p.id].total_retail_qty += qty;
                const key = `${qty}_${batchName || 'Unassigned'}`;
                if (!demandMap[p.id].retail_details[key]) {
                    demandMap[p.id].retail_details[key] = { qty, batch: batchName || 'Unassigned', count: 0, orders: [] };
                }
                demandMap[p.id].retail_details[key].count += 1;
                if (user) {
                    demandMap[p.id].retail_details[key].orders.push({ userName: user.name, phone: user.phone });
                }
            }
        };

        for (const schedule of schedules) {
            if (isCancelledSchedule(schedule)) {
                continue;
            }
            const batchName = schedule.Batch ? schedule.Batch.name : null;
            let user = null;
            if (schedule.Subscription && schedule.Subscription.User) {
                user = schedule.Subscription.User;
            } else if (schedule.WaterSubscription && schedule.WaterSubscription.User) {
                user = schedule.WaterSubscription.User;
            }

            // CRITICAL: Skip deactivated/inactive users - their package orders should not generate demand!
            if (!user || user.status !== 'active') {
                continue;
            }

            const dbItems = schedule.DeliveryItems || [];
            if (dbItems.length > 0) {
                const dbProductIds = new Set();
                for (const item of dbItems) {
                    if (!item.Product) continue;
                    dbProductIds.add(item.product_id);

                    if (schedule.is_returned_serving) {
                        if (item.will_purchase) {
                            addDemand(item.Product, parseFloat(item.qty_gm || 0), 'return', batchName, user);
                        }
                        // If not will_purchase, we don't add to demand (since we'll supply it from existing stock)
                    } else {
                        addDemand(item.Product, parseFloat(item.qty_gm || 0), 'package', batchName, user);
                    }
                }

                // If schedule ALSO has SeasonalSelections that aren't yet in dbItems, add them too!
                const selections = schedule.SeasonalSelections || [];
                for (const sel of selections) {
                    if (!sel.Product) continue;
                    if (!dbProductIds.has(sel.product_id)) {
                        addDemand(sel.Product, parseFloat(sel.qty_gm || 0), 'package', batchName, user);
                    }
                }
            } else {
                if (schedule.Subscription) {
                    const sub = schedule.Subscription;
                    const items = sub.Items || [];
                    const fixedItems = items.filter(item => item.is_fixed && item.is_active);
                    const selections = schedule.SeasonalSelections || [];

                    if (selections.length > 0) {
                        for (const sel of selections) {
                            if (!sel.Product) continue;
                            addDemand(sel.Product, parseFloat(sel.qty_gm || 0), 'package', batchName, user);
                        }
                        const isManualSelection = selections.some(sel => sel.is_auto === false);
                        if (!isManualSelection) {
                            const selectionProductIds = selections.map(sel => sel.product_id);
                            const missingFixed = fixedItems.filter(f => !selectionProductIds.includes(f.product_id));
                            for (const item of missingFixed) {
                                if (!item.Product) continue;
                                addDemand(item.Product, parseFloat(item.qty_gm || 0), 'package', batchName, user);
                            }
                        }
                    } else {
                        for (const item of fixedItems) {
                            if (!item.Product) continue;
                            addDemand(item.Product, parseFloat(item.qty_gm || 0), 'package', batchName, user);
                        }
                        const defaultSeasonal = items.filter(item => item.is_seasonal && item.is_active);
                        for (const item of defaultSeasonal) {
                            if (!item.Product) continue;
                            addDemand(item.Product, parseFloat(item.qty_gm || 0), 'package', batchName, user);
                        }
                    }
                } else if (schedule.WaterSubscription) {
                    const sub = schedule.WaterSubscription;
                    addWaterDemand(sub, batchName, user);
                }
            }
        }

        for (const order of retailOrders) {
            const batchName = order.Batch ? order.Batch.name : null;
            const user = order.User;
            // CRITICAL: Skip deactivated/inactive users
            if (!user || user.status !== 'active') {
                continue;
            }
            const items = order.Items || [];
            for (const item of items) {
                if (!item.Product) continue;
                addDemand(item.Product, parseFloat(item.quantity || 0), 'retail', batchName, user);
            }
        }

        // Fetch yesterday's closing stock for each product to calculate net purchase & waste
        const prevDateObj = new Date(dateStr);
        prevDateObj.setDate(prevDateObj.getDate() - 1);
        const prevDateStr = prevDateObj.toISOString().split('T')[0];

        // Fetch latest DailyStockLog on or before yesterday
        const stockLogs = await DailyStockLog.findAll({
            where: { date: { [Op.lte]: prevDateStr } },
            order: [['date', 'DESC']]
        });
        const closingStockMap = {};
        for (const log of stockLogs) {
            if (closingStockMap[log.product_id] === undefined) {
                closingStockMap[log.product_id] = parseFloat(log.closing_stock || 0);
            }
        }

        const demandsList = Object.values(demandMap).map(d => {
            const rawDemand = d.total_package_qty + d.total_retail_qty + (d.total_return_qty || 0);
            const isGmOrMl = (d.unit || '').toLowerCase().trim() === 'gm' || (d.unit || '').toLowerCase().trim() === 'ml';

            // DailyStockLog closing_stock is stored in kg if gm/ml, or pcs
            const closingStockKg = closingStockMap[d.id] !== undefined ? closingStockMap[d.id] : 0;
            const closingStockBase = isGmOrMl ? closingStockKg * 1000 : closingStockKg;

            const usablePercent = d.closing_stock_usable_percentage !== undefined ? d.closing_stock_usable_percentage : 100;
            const wastePercent = d.waste_percentage || 0;

            const usableClosingStockBase = closingStockBase * (usablePercent / 100);
            const oldStockWasteBase = Math.max(0, closingStockBase - usableClosingStockBase);

            const demandWasteBase = rawDemand * (wastePercent / 100);
            const demandWithWasteBase = rawDemand + demandWasteBase;

            // Target purchase needed: (Demand + Waste) - Usable Closing Stock
            const targetPurchaseBase = Math.max(0, demandWithWasteBase - usableClosingStockBase);
            const totalEstimatedWasteBase = oldStockWasteBase + demandWasteBase;

            return {
                ...d,
                package_details: Object.values(d.package_details),
                retail_details: Object.values(d.retail_details),
                actual_demand: rawDemand,
                yesterday_closing_stock: closingStockBase,
                closing_stock_kg: closingStockKg,
                usable_closing_stock: usableClosingStockBase,
                demand_waste_qty: demandWasteBase,
                old_stock_waste_qty: oldStockWasteBase,
                total_estimated_waste_qty: totalEstimatedWasteBase,
                target_purchase_qty: targetPurchaseBase
            };
        });

        res.status(200).json({
            success: true,
            date: dateStr,
            demands: demandsList,
            waterDemands: Object.values(waterDemandsMap)
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/seasonal-selections
export const getAdminSeasonalSelections = async (req, res) => {
    try {
        const { date } = req.query;
        let dateStr = date;
        if (!dateStr) {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            dateStr = tomorrow.toISOString().split('T')[0];
        }

        // Find all delivery schedules for this date that belong to a subscription
        const schedules = await DeliverySchedule.findAll({
            where: { scheduled_date: dateStr },
            include: [
                {
                    model: Subscription,
                    required: true,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone'] },
                        { model: Package, include: [{ model: PackageSeasonalConfig, as: 'SeasonalConfig' }] },
                        {
                            model: SubscriptionItem,
                            as: 'Items',
                            include: [{ model: Product, attributes: ['id', 'name', 'unit', 'category', 'selling_price_per_gm', 'purchase_price_per_gm'] }]
                        }
                    ]
                },
                {
                    model: ScheduleSeasonalSelection,
                    as: 'SeasonalSelections',
                    include: [{ model: Product, attributes: ['id', 'name', 'unit', 'category', 'selling_price_per_gm', 'purchase_price_per_gm'] }]
                }
            ]
        });

        // Filter only active/non-cancelled packages that have a SeasonalConfig
        const seasonalSchedules = schedules.filter(s => !isCancelledSchedule(s) && s.Subscription && s.Subscription.Package && s.Subscription.Package.SeasonalConfig);

        const response = [];

        for (const s of seasonalSchedules) {
            const sub = s.Subscription;
            const user = sub.User;

            // Check if there are selections for this schedule
            const selections = s.SeasonalSelections || [];
            let seasonalItems = [];
            let isAuto = false;
            let status = 'pending';

            if (selections.length > 0) {
                status = 'selected';
                isAuto = selections[0].is_auto; // assuming all entries for the same schedule have the same is_auto value
                seasonalItems = selections.map(sel => {
                    const price = parseFloat(sel.Product?.purchase_price_per_gm || 0);
                    const qty = parseFloat(sel.qty_gm || 0);
                    return {
                        product_id: sel.product_id,
                        name: sel.Product?.name,
                        qty_gm: qty,
                        unit: sel.Product?.unit,
                        price: price,
                        amount: qty * price
                    };
                });
            } else {
                // Check if cutoff has passed
                const cutoffTime = new Date(`${dateStr}T00:00:00`);
                cutoffTime.setDate(cutoffTime.getDate() - 1);
                cutoffTime.setHours(20, 0, 0, 0); // 8:00 PM the day before
                const now = new Date();

                if (now >= cutoffTime || s.is_locked) {
                    status = 'fallback'; // deadline passed, default preferences will be used
                    // Get defaults from subscription
                    const defaultSeasonal = sub.Items.filter(i => i.is_seasonal);
                    seasonalItems = defaultSeasonal.map(i => {
                        const price = parseFloat(i.Product?.purchase_price_per_gm || 0);
                        const qty = parseFloat(i.qty_gm || 0);
                        return {
                            product_id: i.product_id,
                            name: i.Product?.name,
                            qty_gm: qty,
                            unit: i.Product?.unit,
                            price: price,
                            amount: qty * price
                        };
                    });
                } else {
                    status = 'pending';
                }
            }

            const fixedItems = sub.Items.filter(i => i.is_fixed).map(i => {
                const price = parseFloat(i.Product?.purchase_price_per_gm || 0);
                const qty = parseFloat(i.qty_gm || 0);
                return {
                    product_id: i.product_id,
                    name: i.Product?.name,
                    qty_gm: qty,
                    unit: i.Product?.unit,
                    price: price,
                    amount: qty * price
                };
            });

            response.push({
                user: {
                    id: user.id,
                    name: user.name,
                    phone: user.phone
                },
                subscription_id: sub.id,
                package_name: sub.Package.name,
                schedule_id: s.id,
                scheduled_date: s.scheduled_date,
                status,
                is_auto: isAuto,
                fixed_items: fixedItems,
                seasonal_items: seasonalItems
            });
        }

        res.status(200).json({ success: true, date: dateStr, selections: response });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// GET /api/admin/orders
export const getAllOrdersForDate = async (req, res) => {
    try {
        const { date } = req.query;
        let dateStr = date;
        if (!dateStr) {
            const today = new Date();
            dateStr = today.toISOString().split('T')[0];
        }

        const isDispatchMode = req.query.dispatch === 'true' || req.query.dispatch === true;
        const statusParam = req.query.status;

        let statusFilter = ['pending', 'ready_for_delivery'];
        if (!isDispatchMode) {
            // In "All Orders" view, show all scheduled orders for the day (pending, ready, delivered)
            statusFilter = ['pending', 'ready_for_delivery', 'delivered'];
        }
        if (statusParam && statusParam !== 'all') {
            statusFilter = Array.isArray(statusParam) ? statusParam : [statusParam];
        }

        const schedules = await DeliverySchedule.findAll({
            where: { scheduled_date: dateStr, status: statusFilter },
            include: [
                { model: Batch },
                { model: User, as: 'DeliveryBoy', attributes: ['id', 'name', 'phone'] },
                {
                    model: Subscription,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                        { model: Address },
                        { model: SubscriptionItem, as: 'Items', include: [{ model: Product }] },
                        { model: Package, include: [{ model: PackageSeasonalConfig, as: 'SeasonalConfig' }] }
                    ]
                },
                {
                    model: WaterSubscription,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                        { model: Address }
                    ]
                },
                { model: DeliveryItem, as: 'DeliveryItems', required: false, include: [{ model: Product }] },
                { model: ScheduleSeasonalSelection, as: 'SeasonalSelections', required: false, include: [{ model: Product }] }
            ]
        });

        const retailOrders = await RetailOrder.findAll({
            where: { delivery_date: dateStr, delivery_status: statusFilter },
            include: [
                { model: Batch },
                { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                { model: User, as: 'DeliveryBoy', attributes: ['id', 'name', 'phone'] },
                { model: Address },
                { model: RetailOrderItem, as: 'Items', include: [{ model: Product }] }
            ]
        });

        const waterProducts = await Product.findAll({ where: { category: 'water', status: 'fresh' } });
        const actualWaterProducts = waterProducts.length > 0 ? waterProducts : await Product.findAll({ where: { category: 'water' } });

        const missedLogs = await MissedProductLog.findAll({
            where: { next_schedule_date: dateStr }
        });
        const returnedLogs = await ReturnedProductLog.findAll({
            where: { next_schedule_date: dateStr }
        });

        const carryLogMap = {};
        missedLogs.forEach(l => {
            const key = `${l.user_id}_${l.product_id}`;
            if (!carryLogMap[key]) carryLogMap[key] = { missed: 0, returned: 0 };
            carryLogMap[key].missed += parseFloat(l.missed_qty);
        });
        returnedLogs.forEach(l => {
            const key = `${l.user_id}_${l.product_id}`;
            if (!carryLogMap[key]) carryLogMap[key] = { missed: 0, returned: 0 };
            carryLogMap[key].returned += parseFloat(l.returned_qty);
        });

        // Fetch all default addresses in one go to avoid N+1
        const allUsersIds = new Set();
        schedules.forEach(s => {
            if (isCancelledSchedule(s)) return;
            const u = s.Subscription?.User || s.WaterSubscription?.User;
            if (u && u.status === 'active') allUsersIds.add(u.id);
        });
        retailOrders.forEach(r => {
            if (r.User && r.User.status === 'active') allUsersIds.add(r.User.id);
        });
        const defaultAddresses = await Address.findAll({
            where: { user_id: Array.from(allUsersIds), is_default: true }
        });
        const defaultAddressMap = {};
        defaultAddresses.forEach(a => {
            defaultAddressMap[a.user_id] = a;
        });

        const formatAddress = (addr) => {
            if (!addr) return "No Address Provided";
            return `${addr.address_line}${addr.landmark ? ', ' + addr.landmark : ''}, ${addr.city} - ${addr.pincode}`;
        };

        // Fetch all batch IDs from schedules and retail orders to check task stages
        const allBatchIds = new Set();
        schedules.forEach(s => { if (s.batch_id) allBatchIds.add(s.batch_id); });
        retailOrders.forEach(r => { if (r.batch_id) allBatchIds.add(r.batch_id); });

        const batchTasksMap = {};
        const allBatchTasksByBatch = {};
        if (allBatchIds.size > 0) {
            const batchTasks = await BatchProductTask.findAll({
                where: {
                    batch_id: Array.from(allBatchIds),
                    created_at: {
                        [Op.between]: [`${dateStr} 00:00:00`, `${dateStr} 23:59:59`]
                    }
                },
                attributes: ['id', 'batch_id', 'product_id', 'stage', 'status']
            });
            for (const t of batchTasks) {
                const key = `${t.batch_id}_${t.product_id}`;
                if (!batchTasksMap[key]) batchTasksMap[key] = [];
                batchTasksMap[key].push(t);
                if (!allBatchTasksByBatch[t.batch_id]) allBatchTasksByBatch[t.batch_id] = [];
                allBatchTasksByBatch[t.batch_id].push(t);
            }
        }

        const isProductionCompleted = (batchId, product) => {
            if (!product) return false;
            // Water products are bottled goods, no kitchen processing stages needed
            if ((product.category || '').toLowerCase() === 'water') {
                return true;
            }
            if (!batchId) {
                return false;
            }
            const tasks = batchTasksMap[`${batchId}_${product.id}`] || [];
            if (tasks.length === 0) {
                return false;
            }
            // 5 stages: WEIGHING, SOAKING, CUTTING, DRYING, BUCKET_ARRANGE
            // 1. BUCKET_ARRANGE (busket arrange) must exist and be DONE
            const bucketTask = tasks.find(t => t.stage === 'BUCKET_ARRANGE');
            if (!bucketTask || bucketTask.status !== 'DONE') {
                return false;
            }
            // 2. WEIGHING must exist and be DONE
            const weighingTask = tasks.find(t => t.stage === 'WEIGHING');
            if (!weighingTask || weighingTask.status !== 'DONE') {
                return false;
            }
            // 3. CUTTING must exist and be DONE
            const cuttingTask = tasks.find(t => t.stage === 'CUTTING');
            if (!cuttingTask || cuttingTask.status !== 'DONE') {
                return false;
            }
            // 4. If SOAKING exists, it must be DONE
            const soakingTask = tasks.find(t => t.stage === 'SOAKING');
            if (soakingTask && soakingTask.status !== 'DONE') {
                return false;
            }
            // 5. If DRYING exists, it must be DONE
            const dryingTask = tasks.find(t => t.stage === 'DRYING');
            if (dryingTask && dryingTask.status !== 'DONE') {
                return false;
            }
            // All existing tasks for this batch and product must be DONE
            return tasks.every(t => t.status === 'DONE');
        };

        const ordersList = [];

        // Process Schedules (Each schedule is a separate order entry)
        for (const s of schedules) {
            if (isCancelledSchedule(s)) continue;
            let user = null;
            let address = null;

            if (s.Subscription) {
                user = s.Subscription.User;
                address = s.Subscription.Address || defaultAddressMap[user?.id];
            } else if (s.WaterSubscription) {
                user = s.WaterSubscription.User;
                address = s.WaterSubscription.Address || defaultAddressMap[user?.id];
            }
            // CRITICAL: Skip deactivated/inactive users - do not show their orders in admin order views!
            if (!user || user.status !== 'active') continue;

            const slot = s.delivery_time_slot || s.Subscription?.delivery_time_slot || null;
            const addrStr = formatAddress(address);
            const itemsMap = {};

            const addSchedItem = (product, qty, source, packedQty = null) => {
                if (!product) return;
                const prodCompleted = isProductionCompleted(s.batch_id, product);

                if (!itemsMap[product.id]) {
                    itemsMap[product.id] = {
                        id: product.id,
                        name: product.name,
                        hindi_name: product.hindi_name,
                        category: product.category,
                        unit: product.unit,
                        packageQty: 0,
                        retailQty: 0,
                        totalQty: 0,
                        packedQty: 0,
                        isPackedSet: false,
                        missedQty: 0,
                        returnedQty: 0,
                        is_production_completed: prodCompleted
                    };
                    if (source === 'package' && user && carryLogMap[`${user.id}_${product.id}`]) {
                        itemsMap[product.id].missedQty = carryLogMap[`${user.id}_${product.id}`].missed;
                        itemsMap[product.id].returnedQty = carryLogMap[`${user.id}_${product.id}`].returned;
                    }
                }
                if (source === 'package') itemsMap[product.id].packageQty += qty;
                else itemsMap[product.id].retailQty += qty;
                itemsMap[product.id].totalQty += qty;

                if (packedQty !== null && packedQty !== undefined) {
                    itemsMap[product.id].packedQty += packedQty;
                    itemsMap[product.id].isPackedSet = true;
                }
            };

            const dbItems = s.DeliveryItems || [];
            if (dbItems.length > 0) {
                const uniqueMap = {};
                for (const item of dbItems) {
                    if (!uniqueMap[item.product_id]) {
                        uniqueMap[item.product_id] = true;
                        if (item.Product) addSchedItem(item.Product, parseFloat(item.qty_gm || 0), 'package', item.packed_qty !== null ? parseFloat(item.packed_qty) : null);
                    } else {
                        await item.destroy().catch(e => console.error(e));
                    }
                }

                // If schedule ALSO has SeasonalSelections that aren't yet in dbItems, include them!
                const selections = s.SeasonalSelections || [];
                for (const sel of selections) {
                    if (sel.Product && !uniqueMap[sel.product_id]) {
                        uniqueMap[sel.product_id] = true;
                        addSchedItem(sel.Product, parseFloat(sel.qty_gm || 0), 'package', null);
                    }
                }
            } else {
                const newDeliveryItems = [];
                if (s.Subscription) {
                    const sub = s.Subscription;
                    const items = sub.Items || [];
                    const fixedItems = items.filter(item => item.is_fixed && item.is_active);
                    const selections = s.SeasonalSelections || [];

                    if (selections.length > 0) {
                        for (const sel of selections) {
                            if (sel.Product) {
                                addSchedItem(sel.Product, parseFloat(sel.qty_gm || 0), 'package', null);
                                newDeliveryItems.push({ schedule_id: s.id, product_id: sel.product_id, qty_gm: sel.qty_gm });
                            }
                        }
                        const isManualSelection = selections.some(sel => sel.is_auto === false);
                        if (!isManualSelection) {
                            const selectionProductIds = selections.map(sel => sel.product_id);
                            const missingFixed = fixedItems.filter(f => !selectionProductIds.includes(f.product_id));
                            for (const item of missingFixed) {
                                if (item.Product) {
                                    addSchedItem(item.Product, parseFloat(item.qty_gm || 0), 'package', null);
                                    newDeliveryItems.push({ schedule_id: s.id, product_id: item.product_id, qty_gm: item.qty_gm });
                                }
                            }
                        }
                    } else {
                        for (const item of fixedItems) {
                            if (item.Product) {
                                addSchedItem(item.Product, parseFloat(item.qty_gm || 0), 'package', null);
                                newDeliveryItems.push({ schedule_id: s.id, product_id: item.product_id, qty_gm: item.qty_gm });
                            }
                        }
                        const defaultSeasonal = items.filter(item => item.is_seasonal && item.is_active);
                        for (const item of defaultSeasonal) {
                            if (item.Product) {
                                addSchedItem(item.Product, parseFloat(item.qty_gm || 0), 'package', null);
                                newDeliveryItems.push({ schedule_id: s.id, product_id: item.product_id, qty_gm: item.qty_gm });
                            }
                        }
                    }
                } else if (s.WaterSubscription) {
                    const sub = s.WaterSubscription;
                    const matchedProduct = actualWaterProducts.find(p => {
                        const nameLower = p.name.toLowerCase();
                        return nameLower.includes(sub.water_type.toLowerCase()) && nameLower.includes(sub.container.toLowerCase());
                    });
                    if (matchedProduct) {
                        const qty = matchedProduct.unit === 'ml' ? 2000 : 1;
                        addSchedItem(matchedProduct, qty, 'package', null);
                        newDeliveryItems.push({ schedule_id: s.id, product_id: matchedProduct.id, qty_gm: qty });
                    }
                }

                if (newDeliveryItems.length > 0) {
                    await DeliveryItem.bulkCreate(newDeliveryItems).catch(err => console.error('Auto-create DeliveryItems error:', err));
                }
            }

            let totalItems = Object.values(itemsMap)
                .map(i => ({
                    ...i,
                    packedQty: i.isPackedSet ? i.packedQty : i.totalQty
                }))
                .filter(i => i.totalQty > 0 || i.packageQty > 0 || i.retailQty > 0 || i.packedQty > 0);

            if (isDispatchMode) {
                const isWaterOnly = totalItems.every(i => (i.category || '').toLowerCase() === 'water');
                const hasAnyCompletedItem = totalItems.some(i => i.is_production_completed);
                const isAlreadyReady = s.status === 'ready_for_delivery' || s.status === 'delivered';

                // Order should be visible in Dispatch if:
                // 1. It is already marked ready_for_delivery / delivered, OR
                // 2. It has at least one item whose kitchen production is completed, OR
                // 3. It is a water-only order
                if (!isAlreadyReady && !isWaterOnly && !hasAnyCompletedItem) {
                    continue;
                }
                // We keep ALL items in totalItems (do not filter out incomplete items),
                // so admin can see all demanded items, see which ones are ready, and check/pack accordingly!
            }

            const schedTypeInfo = getDeliveryTypeInfo(s, {
                matchingMissedLogs: user ? missedLogs.filter(l => l.user_id === user.id && l.next_schedule_date === s.scheduled_date) : [],
                matchingReturnedLogs: user ? returnedLogs.filter(l => l.user_id === user.id && l.next_schedule_date === s.scheduled_date) : [],
                onlyMissedItemsInSchedule: totalItems.length > 0 && totalItems.every(i => i.missedQty > 0 && i.packageQty <= i.missedQty)
            });

            const boyInfo = s.DeliveryBoy ? { id: s.DeliveryBoy.id, name: s.DeliveryBoy.name, phone: s.DeliveryBoy.phone } : null;
            const boyName = s.DeliveryBoy ? s.DeliveryBoy.name : null;

            const addresses = [{
                address: addrStr,
                batch_id: s.batch_id,
                delivery_time_slot: slot,
                delivery_boy_id: s.delivery_boy_id,
                delivery_boy: boyInfo,
                delivery_boy_name: boyName,
                status: s.status,
                delivery_type: schedTypeInfo.delivery_type,
                delivery_type_label: schedTypeInfo.delivery_type_label,
                is_missing_delivery: schedTypeInfo.is_missing_delivery,
                is_returned_serving: schedTypeInfo.is_returned_serving,
                has_missing_items: schedTypeInfo.has_missing_items,
                has_returned_items: schedTypeInfo.has_returned_items,
                scheduleIds: [s.id],
                retailOrderIds: [],
                items: totalItems
            }];

            const pkgLabel = s.Subscription?.Package?.name || 'Subscription';
            const schedDescription = s.Subscription
                ? (schedTypeInfo.delivery_type === 'regular'
                    ? (s.Subscription.Package?.name ? `Package: ${s.Subscription.Package.name}` : 'Subscription')
                    : `${schedTypeInfo.delivery_type_label} (${pkgLabel})`)
                : (s.WaterSubscription ? `Water: ${s.WaterSubscription.water_type} (${s.WaterSubscription.container})` : 'Water Order');

            ordersList.push({
                uniqueId: `sched_${s.id}`,
                order_id: s.id,
                order_type: s.Subscription ? 'subscription' : 'water',
                order_number: s.Subscription ? `SUB-${s.id}` : `WATER-${s.id}`,
                description: schedDescription,
                package_name: s.Subscription?.Package?.name || null,
                user: user,
                hasPackage: !!s.Subscription,
                delivery_type: schedTypeInfo.delivery_type,
                delivery_type_label: schedTypeInfo.delivery_type_label,
                is_missing_delivery: schedTypeInfo.is_missing_delivery,
                is_returned_serving: schedTypeInfo.is_returned_serving,
                has_missing_items: schedTypeInfo.has_missing_items,
                has_returned_items: schedTypeInfo.has_returned_items,
                status: s.status,
                batch_id: s.batch_id,
                delivery_time_slot: slot,
                delivery_boy_id: s.delivery_boy_id,
                delivery_boy: boyInfo,
                delivery_boy_name: boyName,
                allScheduleIds: [s.id],
                allRetailOrderIds: [],
                totalItems: totalItems,
                addresses: addresses
            });
        }

        // Process Retail Orders (Each retail order is a separate order entry)
        for (const r of retailOrders) {
            const user = r.User;
            // CRITICAL: Skip deactivated/inactive users
            if (!user || user.status !== 'active') continue;
            const address = r.Address || defaultAddressMap[user?.id];
            const addrStr = formatAddress(address);

            const itemsMap = {};
            const items = r.Items || [];
            for (const item of items) {
                if (!item.Product) continue;
                const qty = parseFloat(item.quantity || 0);
                const pQty = item.packed_qty !== null && item.packed_qty !== undefined ? parseFloat(item.packed_qty) : null;
                const prodCompleted = isProductionCompleted(r.batch_id, item.Product);

                itemsMap[item.Product.id] = {
                    id: item.Product.id,
                    name: item.Product.name,
                    hindi_name: item.Product.hindi_name,
                    unit: item.Product.unit,
                    packageQty: 0,
                    retailQty: qty,
                    totalQty: qty,
                    packedQty: pQty !== null ? pQty : qty,
                    isPackedSet: pQty !== null,
                    missedQty: 0,
                    returnedQty: 0,
                    is_production_completed: prodCompleted
                };
            }

            let totalItems = Object.values(itemsMap).filter(
                i => i.totalQty > 0 || i.retailQty > 0 || i.packedQty > 0
            );
            if (isDispatchMode) {
                const isWaterOnly = totalItems.every(i => (i.category || '').toLowerCase() === 'water');
                const hasAnyCompletedItem = totalItems.some(i => i.is_production_completed);
                const isAlreadyReady = r.delivery_status === 'ready_for_delivery' || r.delivery_status === 'delivered';

                if (!isAlreadyReady && !isWaterOnly && !hasAnyCompletedItem) {
                    continue;
                }
            }
            const boyInfo = r.DeliveryBoy ? { id: r.DeliveryBoy.id, name: r.DeliveryBoy.name, phone: r.DeliveryBoy.phone } : null;
            const boyName = r.DeliveryBoy ? r.DeliveryBoy.name : null;

            const addresses = [{
                address: addrStr,
                batch_id: r.batch_id,
                delivery_time_slot: r.delivery_time_slot || null,
                delivery_boy_id: r.delivery_boy_id,
                delivery_boy: boyInfo,
                delivery_boy_name: boyName,
                status: r.delivery_status,
                scheduleIds: [],
                retailOrderIds: [r.id],
                items: totalItems
            }];

            ordersList.push({
                uniqueId: `retail_${r.id}`,
                order_id: r.id,
                order_type: 'retail',
                order_number: r.order_number || `RO-${r.id}`,
                description: `Retail Order - ₹${r.total_price || r.total_amount || 0}`,
                user: user,
                hasPackage: false,
                is_returned_serving: false,
                status: r.delivery_status,
                batch_id: r.batch_id,
                delivery_time_slot: r.delivery_time_slot || null,
                delivery_boy_id: r.delivery_boy_id,
                delivery_boy: boyInfo,
                delivery_boy_name: boyName,
                allScheduleIds: [],
                allRetailOrderIds: [r.id],
                totalItems: totalItems,
                addresses: addresses
            });
        }

        const usersList = ordersList;

        res.status(200).json({ success: true, users: usersList, date: dateStr });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/orders/assign-batch
export const assignBatch = async (req, res) => {
    try {
        const { scheduleIds, retailOrderIds, batch_id } = req.body;

        if (Array.isArray(scheduleIds) && scheduleIds.length > 0) {
            await DeliverySchedule.update({ batch_id: batch_id || null }, { where: { id: scheduleIds } });
        }

        if (Array.isArray(retailOrderIds) && retailOrderIds.length > 0) {
            await RetailOrder.update({ batch_id: batch_id || null }, { where: { id: retailOrderIds } });
        }

        res.status(200).json({ success: true, message: "Batch assigned successfully" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/present-delivery-boys
export const getPresentDeliveryBoys = async (req, res) => {
    try {
        const date = req.query.date || new Date().toISOString().split('T')[0];

        // Find attendance records for the given date
        const attendedLogs = await AttendanceLog.findAll({
            where: { date },
            include: [
                {
                    model: User,
                    as: 'DeliveryBoy',
                    attributes: ['id', 'name', 'phone', 'role', 'status', 'delivery_zones']
                }
            ],
            order: [['login_time', 'ASC']]
        });

        // Filter active delivery boys and de-duplicate
        const boyMap = new Map();
        for (const log of attendedLogs) {
            if (log.DeliveryBoy && log.DeliveryBoy.status === 'active' && log.DeliveryBoy.role === 'delivery') {
                if (!boyMap.has(log.DeliveryBoy.id)) {
                    boyMap.set(log.DeliveryBoy.id, {
                        ...log.DeliveryBoy.toJSON(),
                        login_time: log.login_time,
                        attendance_date: log.date
                    });
                }
            }
        }

        const deliveryBoys = Array.from(boyMap.values());
        res.status(200).json({ success: true, date, deliveryBoys });
    } catch (error) {
        console.error("getPresentDeliveryBoys error:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/orders/assign-delivery-boy
export const assignDeliveryBoy = async (req, res) => {
    try {
        const { scheduleIds, retailOrderIds, delivery_boy_id } = req.body;

        if (Array.isArray(scheduleIds) && scheduleIds.length > 0) {
            await DeliverySchedule.update({ delivery_boy_id: delivery_boy_id || null }, { where: { id: scheduleIds } });
        }

        if (Array.isArray(retailOrderIds) && retailOrderIds.length > 0) {
            await RetailOrder.update({ delivery_boy_id: delivery_boy_id || null }, { where: { id: retailOrderIds } });
        }

        res.status(200).json({ success: true, message: "Delivery boy assigned successfully" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/orders/pack
export const packOrders = async (req, res) => {
    try {
        const { scheduleIds, retailOrderIds, items } = req.body;
        // items: [{ id: productId, packedQty: value, isChecked: boolean }]

        const remainingPacked = {};
        if (items) {
            items.forEach(i => {
                remainingPacked[i.id] = i.isChecked ? parseFloat(i.packedQty ?? 0) : 0;
            });
        }

        const allItemsByProduct = {};

        if (Array.isArray(scheduleIds) && scheduleIds.length > 0) {
            const schedules = await DeliverySchedule.findAll({
                where: { id: scheduleIds },
                include: [{ model: DeliveryItem, as: 'DeliveryItems' }]
            });
            for (const schedule of schedules) {
                for (const dItem of schedule.DeliveryItems) {
                    if (!allItemsByProduct[dItem.product_id]) allItemsByProduct[dItem.product_id] = [];
                    allItemsByProduct[dItem.product_id].push({ type: 'package', item: dItem, parent: schedule });
                }
            }
        }

        if (Array.isArray(retailOrderIds) && retailOrderIds.length > 0) {
            const retailOrders = await RetailOrder.findAll({
                where: { id: retailOrderIds },
                include: [{ model: RetailOrderItem, as: 'Items' }]
            });
            for (const rOrder of retailOrders) {
                for (const rItem of rOrder.Items) {
                    if (!allItemsByProduct[rItem.product_id]) allItemsByProduct[rItem.product_id] = [];
                    allItemsByProduct[rItem.product_id].push({ type: 'retail', item: rItem, parent: rOrder });
                }
            }
        }

        for (const productIdStr of Object.keys(allItemsByProduct)) {
            const productId = parseInt(productIdStr);
            const productItems = allItemsByProduct[productId];
            const payloadItem = items?.find(i => i.id === productId);

            if (payloadItem) {
                if (payloadItem.isChecked) {
                    for (let i = 0; i < productItems.length; i++) {
                        const { type, item, parent } = productItems[i];
                        const demanded = parseFloat(type === 'retail' ? (item.quantity || 0) : (item.qty_gm || 0));
                        const rem = remainingPacked[productId] || 0;
                        const isLast = (i === productItems.length - 1);

                        let alloc = 0;
                        if (isLast) {
                            alloc = rem; // Give all remaining to the last one
                        } else {
                            alloc = Math.min(demanded, rem);
                        }

                        await item.update({ packed_qty: alloc });
                        remainingPacked[productId] = Math.max(0, rem - alloc);

                        // Revert any previously created MissedProductLog and next-day carry-over
                        if (type === 'package') {
                            const schedule = parent;
                            const existingMissedList = await MissedProductLog.findAll({
                                where: { source_type: 'subscription', source_id: schedule.id, product_id: item.product_id }
                            });

                            for (const existingMissed of existingMissedList) {
                                const scheduleDateObj = new Date(schedule.scheduled_date);
                                scheduleDateObj.setDate(scheduleDateObj.getDate() + 1);
                                if (scheduleDateObj.getDay() === 0) {
                                    scheduleDateObj.setDate(scheduleDateObj.getDate() + 1);
                                }
                                const tomorrowStr = scheduleDateObj.toISOString().split('T')[0];

                                const nextSchedule = await DeliverySchedule.findOne({
                                    where: { subscription_id: schedule.subscription_id, scheduled_date: tomorrowStr }
                                });

                                if (nextSchedule) {
                                    const existingNextItem = await DeliveryItem.findOne({
                                        where: { schedule_id: nextSchedule.id, product_id: item.product_id }
                                    });
                                    if (existingNextItem) {
                                        const revertedQty = parseFloat(existingNextItem.qty_gm) - parseFloat(existingMissed.missed_qty);
                                        if (revertedQty <= 0) {
                                            await existingNextItem.destroy();
                                        } else {
                                            await existingNextItem.update({ qty_gm: revertedQty });
                                        }
                                    }
                                }
                                await existingMissed.destroy();
                            }
                        }

                        // If we packed more than demanded, log the extra as loss
                        if (alloc > demanded) {
                            const extra = alloc - demanded;

                            // Find recent purchase price
                            const lastPurchase = await PurchaseLog.findOne({
                                where: {
                                    product_id: productId,
                                    purchase_date: { [Op.lte]: new Date() }
                                },
                                order: [['purchase_date', 'DESC']]
                            });

                            let baseRate = 0;
                            if (lastPurchase) {
                                baseRate = parseFloat(lastPurchase.purchase_price_per_kg); // or per piece if piece
                            } else {
                                const p = await Product.findByPk(productId);
                                if (p) baseRate = parseFloat(p.purchase_price_per_gm) * (p.unit === 'piece' ? 1 : 1000); // Wait, if purchase_price_per_gm is used for kg calculation, let's just use purchase_price_per_gm directly.
                            }

                            const p = await Product.findByPk(productId);
                            let safeRate = p ? parseFloat(p.purchase_price_per_gm) : 0;

                            await LossLog.create({
                                product_id: productId,
                                loss_date: new Date().toISOString().split('T')[0],
                                loss_qty: extra,
                                loss_type: 'extra_delivered',
                                purchase_price_at_loss: safeRate,
                                total_loss_amount: extra * safeRate
                            });
                        }
                    }
                } else {
                    // Unchecked (Product missed from this delivery)
                    for (const { type, item, parent } of productItems) {
                        await item.update({ packed_qty: 0 });

                        if (type === 'package') {
                            const schedule = parent;
                            const scheduleDateObj = new Date(schedule.scheduled_date);
                            scheduleDateObj.setDate(scheduleDateObj.getDate() + 1);
                            if (scheduleDateObj.getDay() === 0) {
                                scheduleDateObj.setDate(scheduleDateObj.getDate() + 1);
                            }
                            const tomorrowStr = scheduleDateObj.toISOString().split('T')[0];

                            // Check if a MissedProductLog ALREADY exists for this schedule and product
                            const existingMissed = await MissedProductLog.findOne({
                                where: {
                                    source_type: 'subscription',
                                    source_id: schedule.id,
                                    product_id: item.product_id
                                }
                            });

                            if (!existingMissed) {
                                let nextSchedule = await DeliverySchedule.findOne({
                                    where: {
                                        subscription_id: schedule.subscription_id,
                                        scheduled_date: tomorrowStr
                                    }
                                });

                                if (!nextSchedule) {
                                    nextSchedule = await DeliverySchedule.create({
                                        subscription_id: schedule.subscription_id,
                                        scheduled_date: tomorrowStr,
                                        status: 'pending',
                                        is_locked: true,
                                        is_returned_serving: false,
                                        is_missing_delivery: true,
                                        delivery_type: 'missing_delivery'
                                    });
                                }

                                const existingNextItem = await DeliveryItem.findOne({
                                    where: { schedule_id: nextSchedule.id, product_id: item.product_id }
                                });
                                if (existingNextItem) {
                                    await existingNextItem.update({ qty_gm: parseFloat(existingNextItem.qty_gm) + parseFloat(item.qty_gm) });
                                } else {
                                    await DeliveryItem.create({
                                        schedule_id: nextSchedule.id,
                                        product_id: item.product_id,
                                        qty_gm: item.qty_gm,
                                        packed_qty: null
                                    });
                                }

                                // Log the missed product carry-over (single entry)
                                const subForLog = schedule.subscription_id ? await Subscription.findByPk(schedule.subscription_id) : null;
                                await MissedProductLog.create({
                                    user_id: subForLog ? subForLog.user_id : null,
                                    product_id: item.product_id,
                                    missed_date: schedule.scheduled_date,
                                    missed_qty: item.qty_gm,
                                    next_schedule_date: tomorrowStr,
                                    source_type: 'subscription',
                                    source_id: schedule.id
                                });
                            }
                        }
                    }
                }
            } else {
                // Not specified in payload: treat as unchecked (packed_qty: 0) and log missed once
                for (const { type, item, parent } of productItems) {
                    await item.update({ packed_qty: 0 });

                    if (type === 'package') {
                        const schedule = parent;
                        const scheduleDateObj = new Date(schedule.scheduled_date);
                        scheduleDateObj.setDate(scheduleDateObj.getDate() + 1);
                        if (scheduleDateObj.getDay() === 0) {
                            scheduleDateObj.setDate(scheduleDateObj.getDate() + 1);
                        }
                        const tomorrowStr = scheduleDateObj.toISOString().split('T')[0];

                        const existingMissed = await MissedProductLog.findOne({
                            where: {
                                source_type: 'subscription',
                                source_id: schedule.id,
                                product_id: item.product_id
                            }
                        });

                        if (!existingMissed) {
                            let nextSchedule = await DeliverySchedule.findOne({
                                where: {
                                    subscription_id: schedule.subscription_id,
                                    scheduled_date: tomorrowStr
                                }
                            });

                            if (!nextSchedule) {
                                nextSchedule = await DeliverySchedule.create({
                                    subscription_id: schedule.subscription_id,
                                    scheduled_date: tomorrowStr,
                                    status: 'pending',
                                    is_locked: true,
                                    is_returned_serving: false,
                                    is_missing_delivery: true,
                                    delivery_type: 'missing_delivery'
                                });
                            }

                            const existingNextItem = await DeliveryItem.findOne({
                                where: { schedule_id: nextSchedule.id, product_id: item.product_id }
                            });
                            if (existingNextItem) {
                                await existingNextItem.update({ qty_gm: parseFloat(existingNextItem.qty_gm) + parseFloat(item.qty_gm) });
                            } else {
                                await DeliveryItem.create({
                                    schedule_id: nextSchedule.id,
                                    product_id: item.product_id,
                                    qty_gm: item.qty_gm,
                                    packed_qty: null
                                });
                            }

                            const subForLog = schedule.subscription_id ? await Subscription.findByPk(schedule.subscription_id) : null;
                            await MissedProductLog.create({
                                user_id: subForLog ? subForLog.user_id : null,
                                product_id: item.product_id,
                                missed_date: schedule.scheduled_date,
                                missed_qty: item.qty_gm,
                                next_schedule_date: tomorrowStr,
                                source_type: 'subscription',
                                source_id: schedule.id
                            });
                        }
                    }
                }
            }
        }

        const autoAssignDelivery = async (scheduleOrOrderId, isRetail) => {
            let addressId = null;
            let targetObj = null;

            if (isRetail) {
                targetObj = await RetailOrder.findByPk(scheduleOrOrderId);
                if (targetObj && !targetObj.delivery_boy_id) addressId = targetObj.address_id;
            } else {
                targetObj = await DeliverySchedule.findByPk(scheduleOrOrderId, {
                    include: [
                        { model: Subscription },
                        { model: WaterSubscription }
                    ]
                });
                if (targetObj && !targetObj.delivery_boy_id) {
                    if (targetObj.Subscription) addressId = targetObj.Subscription.address_id;
                    else if (targetObj.WaterSubscription) addressId = targetObj.WaterSubscription.address_id;
                }
            }

            if (addressId) {
                const address = await Address.findByPk(addressId);
                if (address && address.zone) {
                    const today = new Date().toISOString().split('T')[0];
                    const orderDate = targetObj?.scheduled_date || (targetObj?.delivery_date ? String(targetObj.delivery_date).split('T')[0] : null) || today;

                    // Only select delivery boys who have marked attendance for orderDate or today
                    const attendedLogs = await AttendanceLog.findAll({
                        where: {
                            date: { [Op.in]: [orderDate, today] }
                        },
                        attributes: ['delivery_boy_id']
                    });
                    const attendedBoyIds = [...new Set(attendedLogs.map(l => l.delivery_boy_id))];

                    // If no delivery boys marked attendance, do not auto-assign
                    if (attendedBoyIds.length === 0) {
                        return null;
                    }

                    let deliveryBoys = await User.findAll({
                        where: {
                            id: { [Op.in]: attendedBoyIds },
                            role: 'delivery',
                            status: 'active'
                        }
                    });

                    // Sort manually by last_assigned_at ASC, treating null as very old date
                    deliveryBoys.sort((a, b) => {
                        const aTime = a.last_assigned_at ? new Date(a.last_assigned_at).getTime() : 0;
                        const bTime = b.last_assigned_at ? new Date(b.last_assigned_at).getTime() : 0;
                        return aTime - bTime;
                    });

                    const matchedBoy = deliveryBoys.find(boy => {
                        try {
                            const zones = typeof boy.delivery_zones === 'string' ? JSON.parse(boy.delivery_zones) : boy.delivery_zones;
                            return Array.isArray(zones) && zones.includes(address.zone);
                        } catch (e) { return false; }
                    });

                    if (matchedBoy) {
                        await matchedBoy.update({ last_assigned_at: new Date() });
                        return matchedBoy.id;
                    }
                }
            }
            return null;
        };

        if (Array.isArray(scheduleIds) && scheduleIds.length > 0) {
            for (const sid of scheduleIds) {
                const boyId = await autoAssignDelivery(sid, false);
                const updates = { status: 'ready_for_delivery' };
                if (boyId) updates.delivery_boy_id = boyId;
                await DeliverySchedule.update(updates, { where: { id: sid } });
            }
        }
        if (Array.isArray(retailOrderIds) && retailOrderIds.length > 0) {
            for (const rid of retailOrderIds) {
                const boyId = await autoAssignDelivery(rid, true);
                const updates = { delivery_status: 'ready_for_delivery' };
                if (boyId) updates.delivery_boy_id = boyId;
                await RetailOrder.update(updates, { where: { id: rid } });
            }
        }

        res.status(200).json({ success: true, message: "Orders packed and marked ready for delivery" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/delivery/available-orders
export const getAvailableOrders = async (req, res) => {
    try {
        const today = new Date().toISOString().split('T')[0];

        // Fetch schedules ready for delivery without a delivery boy
        const schedules = await DeliverySchedule.findAll({
            where: {
                scheduled_date: today,
                status: 'ready_for_delivery',
                delivery_boy_id: null
            },
            include: [
                {
                    model: Subscription,
                    include: [{ model: User, attributes: ['name', 'phone', 'id', 'status'] }, { model: Address }]
                },
                { model: DeliveryItem, as: 'DeliveryItems', include: [Product] },
                { model: Batch }
            ]
        });

        // Group schedules by user to avoid duplicates on the frontend
        const groupedSchedulesMap = {};
        for (const schedule of schedules) {
            if (isCancelledSchedule(schedule)) continue;
            const user = schedule.Subscription?.User;
            if (!user || user.status !== 'active') continue;
            const userId = user.id;

            if (!groupedSchedulesMap[userId]) {
                groupedSchedulesMap[userId] = schedule.toJSON();
                // Ensure DeliveryItems is an array we can push to
                groupedSchedulesMap[userId].DeliveryItems = [...(groupedSchedulesMap[userId].DeliveryItems || [])];
            } else {
                // Combine DeliveryItems
                if (schedule.DeliveryItems && schedule.DeliveryItems.length > 0) {
                    groupedSchedulesMap[userId].DeliveryItems.push(...schedule.toJSON().DeliveryItems);
                }
            }
        }

        const groupedSchedules = Object.values(groupedSchedulesMap);

        // Fetch retail orders ready for delivery without a delivery boy
        const retailOrders = await RetailOrder.findAll({
            where: {
                delivery_date: today,
                delivery_status: 'ready_for_delivery',
                delivery_boy_id: null
            },
            include: [
                { model: User, attributes: ['name', 'phone', 'id'] },
                { model: Address },
                { model: RetailOrderItem, as: 'Items', include: [Product] },
                { model: Batch }
            ]
        });

        res.status(200).json({ success: true, schedules: groupedSchedules, retailOrders });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/delivery/accept-order
export const acceptOrder = async (req, res) => {
    try {
        const { type, id } = req.body;
        const deliveryBoyId = req.user.id;

        if (type === 'package') {
            const schedule = await DeliverySchedule.findByPk(id, { include: [Subscription] });
            if (schedule && schedule.Subscription) {
                // Find all schedules for this user today that are ready for delivery to accept them together
                const userSchedules = await DeliverySchedule.findAll({
                    where: { scheduled_date: schedule.scheduled_date, status: 'ready_for_delivery', delivery_boy_id: null },
                    include: [{ model: Subscription, where: { user_id: schedule.Subscription.user_id } }]
                });
                const scheduleIds = userSchedules.map(s => s.id);
                if (scheduleIds.length > 0) {
                    await DeliverySchedule.update({ delivery_boy_id: deliveryBoyId }, { where: { id: scheduleIds } });
                }
            } else {
                await DeliverySchedule.update({ delivery_boy_id: deliveryBoyId }, { where: { id } });
            }
        } else if (type === 'retail') {
            const retail = await RetailOrder.findByPk(id);
            if (retail) {
                const userRetails = await RetailOrder.findAll({
                    where: { delivery_date: retail.delivery_date, delivery_status: 'ready_for_delivery', delivery_boy_id: null, user_id: retail.user_id }
                });
                const retailIds = userRetails.map(r => r.id);
                if (retailIds.length > 0) {
                    await RetailOrder.update({ delivery_boy_id: deliveryBoyId }, { where: { id: retailIds } });
                }
            } else {
                await RetailOrder.update({ delivery_boy_id: deliveryBoyId }, { where: { id } });
            }
        } else {
            return res.status(400).json({ success: false, message: "Invalid type" });
        }

        res.status(200).json({ success: true, message: "Order accepted successfully" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};// GET /api/admin/missed-products
export const getMissedProducts = async (req, res) => {
    try {
        const missedLogs = await MissedProductLog.findAll({
            include: [
                { model: User, attributes: ['id', 'name', 'phone'] },
                { model: Product, attributes: ['id', 'name', 'unit'] }
            ],
            order: [['created_at', 'DESC']]
        });
        res.status(200).json({ success: true, missedLogs });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/delivery/boy-history
export const getDeliveryBoyHistory = async (req, res) => {
    try {
        const deliveryBoyId = req.user.id;
        const { from_date, to_date, order_id, all_time } = req.query;

        let whereClause = { delivery_boy_id: deliveryBoyId, status: 'delivered' };
        let retailWhereClause = { delivery_boy_id: deliveryBoyId, delivery_status: 'delivered' };

        if (order_id) {
            whereClause.id = order_id;
            retailWhereClause.id = order_id;
        } else if (all_time === 'true') {
            // no date filter
        } else if (from_date && to_date) {
            whereClause.actual_delivery_date = { [Op.between]: [from_date, to_date] };
            retailWhereClause.delivery_date = { [Op.between]: [from_date, to_date] };
        } else {
            // Default to today
            const today = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }).split(',')[0];
            const [m, d, y] = today.split('/');
            const dateStr = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;

            whereClause.actual_delivery_date = dateStr;
            retailWhereClause.delivery_date = dateStr;
        }

        const schedules = await DeliverySchedule.findAll({
            where: whereClause,
            include: [
                {
                    model: Subscription,
                    include: [{ model: User, attributes: ['id', 'name', 'phone'] }, { model: Address }]
                },
                {
                    model: WaterSubscription,
                    include: [{ model: User, attributes: ['id', 'name', 'phone'] }, { model: Address }]
                },
                { model: DeliveryItem, as: 'DeliveryItems', include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit'] }] }
            ],
            order: [['actual_delivery_date', 'DESC']]
        });

        const retailOrders = await RetailOrder.findAll({
            where: retailWhereClause,
            include: [
                { model: User, attributes: ['id', 'name', 'phone'] },
                { model: Address },
                { model: RetailOrderItem, as: 'Items', include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit'] }] }
            ],
            order: [['delivery_date', 'DESC']]
        });

        const schedulesData = schedules.map(s => s.toJSON());

        // Enrich with MissedProductLogs
        const userIds = schedulesData.map(s => s.subscription_id ? s.Subscription?.user_id : null).filter(Boolean);
        const dates = schedulesData.map(s => s.scheduled_date);

        if (userIds.length > 0 && dates.length > 0) {
            const missedLogs = await MissedProductLog.findAll({
                where: {
                    user_id: { [Op.in]: userIds },
                    next_schedule_date: { [Op.in]: dates }
                }
            });

            if (missedLogs.length > 0) {
                for (const schedule of schedulesData) {
                    const userId = schedule.Subscription?.user_id;
                    const date = schedule.scheduled_date;
                    if (!userId) continue;

                    const relevantLogs = missedLogs.filter(log => log.user_id === userId && log.next_schedule_date === date);
                    for (const item of schedule.DeliveryItems) {
                        const log = relevantLogs.find(l => l.product_id === item.product_id);
                        if (log) {
                            item.carried_over_qty = log.missed_qty;
                        }
                    }
                }
            }
        }

        res.status(200).json({ success: true, schedules: schedulesData, retailOrders });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/admin/return-item
export const adminReturnItem = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { delivery_item_id, return_qty, return_reason } = req.body;

        const item = await DeliveryItem.findByPk(delivery_item_id, {
            include: [{
                model: DeliverySchedule,
                include: [
                    { model: Subscription, include: [{ model: User }] },
                    { model: WaterSubscription, include: [{ model: User }] }
                ]
            }],
            transaction: t
        });

        if (!item || item.DeliverySchedule?.status !== 'delivered') {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Item not found or schedule not delivered" });
        }

        if (item.return_status !== 'none' && item.return_status !== 'rejected') {
            await t.rollback();
            return res.status(400).json({ success: false, message: `Return already processed for this item` });
        }

        const requestedQty = parseFloat(return_qty);

        // --- NEW LOGIC: Check if this is the ONLY item in the order ---
        const allItems = await DeliveryItem.findAll({ where: { schedule_id: item.schedule_id }, transaction: t });
        if (allItems.length === 1 && requestedQty === parseFloat(item.qty_gm)) {
            await t.rollback(); // Rollback current transaction as we delegate to returnOrder
            req.body.schedule_id = item.schedule_id;
            return adminReturnOrder(req, res);
        }
        if (isNaN(requestedQty) || requestedQty <= 0 || requestedQty > parseFloat(item.qty_gm)) {
            await t.rollback();
            return res.status(400).json({ success: false, message: `Invalid return quantity` });
        }

        const user = item.DeliverySchedule?.Subscription?.User || item.DeliverySchedule?.WaterSubscription?.User;
        if (!user) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "User associated with delivery not found" });
        }

        const product = await Product.findByPk(item.product_id, { transaction: t });
        const refund = requestedQty * parseFloat(product.purchase_price_per_gm);

        // Add returned quantity back to stock and reduce total sold qty
        await product.update({
            current_stock: parseFloat(product.current_stock || 0) + requestedQty,
            total_sold_qty: Math.max(0, parseFloat(product.total_sold_qty || 0) - requestedQty)
        }, { transaction: t });

        await Notification.create({
            user_id: user.id,
            title: 'Return Processed',
            message: `Admin has processed a return for ${product.name}. The item will be adjusted in your next serving.`,
            type: 'alert',
            scheduled_at: new Date()
        }, { transaction: t });

        await item.update({
            return_status: 'approved',
            return_qty: requestedQty,
            return_reason: return_reason || "Admin initiated return",
            returned_by: 'admin'
        }, { transaction: t });

        // Carry-over logic for next day
        if (item.DeliverySchedule?.Subscription || item.DeliverySchedule?.WaterSubscription) {
            const schedule = item.DeliverySchedule;
            const nextDateStr = getNextDayNotSunday(schedule.scheduled_date);

            const subWhere = schedule.subscription_id
                ? { subscription_id: schedule.subscription_id }
                : { water_subscription_id: schedule.water_subscription_id };

            let nextSchedule = await DeliverySchedule.findOne({
                where: {
                    ...subWhere,
                    scheduled_date: nextDateStr
                },
                transaction: t
            });

            if (!nextSchedule) {
                nextSchedule = await DeliverySchedule.create({
                    subscription_id: schedule.subscription_id || null,
                    water_subscription_id: schedule.water_subscription_id || null,
                    scheduled_date: nextDateStr,
                    status: 'pending',
                    is_returned_serving: true
                }, { transaction: t });
            }

            const existingNextItem = await DeliveryItem.findOne({
                where: { schedule_id: nextSchedule.id, product_id: item.product_id },
                transaction: t
            });

            if (existingNextItem) {
                await existingNextItem.update({ qty_gm: parseFloat(existingNextItem.qty_gm) + requestedQty }, { transaction: t });
            } else {
                await DeliveryItem.create({
                    schedule_id: nextSchedule.id,
                    product_id: item.product_id,
                    qty_gm: requestedQty,
                    packed_qty: null
                }, { transaction: t });
            }

            await ReturnedProductLog.create({
                user_id: user.id,
                product_id: item.product_id,
                returned_date: schedule.scheduled_date,
                returned_qty: requestedQty,
                next_schedule_date: nextSchedule.scheduled_date
            }, { transaction: t });
        }

        await t.commit();
        res.status(200).json({ success: true, message: "Return processed successfully by Admin" });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/delivery/boy-return-item
export const boyReturnItem = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { delivery_item_id, return_qty, return_reason } = req.body;
        const return_photo_url = req.file ? `/uploads/${req.file.filename}` : null;

        if (!return_photo_url) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Image is required for return" });
        }

        const item = await DeliveryItem.findByPk(delivery_item_id, {
            include: [{
                model: DeliverySchedule,
                include: [
                    { model: Subscription, include: [{ model: User }] },
                    { model: WaterSubscription, include: [{ model: User }] }
                ]
            }],
            transaction: t
        });

        const allowedStatuses = ['pending', 'ready_for_delivery', 'delivered'];
        if (!item || !allowedStatuses.includes(item.DeliverySchedule?.status)) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Item not found or schedule not in deliverable state" });
        }

        if (item.DeliverySchedule.delivery_boy_id && item.DeliverySchedule.delivery_boy_id !== req.user.id) {
            await t.rollback();
            return res.status(403).json({ success: false, message: "You are not authorized to return this item" });
        }

        if (item.return_status !== 'none' && item.return_status !== 'rejected') {
            await t.rollback();
            return res.status(400).json({ success: false, message: `Return already processed for this item` });
        }

        const requestedQty = parseFloat(return_qty);

        // --- NEW LOGIC: Check if this is the ONLY item in the order ---
        const allItems = await DeliveryItem.findAll({ where: { schedule_id: item.schedule_id }, transaction: t });
        if (allItems.length === 1 && requestedQty === parseFloat(item.qty_gm)) {
            await t.rollback(); // Rollback current transaction as we delegate to returnOrder
            req.body.schedule_id = item.schedule_id;
            return boyReturnOrder(req, res);
        }

        if (isNaN(requestedQty) || requestedQty <= 0 || requestedQty > parseFloat(item.qty_gm)) {
            await t.rollback();
            return res.status(400).json({ success: false, message: `Invalid return quantity` });
        }

        const user = item.DeliverySchedule?.Subscription?.User || item.DeliverySchedule?.WaterSubscription?.User;
        if (!user) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "User associated with delivery not found" });
        }

        await item.update({
            return_status: 'requested',
            return_qty: requestedQty,
            return_reason: return_reason || "Delivery Boy initiated return",
            return_photo_url,
            returned_by: 'delivery_boy'
        }, { transaction: t });

        // Carry-over logic and stock updates will be handled when Admin approves the return.

        await t.commit();
        res.status(200).json({ success: true, message: "Return processed successfully by Delivery Boy" });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

export const adminReturnOrder = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { schedule_id, return_reason } = req.body;
        const schedule = await DeliverySchedule.findByPk(schedule_id, {
            include: [
                { model: Subscription, include: [{ model: User }, { model: Package }] },
                { model: WaterSubscription, include: [{ model: User }] },
                { model: DeliveryItem, as: 'DeliveryItems' }
            ],
            transaction: t
        });

        if (!schedule || schedule.status !== 'delivered') {
            await t.rollback();
            return res.status(400).json({ success: false, message: 'Schedule not found or not delivered' });
        }

        const user = schedule.Subscription?.User || schedule.WaterSubscription?.User;
        if (!user) {
            await t.rollback();
            return res.status(404).json({ success: false, message: 'User not found or order not supported for return' });
        }

        const returnedItems = [];
        for (const item of schedule.DeliveryItems) {
            const deliveredOrOrderedQty = item.packed_qty !== null && item.packed_qty !== undefined
                ? parseFloat(item.packed_qty)
                : parseFloat(item.qty_gm || 0);
            if (deliveredOrOrderedQty <= 0) continue;

            if (item.return_status === 'none') {
                const product = await Product.findByPk(item.product_id, { transaction: t });
                if (product) {
                    await product.update({
                        current_stock: parseFloat(product.current_stock || 0) + deliveredOrOrderedQty,
                        total_sold_qty: Math.max(0, parseFloat(product.total_sold_qty || 0) - deliveredOrOrderedQty)
                    }, { transaction: t });
                }
                await item.update({
                    return_status: 'approved',
                    return_qty: deliveredOrOrderedQty,
                    return_reason: return_reason || 'Admin returned entire order',
                    returned_by: 'admin'
                }, { transaction: t });
            }
            returnedItems.push({ product_id: item.product_id, qty_gm: deliveredOrOrderedQty });
        }

        if (schedule.water_subscription_id) {
            const lastWaterSchedule = await DeliverySchedule.findOne({
                where: { water_subscription_id: schedule.water_subscription_id },
                order: [['scheduled_date', 'DESC']],
                transaction: t
            });
            if (lastWaterSchedule) {
                let nextDate = new Date(lastWaterSchedule.scheduled_date);
                nextDate.setDate(nextDate.getDate() + 1);
                const nextDateStr = ensureNotSunday(nextDate.toISOString().split('T')[0]);
                const newSchedule = await DeliverySchedule.create({
                    water_subscription_id: schedule.water_subscription_id,
                    scheduled_date: nextDateStr,
                    status: 'pending',
                    is_returned_serving: true,
                    delivery_type: 'return_order'
                }, { transaction: t });
                for (const rItem of returnedItems) {
                    await DeliveryItem.create({
                        schedule_id: newSchedule.id,
                        product_id: rItem.product_id,
                        qty_gm: rItem.qty_gm,
                        packed_qty: null
                    }, { transaction: t });
                    await ReturnedProductLog.create({
                        user_id: user.id,
                        product_id: rItem.product_id,
                        returned_date: schedule.scheduled_date,
                        returned_qty: rItem.qty_gm,
                        next_schedule_date: newSchedule.scheduled_date
                    }, { transaction: t });
                }
            }
        } else if (schedule.subscription_id) {
            const lastSchedule = await DeliverySchedule.findOne({
                where: { subscription_id: schedule.subscription_id },
                order: [['scheduled_date', 'DESC']],
                transaction: t
            });

            if (lastSchedule && schedule.Subscription?.Package) {
                const gap_days = Math.round(30 / schedule.Subscription.Package.services_per_month);
                let nextDate = new Date(lastSchedule.scheduled_date);
                nextDate.setDate(nextDate.getDate() + gap_days);
                const nextDateStr = ensureNotSunday(nextDate.toISOString().split('T')[0]);
                const newSchedule = await DeliverySchedule.create({
                    subscription_id: schedule.subscription_id,
                    scheduled_date: nextDateStr,
                    status: 'pending',
                    is_returned_serving: true,
                    delivery_type: 'return_order'
                }, { transaction: t });
                for (const rItem of returnedItems) {
                    await DeliveryItem.create({
                        schedule_id: newSchedule.id,
                        product_id: rItem.product_id,
                        qty_gm: rItem.qty_gm,
                        packed_qty: null
                    }, { transaction: t });
                    await ReturnedProductLog.create({
                        user_id: user.id,
                        product_id: rItem.product_id,
                        returned_date: schedule.scheduled_date,
                        returned_qty: rItem.qty_gm,
                        next_schedule_date: newSchedule.scheduled_date
                    }, { transaction: t });
                }
            }
        }

        await t.commit();
        res.status(200).json({ success: true, message: 'Order returned successfully and pushed to new schedule' });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

export const boyReturnOrder = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { schedule_id, return_reason, type, latitude, longitude } = req.body;
        const return_photo_url = req.file ? `/uploads/${req.file.filename}` : null;
        const delivery_lat = (latitude !== undefined && latitude !== null && latitude !== '') ? parseFloat(latitude) : null;
        const delivery_lng = (longitude !== undefined && longitude !== null && longitude !== '') ? parseFloat(longitude) : null;

        if (!return_photo_url) {
            await t.rollback();
            return res.status(400).json({ success: false, message: 'Image is required for full order return' });
        }

        if (type === 'retail') {
            const ro = await RetailOrder.findByPk(schedule_id, {
                include: [{ model: User }, { model: RetailOrderItem, as: 'Items' }],
                transaction: t
            });
            if (!ro || !['pending', 'ready_for_delivery', 'delivered'].includes(ro.delivery_status)) {
                await t.rollback();
                return res.status(400).json({ success: false, message: 'Retail order not found or invalid status for return' });
            }
            if (ro.delivery_boy_id && ro.delivery_boy_id !== req.user.id) {
                await t.rollback();
                return res.status(403).json({ success: false, message: 'Unauthorized: This order is not assigned to you' });
            }

            const wasDelivered = ro.delivery_status === 'delivered';

            await ro.update({
                delivery_status: 'returned',
                delivery_remark: return_reason || 'Delivery Boy returned entire order',
                delivery_photo_url: return_photo_url,
                delivery_latitude: delivery_lat,
                delivery_longitude: delivery_lng
            }, { transaction: t });

            if (wasDelivered) {
                const per_service_amount = parseFloat(ro.total_price || ro.total_amount || 0);
                const user = ro.User;
                if (user && per_service_amount > 0) {
                    let newBalance = parseFloat(user.wallet_balance) + per_service_amount;
                    await user.update({ wallet_balance: newBalance }, { transaction: t });
                    await WalletTransaction.create({
                        user_id: user.id,
                        amount: per_service_amount,
                        type: 'credit',
                        reason: `Refund for returned retail order #${ro.id}`,
                        reference_id: ro.id
                    }, { transaction: t });
                }
            }

            await t.commit();
            return res.status(200).json({ success: true, message: 'Retail order returned successfully' });
        }

        const schedule = await DeliverySchedule.findByPk(schedule_id, {
            include: [
                { model: Subscription, include: [{ model: User }, { model: Package }] },
                { model: WaterSubscription, include: [{ model: User }] },
                { model: DeliveryItem, as: 'DeliveryItems' }
            ],
            transaction: t
        });

        const allowedStatuses = ['pending', 'ready_for_delivery', 'delivered'];
        if (!schedule || !allowedStatuses.includes(schedule.status)) {
            await t.rollback();
            return res.status(400).json({ success: false, message: 'Schedule not found or not in deliverable state' });
        }

        if (schedule.delivery_boy_id && schedule.delivery_boy_id !== req.user.id) {
            await t.rollback();
            return res.status(403).json({ success: false, message: 'Unauthorized: This delivery is not assigned to you' });
        }

        const user = schedule.Subscription?.User || schedule.WaterSubscription?.User;
        if (!user) {
            await t.rollback();
            return res.status(404).json({ success: false, message: 'User not found or order not supported for return' });
        }

        for (const item of (schedule.DeliveryItems || [])) {
            if (item.return_status === 'none') {
                await item.update({
                    return_status: 'requested',
                    return_qty: item.qty_gm,
                    return_reason: return_reason || 'Delivery Boy returned entire order',
                    return_photo_url,
                    returned_by: 'delivery_boy'
                }, { transaction: t });
            }
        }

        // If returned before delivery, update status to 'returned' so it's not pending anymore
        if (['pending', 'ready_for_delivery'].includes(schedule.status)) {
            await schedule.update({
                status: 'returned',
                delivery_remark: return_reason || 'Delivery Boy returned entire order before delivery',
                delivery_photo_url: return_photo_url,
                delivery_latitude: delivery_lat,
                delivery_longitude: delivery_lng
            }, { transaction: t });
        }

        await t.commit();
        res.status(200).json({ success: true, message: 'Order returned successfully and queued for review' });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/today-incoming (user)
export const getTodayIncoming = async (req, res) => {
    try {
        const todayStr = new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }).split(',')[0];
        const [m, d, y] = todayStr.split('/');
        const formattedDate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;

        const schedules = await DeliverySchedule.findAll({
            where: {
                scheduled_date: formattedDate,
                status: ['out_for_delivery', 'ready_for_delivery'] // or just out_for_delivery if user wants dispatch
            },
            include: [
                {
                    model: Subscription,
                    where: { user_id: req.user.id },
                    required: false,
                    include: [{ model: Package, attributes: ['name'] }]
                },
                {
                    model: WaterSubscription,
                    where: { user_id: req.user.id },
                    required: false
                },
                {
                    model: DeliveryItem,
                    as: 'DeliveryItems',
                    include: [{ model: Product, attributes: ['id', 'name', 'unit', 'category'] }]
                }
            ]
        });

        const mySchedules = schedules
            .filter(s => (s.Subscription || s.WaterSubscription) && !isCancelledSchedule(s))
            .map(s => {
                const obj = s.toJSON();
                const typeInfo = getDeliveryTypeInfo(obj);
                obj.delivery_type = typeInfo.delivery_type;
                obj.delivery_type_label = typeInfo.delivery_type_label;
                obj.is_missing_delivery = typeInfo.is_missing_delivery;
                obj.is_returned_serving = typeInfo.is_returned_serving;
                obj.DeliveryItems = (obj.DeliveryItems || []).filter(i => {
                    const qty = parseFloat(i.qty_gm || 0);
                    const packed = i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : qty;
                    return qty > 0 || packed > 0;
                });
                return obj;
            });

        res.status(200).json({ success: true, incoming: mySchedules });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// PUT /api/admin/orders/requested-time
export const updateRequestedTime = async (req, res) => {
    try {
        const { scheduleIds, retailOrderIds, delivery_time_slot, update_subscription = true } = req.body;

        if (delivery_time_slot === undefined) {
            return res.status(400).json({ success: false, message: "delivery_time_slot is required" });
        }

        const slotValue = delivery_time_slot ? delivery_time_slot.trim() : null;
        let updatedCount = 0;

        if (scheduleIds && scheduleIds.length > 0) {
            const schedIdsArr = Array.isArray(scheduleIds) ? scheduleIds : [scheduleIds];
            const [count] = await DeliverySchedule.update(
                { delivery_time_slot: slotValue },
                { where: { id: schedIdsArr } }
            );
            updatedCount += count;

            if (update_subscription) {
                const schedules = await DeliverySchedule.findAll({
                    where: { id: schedIdsArr },
                    attributes: ['subscription_id', 'water_subscription_id']
                });
                const subIds = schedules.map(s => s.subscription_id).filter(Boolean);
                const waterSubIds = schedules.map(s => s.water_subscription_id).filter(Boolean);

                if (subIds.length > 0) {
                    await Subscription.update(
                        { delivery_time_slot: slotValue },
                        { where: { id: subIds } }
                    );
                }
                if (waterSubIds.length > 0) {
                    await WaterSubscription.update(
                        { delivery_time_slot: slotValue },
                        { where: { id: waterSubIds } }
                    );
                }
            }
        }

        if (retailOrderIds && retailOrderIds.length > 0) {
            const retailIdsArr = Array.isArray(retailOrderIds) ? retailOrderIds : [retailOrderIds];
            const [count] = await RetailOrder.update(
                { delivery_time_slot: slotValue },
                { where: { id: retailIdsArr } }
            );
            updatedCount += count;
        }

        return res.status(200).json({
            success: true,
            message: `Requested delivery time updated to "${slotValue || 'None'}"`,
            delivery_time_slot: slotValue,
            updatedCount
        });
    } catch (error) {
        console.error("updateRequestedTime error:", error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/delivery-schedules/:id/status
export const updateDeliveryScheduleStatus = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { id } = req.params;
        const { status } = req.body;

        const validStatuses = ['pending', 'ready_for_delivery', 'delivered', 'skipped'];
        if (!validStatuses.includes(status)) {
            await t.rollback();
            return res.status(400).json({ success: false, message: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
        }

        const schedule = await DeliverySchedule.findByPk(id, {
            include: [{ model: Subscription }],
            transaction: t
        });

        if (!schedule) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "Delivery schedule not found" });
        }

        const oldStatus = schedule.status;
        const updateData = { status };
        const scheduleTypeInfo = getDeliveryTypeInfo(schedule);
        const countsAsRegularServing = scheduleTypeInfo.delivery_type === 'regular';

        if (status === 'delivered') {
            updateData.actual_delivery_date = schedule.scheduled_date || new Date().toISOString().split('T')[0];
            updateData.delivered_at = new Date();
            if (oldStatus !== 'delivered' && schedule.Subscription && countsAsRegularServing) {
                const sub = schedule.Subscription;
                const newCompleted = (sub.services_completed || 0) + 1;
                const subUpdates = { services_completed: newCompleted };
                if (newCompleted >= (sub.total_services || 0)) {
                    subUpdates.status = 'completed';
                }
                await sub.update(subUpdates, { transaction: t });
            }
        } else if (oldStatus === 'delivered' && status !== 'delivered') {
            updateData.actual_delivery_date = null;
            updateData.delivered_at = null;
            if (schedule.Subscription && countsAsRegularServing) {
                const sub = schedule.Subscription;
                const newCompleted = Math.max(0, (sub.services_completed || 0) - 1);
                const subUpdates = { services_completed: newCompleted };
                if (sub.status === 'completed' && newCompleted < (sub.total_services || 0)) {
                    subUpdates.status = 'active';
                }
                await sub.update(subUpdates, { transaction: t });
            }
        }

        await schedule.update(updateData, { transaction: t });
        await t.commit();

        return res.status(200).json({
            success: true,
            message: `Delivery schedule status updated to ${status}`,
            schedule
        });
    } catch (error) {
        await t.rollback();
        console.error("updateDeliveryScheduleStatus error:", error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/delivery-schedules/:id/items
export const updateDeliveryScheduleItems = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { id } = req.params;
        const { items, fixed_items } = req.body;
        // items: [{ product_id, qty_gm }] (Seasonal items)
        // fixed_items: [{ product_id, qty_gm }] (Fixed items)

        const schedule = await DeliverySchedule.findByPk(id, {
            include: [{
                model: Subscription,
                include: [{
                    model: Package,
                    include: [
                        { model: PackageSeasonalConfig, as: 'SeasonalConfig' },
                        { model: PackageFixedItem, as: 'FixedItems', include: [{ model: Product }] },
                        { model: PackageSeasonalPool, as: 'SeasonalPool', include: [{ model: Product }] }
                    ]
                }, {
                    model: SubscriptionItem,
                    as: 'Items',
                    include: [{ model: Product }]
                }]
            }],
            transaction: t
        });

        if (!schedule) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "Delivery schedule not found" });
        }

        const pkg = schedule.Subscription?.Package;
        if (!pkg) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Package details not found for this schedule" });
        }

        const per_service_amount = (parseFloat(pkg.price) / pkg.services_per_month) / (1 + parseFloat(pkg.margin_percent || 0) / 100);

        let total_cost = 0;

        // 1. Calculate cost for fixed items
        const inputFixed = fixed_items || [];
        for (const item of inputFixed) {
            const qty = parseFloat(item.qty_gm || 0);
            if (qty > 0) {
                const product = await Product.findByPk(item.product_id, { transaction: t });
                if (!product) {
                    await t.rollback();
                    return res.status(404).json({ success: false, message: `Product ${item.product_id} not found` });
                }
                const pkgFi = pkg.FixedItems?.find(fi => fi.product_id === parseInt(item.product_id));
                const price = pkgFi?.purchase_price_per_gm != null ? parseFloat(pkgFi.purchase_price_per_gm) : parseFloat(product.purchase_price_per_gm || 0);
                total_cost += qty * price;
            }
        }

        // 2. Calculate cost for seasonal items
        const inputSeasonal = items || [];
        for (const item of inputSeasonal) {
            const qty = parseFloat(item.qty_gm || 0);
            if (qty > 0) {
                const product = await Product.findByPk(item.product_id, { transaction: t });
                if (!product) {
                    await t.rollback();
                    return res.status(404).json({ success: false, message: `Product ${item.product_id} not found` });
                }
                const pkgSp = pkg.SeasonalPool?.find(sp => sp.product_id === parseInt(item.product_id));
                const price = pkgSp?.purchase_price_per_gm != null ? parseFloat(pkgSp.purchase_price_per_gm) : parseFloat(product.purchase_price_per_gm || 0);
                total_cost += qty * price;
            }
        }

        // 3. Strict budget validation
        const overage = Math.round((total_cost - per_service_amount) * 100) / 100;
        if (overage > 0.05) {
            await t.rollback();
            return res.status(400).json({
                success: false,
                message: `Jyada quantity ho gaya hai! Serving ka allowed budget ₹${per_service_amount.toFixed(2)} hai, jabki selected items ka total cost ₹${total_cost.toFixed(2)} ho gaya hai (₹${overage.toFixed(2)} jyada). Kripya quantity kam karein.`,
                allowed_budget: per_service_amount,
                total_cost,
                overage
            });
        }

        // 4. Update seasonal selections
        await ScheduleSeasonalSelection.destroy({
            where: { schedule_id: id },
            transaction: t
        });

        const seasonalRows = inputSeasonal.filter(item => parseFloat(item.qty_gm || 0) > 0).map(item => ({
            schedule_id: id,
            product_id: item.product_id,
            qty_gm: item.qty_gm
        }));
        if (seasonalRows.length > 0) {
            await ScheduleSeasonalSelection.bulkCreate(seasonalRows, { transaction: t });
        }

        // 5. Update DeliveryItems for ALL items to deliver (both fixed and seasonal)
        const allItemsToDeliver = [
            ...inputFixed.filter(item => parseFloat(item.qty_gm || 0) > 0),
            ...inputSeasonal.filter(item => parseFloat(item.qty_gm || 0) > 0)
        ];

        if (allItemsToDeliver.length > 0) {
            await DeliveryItem.destroy({
                where: { schedule_id: id },
                transaction: t
            });
            const deliveryItemRows = allItemsToDeliver.map(item => ({
                schedule_id: id,
                product_id: item.product_id,
                qty_gm: item.qty_gm
            }));
            await DeliveryItem.bulkCreate(deliveryItemRows, { transaction: t });
        }

        await t.commit();
        return res.status(200).json({
            success: true,
            message: "Serving products and quantities updated successfully",
            total_cost,
            allowed_budget: per_service_amount
        });
    } catch (error) {
        await t.rollback();
        console.error("updateDeliveryScheduleItems error:", error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/delivery-schedules/:id/reschedule
export const rescheduleDeliverySchedule = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { id } = req.params;
        const { new_date } = req.body;

        if (!new_date) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "new_date is required (YYYY-MM-DD format)" });
        }

        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
        if (!dateRegex.test(new_date)) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Invalid date format. Expected YYYY-MM-DD" });
        }

        const schedule = await DeliverySchedule.findByPk(id, {
            include: [
                {
                    model: Subscription,
                    include: [{ model: Package }]
                },
                {
                    model: WaterSubscription
                }
            ],
            transaction: t
        });

        if (!schedule) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "Delivery schedule not found" });
        }

        if (schedule.subscription_id) {
            const allSchedules = await DeliverySchedule.findAll({
                where: { subscription_id: schedule.subscription_id },
                order: [['scheduled_date', 'ASC'], ['id', 'ASC']],
                transaction: t
            });

            const targetIdx = allSchedules.findIndex(s => s.id === schedule.id);
            if (targetIdx === -1) {
                await t.rollback();
                return res.status(404).json({ success: false, message: "Schedule not found in subscription" });
            }

            const toReschedule = allSchedules.slice(targetIdx);
            const count = toReschedule.length;

            const pkg = schedule.Subscription?.Package || await Package.findByPk(schedule.Subscription?.package_id, { transaction: t });
            const servicesPerMonth = parseInt(pkg?.services_per_month) || 5;

            // Generate delivery dates using package interval and Sunday shift rules
            const newDates = generateDeliveryDates(new_date, servicesPerMonth, 1, count);

            for (let i = 0; i < toReschedule.length; i++) {
                const item = toReschedule[i];
                const newDateStr = newDates[i];
                const updateFields = {
                    scheduled_date: newDateStr,
                    is_locked: false
                };
                if (item.status === 'delivered') {
                    updateFields.actual_delivery_date = newDateStr;
                }
                await item.update(updateFields, { transaction: t });
            }

            // Update Subscription start_date / end_date
            const subUpdates = {};
            if (newDates.length > 0) {
                subUpdates.end_date = newDates[newDates.length - 1];
            }
            if (targetIdx === 0 && newDates.length > 0) {
                subUpdates.start_date = newDates[0];
            }
            if (schedule.Subscription && Object.keys(subUpdates).length > 0) {
                await schedule.Subscription.update(subUpdates, { transaction: t });
            }

            await t.commit();
            return res.status(200).json({
                success: true,
                message: `Serving #${targetIdx + 1} aur uske aage ki ${count - 1} deliveries package rules ke anusar successfully reschedule ho gayi hain.`,
                updated_count: count,
                new_dates: newDates
            });
        } else if (schedule.water_subscription_id) {
            const allWaterSchedules = await DeliverySchedule.findAll({
                where: { water_subscription_id: schedule.water_subscription_id },
                order: [['scheduled_date', 'ASC'], ['id', 'ASC']],
                transaction: t
            });

            const targetIdx = allWaterSchedules.findIndex(s => s.id === schedule.id);
            if (targetIdx === -1) {
                await t.rollback();
                return res.status(404).json({ success: false, message: "Schedule not found in water subscription" });
            }

            const toReschedule = allWaterSchedules.slice(targetIdx);
            const count = toReschedule.length;
            const waterSub = schedule.WaterSubscription;
            const newDates = generateWaterDeliveryDates(new_date, count, waterSub?.frequency || 'daily');

            for (let i = 0; i < toReschedule.length; i++) {
                const item = toReschedule[i];
                const newDateStr = newDates[i];
                const updateFields = {
                    scheduled_date: newDateStr,
                    is_locked: false
                };
                if (item.status === 'delivered') {
                    updateFields.actual_delivery_date = newDateStr;
                }
                await item.update(updateFields, { transaction: t });
            }

            const waterUpdates = {};
            if (newDates.length > 0) {
                waterUpdates.end_date = newDates[newDates.length - 1];
            }
            if (targetIdx === 0 && newDates.length > 0) {
                waterUpdates.start_date = newDates[0];
            }
            if (waterSub && Object.keys(waterUpdates).length > 0) {
                await waterSub.update(waterUpdates, { transaction: t });
            }

            await t.commit();
            return res.status(200).json({
                success: true,
                message: `Water delivery #${targetIdx + 1} aur uske aage ki ${count - 1} deliveries successfully reschedule ho gayi hain.`,
                updated_count: count,
                new_dates: newDates
            });
        } else {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Schedule is neither package nor water subscription" });
        }
    } catch (error) {
        await t.rollback();
        console.error("rescheduleDeliverySchedule error:", error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/admin/delivery-schedules/:id/deduct-wallet
export const deductServingWallet = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { id } = req.params;
        const { force, custom_amount } = req.body;

        const schedule = await DeliverySchedule.findByPk(id, {
            include: [
                {
                    model: Subscription,
                    include: [
                        { model: User },
                        { model: Package }
                    ]
                },
                {
                    model: WaterSubscription,
                    include: [
                        { model: User },
                        { model: Product, as: 'Product' }
                    ]
                },
                {
                    model: DeliveryItem,
                    as: 'DeliveryItems',
                    required: false,
                    include: [{ model: Product }]
                }
            ],
            transaction: t
        });

        if (!schedule) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "Delivery schedule not found" });
        }

        const user = schedule.Subscription?.User || schedule.WaterSubscription?.User;
        if (!user) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "User not found for this delivery schedule" });
        }

        // Calculate per-serving amount (adjusting proportionally if partial items packed/missed)
        let amount = 0;
        let packageName = "Subscription";
        const scheduleTypeInfo = getDeliveryTypeInfo(schedule);

        if (schedule.Subscription) {
            const sub = schedule.Subscription;
            const pkg = sub.Package;
            packageName = pkg?.name || "Veg/Fruit Package";
            const pkgPrice = parseFloat(sub.locked_price || sub.price || pkg?.price || 0);
            const servicesCount = parseInt(pkg?.services_per_month || sub.services_per_month || sub.total_services || 1);
            const perServiceAmount = servicesCount > 0 ? (pkgPrice / servicesCount) : 0;

            const missedLogsForDate = await MissedProductLog.findAll({
                where: { user_id: user.id, next_schedule_date: schedule.scheduled_date },
                transaction: t
            });
            const missedSourceIds = [...new Set(missedLogsForDate.map(l => l.source_id).filter(Boolean))];
            const alreadyPaidOnSource = await getNetWalletPaidForScheduleIds(missedSourceIds, t);

            let alreadyPaidOnReturnOriginal = false;
            if (scheduleTypeInfo.is_returned_serving) {
                const retLogs = await ReturnedProductLog.findAll({
                    where: { user_id: user.id, next_schedule_date: schedule.scheduled_date },
                    transaction: t
                });
                const retDates = [...new Set(retLogs.map(l => l.returned_date).filter(Boolean))];
                if (retDates.length > 0) {
                    const origScheds = await DeliverySchedule.findAll({
                        where: { subscription_id: sub.id, scheduled_date: { [Op.in]: retDates } },
                        attributes: ['id'],
                        transaction: t
                    });
                    const paidOnOrig = await getNetWalletPaidForScheduleIds(origScheds.map(s => s.id), t);
                    if (paidOnOrig > 0) alreadyPaidOnReturnOriginal = true;
                }
            }

            const payableCalc = calculateSubscriptionPayableAmount({
                deliveryType: scheduleTypeInfo.delivery_type,
                perServiceAmount,
                marginPercent: parseFloat(pkg?.margin_percent || 0),
                deliveryItems: schedule.DeliveryItems || [],
                alreadyPaidOnSource,
                alreadyPaidOnReturnOriginal
            });
            amount = payableCalc.payableAmount;
        } else if (schedule.WaterSubscription) {
            const waterSub = schedule.WaterSubscription;
            packageName = `${waterSub.water_type || ''} Water (${waterSub.container || ''})`;
            if (waterSub.per_delivery_amount) {
                amount = parseFloat(waterSub.per_delivery_amount);
            } else {
                const pricePerBottle = parseFloat(waterSub.price_per_bottle || waterSub.Product?.selling_price_per_gm || 0);
                const bottles = parseInt(waterSub.bottles_per_delivery || 1);
                amount = pricePerBottle * bottles;
            }
        }

        // Allow override if custom_amount is passed
        if (custom_amount !== undefined && custom_amount !== null && custom_amount !== '' && !isNaN(parseFloat(custom_amount)) && parseFloat(custom_amount) > 0) {
            amount = parseFloat(custom_amount);
        }

        amount = Math.round(amount * 100) / 100;

        if (amount <= 0) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Deduction amount must be greater than 0" });
        }

        // Check if already debited for this schedule
        const existingTxn = await WalletTransaction.findOne({
            where: {
                reference_id: schedule.id,
                type: 'debit'
            },
            transaction: t
        });

        if (existingTxn && !force) {
            await t.rollback();
            return res.status(400).json({
                success: false,
                is_already_debited: true,
                message: `Is serving ke liye pehle hi ₹${parseFloat(existingTxn.amount).toFixed(2)} deduct ho chuka hai (Txn #${existingTxn.id}). Dobara deduct karne ke liye confirm karein.`
            });
        }

        // Determine transaction date = serving scheduled date
        const servingDateStr = schedule.scheduled_date || schedule.actual_delivery_date;
        let transactionDate = new Date();
        if (servingDateStr) {
            const dateParts = servingDateStr.split('-').map(Number);
            const now = new Date();
            transactionDate = new Date(dateParts[0], dateParts[1] - 1, dateParts[2], now.getHours(), now.getMinutes(), now.getSeconds());
        }

        // Deduct from wallet & adjust due amount
        let newBalance = parseFloat(user.wallet_balance || 0);
        let newDue = parseFloat(user.due_amount || 0);

        newBalance -= amount;
        if (newBalance < 0) {
            newDue += Math.abs(newBalance);
            newBalance = 0;
        }

        newBalance = Math.round(newBalance * 100) / 100;
        newDue = Math.round(newDue * 100) / 100;

        await user.update({
            wallet_balance: newBalance,
            due_amount: newDue
        }, { transaction: t });

        // Record transaction
        const txn = await WalletTransaction.create({
            user_id: user.id,
            amount: amount,
            type: 'debit',
            reason: req.body.reason || `Serving deduction (${servingDateStr}) for ${packageName} (Margin Included)`,
            reference_id: schedule.id,
            created_at: transactionDate
        }, { transaction: t });

        // Create user notification
        await Notification.create({
            user_id: user.id,
            title: 'Wallet Debited for Serving',
            message: `₹${amount.toFixed(2)} deducted from your wallet for delivery on ${servingDateStr} (${packageName}).`,
            type: 'alert',
            scheduled_at: new Date()
        }, { transaction: t });

        await t.commit();

        return res.status(200).json({
            success: true,
            message: `User ke wallet se Serving (${servingDateStr}) ke liye ₹${amount.toFixed(2)} successfully deduct ho gaye hain.`,
            transaction: txn,
            wallet_balance: newBalance,
            due_amount: newDue
        });
    } catch (error) {
        await t.rollback();
        console.error("deductServingWallet error:", error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/delivery/dashboard OR /api/boy-dashboard (delivery role)
export const getDeliveryBoyDashboard = async (req, res) => {
    try {
        const deliveryBoyId = req.user.id;
        const now = new Date();
        now.setMinutes(now.getMinutes() + 330); // IST
        const defaultDate = now.toISOString().split('T')[0];
        const date = req.query.date || defaultDate;

        // Fetch all assigned schedules for this boy for the date (any status)
        const schedules = await DeliverySchedule.findAll({
            where: {
                scheduled_date: date,
                delivery_boy_id: deliveryBoyId
            },
            include: [
                {
                    model: Subscription,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                        { model: Package, attributes: ['id', 'name'] },
                        { model: Address }
                    ]
                },
                {
                    model: WaterSubscription,
                    include: [
                        { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                        { model: Address },
                        { model: Product, as: 'Product' }
                    ]
                },
                {
                    model: DeliveryItem,
                    as: 'DeliveryItems',
                    include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit', 'category', 'image_url'] }]
                }
            ],
            order: [['id', 'ASC']]
        });

        // Fetch all assigned retail orders for this boy for the date
        const retailOrders = await RetailOrder.findAll({
            where: {
                delivery_date: date,
                delivery_boy_id: deliveryBoyId
            },
            include: [
                { model: User, attributes: ['id', 'name', 'phone', 'status'] },
                { model: Address },
                { model: RetailOrderItem, as: 'Items', include: [{ model: Product }] }
            ],
            order: [['id', 'ASC']]
        });

        const pending = [];
        const delivered = [];
        const returned = [];
        let returnedItemsCount = 0;

        const formatScheduleData = async (sched) => {
            let user = sched.Subscription?.User || sched.WaterSubscription?.User;
            let packageName = sched.Subscription?.Package?.name || (sched.WaterSubscription?.Product ? sched.WaterSubscription.Product.name : `${sched.WaterSubscription?.water_type} Water`);
            if (sched.is_returned_serving) packageName = `Return Order (${packageName})`;

            let addrObj = sched.Subscription?.Address || sched.WaterSubscription?.Address;
            if (!addrObj && user) {
                addrObj = await Address.findOne({ where: { user_id: user.id, is_default: true } });
            }

            const items = (sched.DeliveryItems || []).map(i => {
                if (i.return_status && i.return_status !== 'none') {
                    returnedItemsCount++;
                }
                return {
                    delivery_item_id: i.id,
                    product_id: i.product_id,
                    product_name: i.Product?.name || 'Product',
                    hindi_name: i.Product?.hindi_name || '',
                    qty: i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.qty_gm || 0),
                    unit: i.Product?.unit || 'gm',
                    image_url: i.Product?.image_url || null,
                    return_status: i.return_status || 'none',
                    return_qty: i.return_qty !== null && i.return_qty !== undefined ? parseFloat(i.return_qty) : null,
                    return_reason: i.return_reason || null,
                    return_photo_url: i.return_photo_url || null
                };
            });

            return {
                id: sched.id,
                delivery_id: sched.id,
                type: 'package',
                status: sched.status,
                delivery_date: sched.scheduled_date,
                actual_delivery_date: sched.actual_delivery_date || null,
                delivered_at: sched.delivered_at || null,
                time_slot: sched.delivery_time_slot || null,
                delivery_photo_url: sched.delivery_photo_url || null,
                delivery_remark: sched.delivery_remark || null,
                delivery_latitude: sched.delivery_latitude || null,
                delivery_longitude: sched.delivery_longitude || null,
                customer: {
                    id: user?.id,
                    name: user?.name,
                    phone: user?.phone,
                    address: addrObj ? `${addrObj.address_line}${addrObj.landmark ? ', ' + addrObj.landmark : ''}, ${addrObj.city} - ${addrObj.pincode}` : 'No address provided',
                    landmark: addrObj?.landmark || null,
                    city: addrObj?.city || null,
                    pincode: addrObj?.pincode || null,
                    latitude: addrObj?.latitude || null,
                    longitude: addrObj?.longitude || null
                },
                order_details: {
                    package_name: packageName,
                    total_items: items.length,
                    items
                }
            };
        };

        const formatRetailData = (ro) => {
            const user = ro.User;
            const addrObj = ro.Address;
            const items = (ro.Items || []).map(i => ({
                item_id: i.id,
                product_id: i.product_id,
                product_name: i.Product?.name || 'Product',
                hindi_name: i.Product?.hindi_name || '',
                qty: i.packed_qty !== null && i.packed_qty !== undefined ? parseFloat(i.packed_qty) : parseFloat(i.quantity || 0),
                unit: i.Product?.unit || 'gm',
                image_url: i.Product?.image_url || null
            }));

            return {
                id: ro.id,
                delivery_id: ro.id,
                type: 'retail',
                status: ro.delivery_status,
                delivery_date: ro.delivery_date,
                actual_delivery_date: ro.actual_delivery_date || null,
                delivered_at: ro.delivered_at || null,
                time_slot: ro.delivery_time_slot || null,
                delivery_photo_url: ro.delivery_photo_url || null,
                delivery_remark: ro.delivery_remark || null,
                delivery_latitude: ro.delivery_latitude || null,
                delivery_longitude: ro.delivery_longitude || null,
                customer: {
                    id: user?.id,
                    name: user?.name,
                    phone: user?.phone,
                    address: addrObj ? `${addrObj.address_line}${addrObj.landmark ? ', ' + addrObj.landmark : ''}, ${addrObj.city} - ${addrObj.pincode}` : 'No address provided',
                    landmark: addrObj?.landmark || null,
                    city: addrObj?.city || null,
                    pincode: addrObj?.pincode || null,
                    latitude: addrObj?.latitude || null,
                    longitude: addrObj?.longitude || null
                },
                order_details: {
                    package_name: 'Retail Order',
                    total_amount: ro.total_amount,
                    payment_method: ro.payment_method,
                    payment_status: ro.payment_status,
                    total_items: items.length,
                    items
                }
            };
        };

        for (const s of schedules) {
            if (isCancelledSchedule(s)) continue;
            const formatted = await formatScheduleData(s);
            if (s.status === 'delivered') {
                delivered.push(formatted);
                const hasReturnedItems = (s.DeliveryItems || []).some(i => i.return_status && i.return_status !== 'none');
                if (hasReturnedItems) {
                    returned.push({
                        ...formatted,
                        return_type: 'partial_item_return'
                    });
                }
            } else if (s.status === 'returned') {
                returned.push({
                    ...formatted,
                    return_type: 'full_order_return'
                });
            } else {
                pending.push(formatted);
            }
        }

        for (const r of retailOrders) {
            const formatted = formatRetailData(r);
            if (r.delivery_status === 'delivered') {
                delivered.push(formatted);
            } else if (r.delivery_status === 'returned') {
                returned.push({
                    ...formatted,
                    return_type: 'full_order_return'
                });
            } else {
                pending.push(formatted);
            }
        }

        const totalAssigned = pending.length + delivered.length + returned.filter(r => r.return_type === 'full_order_return').length;

        res.status(200).json({
            success: true,
            date,
            summary: {
                total_assigned: totalAssigned,
                pending_deliveries_count: pending.length,
                delivered_count: delivered.length,
                returned_orders_count: returned.filter(r => r.return_type === 'full_order_return' || r.status === 'returned').length,
                returned_items_count: returnedItemsCount
            },
            deliveries: {
                pending,
                delivered,
                returned
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/delivery/boy-returns (delivery role)
export const getDeliveryBoyReturns = async (req, res) => {
    try {
        const deliveryBoyId = req.user.id;
        const { date, from_date, to_date, status } = req.query;

        let scheduleWhere = { delivery_boy_id: deliveryBoyId };
        let itemWhere = { return_status: { [Op.ne]: 'none' } };

        if (status && status !== 'all') {
            itemWhere.return_status = status;
        }

        if (date) {
            scheduleWhere[Op.or] = [
                { actual_delivery_date: date },
                { scheduled_date: date }
            ];
        } else if (from_date && to_date) {
            scheduleWhere[Op.or] = [
                { actual_delivery_date: { [Op.between]: [from_date, to_date] } },
                { scheduled_date: { [Op.between]: [from_date, to_date] } }
            ];
        }

        const returnedItems = await DeliveryItem.findAll({
            where: itemWhere,
            include: [
                {
                    model: DeliverySchedule,
                    where: scheduleWhere,
                    include: [
                        { model: Subscription, include: [{ model: User, attributes: ['id', 'name', 'phone'] }, { model: Package }] },
                        { model: WaterSubscription, include: [{ model: User, attributes: ['id', 'name', 'phone'] }] }
                    ]
                },
                {
                    model: Product,
                    attributes: ['id', 'name', 'hindi_name', 'unit', 'image_url']
                }
            ],
            order: [['id', 'DESC']]
        });

        let retailWhere = { delivery_boy_id: deliveryBoyId, delivery_status: 'returned' };
        if (date) {
            retailWhere.delivery_date = date;
        } else if (from_date && to_date) {
            retailWhere.delivery_date = { [Op.between]: [from_date, to_date] };
        }
        const returnedRetail = await RetailOrder.findAll({
            where: retailWhere,
            include: [
                { model: User, attributes: ['id', 'name', 'phone'] },
                { model: Address },
                { model: RetailOrderItem, as: 'Items', include: [{ model: Product }] }
            ],
            order: [['id', 'DESC']]
        });

        res.status(200).json({
            success: true,
            total_returned_items: returnedItems.length,
            total_returned_retail_orders: returnedRetail.length,
            returned_subscription_items: returnedItems,
            returned_retail_orders: returnedRetail
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
