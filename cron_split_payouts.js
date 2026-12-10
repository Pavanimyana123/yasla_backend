const cron = require("node-cron");
const axios = require("axios");
const qs = require("querystring");
const db = require("./db");
const ccav = require("./ccavenueCrypto");
const logger = require("./logger");

// ===============================
// 🌍 ENVIRONMENT DETECTION
// ===============================
const isTestEnv =
  process.env.CCAVENUE_PAYMENT_URL.includes("test.ccavenue.com");

const config = {
  merchant_id: process.env.CCAVENUE_MERCHANT_ID,
  working_key: process.env.CCAVENUE_WORKING_KEY,
  access_code: process.env.CCAVENUE_ACCESS_CODE,
  split_api_url: isTestEnv
    ? "https://apitest.ccavenue.com/apis/servlet/DoWebTrans"
    : "https://api.ccavenue.com/apis/servlet/DoWebTrans",
};

const mask = (v = "") =>
  `${v.slice(0, 4)}****${v.slice(-4)} (length ${v.length})`;
console.log("🌍 Cron Environment:", isTestEnv ? "TEST" : "LIVE");

// ===============================
// ⏰ CRON: Runs every 20 minutes
// ===============================
cron.schedule(
  "*/10 * * * *",
  async () => {
    logger.success("Cron started");

    try {
      // ===============================
      // 📥 FETCH PENDING TRANSACTIONS
      // ===============================
      const [transactions] = await db.execute(
        `SELECT payment_id, amount
         FROM transactions
         WHERE split_payment_status = 'PENDING'`,
      );

      if (!transactions.length) {
        logger.success("No pending transactions");
        return;
      }

      let successCount = 0;
      let failedCount = 0;

      for (const txn of transactions) {
        const { payment_id, amount } = txn;
        const sub_account_id1 = "Lavanyamurugan";
        const sub_account_id2 = "SarathkumarGanesan";

        // Tracks how far we got, so the error log says where it failed
        let step = "CALCULATION";
        let apiResult;

        try {
          const totalAmount = Number(amount);

          // 🔢 BASE SPLIT
          const merchantCommissionGross = Number(
            (totalAmount * 0.1).toFixed(2),
          );
          const vendorPayoutGross = Number((totalAmount * 0.9).toFixed(2));

          // 💳 CC AVENUE CHARGES
          const ccAvenueFee = Number((totalAmount * 0.0199).toFixed(2));
          const taxOnTransaction = Number((ccAvenueFee * 0.18).toFixed(2));
          const totalCharges = Number(
            (ccAvenueFee + taxOnTransaction).toFixed(2),
          );

          // 📊 SPLIT CHARGES (10% / 90%)
          const merchantCharges = Number((totalCharges * 0.1).toFixed(2));
          const vendorCharges = Number((totalCharges * 0.9).toFixed(2));

          // 💰 FINAL AMOUNTS
          const merchantCommissionNet = Number(
            (merchantCommissionGross - merchantCharges).toFixed(2),
          );
          const vendorPayoutNet = Number(
            (vendorPayoutGross - vendorCharges).toFixed(2),
          );

          const subAcc1Amount = (vendorPayoutGross * 2) / 3;
          const subAcc2Amount = vendorPayoutGross / 3;
          const sub_account1_amount = (vendorPayoutNet * 2) / 3;
          const sub_account2_amount = vendorPayoutNet / 3;

          // 📦 PAYLOAD
          const payload = {
            reference_no: payment_id,
            split_tdr_charge_type: "A",
            merComm: merchantCommissionGross,
            split_data_list: [
              { splitAmount: subAcc1Amount, subAccId: sub_account_id1 },
              { splitAmount: subAcc2Amount, subAccId: sub_account_id2 },
            ],
          };

          // 🔐 ENCRYPT
          step = "ENCRYPT";
          const encRequest = ccav.encrypt(
            JSON.stringify(payload),
            config.working_key,
          );

          const requestBody = qs.stringify({
            enc_request: encRequest,
            access_code: config.access_code,
            request_type: "JSON",
            command: "createSplitPayout",
            version: "1.2",
          });

          // 📡 API CALL
          step = "API_CALL";
          const response = await axios.post(config.split_api_url, requestBody, {
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
          });

          const parsedResponse = qs.parse(response.data);

          if (parsedResponse.status === "1") {
            apiResult = parsedResponse;
            throw new Error(parsedResponse.enc_response);
          }

          step = "DECRYPT";
          const decrypted = ccav.decrypt(
            parsedResponse.enc_response,
            config.working_key,
          );
          const finalResponse = JSON.parse(decrypted);
          apiResult = finalResponse;

          if (finalResponse?.Create_Split_Payout_Result?.status !== 0) {
            step = "CCAVENUE_REJECTED";
            throw new Error("Split payout failed");
          }

          // ===============================
          // ✅ SAVE TO DB
          // ===============================
          step = "DB_SAVE_AFTER_CCAVENUE_SUCCESS";
          const conn = await db.getConnection();

          try {
            await conn.beginTransaction();

            await conn.execute(
              `INSERT INTO split_payouts
               (reference_number, sub_account_id, sub_account_id2,
                merchant_commission, vendor_payout,
                sub_account1_amount, sub_account2_amount,
                ccavenue_fee, tax_on_transaction, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                payment_id,
                sub_account_id1,
                sub_account_id2,
                merchantCommissionNet,
                vendorPayoutNet,
                sub_account1_amount,
                sub_account2_amount,
                ccAvenueFee,
                taxOnTransaction,
                "SUCCESS",
              ],
            );

            await conn.execute(
              `UPDATE transactions
               SET split_payment_status = ?
               WHERE payment_id = ?`,
              ["COMPLETED", payment_id],
            );

            await conn.commit();
          } catch (err) {
            await conn.rollback();
            throw err;
          } finally {
            conn.release();
          }

          successCount++;
          logger.success("Split completed", {
            payment_id,
            amount: totalAmount,
            merchant_commission: merchantCommissionNet,
            vendor_payout: vendorPayoutNet,
            sub_account1_amount,
            sub_account2_amount,
            ccavenue_fee: ccAvenueFee,
            tax_on_transaction: taxOnTransaction,
          });
        } catch (err) {
          failedCount++;
          logger.error("Split failed", {
            payment_id,
            amount,
            step,
            message: err.message,
            access_code: mask(config.access_code),
            api_url: config.split_api_url,
            api_response: apiResult ?? err.response?.data,
          });
        }
      }

      const summary = {
        total: transactions.length,
        success: successCount,
        failed: failedCount,
      };
      logger.success("Cron finished", summary);
    } catch (error) {
      logger.error("Cron error", { message: error.message });
    }
  },
  { timezone: "Asia/Kolkata" },
);

console.log("🚀 Split Payout Cron Scheduled for every 10 minutes");
