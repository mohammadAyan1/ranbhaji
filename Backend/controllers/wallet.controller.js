import { sequelize } from "../confiq/db.js";
import { User, WalletTransaction, CreditLog, Subscription, DeliverySchedule, Package, WaterSubscription, Address, Product, Batch } from "../models/index.js";
import { Op } from "sequelize";
import bcrypt from "bcryptjs";
import { invalidateBatchDemandCache } from "./batch.controller.js";
import { syncBatchDemand } from "./workerTask.controller.js";

// GET /api/wallet
export const getWallet = async (req, res) => {
    try {
        const user = await User.findByPk(req.user.id, {
            attributes: ['wallet_balance', 'due_amount']
        });
        res.status(200).json({ success: true, wallet_balance: user.wallet_balance, due_amount: user.due_amount });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/add-funds (mock payment gateway)
export const addFunds = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { amount, payment_method } = req.body;
        if (!amount || amount <= 0) { await t.rollback(); return res.status(400).json({ success: false, message: "Valid amount required" }); }

        const user = await User.findByPk(req.user.id, { transaction: t });
        const newBalance = parseFloat(user.wallet_balance) + parseFloat(amount);
        await user.update({ wallet_balance: newBalance }, { transaction: t });
        await WalletTransaction.create({ user_id: user.id, amount, type: 'credit', reason: `Manual recharge via ${payment_method || 'wallet'}` }, { transaction: t });

        // Resume any auto-paused deliveries due to low balance
        const todayStr = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).split(" ")[0];
        const pausedDeliveries = await DeliverySchedule.findAll({
            where: { status: 'insufficient_balance', scheduled_date: { [Op.gte]: todayStr } },
            include: [
                { model: Subscription, as: 'Subscription', where: { user_id: req.user.id }, required: false, include: [Package] },
                { model: WaterSubscription, as: 'WaterSubscription', where: { user_id: req.user.id }, required: false }
            ],
            order: [['scheduled_date', 'ASC']],
            transaction: t
        });

        let availableToResume = newBalance;
        for (const sched of pausedDeliveries) {
            let cost = 0;
            if (sched.Subscription && sched.Subscription.Package) {
                cost = parseFloat(sched.Subscription.locked_price || sched.Subscription.Package.price) / sched.Subscription.Package.services_per_month;
            } else if (sched.WaterSubscription) {
                cost = parseFloat(sched.WaterSubscription.price_per_bottle);
            }

            if (cost > 0 && availableToResume >= cost) {
                await sched.update({ status: 'pending' }, { transaction: t });
                availableToResume -= cost;
            }
        }

        await t.commit();
        res.status(200).json({ success: true, message: "Funds added", wallet_balance: newBalance });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/wallet/transactions
export const getTransactions = async (req, res) => {
    try {
        const transactions = await WalletTransaction.findAll({
            where: { user_id: req.user.id },
            order: [['created_at', 'DESC']],
            limit: 50
        });
        res.status(200).json({ success: true, transactions });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/tomorrow-summary  (admin)
export const getTomorrowSummary = async (req, res) => {
    try {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const tomorrowStr = tomorrow.toISOString().split('T')[0];

        const schedules = await DeliverySchedule.findAll({
            where: { scheduled_date: tomorrowStr, status: 'pending' },
            include: [
                {
                    model: Subscription,
                    include: [{ model: User, attributes: ['id', 'name', 'phone'] }, { model: Package, attributes: ['name'] }]
                },
                {
                    model: WaterSubscription,
                    include: [{ model: User, attributes: ['id', 'name', 'phone'] }]
                }
            ]
        });

        const customerIds = [];
        const deliveries = [];

        for (const s of schedules) {
            let user = null;
            let packageName = "Unknown";

            if (s.Subscription) {
                user = s.Subscription.User;
                packageName = s.Subscription.Package?.name || "Standard Package";
                if (user) customerIds.push(user.id);
            } else if (s.WaterSubscription) {
                user = s.WaterSubscription.User;
                packageName = `${s.WaterSubscription.water_type} Water (${s.WaterSubscription.container})`;
                if (user) customerIds.push(user.id);
            }

            if (user) {
                deliveries.push({
                    user,
                    package: packageName,
                    schedule_id: s.id
                });
            }
        }

        const summary = {
            date: tomorrowStr,
            total_customers: new Set(customerIds).size,
            deliveries
        };

        res.status(200).json({ success: true, summary });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/user/:id/all-subscriptions
export const getUserSubscriptions = async (req, res) => {
    try {
        const user = await User.findByPk(req.params.id, {
            attributes: { exclude: ['password_hash'] },
            include: [
                { model: Subscription, include: [{ model: Package }, { model: Address }] },
                { model: WaterSubscription, include: [{ model: Address }, { model: Product, as: 'Product' }] }
            ]
        });
        if (!user) return res.status(404).json({ success: false, message: "User not found" });
        res.status(200).json({ success: true, user });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/users
export const getAllUsers = async (req, res) => {
    try {
        const users = await User.findAll({
            attributes: { exclude: ['password_hash'] },
            include: [{ model: Address }],
            order: [['created_at', 'DESC']]
        });
        res.status(200).json({ success: true, users });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/admin/users
export const createUser = async (req, res) => {
    try {
        const { name, phone, email, password, role } = req.body;

        if (!name || !phone || !password) {
            return res.status(400).json({ success: false, message: "Name, phone, and password are required" });
        }

        const existingUser = await User.findOne({ where: { phone } });
        if (existingUser) {
            return res.status(400).json({ success: false, message: "User with this phone already exists" });
        }

        const password_hash = await bcrypt.hash(password, 10);

        const newUser = await User.create({
            name,
            phone,
            email: email || null,
            password_hash,
            actual_password: password,
            role: role || 'user',
            is_verified: true, // Already verified if admin creates
            status: 'active'
        });

        res.status(201).json({ success: true, message: "User created successfully", user: newUser });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/admin/credit/:id/override
export const overrideCredit = async (req, res) => {
    try {
        const creditLog = await CreditLog.findByPk(req.params.id);
        if (!creditLog) return res.status(404).json({ success: false, message: "Credit log not found" });
        await creditLog.update({ admin_override: true });

        // Re-activate subscription if it was on hold
        const subscription = await Subscription.findOne({ where: { user_id: creditLog.user_id, status: 'paused' } });
        if (subscription) await subscription.update({ status: 'active' });

        res.status(200).json({ success: true, message: "Credit override applied, subscription re-activated" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/admin/users/:id/status
export const updateUserStatus = async (req, res) => {
    try {
        const { status } = req.body;
        const user = await User.findByPk(req.params.id);
        if (!user) return res.status(404).json({ success: false, message: "User not found" });
        await user.update({ status });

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

        res.status(200).json({ success: true, message: `User ${status}` });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/admin/users/:id/delivery-zones
export const assignDeliveryZones = async (req, res) => {
    try {
        const { zones } = req.body;
        const user = await User.findByPk(req.params.id);
        if (!user || user.role !== 'delivery') return res.status(404).json({ success: false, message: "Delivery boy not found" });

        await user.update({ delivery_zones: zones });
        res.status(200).json({ success: true, message: "Delivery zones updated" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// PATCH /api/admin/users/:id/dislikes
export const updateUserDislikes = async (req, res) => {
    try {
        const { disliked_products } = req.body;
        const user = await User.findByPk(req.params.id);
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        await user.update({ disliked_products: Array.isArray(disliked_products) ? disliked_products : [] });
        res.status(200).json({ success: true, message: "Preferences updated", disliked_products: user.disliked_products });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// POST /api/admin/users/:id/wallet/adjust
export const adjustUserWallet = async (req, res) => {
    const t = await sequelize.transaction();
    try {
        const { amount, type, reason, date, time } = req.body;
        const user = await User.findByPk(req.params.id, { transaction: t });

        if (!user) {
            await t.rollback();
            return res.status(404).json({ success: false, message: "User not found" });
        }

        if (!amount || amount <= 0) {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Valid amount required" });
        }

        if (type !== 'credit' && type !== 'debit') {
            await t.rollback();
            return res.status(400).json({ success: false, message: "Type must be credit or debit" });
        }

        let newBalance = parseFloat(user.wallet_balance || 0);
        let newDue = parseFloat(user.due_amount || 0);
        let val = parseFloat(amount);

        if (type === 'credit') {
            if (newDue > 0) {
                if (val >= newDue) {
                    val -= newDue;
                    newDue = 0;
                    newBalance += val;
                } else {
                    newDue -= val;
                }
            } else {
                newBalance += val;
            }
        } else if (type === 'debit') {
            newBalance -= val;
            if (newBalance < 0) {
                newDue += Math.abs(newBalance);
                newBalance = 0;
            }
        }

        await user.update({ wallet_balance: newBalance, due_amount: newDue }, { transaction: t });

        let photo_url = null;
        if (req.file) {
            photo_url = `/uploads/${req.file.filename}`;
        }

        const txnPayload = {
            user_id: user.id,
            amount: parseFloat(amount),
            type,
            reason: reason || `Admin manual adjustment (${type})`,
            photo_url
        };

        if (date) {
            const dateParts = date.split('-').map(Number);
            const now = new Date();
            let hours = now.getHours();
            let minutes = now.getMinutes();
            let seconds = now.getSeconds();

            if (time && typeof time === 'string' && time.includes(':')) {
                const timeParts = time.split(':').map(Number);
                hours = !isNaN(timeParts[0]) ? timeParts[0] : 0;
                minutes = !isNaN(timeParts[1]) ? timeParts[1] : 0;
                seconds = 0;
            }

            txnPayload.created_at = new Date(dateParts[0], dateParts[1] - 1, dateParts[2], hours, minutes, seconds);
        }

        const transaction = await WalletTransaction.create(txnPayload, { transaction: t });

        await t.commit();
        res.status(200).json({ success: true, message: "Wallet adjusted successfully", transaction, wallet_balance: newBalance, due_amount: newDue });
    } catch (error) {
        await t.rollback();
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/users/:id/wallet/transactions
export const getUserWalletTransactions = async (req, res) => {
    try {
        const transactions = await WalletTransaction.findAll({
            where: { user_id: req.params.id },
            order: [['created_at', 'DESC']]
        });
        res.status(200).json({ success: true, transactions });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/admin/wallets
export const getAdminWalletUsers = async (req, res) => {
    try {
        const users = await User.findAll({
            where: {
                role: 'user'
            },
            attributes: ['id', 'name', 'phone', 'email', 'wallet_balance', 'due_amount', 'postpaid_debt', 'status', 'created_at'],
            include: [
                {
                    model: WalletTransaction,
                    attributes: ['id', 'amount', 'type', 'reason', 'reference_id', 'photo_url', 'created_at'],
                    required: false
                }
            ],
            order: [
                ['updated_at', 'DESC'],
                [{ model: WalletTransaction }, 'created_at', 'DESC']
            ]
        });

        const walletUsers = users.filter(u =>
            (u.WalletTransactions && u.WalletTransactions.length > 0) ||
            parseFloat(u.wallet_balance || 0) !== 0 ||
            parseFloat(u.postpaid_debt || 0) !== 0
        ).map(u => {
            const txns = u.WalletTransactions || [];
            let totalCredit = 0;
            let totalDebit = 0;
            txns.forEach(t => {
                const amt = parseFloat(t.amount || 0);
                if (t.type === 'credit') totalCredit += amt;
                else if (t.type === 'debit') totalDebit += amt;
            });

            return {
                id: u.id,
                name: u.name,
                phone: u.phone,
                email: u.email,
                status: u.status,
                wallet_balance: parseFloat(u.wallet_balance || 0),
                due_amount: parseFloat(u.due_amount || 0),
                postpaid_debt: parseFloat(u.postpaid_debt || 0),
                created_at: u.created_at,
                total_credit: totalCredit,
                total_debit: totalDebit,
                total_transactions: txns.length,
                last_transaction: txns.length > 0 ? txns[0] : null,
                transactions: txns
            };
        });

        const stats = {
            total_users_with_wallet: walletUsers.length,
            total_wallet_balance: walletUsers.reduce((sum, u) => sum + u.wallet_balance, 0),
            total_credited: walletUsers.reduce((sum, u) => sum + u.total_credit, 0),
            total_debited: walletUsers.reduce((sum, u) => sum + u.total_debit, 0)
        };

        res.status(200).json({ success: true, users: walletUsers, stats });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

