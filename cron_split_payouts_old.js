// require("dotenv").config();
// const axios = require("axios");
// const qs = require("qs");
// const ccav = require("./ccavutil");
// const db = require("./db");

// (async () => {
//   try {
//     console.log("⏳ Cron started:", new Date());

//     const [rows] = await db.execute(`
//       SELECT t.*
//       FROM transactions t
//       LEFT JOIN split_payouts s
//         ON t.order_id = s.reference_number
//       WHERE t.status = 'SUCCESS'
//         AND s.reference_number IS NULL
//     `);

//     console.log(`🔍 Found ${rows.length} pending payouts`);

//     for (const tx of rows) {
//       try {
//         const reference_no = tx.order_id;
//         const amount = Number(tx.amount);

//         const sub_account_id = "Lavanyamurugan"; // or from mapping

//         /* ENV */
//         const isTestEnv =
//           process.env.CCAVENUE_PAYMENT_URL.includes("test.ccavenue.com");

//         const config = {
//           merchant_id: process.env.CCAVENUE_MERCHANT_ID,
//           working_key: process.env.CCAVENUE_WORKING_KEY,
//           access_code: process.env.CCAVENUE_ACCESS_CODE,
//           split_api_url: isTestEnv
//             ? "https://apitest.ccavenue.com/apis/servlet/DoWebTrans"
//             : "https://login.ccavenue.com/apis/servlet/DoWebTrans",
//           environment: isTestEnv ? "test" : "live",
//         };

//         /* CALC */
//         const totalAmount = amount;
//         const merchantCommissionGross = +(totalAmount * 0.1).toFixed(2);
//         const vendorPayout = +(totalAmount * 0.9).toFixed(2);
//         const ccAvenueFee = +(totalAmount * 0.0199).toFixed(2);
//         const taxOnTransaction = +(ccAvenueFee * 0.18).toFixed(2);

//         /* PAYLOAD */
//         const payload = {
//           reference_no,
//           split_tdr_charge_type: "A",
//           merComm: merchantCommissionGross,
//           split_data_list: [
//             {
//               splitAmount: vendorPayout,
//               subAccId: sub_account_id,
//             },
//           ],
//         };

//         const encRequest = ccav.encrypt(
//           JSON.stringify(payload),
//           config.working_key
//         );

//         const requestBody = qs.stringify({
//           enc_request: encRequest,
//           access_code: config.access_code,
//           request_type: "JSON",
//           command: "createSplitPayout",
//           version: "1.2",
//         });

//         const response = await axios.post(config.split_api_url, requestBody, {
//           headers: { "Content-Type": "application/x-www-form-urlencoded" },
//         });

//         const parsed = qs.parse(response.data);

//         if (parsed.status === "1") throw new Error("Encryption error");

//         const decrypted = ccav.decrypt(
//           parsed.enc_response,
//           config.working_key
//         );

//         const finalResponse = JSON.parse(decrypted);

//         /* SAVE ONLY IF SUCCESS */
//         if (finalResponse?.Create_Split_Payout_Result?.status === 0) {
//           await db.execute(
//             `INSERT INTO split_payouts
//             (reference_number, sub_account_id, merchant_commission,
//              vendor_payout, ccavenue_fee, tax_on_transaction, status, environment)
//              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
//             [
//               reference_no,
//               sub_account_id,
//               merchantCommissionGross,
//               vendorPayout,
//               ccAvenueFee,
//               taxOnTransaction,
//               "SUCCESS",
//               config.environment,
//             ]
//           );

//           console.log("✅ Split success:", reference_no);
//         } else {
//           console.log("❌ Split failed:", reference_no, finalResponse);
//         }
//       } catch (err) {
//         console.error("❌ Per TX error:", err.message);
//       }
//     }

