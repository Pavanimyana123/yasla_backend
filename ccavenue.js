const express = require("express");
const { randomUUID } = require("crypto");
const qs = require("querystring");
const db = require("./db");
const ccav = require("./ccavenueCrypto");
const axios = require("axios");
const router = express.Router();

// CCAvenue configuration from .env (test environment only)
const CCAVENUE_CONFIG = {
  merchant_id: process.env.CCAVENUE_MERCHANT_ID,
  working_key: process.env.CCAVENUE_WORKING_KEY,
  access_code: process.env.CCAVENUE_ACCESS_CODE,
  payment_url: process.env.CCAVENUE_PAYMENT_URL,
};

// "live" for the secure.ccavenue.com URL, otherwise "test"
const ENVIRONMENT = CCAVENUE_CONFIG.payment_url.includes("secure.ccavenue.com")
  ? "live"
  : "test";

const generateOrderId = () => {
  const now = new Date();

  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yyyy = now.getFullYear();

  const HH = String(now.getHours()).padStart(2, "0");
  const MM = String(now.getMinutes()).padStart(2, "0");
  const SS = String(now.getSeconds()).padStart(2, "0");

  return `ORD_${dd}${mm}${yyyy}${HH}${MM}${SS}`;
};

/* ================= CREATE CC AVENUE ORDER ================= */
router.post("/ccavenue/create-order", async (req, res) => {
  try {
    const {
      amount,
      currency,
      shippingAddress,
      orderMeta,
      customerName,
      salonName,
      appointment_id,
    } = req.body;
    // console.log("Order Data=", req.body);

    const orderId = generateOrderId();
    // Save transaction with test environment
    await db.execute(
      `INSERT INTO transactions 
   (gateway, order_id, amount, currency, status, split_payment_status, environment, customer_name, salon_name, appointment_id)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        "ccavenue",
        orderId,
        amount,
        currency,
        "CREATED",
        "PENDING",
        ENVIRONMENT,
        customerName, // add this variable
        salonName, // add this variable
        appointment_id,
      ],
    );

    const paymentData = {
      merchant_id: CCAVENUE_CONFIG.merchant_id,
      order_id: orderId,
      amount: Number(amount).toFixed(2),
      currency: currency || "INR",
      redirect_url: process.env.CCAVENUE_REDIRECT_URL,
      cancel_url: process.env.CCAVENUE_CANCEL_URL,
      language: "EN",
      billing_name: shippingAddress.fullName,
      billing_address: shippingAddress.addressLine1,
      billing_city: shippingAddress.city,
      billing_state: shippingAddress.state,
      billing_zip: shippingAddress.postalCode,
      billing_country: shippingAddress.country,
      billing_tel: shippingAddress.phone,
      billing_email: shippingAddress.email,
      delivery_name: shippingAddress.fullName,
      delivery_address: shippingAddress.addressLine1,
      delivery_city: shippingAddress.city,
      delivery_state: shippingAddress.state,
      delivery_zip: shippingAddress.postalCode,
      delivery_country: shippingAddress.country,
      delivery_tel: shippingAddress.phone,
      merchant_param1: orderMeta.userId,
      merchant_param2: "ecommerce_order",
      merchant_param3: JSON.stringify({
        ...orderMeta,
        environment: ENVIRONMENT,
      }),
    };

    res.json({
      redirectUrl: process.env.REDIRECT_URL,
      paymentData,
            environment: ENVIRONMENT,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ================= CC AVENUE REQUEST HANDLER ================= */
router.post("/ccavRequestHandler", async (req, res) => {
  try {
    const plainText = qs.stringify(req.body);
    const encRequest = ccav.encrypt(plainText, CCAVENUE_CONFIG.working_key);

    const htmlForm = `
    <!DOCTYPE html>
    <html>
    <head>
        <title>Redirecting to CCAvenue...</title>
    </head>
    <body>
        <center>
            <h1>Please wait, redirecting to CCAvenue...</h1>
            <p>Do not refresh or press back button.</p>
        </center>
        
        <form id="redirectForm" method="post" action="${CCAVENUE_CONFIG.payment_url}">
            <input type="hidden" name="encRequest" value="${encRequest}">
            <input type="hidden" name="access_code" value="${CCAVENUE_CONFIG.access_code}">
        </form>
        
        <script type="text/javascript">
            document.getElementById('redirectForm').submit();
        </script>
    </body>
    </html>`;

    res.setHeader("Content-Type", "text/html");
    res.send(htmlForm);
  } catch (error) {
    console.error("❌ Error in ccavRequestHandler:", error);
    res
      .status(500)
      .send(`<h1>Payment Gateway Error</h1><p>${error.message}</p>`);
  }
});

/* ================= CC AVENUE RESPONSE HANDLER ================= */
router.post("/ccavResponseHandler", async (req, res) => {
  try {
    const encResp = req.body.encResp;
    if (!encResp) throw new Error("No response from CCAvenue");

    // Decrypt response using test environment working key
    const decrypted = ccav.decrypt(encResp, CCAVENUE_CONFIG.working_key);
    const responseData = qs.parse(decrypted);

    const { order_id, order_status, tracking_id } = responseData;

    // console.log("responseData=",responseData)

    if (order_status === "Success") {
      await db.execute(
        `UPDATE transactions SET status=?, payment_id=?, environment=? WHERE order_id=?`,
        ["SUCCESS", tracking_id, ENVIRONMENT, order_id],
      );
    } else {
      await db.execute(
        `UPDATE transactions SET status=?, environment=? WHERE order_id=?`,
        ["FAILED", ENVIRONMENT, order_id],
      );
    }

    // Return success response (removed redirect URL)
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Payment ${order_status === "Success" ? "Successful" : "Failed"}</title>
        <style>
          body {
            margin: 0;
            padding: 20px;
            font-family: Arial, sans-serif;
            background: #f5f5f5;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
          }
          .container {
            background: white;
            padding: 30px;
            border-radius: 10px;
            text-align: center;
            max-width: 500px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.1);
          }
          h1 {
            color: ${order_status === "Success" ? "#4CAF50" : "#F44336"};
            margin-bottom: 20px;
          }
          p {
            color: #666;
            margin: 10px 0;
          }
          .status {
            font-weight: bold;
            color: ${order_status === "Success" ? "#4CAF50" : "#F44336"};
          }
        </style>
        <script>
          // Auto-close after 3 seconds
          setTimeout(function() {
            // For React Native WebView
            if (window.ReactNativeWebView) {
              window.ReactNativeWebView.postMessage(JSON.stringify({
                status: "${order_status}",
                orderId: "${order_id}"
              }));
            }
            // For regular browser
            window.close();
          }, 3000);
        </script>
      </head>
      <body>
        <div class="container">
          <h1>Payment ${order_status === "Success" ? "Successful" : "Failed"}</h1>
          <p>Order ID: <strong>${order_id}</strong></p>
          ${order_status === "Success" ? `<p>Transaction ID: <strong>${tracking_id}</strong></p>` : ""}
          <p>Status: <span class="status">${order_status}</span></p>
          <p>This window will close automatically in 3 seconds...</p>
        </div>
      </body>
      </html>
    `);
  } catch (error) {
    console.error(error);
    res.status(500).send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Payment Processing Error</title>
      </head>
      <body>
        <h1>Payment Processing Error</h1>
        <p>${error.message}</p>
      </body>
      </html>
    `);
  }
});

router.get("/transactions", async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT * FROM transactions 
      ORDER BY created_at DESC
    `);

    res.json({
      success: true,
      transactions: rows,
      total: rows.length,
    });
  } catch (error) {
    console.error("Error fetching transactions:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch transactions",
    });
  }
});

