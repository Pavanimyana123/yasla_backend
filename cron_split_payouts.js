const cron = require("node-cron");
const axios = require("axios");
const qs = require("querystring");
const db = require("./db");
const ccav = require("./ccavenueCrypto");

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
    : "https://login.ccavenue.com/apis/servlet/DoWebTrans",
};

console.log("🌍 Cron Environment:", isTestEnv ? "TEST" : "LIVE");

// ===============================
// ⏰ CRON: Runs daily every 20 minutes
// ===============================
cron.schedule(
  // "00 17 * * *"
  "*/20 * * * *", // ⏰ Runs every 20 minutes
  async () => {
    console.log("⏰ Running Split Payout Cron every 20 minutes...");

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
        console.log("⚠️ No pending transactions");
        return;
      }

      for (const txn of transactions) {
        const { payment_id, amount } = txn;
        const sub_account_id1 = "Lavanyamurugan";
        const sub_account_id2 = "SarathkumarGanesan";

        try {
          console.log(`🔄 Processing: ${payment_id}`);

          const totalAmount = Number(amount);

          // ===============================
          // 🔢 BASE SPLIT
          // ===============================
          const merchantCommissionGross = Number(
            (totalAmount * 0.1).toFixed(2),
          );
          const vendorPayoutGross = Number((totalAmount * 0.9).toFixed(2));

          // ===============================
          // 💳 CC AVENUE CHARGES
          // ===============================
          const ccAvenueFee = Number((totalAmount * 0.0199).toFixed(2));
          const taxOnTransaction = Number((ccAvenueFee * 0.18).toFixed(2));

          const totalCharges = Number(
            (ccAvenueFee + taxOnTransaction).toFixed(2),
          );

          // ===============================
          // 📊 SPLIT CHARGES (10% / 90%)
          // ===============================
          const merchantCharges = Number((totalCharges * 0.1).toFixed(2));
          const vendorCharges = Number((totalCharges * 0.9).toFixed(2));

          // ===============================
          // 💰 FINAL AMOUNTS
          // ===============================
          const merchantCommissionNet = Number(
            (merchantCommissionGross - merchantCharges).toFixed(2),
          );

          const vendorPayoutNet = Number(
            (vendorPayoutGross - vendorCharges).toFixed(2),
          );

          // ===============================
          // 📦 PAYLOAD
          // ===============================
          // const payload = {
          //   reference_no: payment_id,
          //   split_tdr_charge_type: "A",
          //   merComm: merchantCommissionGross,
          //   split_data_list: [
          //     {
          //       splitAmount: vendorPayoutGross,
          //       subAccId: sub_account_id1,
          //     },
          //     {
          //       splitAmount: vendorPayoutGross,
          //       subAccId: sub_account_id2,
          //     },
          //   ],
          // };

          const subAcc1Amount = (vendorPayoutGross * 2) / 3;
          const subAcc2Amount = vendorPayoutGross / 3;

          // const subAcc1Amount = Number(
          //   ((vendorPayoutGross * 2) / 3).toFixed(2),
          // );
          // const subAcc2Amount = Number(
          //   (vendorPayoutGross - subAcc1Amount).toFixed(2),
          // );

          const payload = {
            reference_no: payment_id,
            split_tdr_charge_type: "A",
            merComm: merchantCommissionGross,
            split_data_list: [
              {
                splitAmount: subAcc1Amount,
                subAccId: sub_account_id1,
              },
              {
                splitAmount: subAcc2Amount,
                subAccId: sub_account_id2,
              },
            ],
          };

          console.log("📦 Split Payload:", JSON.stringify(payload, null, 2));

          // ===============================
          // 🔐 ENCRYPT
          // ===============================
          const encRequest = ccav.encrypt(
            JSON.stringify(payload),
            config.working_key,
          );

          console.log("🔐 Encrypted Request:", encRequest);

          const requestBody = qs.stringify({
            enc_request: encRequest,
            access_code: config.access_code,
            request_type: "JSON",
            command: "createSplitPayout",
            version: "1.2",
          });

          console.log("📡 API Request Body:", requestBody);

          // ===============================
          // 📡 API CALL
          // ===============================
          const response = await axios.post(config.split_api_url, requestBody, {
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
            },
          });

          console.log("📥 Raw API Response:", response.data);

          const parsedResponse = qs.parse(response.data);

          console.log("📊 Parsed Response:", parsedResponse);

          if (parsedResponse.status === "1") {
            throw new Error(parsedResponse.enc_response);
          }

          const decrypted = ccav.decrypt(
            parsedResponse.enc_response,
            config.working_key,
          );

          console.log("🔓 Decrypted Response:", decrypted);

          const finalResponse = JSON.parse(decrypted);

          console.log("✅ Final Response JSON:", finalResponse);

          // ===============================
          // ✅ SUCCESS CASE
          // ===============================
          if (finalResponse?.Create_Split_Payout_Result?.status === 0) {
            const conn = await db.getConnection();

            try {
              await conn.beginTransaction();

              // Insert into split_payouts
              // await conn.execute(
              //   `INSERT INTO split_payouts
              //   (reference_number, sub_account_id, sub_account_id2, merchant_commission,
              //    vendor_payout, ccavenue_fee, tax_on_transaction, status)
              //    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              //   [
              //     payment_id,
              //     sub_account_id1,
              //     sub_account_id2,
              //     merchantCommissionNet,
              //     vendorPayoutNet,
              //     ccAvenueFee,
              //     taxOnTransaction,
              //     "SUCCESS",
              //   ],
              // );

              await conn.execute(
                `INSERT INTO split_payouts
  (reference_number, sub_account_id, sub_account_id2,
   merchant_commission,
   vendor_payout,
   sub_account1_amount,
   sub_account2_amount,
   ccavenue_fee,
   tax_on_transaction,
   status)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  payment_id,
                  sub_account_id1,
                  sub_account_id2,
                  merchantCommissionNet,
                  vendorPayoutNet,
                  subAcc1Amount,
                  subAcc2Amount,
                  ccAvenueFee,
                  taxOnTransaction,
                  "SUCCESS",
                ],
              );

              // Update transactions
              await conn.execute(
                `UPDATE transactions 
                 SET split_payment_status = ? 
                 WHERE payment_id = ?`,
                ["COMPLETED", payment_id],
              );

              await conn.commit();

              const now = new Date();

              console.log("🧾 Split Payout Saved:", {
                reference_number: payment_id,
                sub_account_id1,
                sub_account_id2,
                merchant_commission: merchantCommissionNet,
                vendor_payout: vendorPayoutNet,
                ccavenue_fee: ccAvenueFee,
                tax_on_transaction: taxOnTransaction,
                status: "SUCCESS",
                saved_at: now.toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                }),
              });

              // console.log(`✅ Completed: ${payment_id}`);
            } catch (err) {
              await conn.rollback();
              throw err;
            } finally {
              conn.release();
            }
          } else {
            throw new Error("Split payout failed");
          }
        } catch (err) {
          console.error(`❌ Failed: ${payment_id}`, err.message);

          // Update as FAILED
          // await db.execute(
          //   `UPDATE transactions
          //    SET split_payment_status = ?
          //    WHERE payment_id = ?`,
          //   ["FAILED", payment_id],
          // );

          if (err.response) {
            console.error("📥 API Error Response:", err.response.data);
          }

          console.error("💥 Error Message:", err.message);
        }
      }
    } catch (error) {
      console.error("❌ Cron Error:", error.message);
    }
  },
  {
    timezone: "Asia/Kolkata", // ✅ IMPORTANT for IST
  },
);

console.log("🚀 Split Payout Cron Scheduled for every 20 minutes");
