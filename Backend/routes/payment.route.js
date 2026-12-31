import express from "express";
import { initiatePhonePePayment, initiatePhonePeSdkOrder, getPhonePeStatus, phonepeCallback } from "../controllers/payment.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.post("/phonepe/initiate", requireAuth, initiatePhonePePayment);
router.post("/phonepe/sdk-order", requireAuth, initiatePhonePeSdkOrder);
router.post("/phonepe/sdk/initiate", requireAuth, initiatePhonePeSdkOrder);
router.get("/phonepe/status/:txnId", requireAuth, getPhonePeStatus);
router.post("/phonepe/callback", phonepeCallback);

export default router;
