import jwt from "jsonwebtoken";
import { User, TaskWorkerAssignment, BatchProductTask, Product, PushToken } from "../models/index.js";
import sendPushNotifications from "./sendPushNotification.js";

let ioInstance = null;
let cachedControllers = null;

export const setSocketIo = (io) => {
    ioInstance = io;
};

export const getSocketIo = () => ioInstance;

const getControllers = async () => {
    if (!cachedControllers) {
        const [workerCtrl, productCtrl] = await Promise.all([
            import("../controllers/workerTask.controller.js"),
            import("../controllers/product.controller.js")
        ]);
        cachedControllers = {
            ...workerCtrl,
            getProducts: productCtrl.getProducts
        };
    }
    return cachedControllers;
};

const invokeController = (controllerFn, socket, { params = {}, query = {}, body = {} } = {}) => {
    return new Promise((resolve) => {
        if (socket.authError) {
            return resolve({
                success: false,
                _httpStatus: socket.authError.type === "DEACTIVATED" ? 403 : 401,
                message: socket.authError.message
            });
        }
        if (!socket.user) {
            return resolve({
                success: false,
                _httpStatus: 401,
                message: "Authorization token is required"
            });
        }

        const fakeReq = {
            user: socket.user,
            params: params || {},
            query: query || {},
            body: body || {},
            app: {
                get: (key) => (key === "io" ? ioInstance : undefined)
            }
        };

        const fakeRes = {
            statusCode: 200,
            status(code) {
                this.statusCode = code;
                return this;
            },
            json(payload) {
                const status = this.statusCode || 200;
                if (payload && typeof payload === "object" && !Array.isArray(payload)) {
                    resolve({ ...payload, _httpStatus: status });
                } else {
                    resolve({ success: status < 400, data: payload, _httpStatus: status });
                }
                return this;
            }
        };

        Promise.resolve(controllerFn(fakeReq, fakeRes)).catch((err) => {
            resolve({
                success: false,
                _httpStatus: 500,
                message: err?.message || "Internal server error"
            });
        });
    });
};

const registerRpcHandler = (socket, eventName, handlerFn) => {
    socket.on(eventName, async (payload, ack) => {
        const callback = typeof payload === "function" ? payload : ack;
        const data = typeof payload === "function" || payload == null ? {} : payload;

        try {
            const result = await handlerFn(data);
            if (typeof callback === "function") {
                callback(result);
            }
        } catch (err) {
            if (typeof callback === "function") {
                callback({
                    success: false,
                    _httpStatus: 500,
                    message: err?.message || "Socket RPC failed"
                });
            }
        }
    });
};

