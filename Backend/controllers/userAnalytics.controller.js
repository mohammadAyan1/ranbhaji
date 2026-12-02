import { User, Subscription, SubscriptionItem, Package, RetailOrder, RetailOrderItem, Product, WaterSubscription, DeliverySchedule, DeliveryItem, ScheduleSeasonalSelection, Batch, Address, WalletTransaction, UserWaterDiscount, PackageFixedItem, PackageSeasonalPool, PackageSeasonalConfig, MissedProductLog, ReturnedProductLog } from "../models/index.js";
import { Op } from "sequelize";
import bcrypt from "bcryptjs";
import { invalidateBatchDemandCache } from "./batch.controller.js";
import { syncBatchDemand } from "./workerTask.controller.js";
import { getDeliveryTypeInfo, calculateSubscriptionPayableAmount } from "../utils/deliveryType.js";

// GET /api/admin/user-analytics/users
export const getAllUsers = async (req, res) => {
    try {
        const users = await User.findAll({
            attributes: ['id', 'name', 'phone', 'email', 'role', 'status', 'wallet_balance', 'due_amount', 'actual_password', 'discount_percentage'],
            include: [{ model: UserWaterDiscount, as: 'WaterDiscounts', attributes: ['id', 'bottles_count', 'discount_percentage'] }],
            order: [['created_at', 'DESC']]
        });
        res.status(200).json({ success: true, users });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/admin/user-analytics/users
export const createUser = async (req, res) => {
    try {
        const { name, phone, email, password, role, delivery_zones } = req.body;
        
        // Basic check if user exists
        const existing = await User.findOne({ where: { phone } });
        if (existing) {
            return res.status(400).json({ success: false, message: "User with this phone already exists." });
        }

        const password_hash = await bcrypt.hash(password, 10);

        const newUser = await User.create({
            name,
            phone,
            email,
            actual_password: password,
            password_hash,
            role: role || 'user',
            status: 'active',
            is_verified: true,
            delivery_zones: role === 'delivery' ? delivery_zones : null
        });

        res.status(201).json({ success: true, message: "User created successfully", user: newUser });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/admin/user-analytics/users/:id/status
export const updateUserStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        
        const user = await User.findByPk(id);
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        user.status = status;
        await user.save();

        // Invalidate demand cache & auto-sync active batch demands immediately
        try {
            invalidateBatchDemandCache();
            const activeBatches = await Batch.findAll({
                where: { status: 'active', is_deleted: false },
                attributes: ['id']
            });
            await Promise.all(activeBatches.map(b =>
                syncBatchDemand(b.id, { force: true, emitSocket: true }).catch(err => console.error("Auto syncBatchDemand error:", err))
            ));
            if (req.app && req.app.get('io')) {
                req.app.get('io').emit('demand:update', { timestamp: new Date() });
                req.app.get('io').emit('production:update', { timestamp: new Date() });
            }
        } catch (syncErr) {
            console.error("Demand sync error on user status update:", syncErr);
        }

        res.status(200).json({ success: true, message: "Status updated", user });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/admin/user-analytics/users/:id/role
export const updateUserRole = async (req, res) => {
    try {
        const { id } = req.params;
        const { role } = req.body;
        
        const user = await User.findByPk(id);
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        user.role = role;
        await user.save();

        res.status(200).json({ success: true, message: "Role updated", user });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/admin/user-analytics/users/:id OR /api/admin/users/:id
export const updateUser = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, phone, email, password, role, delivery_zones } = req.body;

        const user = await User.findByPk(id);
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        // If phone changed, check uniqueness
        if (phone && phone !== user.phone) {
            const existing = await User.findOne({ where: { phone, id: { [Op.ne]: id } } });
            if (existing) {
                return res.status(400).json({ success: false, message: "Phone number is already registered with another user." });
            }
            user.phone = phone;
        }

        if (name !== undefined) user.name = name;
        if (email !== undefined) user.email = email || null;
        if (role !== undefined) user.role = role;
        if (delivery_zones !== undefined) user.delivery_zones = delivery_zones;

        if (password && password.trim() !== "") {
            user.actual_password = password.trim();
            user.password_hash = await bcrypt.hash(password.trim(), 10);
        }

        await user.save();

        res.status(200).json({
            success: true,
            message: "User details updated successfully",
            user: {
                id: user.id,
                name: user.name,
                phone: user.phone,
                email: user.email,
                role: user.role,
                status: user.status,
                actual_password: user.actual_password,
                wallet_balance: user.wallet_balance,
                discount_percentage: user.discount_percentage,
                delivery_zones: user.delivery_zones
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/admin/user-analytics/users/:id/discount
export const updateUserDiscount = async (req, res) => {
    try {
        const { id } = req.params;
        const { discount_percentage } = req.body;
        
        const discount = parseFloat(discount_percentage);
        if (isNaN(discount) || discount < 0 || discount > 100) {
            return res.status(400).json({ success: false, message: "Discount percentage must be between 0 and 100" });
        }

        const user = await User.findByPk(id);
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        user.discount_percentage = discount;
        await user.save();

        res.status(200).json({ success: true, message: `Discount updated to ${discount}% successfully`, user });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/user-analytics/users/:id/water-discounts
export const getUserWaterDiscounts = async (req, res) => {
    try {
        const { id } = req.params;
        const discounts = await UserWaterDiscount.findAll({
            where: { user_id: id },
            include: [{
                model: Product,
                as: 'Product',
                attributes: ['id', 'name', 'hindi_name', 'selling_price_per_gm', 'unit', 'status', 'water_capacity_liters']
            }],
            order: [['product_id', 'ASC'], ['bottles_count', 'ASC']]
        });
        res.status(200).json({ success: true, discounts });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/admin/user-analytics/users/:id/water-discounts
export const createUserWaterDiscount = async (req, res) => {
    try {
        const { id } = req.params;
        const { product_id, bottles_count, discount_percentage } = req.body;

        const productId = parseInt(product_id, 10);
        const bottles = parseInt(bottles_count, 10);
        const discount = parseFloat(discount_percentage);

        if (isNaN(productId) || productId < 1) {
            return res.status(400).json({ success: false, message: "Please select a valid water product." });
        }

        if (isNaN(bottles) || bottles < 1) {
            return res.status(400).json({ success: false, message: "Bottle count must be an integer of at least 1." });
        }

        if (isNaN(discount) || discount < 0 || discount > 100) {
            return res.status(400).json({ success: false, message: "Discount percentage must be between 0% and 100%." });
        }

        const user = await User.findByPk(id);
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found." });
        }

        // Validate that selected product is an active water product
        const product = await Product.findByPk(productId);
        if (!product || (product.category || '').toLowerCase().trim() !== 'water' || product.status !== 'active') {
            return res.status(400).json({ success: false, message: "Selected product is not an active water product." });
        }

        // Check if discount tier for this (user_id, product_id, bottles_count) already exists
        const existing = await UserWaterDiscount.findOne({
            where: { user_id: id, product_id: productId, bottles_count: bottles }
        });

        if (existing) {
            return res.status(400).json({
                success: false,
                message: `Discount for "${product.name}" with ${bottles} bottle${bottles > 1 ? 's' : ''} already exists (${parseFloat(existing.discount_percentage)}%). Duplicate tiers for the same product and bottle count are not allowed.`
            });
        }

        const newDiscount = await UserWaterDiscount.create({
            user_id: id,
            product_id: productId,
            bottles_count: bottles,
            discount_percentage: discount
        });

        const allDiscounts = await UserWaterDiscount.findAll({
            where: { user_id: id },
            include: [{
                model: Product,
                as: 'Product',
                attributes: ['id', 'name', 'hindi_name', 'selling_price_per_gm', 'unit', 'status', 'water_capacity_liters']
            }],
            order: [['product_id', 'ASC'], ['bottles_count', 'ASC']]
        });

        res.status(201).json({
            success: true,
            message: `Water discount of ${discount}% for "${product.name}" (${bottles} bottle${bottles > 1 ? 's' : ''}) created successfully!`,
            discount: newDiscount,
            discounts: allDiscounts
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// DELETE /api/admin/user-analytics/users/:id/water-discounts/:discountId
export const deleteUserWaterDiscount = async (req, res) => {
    try {
        const { id, discountId } = req.params;
        const discount = await UserWaterDiscount.findOne({
            where: { id: discountId, user_id: id }
        });

        if (!discount) {
            return res.status(404).json({ success: false, message: "Water discount tier not found." });
        }

        await discount.destroy();

        const allDiscounts = await UserWaterDiscount.findAll({
            where: { user_id: id },
            include: [{
                model: Product,
                as: 'Product',
                attributes: ['id', 'name', 'hindi_name', 'selling_price_per_gm', 'unit', 'status', 'water_capacity_liters']
            }],
            order: [['product_id', 'ASC'], ['bottles_count', 'ASC']]
        });

        res.status(200).json({
            success: true,
            message: "Water discount tier removed successfully.",
            discounts: allDiscounts
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/user-analytics/:userId
export const getUserAnalytics = async (req, res) => {
    try {
        const userId = req.params.userId;

        // Fetch User Info
        const user = await User.findByPk(userId, { attributes: ['id', 'name', 'phone', 'actual_password', 'discount_percentage', 'wallet_balance', 'due_amount', 'email'] });
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        // Fetch User Addresses
        const addresses = await Address.findAll({
            where: { user_id: userId },
            order: [['is_default', 'DESC'], ['id', 'DESC']]
        });

        // 1. Fetch Subscriptions (Packages)
        const subscriptions = await Subscription.findAll({
            where: { 
                user_id: userId,
                status: { [Op.in]: ['active', 'paused', 'completed'] }
            },
            include: [
                {
                    model: Package,
                    include: [
                        { model: PackageFixedItem, as: 'FixedItems', include: [{ model: Product }] },
                        { model: PackageSeasonalPool, as: 'SeasonalPool', include: [{ model: Product }] },
                        { model: PackageSeasonalConfig, as: 'SeasonalConfig' }
                    ]
                },
                { model: SubscriptionItem, as: 'Items', include: [{ model: Product }] },
                { model: Batch }
            ]
        });

        // 2. Fetch Water Subscriptions
        const waterSubscriptions = await WaterSubscription.findAll({
            where: { user_id: userId },
            include: [{ model: Batch }, { model: Product, as: 'Product' }]
        });

        // 2.5. Fetch Water Discounts
        const waterDiscounts = await UserWaterDiscount.findAll({
            where: { user_id: userId },
            include: [{
                model: Product,
                as: 'Product',
                attributes: ['id', 'name', 'hindi_name', 'selling_price_per_gm', 'unit', 'status', 'water_capacity_liters']
            }],
            order: [['product_id', 'ASC'], ['bottles_count', 'ASC']]
        });

        // 3. Fetch Retail Orders
        const retailOrders = await RetailOrder.findAll({
            where: { user_id: userId },
            include: [
                { model: RetailOrderItem, as: 'Items', include: [{ model: Product }] }
            ],
            order: [['created_at', 'DESC']]
        });

        // Aggregation Maps
        const packageStats = {}; // To group by package id and count renewals
        const productTotalStats = {}; // To aggregate total product quantities
        const subFixedMap = {}; // To track subscription customized fixed items

        const addProductStat = (product, qty, type) => {
            if (!product) return;
            const pId = product.id;
            if (!productTotalStats[pId]) {
                productTotalStats[pId] = {
                    id: pId,
                    name: product.name,
                    unit: product.unit,
                    category: product.category,
                    totalQty: 0,
                    retailQty: 0,
                    packageQty: 0
                };
            }
            productTotalStats[pId].totalQty += qty;
            if (type === 'retail') {
                productTotalStats[pId].retailQty += qty;
            } else if (type === 'package') {
                productTotalStats[pId].packageQty += qty;
            }
        };

        // Process Subscriptions (Veg/Fruit)
        subscriptions.forEach(sub => {
            const pkg = sub.Package;
            if (pkg) {
                if (!subFixedMap[sub.id]) subFixedMap[sub.id] = {};
                if (sub.Items && sub.Items.length > 0) {
                    sub.Items.forEach(item => {
                        if (item.is_fixed) {
                            subFixedMap[sub.id][item.product_id] = parseFloat(item.qty_gm || 0);
                        }
                    });
                }
                if (!packageStats[pkg.id]) {
                    const margin = parseFloat(pkg.margin_percent || 0);
                    const packagePrice = parseFloat(pkg.price || sub.price || 0);
                    const servicesCount = parseInt(pkg.services_per_month || sub.services_per_month || 1);
                    const perServiceSellingPrice = servicesCount > 0 ? (packagePrice / servicesCount) : 0;
                    const perServiceBudget = (1 + margin / 100) > 0 ? (perServiceSellingPrice / (1 + margin / 100)) : perServiceSellingPrice;

                    const fixedItemsList = (pkg.FixedItems || []).filter(fi => fi.Product).map(fi => ({
                        product_id: fi.product_id,
                        name: fi.Product?.name,
                        hindi_name: fi.Product?.hindi_name,
                        unit: fi.Product?.unit || 'gm',
                        qty_gm: parseFloat(fi.default_qty_gm || 0),
                        purchase_price_per_gm: fi.purchase_price_per_gm != null ? parseFloat(fi.purchase_price_per_gm) : parseFloat(fi.Product?.purchase_price_per_gm || 0)
                    }));

                    const seasonalPoolList = (pkg.SeasonalPool || []).filter(sp => sp.Product && sp.Product.status === 'active').map(sp => ({
                        product_id: sp.product_id,
                        name: sp.Product?.name,
                        hindi_name: sp.Product?.hindi_name,
                        unit: sp.Product?.unit || 'gm',
                        purchase_price_per_gm: sp.purchase_price_per_gm != null ? parseFloat(sp.purchase_price_per_gm) : parseFloat(sp.Product?.purchase_price_per_gm || 0),
                        min_qty: sp.Product?.min_retail_qty || 100
                    }));

                    packageStats[pkg.id] = {
                        sub_id: sub.id,
                        id: pkg.id,
                        name: pkg.name,
                        package_price: packagePrice,
                        margin_percent: margin,
                        services_per_month: servicesCount,
                        per_service_price: perServiceSellingPrice,
                        type: 'Veg/Fruit Package',
                        renewals: 0,
                        status: sub.status,
                        batch: sub.Batch ? sub.Batch.name : null,
                        batch_id: sub.batch_id,
                        is_water: false,
                        history: [],
                        deliveries: [],
                        servings: [],
                        seasonal_config: {
                            per_service_budget: perServiceBudget,
                            per_service_price: perServiceSellingPrice,
                            package_price: packagePrice,
                            margin_percent: margin,
                            services_per_month: servicesCount,
                            max_select_count: pkg.SeasonalConfig?.max_select_count || 0,
                            fixed_items: fixedItemsList,
                            seasonal_pool: seasonalPoolList
                        },
                        items: {}
                    };
                }
                if (sub.status === 'active' || sub.status === 'paused') {
                    packageStats[pkg.id].status = sub.status;
                    packageStats[pkg.id].sub_id = sub.id;
                    packageStats[pkg.id].batch = sub.Batch ? sub.Batch.name : null;
                    packageStats[pkg.id].batch_id = sub.batch_id;
                    if (sub.price) {
                        packageStats[pkg.id].package_price = parseFloat(sub.price);
                        const sc = packageStats[pkg.id].services_per_month || 1;
                        packageStats[pkg.id].per_service_price = packageStats[pkg.id].package_price / sc;
                        if (packageStats[pkg.id].seasonal_config) {
                            packageStats[pkg.id].seasonal_config.package_price = packageStats[pkg.id].package_price;
                            packageStats[pkg.id].seasonal_config.per_service_price = packageStats[pkg.id].per_service_price;
                        }
                    }
                }
                packageStats[pkg.id].renewals += 1;
                packageStats[pkg.id].history.push(sub.created_at || sub.createdAt);

                // Process Items inside this subscription
                if (sub.Items && sub.Items.length > 0) {
                    sub.Items.forEach(item => {
                        if (item.Product) {
                            // Add to package stats
                            if (!packageStats[pkg.id].items[item.Product.id]) {
                                packageStats[pkg.id].items[item.Product.id] = {
                                    name: item.Product.name,
                                    unit: item.Product.unit,
                                    qtyPerService: parseFloat(item.qty_gm || 0)
                                };
                            }
                            
                            // Add to total stats (multiplying by total services per month isn't perfect for exact quantities because they might miss deliveries, but represents what they "purchased" via subscription.
                            // To be exact on what was ordered/delivered, we should use DeliveryItems. But let's use the requested "services ki sare product ka name aur quantity show karao" -> This means total qty * services completed? 
                            // Or maybe just show how much they got per service.
                            // To get exact total quantity delivered via package, we will query DeliveryItems below.
                        }
                    });
                }
            }
        });

        // Process Water Subscriptions
        waterSubscriptions.forEach(wSub => {
            const key = 'water_' + wSub.water_type;
            if (!packageStats[key]) {
                packageStats[key] = {
                    sub_id: wSub.id,
                    id: key,
                    name: `Water Subscription (${wSub.water_type})`,
                    type: 'Water',
                    renewals: 0,
                    status: wSub.status,
                    batch: wSub.Batch ? wSub.Batch.name : null,
                    batch_id: wSub.batch_id,
                    is_water: true,
                    container: wSub.container,
                    frequency: wSub.frequency,
                    history: [],
                    deliveries: [],
                    items: {
                        [wSub.id]: {
                            name: `${wSub.water_type} Water`,
                            unit: 'bottle',
                            qtyPerService: 1
                        }
                    }
                };
            }
            if (wSub.status === 'active' || wSub.status === 'paused') {
                packageStats[key].status = wSub.status;
                packageStats[key].sub_id = wSub.id;
                packageStats[key].batch = wSub.Batch ? wSub.Batch.name : null;
                packageStats[key].batch_id = wSub.batch_id;
            }
            packageStats[key].renewals += 1;
            packageStats[key].history.push(wSub.created_at || wSub.createdAt);
        });

        // Process Retail Orders for totals and timeline
        const retailHistory = [];
        retailOrders.forEach(order => {
            const date = order.created_at;
            const items = [];
            
            if (order.Items && order.Items.length > 0) {
                order.Items.forEach(item => {
                    if (item.Product) {
                        const qty = parseFloat(item.quantity || 0);
                        items.push({
                            name: item.Product.name,
                            qty: qty,
                            unit: item.Product.unit,
                            category: item.Product.category
                        });
                        if (order.delivery_status === 'delivered') {
                            const deliveredQty = (item.packed_qty !== null && item.packed_qty !== undefined)
                                ? parseFloat(item.packed_qty)
                                : qty;
                            if (deliveredQty > 0) {
                                addProductStat(item.Product, deliveredQty, 'retail');
                            }
                        }
                    }
                });
            }

            if (items.length > 0) {
                retailHistory.push({
                    orderId: order.id,
                    date: date,
                    totalAmount: order.total_amount,
                    subtotal: order.subtotal,
                    delivery_charge: order.delivery_charge,
                    discount_percent: parseFloat(order.discount_percent || 0),
                    discount_amount: parseFloat(order.discount_amount || 0),
                    payment_method: order.payment_method,
                    payment_status: order.payment_status,
                    status: order.delivery_status,
                    items: items
                });
            }
        });

        // 3.5. Fetch debit and adjustment credit wallet transactions linked to delivery schedules
        const scheduleTxns = await WalletTransaction.findAll({
            where: {
                user_id: userId,
                reference_id: { [Op.ne]: null }
            }
        });
        const debitedMap = {};
        scheduleTxns.forEach(t => {
            const refKey = String(t.reference_id);
            const amt = parseFloat(t.amount || 0);
            if (!debitedMap[refKey]) {
                debitedMap[refKey] = {
                    amount: t.type === 'debit' ? amt : -amt,
                    created_at: t.created_at,
                    txn_id: t.id,
                    count: t.type === 'debit' ? 1 : 0
                };
            } else {
                debitedMap[refKey].amount += (t.type === 'debit' ? amt : -amt);
                if (t.type === 'debit') debitedMap[refKey].count += 1;
            }
        });
        Object.keys(debitedMap).forEach(k => {
            debitedMap[k].amount = Math.max(0, Math.round(debitedMap[k].amount * 100) / 100);
            if (debitedMap[k].count === 0) {
                delete debitedMap[k];
            }
        });

        // To get accurate "Package Quantity" ever ordered by this user, we must check DeliveryItems and ScheduleSeasonalSelections
        // attached to this user's DeliverySchedules.
        const [userMissedLogs, userReturnedLogs] = await Promise.all([
            MissedProductLog.findAll({
                where: { user_id: userId },
                include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit'] }]
            }),
            ReturnedProductLog.findAll({
                where: { user_id: userId },
                include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit'] }]
            })
        ]);

        const deliverySchedules = await DeliverySchedule.findAll({
            where: {
                [Op.or]: [
                    { '$Subscription.user_id$': userId },
                    { '$WaterSubscription.user_id$': userId }
                ]
            },
            include: [
                { model: Subscription, required: false, attributes: ['id', 'package_id'] },
                { model: WaterSubscription, required: false, attributes: ['id', 'water_type'] },
                { model: DeliveryItem, as: 'DeliveryItems', include: [{ model: Product }] },
                { model: ScheduleSeasonalSelection, as: 'SeasonalSelections', include: [{ model: Product }] }
            ],
            order: [
                ['scheduled_date', 'ASC'],
                ['id', 'ASC']
            ]
        });

        deliverySchedules.forEach(schedule => {
            const matchingMissedLogs = userMissedLogs.filter(l => l.next_schedule_date === schedule.scheduled_date);
            const matchingReturnedLogs = userReturnedLogs.filter(l => l.next_schedule_date === schedule.scheduled_date);
            const nonZeroSchedItems = (schedule.DeliveryItems || []).filter(di => parseFloat(di.qty_gm || 0) > 0);
            const onlyMissed = nonZeroSchedItems.length > 0 && matchingMissedLogs.length > 0 &&
                nonZeroSchedItems.every(di => matchingMissedLogs.some(ml => ml.product_id === di.product_id));

            const typeInfo = getDeliveryTypeInfo(schedule, {
                matchingMissedLogs,
                matchingReturnedLogs,
                onlyMissedItemsInSchedule: onlyMissed
            });
            const isMissingDelivery = typeInfo.is_missing_delivery;

            if (schedule.status === 'delivered') {
                if (schedule.DeliveryItems && schedule.DeliveryItems.length > 0) {
                    schedule.DeliveryItems.forEach(item => {
                        if (item.Product) {
                            const deliveredQty = (item.packed_qty !== null && item.packed_qty !== undefined)
                                ? parseFloat(item.packed_qty)
                                : parseFloat(item.qty_gm || 0);
                            if (deliveredQty > 0) {
                                addProductStat(item.Product, deliveredQty, 'package');
                            }
                        }
                    });
                } else if (schedule.SeasonalSelections && schedule.SeasonalSelections.length > 0) {
                    schedule.SeasonalSelections.forEach(sel => {
                        if (sel.Product && parseFloat(sel.qty_gm || 0) > 0) {
                            addProductStat(sel.Product, parseFloat(sel.qty_gm || 0), 'package');
                        }
                    });
                }
            }

            // Track all servings for Admin
            const deliveryDate = schedule.scheduled_date || schedule.actual_delivery_date;
            if (schedule.Subscription && schedule.Subscription.package_id) {
                const pkgId = schedule.Subscription.package_id;
                if (packageStats[pkgId]) {
                    const templateFixedItems = packageStats[pkgId]?.seasonal_config?.fixed_items || [];
                    const fixedProductIds = new Set(templateFixedItems.map(fi => fi.product_id));

                    let fixedList = [];
                    let seasonalList = [];

                    if (schedule.DeliveryItems && schedule.DeliveryItems.length > 0) {
                        fixedList = templateFixedItems.map(tfi => {
                            const match = schedule.DeliveryItems.find(di => di.product_id === tfi.product_id);
                            return {
                                product_id: tfi.product_id,
                                name: match?.Product?.name || tfi.name || 'Item',
                                hindi_name: match?.Product?.hindi_name || tfi.hindi_name,
                                qty_gm: match ? parseFloat(match.qty_gm || 0) : 0,
                                unit: match?.Product?.unit || tfi.unit || 'gm',
                                purchase_price_per_gm: match?.Product?.purchase_price_per_gm ?? tfi.purchase_price_per_gm
                            };
                        });

                        seasonalList = schedule.DeliveryItems
                            .filter(di => !fixedProductIds.has(di.product_id) && parseFloat(di.qty_gm || 0) > 0)
                            .map(di => ({
                                product_id: di.product_id,
                                name: di.Product?.name || 'Seasonal Item',
                                hindi_name: di.Product?.hindi_name,
                                qty_gm: parseFloat(di.qty_gm || 0),
                                unit: di.Product?.unit || 'gm',
                                purchase_price_per_gm: di.Product?.purchase_price_per_gm
                            }));
                    } else if (schedule.SeasonalSelections && schedule.SeasonalSelections.length > 0) {
                        const selMap = {};
                        schedule.SeasonalSelections.forEach(s => {
                            selMap[s.product_id] = parseFloat(s.qty_gm || 0);
                        });

                        fixedList = templateFixedItems.map(tfi => {
                            let qty = tfi.qty_gm;
                            if (selMap[tfi.product_id] !== undefined) {
                                qty = selMap[tfi.product_id];
                            } else if (subFixedMap[schedule.subscription_id]?.[tfi.product_id] !== undefined) {
                                qty = subFixedMap[schedule.subscription_id][tfi.product_id];
                            }
                            return {
                                product_id: tfi.product_id,
                                name: tfi.name || 'Item',
                                hindi_name: tfi.hindi_name,
                                qty_gm: qty,
                                unit: tfi.unit || 'gm',
                                purchase_price_per_gm: tfi.purchase_price_per_gm
                            };
                        });

                        seasonalList = schedule.SeasonalSelections
                            .filter(sel => !fixedProductIds.has(sel.product_id) && parseFloat(sel.qty_gm || 0) > 0)
                            .map(sel => ({
                                product_id: sel.product_id,
                                name: sel.Product?.name || 'Seasonal Item',
                                hindi_name: sel.Product?.hindi_name,
                                qty_gm: parseFloat(sel.qty_gm || 0),
                                unit: sel.Product?.unit || 'gm',
                                purchase_price_per_gm: sel.Product?.purchase_price_per_gm
                            }));
                    } else {
                        fixedList = templateFixedItems.map(tfi => {
                            let qty = tfi.qty_gm;
                            if (subFixedMap[schedule.subscription_id]?.[tfi.product_id] !== undefined) {
                                qty = subFixedMap[schedule.subscription_id][tfi.product_id];
                            }
                            return {
                                product_id: tfi.product_id,
                                name: tfi.name || 'Item',
                                hindi_name: tfi.hindi_name,
                                qty_gm: qty,
                                unit: tfi.unit || 'gm',
                                purchase_price_per_gm: tfi.purchase_price_per_gm
                            };
                        });
                        seasonalList = [];
                    }

                    if (!packageStats[pkgId].servings) {
                        packageStats[pkgId].servings = [];
                    }
                    const debitedInfo = debitedMap[String(schedule.id)];

                    // Compute effective payable amount (handles partial deliveries / prepaid missing & return deliveries)
                    let alreadyPaidOnSource = 0;
                    if (isMissingDelivery && matchingMissedLogs.length > 0) {
                        const sourceIds = [...new Set(matchingMissedLogs.map(l => l.source_id).filter(Boolean))];
                        sourceIds.forEach(sid => {
                            if (debitedMap[String(sid)]) alreadyPaidOnSource += debitedMap[String(sid)].amount;
                        });
                    }
                    let alreadyPaidOnReturnOriginal = false;
                    if (typeInfo.is_returned_serving && matchingReturnedLogs.length > 0) {
                        const retDates = [...new Set(matchingReturnedLogs.map(l => l.returned_date).filter(Boolean))];
                        alreadyPaidOnReturnOriginal = deliverySchedules.some(ds =>
                            ds.subscription_id === schedule.subscription_id &&
                            retDates.includes(ds.scheduled_date) &&
                            Boolean(debitedMap[String(ds.id)])
                        );
                    }

                    const pkgMargin = parseFloat(packageStats[pkgId]?.margin_percent || 0);
                    const pkgPerService = parseFloat(packageStats[pkgId]?.per_service_price || 0);
                    const payableInfo = calculateSubscriptionPayableAmount({
                        deliveryType: typeInfo.delivery_type,
                        perServiceAmount: pkgPerService,
                        marginPercent: pkgMargin,
                        deliveryItems: schedule.DeliveryItems || [],
                        alreadyPaidOnSource,
                        alreadyPaidOnReturnOriginal
                    });

                    packageStats[pkgId].servings.push({
                        id: schedule.id,
                        subscription_id: schedule.subscription_id,
                        scheduled_date: schedule.scheduled_date,
                        actual_delivery_date: schedule.actual_delivery_date,
                        date: schedule.scheduled_date || deliveryDate,
                        status: schedule.status,
                        is_locked: isMissingDelivery ? true : schedule.is_locked,
                        is_missing_delivery: isMissingDelivery,
                        is_returned_serving: typeInfo.is_returned_serving,
                        has_missing_items: typeInfo.has_missing_items,
                        has_returned_items: typeInfo.has_returned_items,
                        delivery_type: typeInfo.delivery_type,
                        delivery_type_label: typeInfo.delivery_type_label,
                        payable_amount: payableInfo.payableAmount,
                        per_service_amount: payableInfo.perServiceAmount,
                        is_partial_delivery: payableInfo.isPartialDelivery,
                        delivered_items_count: payableInfo.deliveredItemsCount,
                        total_items_count: payableInfo.totalNonZeroItems,
                        missed_items_details: isMissingDelivery ? (schedule.DeliveryItems || []).filter(di => parseFloat(di.qty_gm || 0) > 0).map(di => ({
                            product_id: di.product_id,
                            name: di.Product?.name || 'Item',
                            hindi_name: di.Product?.hindi_name,
                            qty_gm: parseFloat(di.qty_gm || 0),
                            unit: di.Product?.unit || 'gm'
                        })) : [],
                        returned_items_details: typeInfo.is_returned_serving ? (schedule.DeliveryItems || []).filter(di => parseFloat(di.qty_gm || 0) > 0).map(di => ({
                            product_id: di.product_id,
                            name: di.Product?.name || 'Item',
                            hindi_name: di.Product?.hindi_name,
                            qty_gm: parseFloat(di.qty_gm || 0),
                            unit: di.Product?.unit || 'gm'
                        })) : [],
                        delivery_time_slot: schedule.delivery_time_slot,
                        fixed_items: fixedList,
                        seasonal_items: seasonalList,
                        is_debited: !!debitedInfo,
                        debited_amount: debitedInfo ? debitedInfo.amount : null,
                        debited_at: debitedInfo ? debitedInfo.created_at : null,
                        debited_txn_id: debitedInfo ? debitedInfo.txn_id : null
                    });
                }
            } else if (schedule.WaterSubscription && schedule.WaterSubscription.water_type) {
                const key = 'water_' + schedule.WaterSubscription.water_type;
                if (packageStats[key]) {
                    if (!packageStats[key].servings) {
                        packageStats[key].servings = [];
                    }
                    const debitedInfo = debitedMap[String(schedule.id)];
                    packageStats[key].servings.push({
                        id: schedule.id,
                        water_subscription_id: schedule.water_subscription_id,
                        scheduled_date: schedule.scheduled_date,
                        actual_delivery_date: schedule.actual_delivery_date,
                        date: schedule.scheduled_date || deliveryDate,
                        status: schedule.status,
                        is_locked: isMissingDelivery ? true : schedule.is_locked,
                        is_missing_delivery: isMissingDelivery,
                        is_returned_serving: typeInfo.is_returned_serving,
                        delivery_type: typeInfo.delivery_type,
                        delivery_type_label: typeInfo.delivery_type_label,
                        delivery_time_slot: schedule.delivery_time_slot,
                        is_debited: !!debitedInfo,
                        debited_amount: debitedInfo ? debitedInfo.amount : null,
                        debited_at: debitedInfo ? debitedInfo.created_at : null,
                        debited_txn_id: debitedInfo ? debitedInfo.txn_id : null
                    });
                }
            }

            // Track deliveries
            if (schedule.status === 'delivered') {
                const deliveryDate = schedule.scheduled_date || schedule.actual_delivery_date;
                if (schedule.Subscription && schedule.Subscription.package_id) {
                    const pkgId = schedule.Subscription.package_id;
                    if (packageStats[pkgId]) {
                        packageStats[pkgId].deliveries.push({
                            date: schedule.scheduled_date || deliveryDate,
                            actual_delivery_date: schedule.actual_delivery_date,
                            scheduled_date: schedule.scheduled_date,
                            status: schedule.status
                        });
                    }
                } else if (schedule.WaterSubscription && schedule.WaterSubscription.water_type) {
                    const key = 'water_' + schedule.WaterSubscription.water_type;
                    if (packageStats[key]) {
                        packageStats[key].deliveries.push({
                            date: schedule.scheduled_date || deliveryDate,
                            actual_delivery_date: schedule.actual_delivery_date,
                            scheduled_date: schedule.scheduled_date,
                            status: schedule.status
                        });
                    }
                }
            }
        });

        // Format data
        const packageData = Object.values(packageStats).map(p => {
            return {
                ...p,
                items: Object.values(p.items)
            };
        });

        const totalProductData = Object.values(productTotalStats).sort((a, b) => b.totalQty - a.totalQty);

        res.status(200).json({
            success: true,
            user,
            addresses,
            waterDiscounts,
            analytics: {
                packages: packageData,
                retailHistory: retailHistory,
                totalProducts: totalProductData
            }
        });

    } catch (error) {
        console.error("User Analytics Error:", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/user-analytics/customers-filtered
export const getFilteredCustomers = async (req, res) => {
    try {
        const { tab } = req.query; // 'active', 'subscribe', 'lost', 'retail', 'nonactive'
        const users = await User.findAll({
            where: { role: 'user' },
            attributes: ['id', 'name', 'phone', 'wallet_balance', 'created_at']
        });

        const subscriptions = await Subscription.findAll({ attributes: ['user_id', 'status'] });
        const retailOrders = await RetailOrder.findAll({ attributes: ['user_id'] });

        const userMap = new Map();
        users.forEach(u => userMap.set(u.id, { ...u.toJSON(), hasActiveSub: false, hasPastSub: false, retailCount: 0 }));

        subscriptions.forEach(sub => {
            if (userMap.has(sub.user_id)) {
                if (sub.status === 'active' || sub.status === 'paused') userMap.get(sub.user_id).hasActiveSub = true;
                else userMap.get(sub.user_id).hasPastSub = true;
            }
        });

        retailOrders.forEach(order => {
            if (userMap.has(order.user_id)) {
                userMap.get(order.user_id).retailCount++;
            }
        });

        let filtered = [];
        for (const [id, data] of userMap) {
            if (tab === 'active') {
                // Active = ALL customers
                filtered.push(data);
            } else if (tab === 'subscribe') {
                if (data.hasActiveSub && data.retailCount === 0) filtered.push(data);
            } else if (tab === 'lost') {
                if (!data.hasActiveSub && data.hasPastSub) filtered.push(data);
            } else if (tab === 'retail') {
                if (!data.hasActiveSub && !data.hasPastSub && data.retailCount > 0) filtered.push(data);
            } else if (tab === 'nonactive') {
                if (!data.hasActiveSub && !data.hasPastSub && data.retailCount === 0) filtered.push(data);
            } else {
                filtered.push(data);
            }
        }

        res.status(200).json({ success: true, customers: filtered });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/user-analytics/customer-profile/:id
export const getCustomerProfile = async (req, res) => {
    try {
        const { id } = req.params;

        // 1. Basic User Info
        const user = await User.findByPk(id, {
            attributes: ['id', 'name', 'phone', 'email', 'gender', 'wallet_balance', 'created_at', 'actual_password']
        });
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        // 2. Addresses
        const addresses = await Address.findAll({
            where: { user_id: id },
            order: [['id', 'DESC']]
        });

        // 3. Wallet Transactions
        const wallet_transactions = await WalletTransaction.findAll({
            where: { user_id: id },
            order: [['created_at', 'DESC']]
        });

        // 4. Retail Orders Stats
        const retailOrders = await RetailOrder.findAll({
            where: { user_id: id },
            order: [['created_at', 'ASC']]
        });
        const total_retail_orders = retailOrders.length;
        const first_retail_date = retailOrders.length > 0 ? retailOrders[0].created_at : null;

        // 5. Subscription Stats
        const subscriptions = await Subscription.findAll({
            where: { user_id: id },
            order: [['created_at', 'ASC']]
        });
        const total_subscriptions = subscriptions.length;
        const first_subscription_date = subscriptions.length > 0 ? subscriptions[0].created_at : null;

        // 6. Deliveries (Servings)
        const subIds = subscriptions.map(s => s.id);
        const waterSubscriptions = await WaterSubscription.findAll({
            where: { user_id: id },
            include: [
                { model: DeliverySchedule, as: 'Schedules', attributes: ['scheduled_date', 'status'] },
                { model: Product, as: 'Product' }
            ],
            order: [['created_at', 'DESC']]
        });

        const subscriptionsWithDetails = await Subscription.findAll({
            where: { user_id: id },
            include: [
                { model: Package, attributes: ['name', 'price'] },
                { model: DeliverySchedule, as: 'Schedules', attributes: ['scheduled_date', 'status'] }
            ],
            order: [['created_at', 'DESC']]
        });

        const waterSubIds = waterSubscriptions.map(s => s.id);

        const deliverySchedules = await DeliverySchedule.findAll({
            where: { 
                [Op.or]: [
                    { subscription_id: subIds },
                    { water_subscription_id: waterSubIds }
                ],
                status: 'delivered' 
            },
            include: [
                {
                    model: DeliveryItem,
                    as: 'DeliveryItems',
                    include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit'] }]
                }
            ]
        });

        const retailDeliveries = await RetailOrder.findAll({
            where: { user_id: id, delivery_status: 'delivered' },
            include: [
                {
                    model: RetailOrderItem,
                    as: 'Items',
                    include: [{ model: Product, attributes: ['id', 'name', 'hindi_name', 'unit'] }]
                }
            ]
        });

        const mergedDeliveries = [
            ...deliverySchedules.map(ds => ({
                id: `ds_${ds.id}`,
                scheduled_date: ds.scheduled_date,
                type: ds.subscription_id ? 'package' : 'water',
                DeliveryItems: ds.DeliveryItems.map(di => ({
                    id: di.id,
                    quantity: di.qty_gm,
                    Product: di.Product
                }))
            })),
            ...retailDeliveries.map(ro => ({
                id: `ro_${ro.id}`,
                scheduled_date: ro.delivery_date,
                type: 'retail',
                DeliveryItems: ro.Items.map(ri => ({
                    id: ri.id,
                    quantity: ri.quantity,
                    Product: ri.Product
                }))
            }))
        ];

        mergedDeliveries.sort((a, b) => new Date(a.scheduled_date) - new Date(b.scheduled_date));

        const first_serving_date = mergedDeliveries.length > 0 ? mergedDeliveries[0].scheduled_date : null;
        const last_serving_date = mergedDeliveries.length > 0 ? mergedDeliveries[mergedDeliveries.length - 1].scheduled_date : null;

        const waterDiscounts = await UserWaterDiscount.findAll({
            where: { user_id: id },
            include: [{
                model: Product,
                as: 'Product',
                attributes: ['id', 'name', 'hindi_name', 'selling_price_per_gm', 'unit', 'status', 'water_capacity_liters']
            }],
            order: [['product_id', 'ASC'], ['bottles_count', 'ASC']]
        });

        res.status(200).json({
            success: true,
            user,
            addresses,
            wallet_transactions,
            stats: {
                total_retail_orders,
                first_retail_date,
                total_subscriptions,
                first_subscription_date,
                first_serving_date,
                last_serving_date
            },
            deliveries: mergedDeliveries, // ordered by date ASC
            subscriptionsList: subscriptionsWithDetails,
            waterSubscriptionsList: waterSubscriptions,
            waterDiscounts
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: error.message });
    }
};