router.post("/create-split-payout", async (req, res) => {
  try {
    const { reference_no, amount, sub_account_id } = req.body;

    if (!reference_no || !amount || !sub_account_id) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields",
      });
    }

    /* ===============================
       🌍 ENVIRONMENT DETECTION
       (based on .env CCAVENUE_PAYMENT_URL)
    =============================== */
    const isTestEnv =
      process.env.CCAVENUE_PAYMENT_URL.includes("test.ccavenue.com");

    const config = {
      merchant_id: process.env.CCAVENUE_MERCHANT_ID,
      working_key: process.env.CCAVENUE_WORKING_KEY,
      access_code: process.env.CCAVENUE_ACCESS_CODE,
      split_api_url: isTestEnv
        ? "https://apitest.ccavenue.com/apis/servlet/DoWebTrans"
        : "https://login.ccavenue.com/apis/servlet/DoWebTrans",
      environment: isTestEnv ? "test" : "live",
    };

    console.log("🌍 Split Payout Environment:", config.environment);

    /* ===============================
       🔢 CALCULATIONS
    =============================== */
    const totalAmount = Number(amount);

    const merchantCommissionGross = Number((totalAmount * 0.1).toFixed(2)); // 10%
    const vendorPayout = Number((totalAmount * 0.9).toFixed(2)); // 90%

    const ccAvenueFee = Number((totalAmount * 0.0199).toFixed(2)); // 1.99%
    const taxOnTransaction = Number((ccAvenueFee * 0.18).toFixed(2)); // 18% GST

    const merchantCommissionNet = Number(
      (merchantCommissionGross - ccAvenueFee - taxOnTransaction).toFixed(2),
    );

    console.log("💰 Total:", totalAmount);
    console.log("🏦 Merchant Gross:", merchantCommissionGross);
    console.log("💳 CC Fee:", ccAvenueFee);
    console.log("📊 Tax:", taxOnTransaction);
    console.log("🏦 Merchant Net:", merchantCommissionNet);
    console.log("🧾 Vendor Payout:", vendorPayout);

    /* ===============================
       📦 PAYLOAD
    =============================== */
    const payload = {
      reference_no,
      split_tdr_charge_type: "A", // M for Merchant, A for All, S for Sub account
      // M is the owner of the website, S is the vendor,  A for both
      merComm: Number(merchantCommissionGross),
      split_data_list: [
        {
          splitAmount: Number(vendorPayout),
          subAccId: sub_account_id,
        },
      ],
    };

    console.log("📦 Split Payload:", payload);

    /* ===============================
       🔐 ENCRYPT
    =============================== */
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

    /* ===============================
       📡 API CALL
    =============================== */
    const response = await axios.post(config.split_api_url, requestBody, {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });

    const parsedResponse = qs.parse(response.data);

    if (parsedResponse.status === "1") {
      return res.json({
        success: false,
        error: parsedResponse.enc_response,
      });
    }

    const decrypted = ccav.decrypt(
      parsedResponse.enc_response,
      config.working_key,
    );

    const finalResponse = JSON.parse(decrypted);

    /* ===============================
       ✅ SAVE TO DB
    =============================== */
    if (finalResponse?.Create_Split_Payout_Result?.status === 0) {
      await db.execute(
        `INSERT INTO split_payouts
        (reference_number, sub_account_id, merchant_commission,
         vendor_payout, ccavenue_fee, tax_on_transaction, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          reference_no,
          sub_account_id,
          merchantCommissionNet,
          vendorPayout,
          ccAvenueFee,
          taxOnTransaction,
          "SUCCESS",
        ],
      );

      // ✅ UPDATE transactions table
      await db.execute(
        `UPDATE transactions 
     SET split_payment_status = ? 
     WHERE payment_id = ?`,
        ["COMPLETED", reference_no],
      );
    }

    res.json({ success: true, data: finalResponse });
  } catch (error) {
    console.error("❌ Split payout error:", error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

router.get("/split-payouts", async (req, res) => {
  try {
    const [rows] = await db.execute(
      `SELECT * FROM split_payouts ORDER BY created_at DESC`,
    );

    res.json({
      success: true,
      data: rows,
    });
  } catch (error) {
    console.error("❌ Fetch split payouts error:", error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

router.delete("/transactions/:id", async (req, res) => {
  try {
    const { id } = req.params;

    // Check if transaction exists
    const [existing] = await db.execute(
      `SELECT * FROM transactions WHERE id = ?`,
      [id],
    );

    if (existing.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Transaction not found",
      });
    }

    // Delete transaction
    await db.execute(`DELETE FROM transactions WHERE id = ?`, [id]);

    res.json({
      success: true,
      message: "Transaction deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting transaction:", error);
    res.status(500).json({
      success: false,
      message: "Failed to delete transaction",
    });
  }
});

module.exports = router;