export const setupSocketHandlers = (io) => {
    setSocketIo(io);

    // Pre-authenticate socket BEFORE connection event so socket.user is ready for immediate RPCs
    io.use(async (socket, next) => {
        try {
            const authToken =
                socket.handshake?.auth?.token ||
                (socket.handshake?.headers?.authorization || "").replace(/^Bearer\s+/i, "") ||
                socket.handshake?.query?.token;

            if (!authToken || !process.env.JWT_SECRET) {
                // Allow unauthenticated admin/dashboard listeners if no token supplied
                return next();
            }

            try {
                const decoded = jwt.verify(authToken, process.env.JWT_SECRET);
                const user = await User.findByPk(decoded.id, {
                    attributes: ["id", "name", "role", "status"]
                });

                if (!user) {
                    socket.authError = { type: "SESSION_EXPIRED", message: "User no longer exists" };
                } else if (user.status === "inactive") {
                    socket.authError = { type: "DEACTIVATED", message: "Account is deactivated" };
                } else {
                    socket.user = user;
                }
            } catch (jwtErr) {
                socket.authError = { type: "SESSION_EXPIRED", message: "Invalid or expired token" };
            }
        } catch (err) {
            console.warn("[Socket] Handshake auth note:", err?.message);
        }
        return next();
    });

    io.on("connection", (socket) => {
        if (socket.authError) {
            socket.emit("worker:auth_error", socket.authError);
        } else if (socket.user) {
            socket.join(`worker:${socket.user.id}`);
            socket.join("workers");
            socket.emit("worker:connected", {
                workerId: socket.user.id,
                serverTime: new Date().toISOString()
            });
        }

        socket.on("worker:register", (payload = {}) => {
            const wid = socket.user?.id || payload?.workerId;
            if (wid) {
                socket.join(`worker:${wid}`);
                socket.join("workers");
            }
        });

        socket.on("batch:join", (payload) => {
            const batchId = typeof payload === "object" ? payload?.batchId : payload;
            if (!batchId) return;
            socket.join(`batch:${batchId}`);
        });

        socket.on("batch:leave", (payload) => {
            const batchId = typeof payload === "object" ? payload?.batchId : payload;
            if (!batchId) return;
            socket.leave(`batch:${batchId}`);
        });

        socket.on("task:join_room", (payload) => {
            const taskId = typeof payload === "object" ? payload?.taskId : payload;
            if (!taskId) return;
            socket.join(`task:${taskId}`);
        });

        socket.on("task:leave_room", (payload) => {
            const taskId = typeof payload === "object" ? payload?.taskId : payload;
            if (!taskId) return;
            socket.leave(`task:${taskId}`);
        });

        socket.on("worker:ping", (ack) => {
            if (typeof ack === "function") {
                ack({ ok: true, serverTime: new Date().toISOString() });
            }
        });

        // ─── Pure Socket.IO RPC Endpoints (Replaces Worker REST APIs) ──────────
        registerRpcHandler(socket, "worker:rpc:batches", async () => {
            const c = await getControllers();
            return invokeController(c.getTodayBatches, socket);
        });

        registerRpcHandler(socket, "worker:rpc:demand", async (data) => {
            const c = await getControllers();
            return invokeController(c.getBatchDemand, socket, { params: { batchId: data.batchId } });
        });

        registerRpcHandler(socket, "worker:rpc:assign", async (data) => {
            const c = await getControllers();
            return invokeController(c.assignNextTask, socket, { query: { batchId: data.batchId } });
        });

        registerRpcHandler(socket, "worker:rpc:alarms", async (data) => {
            const c = await getControllers();
            return invokeController(c.checkAlarms, socket, { query: { batchId: data.batchId } });
        });

        registerRpcHandler(socket, "worker:rpc:tasks:active", async () => {
            const c = await getControllers();
            return invokeController(c.getMyActiveTasks, socket);
        });

        registerRpcHandler(socket, "worker:rpc:tasks:stuck", async () => {
            const c = await getControllers();
            return invokeController(c.getStuckTasks, socket);
        });

        registerRpcHandler(socket, "worker:rpc:tasks:history", async () => {
            const c = await getControllers();
            return invokeController(c.getMyTaskHistory, socket);
        });

        registerRpcHandler(socket, "worker:rpc:tasks:live_tracker", async (data) => {
            const c = await getControllers();
            return invokeController(c.getWorkerLiveTracker, socket, {
                query: data.batchId ? { batchId: data.batchId } : {}
            });
        });

        registerRpcHandler(socket, "worker:rpc:products", async () => {
            const c = await getControllers();
            return invokeController(c.getProducts, socket);
        });

        registerRpcHandler(socket, "worker:rpc:task:sync", async (data) => {
            const c = await getControllers();
            return invokeController(c.syncTask, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:start", async (data) => {
            const c = await getControllers();
            return invokeController(c.startTaskStage, socket, {
                params: { taskId: data.taskId },
                body: data.payload || {}
            });
        });

        registerRpcHandler(socket, "worker:rpc:task:pause", async (data) => {
            const c = await getControllers();
            return invokeController(c.pauseTask, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:resume", async (data) => {
            const c = await getControllers();
            return invokeController(c.resumeTask, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:complete", async (data) => {
            const c = await getControllers();
            return invokeController(c.completeTask, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:respond_completion", async (data) => {
            const c = await getControllers();
            return invokeController(c.respondTaskCompletion, socket, {
                params: { taskId: data.taskId },
                body: data.payload || {}
            });
        });

        registerRpcHandler(socket, "worker:rpc:task:completion_status", async (data) => {
            const c = await getControllers();
            return invokeController(c.getTaskCompletionStatus, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:acknowledge", async (data) => {
            const c = await getControllers();
            return invokeController(c.acknowledgeAlarm, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:join", async (data) => {
            const c = await getControllers();
            return invokeController(c.joinTask, socket, {
                params: { taskId: data.taskId },
                body: data.payload || {}
            });
        });

        registerRpcHandler(socket, "worker:rpc:task:force_complete", async (data) => {
            const c = await getControllers();
            return invokeController(c.forceCompleteTask, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:trigger_alarm", async (data) => {
            const c = await getControllers();
            return invokeController(c.triggerAlarm, socket, { params: { taskId: data.taskId } });
        });

        registerRpcHandler(socket, "worker:rpc:task:buckets", async (data) => {
            const c = await getControllers();
            return invokeController(c.getTaskBuckets, socket, { params: { taskId: data.taskId } });
        });

        // Consolidated Dashboard Snapshot in ONE WebSocket round-trip
        registerRpcHandler(socket, "worker:rpc:dashboard:snapshot", async (data) => {
            const c = await getControllers();
            const batchesRes = await invokeController(c.getTodayBatches, socket);
            if (!batchesRes.success) return batchesRes;

            const batches = batchesRes.batches || [];
            const resolvedBatchId = data?.batchId || batches[0]?.id || null;
            if (resolvedBatchId) {
                socket.join(`batch:${resolvedBatchId}`);
            }

            const [demandRes, activeRes, stuckRes, historyRes, trackerRes, alarmsRes, productsRes] = await Promise.all([
                resolvedBatchId ? invokeController(c.getBatchDemand, socket, { params: { batchId: resolvedBatchId } }) : Promise.resolve({ success: true, demand: [] }),
                invokeController(c.getMyActiveTasks, socket),
                invokeController(c.getStuckTasks, socket),
                invokeController(c.getMyTaskHistory, socket),
                invokeController(c.getWorkerLiveTracker, socket, { query: resolvedBatchId ? { batchId: resolvedBatchId } : {} }),
                resolvedBatchId ? invokeController(c.checkAlarms, socket, { query: { batchId: resolvedBatchId } }) : Promise.resolve({ success: true, task: null, completion_prompt: null }),
                data?.includeProducts ? invokeController(c.getProducts, socket) : Promise.resolve(null),
            ]);

            return {
                success: true,
                _httpStatus: 200,
                batches,
                batchId: resolvedBatchId,
                demand: demandRes?.demand || [],
                tasks: activeRes?.tasks || [],
                stuckTasks: stuckRes?.tasks || [],
                history: historyRes?.history || [],
                liveTracker: trackerRes?.products || [],
                alarmTask: alarmsRes?.task || null,
                completion_prompt: alarmsRes?.completion_prompt || null,
                products: productsRes?.products || null,
                serverTime: new Date().toISOString()
            };
        });
    });
};

const resolveTaskWorkerIds = async (taskId, activeOnly = false) => {
    if (!taskId) return [];
    try {
        const where = { task_id: taskId };
        if (activeOnly) where.left_at = null;
        const rows = await TaskWorkerAssignment.findAll({
            where,
            attributes: ["worker_id"]
        });
        return [...new Set(rows.map((r) => r.worker_id).filter(Boolean))];
    } catch (err) {
        return [];
    }
};

const emitToRooms = (rooms, event, payload) => {
    if (!ioInstance) return;
    const validRooms = [...new Set(rooms.filter(Boolean))];
    if (validRooms.length === 0) {
        ioInstance.emit(event, payload);
        return;
    }
    let target = ioInstance.to(validRooms[0]);
    for (let i = 1; i < validRooms.length; i++) {
        target = target.to(validRooms[i]);
    }
    target.emit(event, payload);
};

export const emitTimerTicks = (timers = []) => {
    if (!ioInstance || !Array.isArray(timers) || timers.length === 0) return;
    ioInstance.to("workers").emit("worker:timer_tick", {
        serverTime: new Date().toISOString(),
        timers
    });
};

export const emitTaskUpdate = async ({
    task,
    nextTask = null,
    action = "updated",
    workerIds = null,
    actorWorkerId = null,
    extra = {}
} = {}) => {
    if (!ioInstance || !task) return;
    try {
        const taskPlain = typeof task.toJSON === "function" ? task.toJSON() : task;
        const nextPlain = nextTask && typeof nextTask.toJSON === "function" ? nextTask.toJSON() : nextTask;
        const taskId = taskPlain.id;
        const batchId = taskPlain.batch_id;

        const targetWorkers = Array.isArray(workerIds)
            ? workerIds
            : await resolveTaskWorkerIds(taskId, false);

        const rooms = [
            taskId ? `task:${taskId}` : null,
            batchId ? `batch:${batchId}` : null,
            ...targetWorkers.map((id) => `worker:${id}`)
        ];
        if (rooms.filter(Boolean).length === 0) {
            rooms.push("workers");
        }

        emitToRooms(rooms, "worker:task_updated", {
            task: taskPlain,
            nextTask: nextPlain || null,
            taskId,
            batchId,
            action,
            workerIds: targetWorkers,
            actorWorkerId,
            serverTime: new Date().toISOString(),
            ...extra
        });
    } catch (err) {
        console.warn("[Socket] emitTaskUpdate note:", err?.message);
    }
};

export const emitWorkerAlarm = async (taskOrId) => {
    if (!ioInstance || !taskOrId) return;
    try {
        let taskObj = taskOrId;
        if (typeof taskOrId === "number" || typeof taskOrId === "string" || !taskOrId.Product) {
            const id = typeof taskOrId === "object" ? taskOrId.id : taskOrId;
            const loaded = await BatchProductTask.findByPk(id, {
                include: [{ model: Product }]
            });
            if (loaded) taskObj = loaded;
        }
        const taskPlain = typeof taskObj.toJSON === "function" ? taskObj.toJSON() : taskObj;
        const taskId = taskPlain.id;
        const batchId = taskPlain.batch_id;
        const activeWorkerIds = await resolveTaskWorkerIds(taskId, true);

        const payload = {
            task: taskPlain,
            task_id: taskId,
            stage: taskPlain.stage,
            batch_id: batchId,
            workerIds: activeWorkerIds,
            serverTime: new Date().toISOString()
        };

        const alarmRooms = activeWorkerIds.length > 0
            ? activeWorkerIds.map((id) => `worker:${id}`)
            : [batchId ? `batch:${batchId}` : "workers"];

        emitToRooms(alarmRooms, "worker:alarm", payload);

        // Also notify batch/task watchers so tracker/dashboard cards reflect ALARM state immediately
        emitToRooms(
            [
                taskId ? `task:${taskId}` : null,
                batchId ? `batch:${batchId}` : null,
                ...activeWorkerIds.map((id) => `worker:${id}`)
            ],
            "worker:task_updated",
            {
                task: taskPlain,
                taskId,
                batchId,
                action: "alarm",
                workerIds: activeWorkerIds,
                serverTime: new Date().toISOString()
            }
        );

        // Also send remote Expo push notifications to assigned workers so killed/offline-socket phones still ring
        if (activeWorkerIds.length > 0) {
            PushToken.findAll({
                where: { userId: activeWorkerIds }
            }).then((tokenRows) => {
                if (!Array.isArray(tokenRows) || tokenRows.length === 0) return;

                const prod = taskPlain.Product || {};
                const prodName = prod.name || "Product";
                const prodHindi = prod.hindi_name ? ` (${prod.hindi_name})` : "";
                const stageUpper = String(taskPlain.stage || "").toUpperCase();
                const title = stageUpper.includes("DRY")
                    ? "🚨 Drying Complete! (सुखाना पूर्ण)"
                    : "🚨 Soaking Complete! (भिगोना पूर्ण)";
                const body = `${prodName}${prodHindi} - समय पूरा हो गया है! अलार्म बंद करने के लिए खोलें।`;

                const pushData = {
                    type: "TASK_ALARM",
                    taskId,
                    stage: taskPlain.stage,
                    batch_id: batchId,
                    task: {
                        id: taskId,
                        batch_id: batchId,
                        product_id: taskPlain.product_id,
                        stage: taskPlain.stage,
                        drying_mode: taskPlain.drying_mode || null,
                        status: "ALARM",
                        quantity_grams: taskPlain.quantity_grams || null,
                        product_name: prodName,
                        product_hindi_name: prod.hindi_name || "",
                        Product: {
                            id: prod.id || taskPlain.product_id,
                            name: prodName,
                            hindi_name: prod.hindi_name || "",
                            image_url: prod.image_url || null
                        }
                    }
                };

                return Promise.all(
                    tokenRows
                        .filter((r) => r && r.token)
                        .map((r) => {
                            const numId = parseInt(r.userId, 10) || 1;
                            const soundIdx = numId % 5 === 0 ? 5 : numId % 5;
                            return sendPushNotifications(
                                [r.token],
                                title,
                                body,
                                pushData,
                                {
                                    channelId: `worker-alarm-${soundIdx}`,
                                    sound: `alarm${soundIdx}.wav`,
                                    priority: "high"
                                }
                            );
                        })
                );
            }).catch((pushErr) => {
                console.warn("[Socket] Remote alarm push note:", pushErr?.message);
            });
        }
    } catch (err) {
        console.warn("[Socket] emitWorkerAlarm note:", err?.message);
    }
};

export const emitCompletionPrompt = async ({
    task,
    requesterId,
    requesterName,
    targetWorkerIds = null,
    message = null
} = {}) => {
    if (!ioInstance || !task) return;
    try {
        const taskPlain = typeof task.toJSON === "function" ? task.toJSON() : task;
        const allWorkers = Array.isArray(targetWorkerIds)
            ? targetWorkerIds
            : await resolveTaskWorkerIds(taskPlain.id, true);
        const partnerIds = allWorkers.filter((id) => String(id) !== String(requesterId));
        const prodName = taskPlain.Product?.name || taskPlain.product_name || "Product";
        const reqName = requesterName || "Partner Worker";

        const promptPayload = {
            taskId: taskPlain.id,
            batchId: taskPlain.batch_id,
            stage: taskPlain.stage,
            productName: prodName,
            requestedByWorkerId: requesterId,
            requestedByWorkerName: reqName,
            message: message || `${reqName} ne kam ko complete kar diya hai. Kya ye kam poora ho gaya hai?`,
            task: taskPlain,
            serverTime: new Date().toISOString()
        };

        const rooms = [
            taskPlain.id ? `task:${taskPlain.id}` : null,
            ...partnerIds.map((id) => `worker:${id}`)
        ];
        emitToRooms(rooms, "worker:completion_prompt", promptPayload);
    } catch (err) {
        console.warn("[Socket] emitCompletionPrompt note:", err?.message);
    }
};

export const emitCompletionCancelled = async ({ task, cancelledByWorkerId, workerIds = null } = {}) => {
    if (!ioInstance || !task) return;
    try {
        const taskPlain = typeof task.toJSON === "function" ? task.toJSON() : task;
        const targetWorkers = Array.isArray(workerIds)
            ? workerIds
            : await resolveTaskWorkerIds(taskPlain.id, true);
        const rooms = [
            taskPlain.id ? `task:${taskPlain.id}` : null,
            taskPlain.batch_id ? `batch:${taskPlain.batch_id}` : null,
            ...targetWorkers.map((id) => `worker:${id}`)
        ];
        emitToRooms(rooms, "worker:completion_cancelled", {
            taskId: taskPlain.id,
            batchId: taskPlain.batch_id,
            cancelledByWorkerId,
            task: taskPlain,
            serverTime: new Date().toISOString()
        });
    } catch (err) {
        console.warn("[Socket] emitCompletionCancelled note:", err?.message);
    }
};

export const emitCompletionRejected = async ({ task, rejectedByWorkerId, rejecterName, workerIds = null } = {}) => {
    if (!ioInstance || !task) return;
    try {
        const taskPlain = typeof task.toJSON === "function" ? task.toJSON() : task;
        const targetWorkers = Array.isArray(workerIds)
            ? workerIds
            : await resolveTaskWorkerIds(taskPlain.id, true);
        const rooms = [
            taskPlain.id ? `task:${taskPlain.id}` : null,
            taskPlain.batch_id ? `batch:${taskPlain.batch_id}` : null,
            ...targetWorkers.map((id) => `worker:${id}`)
        ];
        emitToRooms(rooms, "worker:completion_rejected", {
            taskId: taskPlain.id,
            batchId: taskPlain.batch_id,
            rejectedByWorkerId,
            rejecterName: rejecterName || "Partner worker",
            task: taskPlain,
            serverTime: new Date().toISOString()
        });
    } catch (err) {
        console.warn("[Socket] emitCompletionRejected note:", err?.message);
    }
};

export const emitBatchUpdated = ({ batchId, reason = "demand_sync", demand = null } = {}) => {
    if (!ioInstance) return;
    const rooms = ["workers", batchId ? `batch:${batchId}` : null];
    const payload = {
        batchId,
        reason,
        serverTime: new Date().toISOString()
    };
    if (Array.isArray(demand)) {
        payload.demand = demand;
    }
    emitToRooms(rooms, "worker:batch_updated", payload);
};