//     console.log("✅ Cron finished");
//   } catch (err) {
//     console.error("❌ Cron error:", err.message);
//   }
// })();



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
// ⏰ CRON: Runs daily at 11:10 AM IST
// ===============================
cron.schedule(
  "10 11 * * *",
  async () => {
    console.log("⏰ Running Split Payout Cron at 11:10 AM IST...");

    try {
      // ===============================
      // 📥 FETCH PENDING TRANSACTIONS
      // ===============================
      const [transactions] = await db.execute(
  `SELECT payment_id, amount 
   FROM transactions 
   WHERE split_payment_status = 'PENDING'`
);

      if (!transactions.length) {
        console.log("⚠️ No pending transactions");
        return;
      }

      for (const txn of transactions) {
        const { payment_id, amount } = txn;
        const sub_account_id = "Lavanyamurugan";

        try {
          console.log(`🔄 Processing: ${payment_id}`);

          const totalAmount = Number(amount);

          // ===============================
          // 🔢 CALCULATIONS
          // ===============================
          const merchantCommissionGross = Number(
            (totalAmount * 0.1).toFixed(2)
          );
          const vendorPayout = Number((totalAmount * 0.9).toFixed(2));

          const ccAvenueFee = Number((totalAmount * 0.0199).toFixed(2));
          const taxOnTransaction = Number(
            (ccAvenueFee * 0.18).toFixed(2)
          );

          const merchantCommissionNet = Number(
            (
              merchantCommissionGross -
              ccAvenueFee -
              taxOnTransaction
            ).toFixed(2)
          );

          // ===============================
          // 📦 PAYLOAD
          // ===============================
          const payload = {
            reference_no: payment_id,
            split_tdr_charge_type: "A",
            merComm: merchantCommissionGross,
            split_data_list: [
              {
                splitAmount: vendorPayout,
                subAccId: sub_account_id,
              },
            ],
          };

          // ===============================
          // 🔐 ENCRYPT
          // ===============================
          const encRequest = ccav.encrypt(
            JSON.stringify(payload),
            config.working_key
          );

          const requestBody = qs.stringify({
            enc_request: encRequest,
            access_code: config.access_code,
            request_type: "JSON",
            command: "createSplitPayout",
            version: "1.2",
          });

          // ===============================
          // 📡 API CALL
          // ===============================
          const response = await axios.post(
            config.split_api_url,
            requestBody,
            {
              headers: {
                "Content-Type":
                  "application/x-www-form-urlencoded",
              },
            }
          );

          const parsedResponse = qs.parse(response.data);

          if (parsedResponse.status === "1") {
            throw new Error(parsedResponse.enc_response);
          }

          const decrypted = ccav.decrypt(
            parsedResponse.enc_response,
            config.working_key
          );

          const finalResponse = JSON.parse(decrypted);

          // ===============================
          // ✅ SUCCESS CASE
          // ===============================
          if (
            finalResponse?.Create_Split_Payout_Result?.status === 0
          ) {
            const conn = await db.getConnection();

            try {
              await conn.beginTransaction();

              // Insert into split_payouts
              await conn.execute(
                `INSERT INTO split_payouts
                (reference_number, sub_account_id, merchant_commission,
                 vendor_payout, ccavenue_fee, tax_on_transaction, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                  payment_id,
                  sub_account_id,
                  merchantCommissionNet,
                  vendorPayout,
                  ccAvenueFee,
                  taxOnTransaction,
                  "SUCCESS",
                ]
              );

              // Update transactions
              await conn.execute(
                `UPDATE transactions 
                 SET split_payment_status = ? 
                 WHERE payment_id = ?`,
                ["COMPLETED", payment_id]
              );

              await conn.commit();

              console.log(`✅ Completed: ${payment_id}`);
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
          await db.execute(
            `UPDATE transactions 
             SET split_payment_status = ? 
             WHERE payment_id = ?`,
            ["FAILED", payment_id]
          );
        }
      }
    } catch (error) {
      console.error("❌ Cron Error:", error.message);
    }
  },
  {
    timezone: "Asia/Kolkata", // ✅ IMPORTANT for IST
  }
);

console.log("🚀 Split Payout Cron Scheduled for 11:10 AM IST");